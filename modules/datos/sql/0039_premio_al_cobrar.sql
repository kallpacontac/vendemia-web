-- ═══════════════════════════════════════════════════════════════════════════════
-- DATOS · 0039: usar un premio de Fideliza AL COBRAR
-- ═══════════════════════════════════════════════════════════════════════════════
--
-- 3-dic-2026, Alvaro: «el descuento no se resta solo del ticket… debe ser lo más práctico tanto
-- para el cliente como el cajero / barbero». Canjear estaba en una pantalla y cobrar en otra, así
-- que el descuento había que acordarse de hacerlo a mano.
--
-- Ahora el premio se usa DENTRO del cobro, sea cual sea: el regalo de un amigo, el premio por traer
-- amigos o el de completar la tarjeta. Una operación hace las dos cosas: baja el precio y lo canjea.
--
--   · caja_premios(negocio, citas, celular): los premios que se pueden usar en esas citas (por el
--     celular de su cliente) o de ese celular. El empleado, solo los de sus citas.
--   · caja_premio_usar(negocio, cita, {reward_id, monto, linea}): baja el precio de la línea y canjea.
--     Dueño, administrador, o el empleado que cobra (0012) en su cita.
--   · caja_premio_quitar(negocio, cita): mientras no esté cobrada, el precio y el premio vuelven.
--   · caja_ticket (tu-pagina 0031) acepta `premio` y hace todo en la misma transacción: si el premio
--     ya no vale, no se crea el ticket. Lo mismo al subir lo cobrado sin conexión (0025).
--
-- Reglas, todas aquí:
--   · Un premio por ticket. Los demás se quedan en su tarjeta.
--   · El premio tiene que ser de la persona de ese ticket (mismo celular).
--   · «S/ 10 de descuento» no descuenta más de 10; «20 %», no más del 20 % de los servicios;
--     cualquier otro («Corte gratis»), no más que la línea elegida. Y nunca más de lo que falta.
--   · `monto` 0 = se entrega aparte (una bebida): canjea sin tocar el precio.
--   · La comisión del barbero NO baja: hizo el trabajo entero y el regalo es del negocio. La línea
--     rebajada se congela (0011) con el importe que le tocaba a precio completo.
--   · Queda en premios_en_cita quién lo usó, cuándo y cuánto descontó.
--
-- Necesita: datos 0004, 0011 y 0012, tu-pagina 0031 y fideliza 0016 y 0028 (la 0033 para los regalos).
-- Volver a correr la tu-pagina 0031 pisa caja_ticket: después, esta.
-- Idempotente. Prueba: tests/pruebas_0039_pglite.mjs. Deshacer: 0039_premio_al_cobrar_deshacer.sql
-- ═══════════════════════════════════════════════════════════════════════════════

begin;

create table if not exists public.premios_en_cita (
    appointment_id text primary key,               -- uno por ticket
    company_id     text not null,
    reward_id      uuid not null unique,
    redemption_id  uuid not null,
    member_id      uuid not null,
    descripcion    text not null,
    descuento      numeric(12, 2) not null check (descuento >= 0),
    lineas         jsonb not null default '[]'::jsonb,   -- [{ id, d }]: cuánto se bajó a cada línea
    usado_por      uuid,
    usado_at       timestamptz not null default now()
);
create index if not exists ix_premios_en_cita_company on public.premios_en_cita (company_id, usado_at desc);
alter table public.premios_en_cita enable row level security;
revoke all on public.premios_en_cita from anon, authenticated;

-- ── 1 · La comisión, a precio completo ────────────────────────────────────────
-- La línea rebajada por un premio se congela con el importe que le tocaba sin el descuento. Vale
-- tanto si el premio se usa antes de completar la cita como si se le cambia el barbero después.
create or replace function public.v2_tg_comision_con_premio()
returns trigger language plpgsql security definer set search_path = public as $$
declare
    v_d numeric;
    v_precio numeric;
begin
    if new.regla not in ('servicio', 'profesional') then return new; end if;
    select (x->>'d')::numeric into v_d
      from public.premios_en_cita p, jsonb_array_elements(p.lineas) x
     where p.appointment_id = new.appointment_id and x->>'id' = new.linea_id;
    if coalesce(v_d, 0) <= 0 then return new; end if;
    select coalesce(price, 0) into v_precio from public.appointment_services where id = new.linea_id;
    new.valor := round((coalesce(v_precio, 0) + v_d) * coalesce(new.valor, 0) / 100, 2);
    new.regla := 'fija';
    return new;
end $$;
revoke execute on function public.v2_tg_comision_con_premio() from public, anon, authenticated;
drop trigger if exists v2_comision_con_premio on public.comisiones_congeladas;
create trigger v2_comision_con_premio before insert on public.comisiones_congeladas
    for each row execute function public.v2_tg_comision_con_premio();

-- ── 2 · Los premios de un celular ─────────────────────────────────────────────
-- El beneficio del nivel del mes (tier_part = 'level') no se gasta en un ticket: se queda fuera.
create or replace function public.v2_premios_de_tel(p_company text, p_tel text)
returns jsonb language sql stable security definer set search_path = public as $$
    select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'descripcion', r.description, 'vence', r.expires_at,
                                                 'quien', coalesce(nullif(btrim(persona.alias), ''), persona.public_code))
                              order by r.expires_at nulls last, r.issued_at), '[]'::jsonb)
      from (select right(regexp_replace(coalesce(p_tel, ''), '\D', '', 'g'), 9) as n) t
      join public.loyalty_contacts c on c.company_id = p_company and c.kind = 'phone' and c.value like '%' || t.n
      join public.loyalty_members persona on persona.id = c.member_id and persona.status = 'active'
      join public.loyalty_members m on m.company_id = p_company and (m.id = persona.id or m.parent_member_id = persona.id)
      join public.loyalty_rewards r on r.member_id = m.id and r.status = 'available'
           and (r.expires_at is null or r.expires_at > now()) and coalesce(r.tier_part, '') <> 'level'
     where length(t.n) = 9;
$$;
revoke execute on function public.v2_premios_de_tel(text, text) from public, anon, authenticated;

create or replace function public.caja_premios(p_company text, p_citas text[] default '{}', p_tel text default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
    v_rol   text := public.rol_en(p_company);
    v_ficha text := '';
    v_citas jsonb;
begin
    if v_rol is null then raise exception 'No tienes acceso a este negocio.' using errcode = '42501'; end if;
    if v_rol = 'empleado' then v_ficha := coalesce(public.mi_empleado(p_company), ''); end if;
    if coalesce(cardinality(p_citas), 0) > 300 then raise exception 'Demasiadas citas de una vez.' using errcode = '22023'; end if;

    select coalesce(jsonb_object_agg(x.id, jsonb_build_object(
               'premios', x.premios, 'usado', x.usado,
               'lineas', (select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'nombre', s.name, 'precio', coalesce(s.price, 0),
                                                                      'producto', coalesce(c.tipo, '') = 'producto') order by s.sort_order), '[]'::jsonb)
                            from public.appointment_services s
                            left join public.catalog c on c.company_id = p_company and c.id = s.catalog_item_id
                           where s.appointment_id = x.id))), '{}'::jsonb)
      into v_citas
      from (select a.id,
                   case when u.appointment_id is null and coalesce(a.pagado_por, '') = '' and a.status in ('confirmed', 'completed')
                        then public.v2_premios_de_tel(p_company, l.phone) else '[]'::jsonb end as premios,
                   case when u.appointment_id is not null
                        then jsonb_build_object('descripcion', u.descripcion, 'descuento', u.descuento) end as usado
              from public.appointments a
              left join public.leads l on l.id = a.lead_id and l.company_id = p_company
              left join public.premios_en_cita u on u.appointment_id = a.id and u.company_id = p_company
             where a.company_id = p_company and a.id = any (coalesce(p_citas, '{}'::text[]))
               and (v_rol <> 'empleado' or coalesce(a.employee_id, '') = '' or a.employee_id = v_ficha)) x
     where x.usado is not null or jsonb_array_length(x.premios) > 0;

    return jsonb_build_object('citas', v_citas,
                              -- Por celular solo quien lleva la caja: el empleado no busca premios de nadie.
                              'tel', case when v_rol = 'empleado' then '[]'::jsonb else public.v2_premios_de_tel(p_company, p_tel) end);
end $$;

-- ── 3 · Usarlo: baja el precio y lo canjea ────────────────────────────────────
-- La cita llega ya bloqueada y autorizada. `linea`: id de la línea o del producto del catálogo.
create or replace function public.v2_premio_usar(p_cita public.appointments, p_premio jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
    v_tel      text;
    v_premio   uuid;
    r          record;
    s          record;
    v_monto    numeric;
    v_linea    text := btrim(coalesce(p_premio->>'linea', ''));
    v_linea_id text;
    v_total    numeric;
    v_base     numeric;
    v_falta    numeric;
    v_tope     numeric;
    v_texto    text;
    v_m        text[];
    v_queda    numeric;
    v_d        numeric;
    v_lineas   jsonb := '[]'::jsonb;
    v_canje    jsonb;
begin
    if coalesce(p_cita.pagado_por, '') <> '' then raise exception 'Este ticket ya está cobrado: el premio se usa antes de cobrar.'; end if;
    if p_cita.status not in ('confirmed', 'completed') then raise exception 'En esta cita no se puede usar un premio.'; end if;
    if exists (select 1 from public.premios_en_cita where appointment_id = p_cita.id) then
        raise exception 'Este ticket ya lleva un premio. Los demás quedan guardados en su tarjeta.';
    end if;
    begin
        v_premio := (p_premio->>'reward_id')::uuid;
        v_monto := round(coalesce((p_premio->>'monto')::numeric, 0), 2);
    exception when others then
        raise exception 'Ese premio no es válido.' using errcode = '22023';
    end;
    if v_premio is null or v_monto < 0 or v_monto > 100000 then raise exception 'Ese premio no es válido.' using errcode = '22023'; end if;

    select w.id, w.member_id, w.description, w.tier_part, coalesce(m.parent_member_id, m.id) as persona into r
      from public.loyalty_rewards w
      join public.loyalty_members m on m.id = w.member_id
     where w.company_id = p_cita.company_id and w.id = v_premio and w.status = 'available'
       and (w.expires_at is null or w.expires_at > now());
    if not found then raise exception 'Ese premio ya se usó o venció.'; end if;
    if coalesce(r.tier_part, '') = 'level' then raise exception 'Ese beneficio no se descuenta de un ticket.'; end if;

    -- Del cliente de ESTE ticket, no de otro.
    select right(regexp_replace(coalesce(l.phone, ''), '\D', '', 'g'), 9) into v_tel
      from public.leads l where l.company_id = p_cita.company_id and l.id = p_cita.lead_id;
    if length(coalesce(v_tel, '')) < 9 or not exists (
        select 1 from public.loyalty_contacts c
         where c.company_id = p_cita.company_id and c.member_id = r.persona and c.kind = 'phone' and c.value like '%' || v_tel) then
        raise exception 'Ese premio es de otra persona: pon en el ticket el celular de su tarjeta.';
    end if;

    select coalesce(sum(s1.price), 0), coalesce(sum(s1.price) filter (where coalesce(c.tipo, '') <> 'producto'), 0)
      into v_total, v_base
      from public.appointment_services s1
      left join public.catalog c on c.company_id = p_cita.company_id and c.id = s1.catalog_item_id
     where s1.appointment_id = p_cita.id;
    if v_base <= 0 then v_base := v_total; end if;
    select v_total - coalesce(sum(p.amount), 0) into v_falta from public.pending_payments p
     where p.company_id = p_cita.company_id and p.appointment_id = p_cita.id;

    if v_monto > 0 then
        if v_falta <= 0 then raise exception 'No le falta nada por pagar.'; end if;
        if v_linea <> '' then
            select s1.id into v_linea_id from public.appointment_services s1
             where s1.appointment_id = p_cita.id and (s1.id = v_linea or s1.catalog_item_id = v_linea)
             order by s1.sort_order limit 1;
            if v_linea_id is null then raise exception 'Eso ya no está en el ticket. Vuelve a elegirlo.'; end if;
        end if;
        -- El tope lo dice el propio premio.
        v_texto := split_part(r.description, ' · regalo de ', 1);
        v_m := regexp_match(v_texto, 'S/\.?\s*(\d{1,5}(?:[.,]\d{1,2})?)\s*(?:de\s+)?(?:descuento|dscto|dcto|menos)', 'i');
        if v_m is not null then
            v_tope := replace(v_m[1], ',', '.')::numeric;
        else
            v_m := regexp_match(v_texto, '(\d{1,3})\s*%');
            if v_m is not null then
                v_tope := round(v_base * least(v_m[1]::numeric, 100) / 100, 2);
            else
                select max(s1.price) into v_tope from public.appointment_services s1
                 where s1.appointment_id = p_cita.id and (v_linea_id is null or s1.id = v_linea_id);
            end if;
        end if;
        v_tope := least(coalesce(v_tope, 0), v_falta);
        -- Nunca se baja en silencio: el cajero ya está cobrando lo que le salió en pantalla.
        if v_monto > v_tope then
            raise exception 'Con ese premio se descuentan como mucho S/ % de este ticket.', to_char(v_tope, 'FM999990.00');
        end if;

        -- De la línea elegida; si no, del servicio más caro hacia abajo (y los productos, al final).
        v_queda := v_monto;
        for s in
            select s1.id, coalesce(s1.price, 0) as price
              from public.appointment_services s1
              left join public.catalog c on c.company_id = p_cita.company_id and c.id = s1.catalog_item_id
             where s1.appointment_id = p_cita.id and coalesce(s1.price, 0) > 0
             order by (s1.id = coalesce(v_linea_id, '')) desc, (coalesce(c.tipo, '') = 'producto'), s1.price desc, s1.sort_order
        loop
            exit when v_queda <= 0;
            v_d := least(s.price, v_queda);
            v_lineas := v_lineas || jsonb_build_object('id', s.id, 'd', v_d);
            v_queda := v_queda - v_d;
        end loop;
    end if;

    -- El canje de siempre (bloquea al miembro, revisa vencimiento y deja quién lo entregó).
    v_canje := public.loyalty_redeem(p_cita.company_id, r.member_id, r.id, null,
                                     left('premio-' || r.id::text || '-' || extract(epoch from clock_timestamp())::bigint::text, 80));

    insert into public.premios_en_cita (appointment_id, company_id, reward_id, redemption_id, member_id, descripcion, descuento, lineas, usado_por)
    values (p_cita.id, p_cita.company_id, r.id, (v_canje->>'redemption_id')::uuid, r.member_id, r.description, v_monto, v_lineas, (select auth.uid()));

    -- Lo ya congelado: el importe que le tocaba, antes de bajar el precio.
    update public.comisiones_congeladas k
       set regla = 'fija', valor = round(coalesce(s1.price, 0) * coalesce(k.valor, 0) / 100, 2)
      from public.appointment_services s1, jsonb_array_elements(v_lineas) x
     where k.linea_id = x->>'id' and s1.id = k.linea_id and k.regla in ('servicio', 'profesional');
    update public.appointment_services s1
       set price = greatest(coalesce(s1.price, 0) - (x->>'d')::numeric, 0)
      from jsonb_array_elements(v_lineas) x
     where s1.appointment_id = p_cita.id and s1.id = x->>'id';

    return jsonb_build_object('descripcion', r.description, 'descuento', v_monto, 'total', v_total - v_monto,
                              'saldo', greatest(v_falta - v_monto, 0), 'member_id', r.member_id);
end $$;
revoke execute on function public.v2_premio_usar(public.appointments, jsonb) from public, anon, authenticated;

-- ¿Puede tocar el premio de esta cita? La devuelve bloqueada.
create or replace function public.v2_premio_cita(p_company text, p_cita text)
returns public.appointments language plpgsql security definer set search_path = public as $$
declare
    v_cita  public.appointments;
    v_ficha text;
    v_solo_qr boolean;
begin
    if public.rol_en(p_company) = 'empleado' then
        v_ficha := public.v2_empleado_puede_cobrar(p_company);
        -- «El equipo suma solo con el QR» (Mi club): entonces los premios los usa la caja.
        select coalesce((page_style->>'caja_solo_qr')::boolean, false) into v_solo_qr from public.loyalty_settings where company_id = p_company;
        if coalesce(v_solo_qr, false) then raise exception 'En este negocio los premios los usa la caja.' using errcode = '42501'; end if;
    else
        perform public.v2_autorizar_agenda(p_company);
    end if;
    perform pg_advisory_xact_lock(hashtext('tu_pagina:' || p_company));
    select * into v_cita from public.appointments where company_id = p_company and id = p_cita for update;
    if not found then raise exception 'Esa cita no es de este negocio.'; end if;
    if v_ficha is not null and coalesce(v_cita.employee_id, '') <> '' and v_cita.employee_id <> v_ficha then
        raise exception 'Esa no es tuya: la cobra quien la atiende o la caja.' using errcode = '42501';
    end if;
    return v_cita;
end $$;
revoke execute on function public.v2_premio_cita(text, text) from public, anon, authenticated;

create or replace function public.caja_premio_usar(p_company text, p_cita text, p_premio jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
    return public.v2_premio_usar(public.v2_premio_cita(p_company, p_cita), p_premio);
end $$;

-- ── 4 · Quitarlo, mientras no esté cobrada ────────────────────────────────────
create or replace function public.caja_premio_quitar(p_company text, p_cita text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
    v_cita public.appointments := public.v2_premio_cita(p_company, p_cita);
    v_uso  public.premios_en_cita;
    v_n    integer;
begin
    if coalesce(v_cita.pagado_por, '') <> '' then
        raise exception 'Ya está cobrada. Si fue un error, quita antes el cobro en Cierre del día › Corregir.';
    end if;
    delete from public.premios_en_cita where appointment_id = v_cita.id and company_id = p_company returning * into v_uso;
    if not found then raise exception 'Este ticket no lleva ningún premio.'; end if;

    update public.appointment_services s1 set price = coalesce(s1.price, 0) + (x->>'d')::numeric
      from jsonb_array_elements(v_uso.lineas) x
     where s1.appointment_id = v_cita.id and s1.id = x->>'id';
    -- Su comisión, otra vez por la regla normal.
    if jsonb_array_length(v_uso.lineas) > 0 then
        delete from public.comisiones_congeladas k using jsonb_array_elements(v_uso.lineas) x where k.linea_id = x->>'id';
        perform public.v2_congelar_cita(v_cita.id);
    end if;

    -- El premio vuelve a su tarjeta (si la borraron mientras tanto, no hay a dónde).
    delete from public.loyalty_redemptions where id = v_uso.redemption_id and company_id = p_company;
    update public.loyalty_rewards
       set status = case when expires_at is not null and expires_at <= now() then 'expired' else 'available' end, redeemed_at = null
     where id = v_uso.reward_id and company_id = p_company and status = 'redeemed';
    get diagnostics v_n = row_count;
    if v_n > 0 and exists (select 1 from public.loyalty_rewards where id = v_uso.reward_id and status = 'available') then
        update public.loyalty_members set rewards_available = rewards_available + 1, updated_at = now() where id = v_uso.member_id;
    end if;
    if v_n > 0 then
        perform public.loyalty_enqueue_wallet(v_uso.member_id);
        perform public.loyalty_audit(p_company, 'reward.restore', 'loyalty_rewards', v_uso.reward_id::text,
                                     jsonb_build_object('cita', v_cita.id, 'descuento', v_uso.descuento));
    end if;
    return jsonb_build_object('descripcion', v_uso.descripcion, 'descuento', v_uso.descuento);
end $$;

-- ── 5 · «Cobrar ticket» con premio: la de tu-pagina 0031 y, al final, el premio ─
create or replace function public.caja_ticket(p_company text, p_datos jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
    v_ahora  text := public.v2_ahora();
    v_items  jsonb := case when jsonb_typeof(p_datos->'items') = 'array' then p_datos->'items' else '[]'::jsonb end;
    v_id     text;
    v_item   public.catalog;
    v_emp    public.employees;
    v_lead   public.leads;
    v_lead_id text;
    v_nuevo  boolean := false;
    v_tel    text := public.v2_telefono(coalesce(p_datos->>'telefono', ''));
    v_nombre text := left(btrim(coalesce(p_datos->>'nombre', '')), 120);
    v_mostrador boolean := false;
    v_sedes  integer;
    v_sede   text := btrim(coalesce(p_datos->>'sede', ''));
    v_span   integer := 0;
    v_inicio text;
    v_cita   public.appointments;
    v_total  numeric := 0;
    v_nombres text[] := '{}';
    v_orden  integer := 0;
    v_cant   jsonb := '{}'::jsonb;
    v_premio jsonb;   -- 0039
begin
    perform public.v2_autorizar_agenda(p_company);

    if jsonb_array_length(v_items) = 0 then raise exception 'Elige lo que se hizo: sin servicio el ticket sería S/ 0.'; end if;
    if jsonb_array_length(v_items) > 20 then raise exception 'Demasiadas cosas en un ticket.'; end if;

    -- Revisar todo antes de escribir nada (y contar cuántos de cada producto).
    for v_id in select jsonb_array_elements_text(v_items) loop
        select * into v_item from public.catalog where company_id = p_company and id = v_id and coalesce(is_active, 1) <> 0;
        if not found then raise exception 'Algo del ticket ya no está en el catálogo. Vuelve a elegirlo.'; end if;
        if jsonb_array_length(public.v2_franjas(v_item.schedule_slots)) > 0 or public.v2_es_cancha(p_company, v_item.id) then
            raise exception '% no se cobra como ticket.', v_item.name;
        end if;
        v_cant := jsonb_set(v_cant, array[v_id], to_jsonb(coalesce((v_cant->>v_id)::integer, 0) + 1));
        if coalesce(v_item.tipo, '') <> 'producto' then
            v_span := v_span + coalesce(nullif(v_item.duration_minutes, 0), 30);
        end if;
    end loop;
    for v_id in select jsonb_object_keys(v_cant) loop
        select * into v_item from public.catalog where company_id = p_company and id = v_id;
        if v_item.stock is not null and v_item.stock < (v_cant->>v_id)::integer then
            raise exception 'De % solo quedan %.', v_item.name, greatest(v_item.stock, 0);
        end if;
    end loop;

    if coalesce(p_datos->>'employee_id', '') <> '' then
        select * into v_emp from public.employees where company_id = p_company and id = p_datos->>'employee_id';
        if not found then raise exception 'Ese barbero no es de este negocio.'; end if;
        if coalesce(v_emp.is_active, 1) = 0 then raise exception '% está dado de baja.', v_emp.name; end if;
    end if;

    -- La sede: obligatoria con 2 o más.
    select count(*) into v_sedes
      from public.tu_pagina p,
           jsonb_array_elements(case when jsonb_typeof(p.secciones #> '{citas,sedes}') = 'array' then p.secciones #> '{citas,sedes}' else '[]'::jsonb end) s
     where p.company_id = p_company;
    if v_sede <> '' or v_sedes >= 2 then
        if public.v2_sede_cfg(p_company, v_sede) is null then raise exception 'Elige la sede.'; end if;
    end if;

    perform pg_advisory_xact_lock(hashtext('tu_pagina:' || p_company));

    -- El cliente (opcional), con la misma regla que la Nueva cita (0029).
    if v_tel ~ '^\d{8,15}$' then
        if v_nombre <> '' then
            select l.lead_id, l.nuevo into v_lead_id, v_nuevo from public.v2_lead(p_company, v_tel, v_nombre, 'panel') l;
            select * into v_lead from public.leads where id = v_lead_id;
        else
            select * into v_lead from public.leads where company_id = p_company and phone = v_tel order by created_at limit 1;
            if not found then
                insert into public.leads (id, company_id, phone, name, source)
                values (gen_random_uuid()::text, p_company, v_tel, '', 'panel')
                returning * into v_lead;
                v_nuevo := true;
            end if;
        end if;
    elsif regexp_replace(coalesce(p_datos->>'telefono', ''), '\D', '', 'g') <> '' then
        raise exception 'Ese celular no está completo: escribe los 9 dígitos o déjalo vacío.';
    else
        v_mostrador := true;
        select * into v_lead from public.leads where company_id = p_company and coalesce(phone, '') = '' order by created_at limit 1;
        if not found then
            insert into public.leads (id, company_id, phone, name, source)
            values ('mostrador-' || gen_random_uuid()::text, p_company, '', '', 'panel')
            returning * into v_lead;
        end if;
    end if;

    -- Ya atendido: ocupó la silla hasta ahora.
    v_span := greatest(v_span, 15);
    v_inicio := to_char(v_ahora::timestamp - make_interval(mins => v_span), 'YYYY-MM-DD HH24:MI');

    insert into public.appointments (id, company_id, lead_id, service, slot_start, slot_end, slot_minutes, employee_id, status, sede, beneficiario)
    values (gen_random_uuid()::text, p_company, v_lead.id, '', v_inicio, v_ahora, v_span, coalesce(v_emp.id, ''), 'confirmed', v_sede,
            case when v_mostrador then v_nombre else '' end)
    returning * into v_cita;

    for v_id in select jsonb_array_elements_text(v_items) loop
        select * into v_item from public.catalog where company_id = p_company and id = v_id;
        insert into public.appointment_services (id, appointment_id, company_id, catalog_item_id, name, price, duration_minutes, sort_order)
        values (gen_random_uuid()::text, v_cita.id, p_company, v_item.id, v_item.name, coalesce(v_item.price, 0),
                case when coalesce(v_item.tipo, '') = 'producto' then 0 else coalesce(nullif(v_item.duration_minutes, 0), 30) end, v_orden);
        v_orden := v_orden + 1;
        v_total := v_total + coalesce(v_item.price, 0);
        v_nombres := v_nombres || v_item.name;
    end loop;
    for v_id in select jsonb_object_keys(v_cant) loop
        update public.catalog set stock = stock - (v_cant->>v_id)::integer
         where company_id = p_company and id = v_id and stock is not null;
    end loop;

    -- Atendido: así cuenta para la comisión del barbero (se congela sola, datos 0011).
    update public.appointments set service = array_to_string(v_nombres, ' + '), status = 'completed', cumplido_por = 'panel'
     where id = v_cita.id
    returning * into v_cita;

    -- 0039: el premio de su tarjeta, en la misma operación. Si ya no vale, no se crea el ticket.
    if jsonb_typeof(p_datos->'premio') = 'object' then
        v_premio := public.v2_premio_usar(v_cita, p_datos->'premio');
        v_total := (v_premio->>'total')::numeric;
    end if;

    return jsonb_build_object('status', 'ok', 'id', v_cita.id, 'servicio', v_cita.service, 'total', v_total,
                              'barbero', coalesce(v_emp.name, ''), 'sede', v_sede, 'cliente_nuevo', v_nuevo,
                              'lead_id', v_lead.id, 'sin_telefono', coalesce(v_lead.phone, '') = '')
           || case when v_premio is null then '{}'::jsonb else jsonb_build_object('premio', v_premio,
                  'lineas', (select jsonb_agg(jsonb_build_object('item', s.catalog_item_id, 'nombre', s.name, 'precio', s.price) order by s.sort_order)
                               from public.appointment_services s where s.appointment_id = v_cita.id)) end;
end $$;

revoke execute on function public.caja_premios(text, text[], text) from public, anon;
grant  execute on function public.caja_premios(text, text[], text) to authenticated;
revoke execute on function public.caja_premio_usar(text, text, jsonb) from public, anon;
grant  execute on function public.caja_premio_usar(text, text, jsonb) to authenticated;
revoke execute on function public.caja_premio_quitar(text, text) from public, anon;
grant  execute on function public.caja_premio_quitar(text, text) to authenticated;
revoke execute on function public.caja_ticket(text, jsonb) from public, anon;
grant  execute on function public.caja_ticket(text, jsonb) to authenticated;

commit;

notify pgrst, 'reload schema';

-- Comprobación: «sí» en las dos.
select case when to_regprocedure('public.caja_premio_usar(text, text, jsonb)') is not null then 'sí' else 'NO' end as premio_al_cobrar,
       case when position('v2_premio_usar' in pg_get_functiondef('public.caja_ticket(text, jsonb)'::regprocedure)) > 0 then 'sí' else 'NO' end as ticket_con_premio;
