-- ═══════════════════════════════════════════════════════════════════════════════
-- FIDELIZA · 0033: «Regala una visita» y el celular que ya tiene tarjeta
-- ═══════════════════════════════════════════════════════════════════════════════
--
-- 3-dic-2026 (Alvaro, sobre la maqueta de «Regala una visita»).
--
-- EL REGALO (sobre «Trae a un amigo», 0028)
--   · loyalty_settings.amigos gana: regalo_tipo (nada · sello · monto · porcentaje · item · otro),
--     regalo_valor (soles o %), regalo_texto, regalo_catalogo_id, regalo_dias (cuánto vale),
--     sello_amigo (1 sello para quien invita por cada amigo que viene) y vale_color.
--     Lo guardado antes sigue igual: `regalo: true` es «sello» y `false` es «nada».
--   · Lo que no es sello es un PREMIO del amigo (loyalty_rewards.origen = 'regalo'): se canjea en la
--     Caja como cualquier otro y vence solo.
--   · 10 regalos al mes por persona: un código publicado en un grupo no vacía al negocio.
--   · Un celular, un regalo por negocio: queda su huella en loyalty_amigos.huella aunque la persona
--     borre su tarjeta y saque otra. (Borrar la tarjeta entera desde el panel sí la quita.)
--   · loyalty_amigo_anotar_panel: «¿Quién le recomendó?» al crear la tarjeta en el local.
--
-- EL CELULAR QUE YA TIENE TARJETA
--   · Desde la calle (alta pública, tarjeta) nadie puede poner un celular que ya es de otra tarjeta
--     del negocio, ni el de una suspendida. En el panel sí: ahí alguien está viendo a la persona.
--   · loyalty_member_rotate_card («Pasar a su celular») corta TODO lo anterior: enlace, QR, Google,
--     avisos y pase de Wallet. Antes solo el enlace: quien tenía la tarjeta seguía pudiendo canjear
--     con el QR o recuperarla con Google.
--   · loyalty_member_liberar_celular: el número era de otra persona; se quita de esa tarjeta y queda
--     libre, sin tocar sus sellos.
--   · Con «el equipo solo suma con el QR» (Mi club), las dos piden dueño o encargado.
--
-- Necesita 0028, 0029 y 0030 (no la 0031 ni la 0032). Idempotente.
-- Deshacer: 0033_regala_una_visita_deshacer.sql
-- ═══════════════════════════════════════════════════════════════════════════════

begin;

alter table public.loyalty_rewards drop constraint if exists loyalty_rewards_origen_ck;
alter table public.loyalty_rewards add constraint loyalty_rewards_origen_ck check (origen is null or origen in ('amigos', 'regalo'));

alter table public.loyalty_amigos add column if not exists huella text;
alter table public.loyalty_amigos add column if not exists regalo text;
alter table public.loyalty_amigos add column if not exists sello boolean not null default false;
alter table public.loyalty_amigos add column if not exists via text not null default 'public';
create index if not exists ix_loyalty_amigos_huella on public.loyalty_amigos (company_id, huella) where huella is not null;

create or replace function public.loyalty_amigo_huella(p_company text, p_tel text)
returns text language sql stable security definer set search_path = public as $$
    select case when p_tel is not null then encode(public.loyalty_hash('amigo:' || p_company || ':' || p_tel), 'hex') end;
$$;

update public.loyalty_amigos a set huella = public.loyalty_amigo_huella(a.company_id, c.value)
  from public.loyalty_contacts c
 where a.huella is null and c.member_id = a.invitado_id and c.kind = 'phone';

-- ── Configuración ─────────────────────────────────────────────────────────────
create or replace function public.loyalty_amigos_cfg(p_company text)
returns jsonb language sql stable security definer set search_path = public as $$
    select jsonb_build_object(
        'activo', coalesce((a ->> 'activo')::boolean, false),
        'cada', least(greatest(coalesce((a ->> 'cada')::int, 2), 1), 5),
        'premio', coalesce(a ->> 'premio', ''),
        'catalogo_id', a ->> 'catalogo_id',
        'regalo', t = 'sello',
        'regalo_tipo', t,
        'regalo_valor', (a ->> 'regalo_valor')::numeric,
        'regalo_texto', coalesce(a ->> 'regalo_texto', ''),
        'regalo_catalogo_id', a ->> 'regalo_catalogo_id',
        'regalo_dias', coalesce((a ->> 'regalo_dias')::int, 30),
        'sello_amigo', coalesce((a ->> 'sello_amigo')::boolean, false),
        'vale_color', coalesce(a ->> 'vale_color', 'marca'))
      from (select x.a, coalesce(x.a ->> 'regalo_tipo', case when (x.a ->> 'regalo')::boolean then 'sello' else 'nada' end) as t
              from (select coalesce((select s.amigos from public.loyalty_settings s where s.company_id = p_company), '{}'::jsonb) as a) x) y;
$$;

-- ¿La tarjeta principal es de sellos o visitas sin niveles del mes? Solo ahí se regala un sello.
create or replace function public.loyalty_amigos_sello_posible(p_company text)
returns boolean language sql stable security definer set search_path = public as $$
    select exists (select 1 from public.loyalty_programs p
                     join public.loyalty_program_versions v on v.id = p.current_version_id
                    where p.company_id = p_company and p.status = 'active' and p.parent_program_id is null
                      and v.rule_type in ('stamps', 'visits') and coalesce(v.period, 'none') = 'none');
$$;

-- Lo que recibe el amigo, en palabras. null = nada.
create or replace function public.loyalty_regalo_de(p_company text)
returns text language sql stable security definer set search_path = public as $$
    select case c ->> 'regalo_tipo'
             when 'sello' then case when public.loyalty_amigos_sello_posible(p_company) then '1 sello para empezar' end
             when 'monto' then 'S/ ' || case when v = trunc(v) then trunc(v)::text else to_char(v, 'FM999990.00') end || ' de descuento'
             when 'porcentaje' then trunc(v)::text || ' % de descuento'
             when 'item' then nullif(c ->> 'regalo_texto', '')
             when 'otro' then nullif(c ->> 'regalo_texto', '')
           end
      from (select x.c, (x.c ->> 'regalo_valor')::numeric as v from (select public.loyalty_amigos_cfg(p_company) as c) x) y;
$$;

-- ¿Cuántos regalos le quedan a esta persona este mes? (10)
create or replace function public.loyalty_regalos_quedan(p_invitador uuid)
returns integer language sql stable security definer set search_path = public as $$
    select greatest(10 - count(*)::int, 0) from public.loyalty_amigos a
     where a.invitador_id = p_invitador and a.regalo is not null
       and a.created_at >= (date_trunc('month', now() at time zone 'America/Lima') at time zone 'America/Lima');
$$;

create or replace function public.loyalty_amigos_guardar(p_company text, p_datos jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
    v_activo boolean;
    v_cada int;
    v_premio text := btrim(coalesce(p_datos ->> 'premio', ''));
    v_cat text := nullif(btrim(coalesce(p_datos ->> 'catalogo_id', '')), '');
    o jsonb := public.loyalty_amigos_cfg(p_company);
    v_tipo text;
    v_valor numeric;
    v_texto text := btrim(coalesce(p_datos ->> 'regalo_texto', ''));
    v_rcat text := nullif(btrim(coalesce(p_datos ->> 'regalo_catalogo_id', '')), '');
    v_dias int;
    v_sello boolean;
    v_color text;
    v_cfg jsonb;
begin
    perform public.loyalty_require(p_company, 'program.edit');
    begin
        v_activo := coalesce((p_datos ->> 'activo')::boolean, false);
        v_cada := coalesce((p_datos ->> 'cada')::int, 2);
        -- La pantalla de antes solo manda `regalo`: true = 1 sello.
        v_tipo := coalesce(p_datos ->> 'regalo_tipo', case when (p_datos ->> 'regalo')::boolean then 'sello' else 'nada' end);
        v_valor := (p_datos ->> 'regalo_valor')::numeric;
        v_dias := coalesce((p_datos ->> 'regalo_dias')::int, (o ->> 'regalo_dias')::int);
        v_sello := coalesce((p_datos ->> 'sello_amigo')::boolean, (o ->> 'sello_amigo')::boolean);
        v_color := coalesce(p_datos ->> 'vale_color', o ->> 'vale_color');
    exception when others then
        perform public.loyalty_err('invalid_settings');
    end;
    if v_cada not between 1 and 5 or char_length(v_premio) > 80 or char_length(coalesce(v_cat, '')) > 64
       or (v_activo and char_length(v_premio) < 2) then
        perform public.loyalty_err('invalid_settings');
    end if;
    if v_tipo not in ('nada', 'sello', 'monto', 'porcentaje', 'item', 'otro')
       or v_dias not between 1 and 365
       or v_color !~ '^(marca|claro|oscuro|dorado|#[0-9A-Fa-f]{6})$'
       or char_length(v_texto) > 60 or v_texto ~ '[<>[:cntrl:]]' or char_length(coalesce(v_rcat, '')) > 64 then
        perform public.loyalty_err('invalid_settings');
    end if;
    if v_tipo = 'monto' and (v_valor is null or v_valor < 1 or v_valor > 1000 or v_valor <> round(v_valor, 2)) then
        perform public.loyalty_err('invalid_settings', 'regalo_valor');
    end if;
    if v_tipo = 'porcentaje' and (v_valor is null or v_valor < 1 or v_valor > 100 or v_valor <> trunc(v_valor)) then
        perform public.loyalty_err('invalid_settings', 'regalo_valor');
    end if;
    if v_tipo in ('item', 'otro') and char_length(v_texto) < 2 then
        perform public.loyalty_err('invalid_settings', 'regalo_texto');
    end if;
    v_cfg := jsonb_build_object('activo', v_activo, 'cada', v_cada, 'premio', v_premio, 'catalogo_id', v_cat,
        'regalo', v_tipo = 'sello', 'regalo_tipo', v_tipo,
        'regalo_valor', case when v_tipo in ('monto', 'porcentaje') then v_valor end,
        'regalo_texto', case when v_tipo in ('item', 'otro') then v_texto else '' end,
        'regalo_catalogo_id', case when v_tipo = 'item' then v_rcat end,
        'regalo_dias', v_dias, 'sello_amigo', v_sello, 'vale_color', v_color);
    update public.loyalty_settings set amigos = v_cfg, updated_at = now() where company_id = p_company;
    if not found then perform public.loyalty_err('not_found'); end if;
    perform public.loyalty_audit(p_company, 'amigos.guardar', 'loyalty_settings', p_company, v_cfg);
    return v_cfg;
end $$;

create or replace function public.loyalty_amigos_leer(p_company text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
    perform public.loyalty_require(p_company, 'program.read');
    return public.loyalty_amigos_cfg(p_company) || jsonb_build_object(
        'sello_posible', public.loyalty_amigos_sello_posible(p_company),
        'vivo', public.loyalty_amigos_vivo(p_company));
end $$;

-- ── Un sello de «amigos»: en el libro, sin ser una visita ─────────────────────
create or replace function public.loyalty_amigos_mover(p_member uuid, p_units int)
returns void language plpgsql security definer set search_path = public as $$
declare m public.loyalty_members;
begin
    update public.loyalty_members set balance = balance + p_units, updated_at = now() where id = p_member returning * into m;
    insert into public.loyalty_ledger (company_id, member_id, program_id, kind, units, balance_after, created_by)
    values (m.company_id, m.id, m.program_id, 'adjust', p_units, m.balance, 'amigos');
    perform public.loyalty_enqueue_wallet(m.id);
end $$;

-- ── El trigger (de 0028) + el sello para quien invitó ─────────────────────────
create or replace function public.loyalty_amigos_ledger()
returns trigger language plpgsql security definer set search_path = public as $$
declare
    v_persona uuid;
    a public.loyalty_amigos;
    rw public.loyalty_rewards;
    i public.loyalty_members;
    v_neto int;
begin
    if new.kind not in ('earn', 'reverse', 'adjust') or new.units = 0 then return null; end if;
    -- El sello de regalo no es una visita.
    if new.kind = 'adjust' and new.created_by = 'amigos' then return null; end if;
    select coalesce(m.parent_member_id, m.id) into v_persona from public.loyalty_members m where m.id = new.member_id;
    select * into a from public.loyalty_amigos where invitado_id = v_persona for update;
    if not found then return null; end if;

    if new.kind = 'earn' and new.units > 0 and a.estado = 'espera' then
        update public.loyalty_amigos set estado = 'contado', contado_at = now(), aviso = 'vino' where invitado_id = v_persona;
        -- 0033: 1 sello para quien invitó, hasta 10 al mes.
        if not a.sello and (public.loyalty_amigos_cfg(a.company_id) ->> 'sello_amigo')::boolean
           and public.loyalty_amigos_vivo(a.company_id) and public.loyalty_amigos_sello_posible(a.company_id) then
            select * into i from public.loyalty_members where id = a.invitador_id for update;
            if i.status = 'active' and (select count(*) from public.loyalty_amigos x
                    where x.invitador_id = a.invitador_id and x.sello
                      and x.contado_at >= (date_trunc('month', now() at time zone 'America/Lima') at time zone 'America/Lima')) < 10 then
                perform public.loyalty_amigos_mover(i.id, 1);
                update public.loyalty_amigos set sello = true where invitado_id = v_persona;
                perform public.loyalty_issue_rewards(i.id, public.loyalty_current_version(i.program_id), null);
            end if;
        end if;
        perform public.loyalty_amigos_premiar(a.invitador_id);
    elsif new.units < 0 and a.estado = 'contado' then
        select coalesce(sum(l.units), 0) into v_neto
          from public.loyalty_ledger l join public.loyalty_members x on x.id = l.member_id
         where coalesce(x.parent_member_id, x.id) = v_persona
           and (l.kind in ('earn', 'reverse') or (l.kind = 'adjust' and l.created_by is distinct from 'amigos'));
        if v_neto > 0 then return null; end if;
        update public.loyalty_amigos set estado = 'espera', contado_at = null, aviso = null where invitado_id = v_persona;
        if a.sello then
            select * into i from public.loyalty_members where id = a.invitador_id for update;
            -- Si ya lo gastó en un premio, se queda marcado: ese amigo no vuelve a dar otro.
            if i.balance > 0 then
                perform public.loyalty_amigos_mover(i.id, -1);
                update public.loyalty_amigos set sello = false where invitado_id = v_persona;
            end if;
        end if;
        if a.reward_id is not null then
            select * into rw from public.loyalty_rewards where id = a.reward_id for update;
            -- Ya canjeado: no se puede deshacer, y este amigo no vuelve a contar para otro premio.
            if rw.status = 'available' then
                update public.loyalty_rewards set status = 'revoked', revoked_at = now() where id = rw.id;
                update public.loyalty_members set rewards_available = greatest(rewards_available - 1, 0), updated_at = now()
                 where id = rw.member_id;
                update public.loyalty_amigos set reward_id = null where reward_id = rw.id;
                perform public.loyalty_enqueue_wallet(rw.member_id);
                perform public.loyalty_audit(rw.company_id, 'amigos.premio_anulado', 'loyalty_rewards', rw.id::text, null, 'server');
            end if;
        end if;
    end if;
    return null;
end $$;

-- ── La tarjeta de quien regala ────────────────────────────────────────────────
create or replace function public.loyalty_srv_tarjeta_extras(p_card_token text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
    m public.loyalty_members;
    v_persona uuid;
    v_cod text;
    c jsonb;
    r jsonb := null;
begin
    perform public.loyalty_srv_check();
    select * into m from public.loyalty_members
     where card_token_hash = public.loyalty_hash(p_card_token) and status = 'active';
    if not found then return jsonb_build_object('status', 'not_found'); end if;
    v_persona := coalesce(m.parent_member_id, m.id);
    if public.loyalty_amigos_vivo(m.company_id) then
        c := public.loyalty_amigos_cfg(m.company_id);
        select codigo into v_cod from public.loyalty_amigo_codigos where member_id = v_persona;
        for intento in 1 .. 6 loop
            exit when v_cod is not null;
            begin
                v_cod := public.loyalty_code_chars(6);
                insert into public.loyalty_amigo_codigos (member_id, company_id, codigo) values (v_persona, m.company_id, v_cod);
            exception when unique_violation then
                v_cod := null;
                select codigo into v_cod from public.loyalty_amigo_codigos where member_id = v_persona;
            end;
        end loop;
        r := jsonb_build_object(
            'codigo', v_cod, 'cada', c -> 'cada', 'premio', c ->> 'premio', 'regalo', c -> 'regalo',
            'invitados', (select count(*) from public.loyalty_amigos a where a.invitador_id = v_persona),
            'vinieron', (select count(*) from public.loyalty_amigos a where a.invitador_id = v_persona and a.estado = 'contado'),
            'avance', (select count(*) from public.loyalty_amigos a
                        where a.invitador_id = v_persona and a.estado = 'contado' and a.reward_id is null),
            'ganados', (select count(*) from public.loyalty_rewards x
                         where x.member_id = v_persona and x.origen = 'amigos' and x.status <> 'revoked'),
            -- 0033
            'regalo_texto', case when public.loyalty_regalos_quedan(v_persona) > 0 then public.loyalty_regalo_de(m.company_id) end,
            'regalo_dias', case when c ->> 'regalo_tipo' <> 'sello' then c -> 'regalo_dias' end,
            'sello_amigo', (c ->> 'sello_amigo')::boolean and public.loyalty_amigos_sello_posible(m.company_id),
            'vale_color', c ->> 'vale_color',
            'lista', coalesce((select jsonb_agg(jsonb_build_object('nombre', y.nombre, 'vino', y.vino) order by y.vino, y.created_at desc)
                                 from (select coalesce(nullif(split_part(btrim(coalesce(i.alias, '')), ' ', 1), ''), 'Tu amigo') as nombre,
                                              a.estado = 'contado' as vino, a.created_at
                                         from public.loyalty_amigos a
                                         join public.loyalty_members i on i.id = a.invitado_id and i.status <> 'deleted'
                                        where a.invitador_id = v_persona
                                        order by (a.estado = 'contado'), a.created_at desc limit 5) y), '[]'::jsonb));
    end if;
    return jsonb_build_object(
        'status', 'ok',
        'slug', (select s.slug from public.loyalty_settings s where s.company_id = m.company_id),
        'google', exists (select 1 from public.loyalty_member_google g where g.member_id = v_persona),
        'amigos', r);
end $$;

-- ── El alta del amigo ─────────────────────────────────────────────────────────
create or replace function public.loyalty_srv_amigos_invita(p_slug text, p_codigo text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
    s public.loyalty_settings;
    v_alias text;
    v_inv uuid;
    c jsonb;
    v_texto text;
begin
    perform public.loyalty_srv_check();
    select * into s from public.loyalty_settings where slug = lower(p_slug);
    if not found or not public.loyalty_amigos_vivo(s.company_id) then return jsonb_build_object('status', 'apagado'); end if;
    select m.id, coalesce(nullif(split_part(btrim(coalesce(m.alias, '')), ' ', 1), ''), 'Un cliente') into v_inv, v_alias
      from public.loyalty_amigo_codigos k join public.loyalty_members m on m.id = k.member_id and m.status = 'active'
     where k.company_id = s.company_id and k.codigo = upper(btrim(coalesce(p_codigo, '')));
    if v_alias is null then return jsonb_build_object('status', 'invalido'); end if;
    c := public.loyalty_amigos_cfg(s.company_id);
    v_texto := case when public.loyalty_regalos_quedan(v_inv) > 0 then public.loyalty_regalo_de(s.company_id) end;
    return jsonb_build_object('status', 'ok', 'invita', v_alias,
                              'regalo', v_texto is not null and (c ->> 'regalo')::boolean,
                              'regalo_tipo', case when v_texto is null then 'nada' else c ->> 'regalo_tipo' end,
                              'regalo_texto', v_texto, 'regalo_dias', c -> 'regalo_dias', 'vale_color', c ->> 'vale_color');
end $$;

-- Lo común al alta pública y a «¿Quién le recomendó?» de la Caja. `m` ya viene bloqueado.
create or replace function public.loyalty_amigo_registrar(m public.loyalty_members, p_inv uuid, p_via text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
    v public.loyalty_program_versions;
    c jsonb := public.loyalty_amigos_cfg(m.company_id);
    v_tel text;
    v_huella text;
    v_texto text;
    v_quien text;
    v_sello boolean := false;
begin
    if p_inv = m.id then return jsonb_build_object('status', 'mismo'); end if;
    if exists (select 1 from public.loyalty_amigos a where a.invitado_id = m.id)
       or exists (select 1 from public.loyalty_ledger l join public.loyalty_members x on x.id = l.member_id
                   where coalesce(x.parent_member_id, x.id) = m.id and l.kind = 'earn') then
        return jsonb_build_object('status', 'ya_cliente');
    end if;
    select value into v_tel from public.loyalty_contacts where member_id = m.id and kind = 'phone';
    if v_tel is not null then
        -- Dos altas a la vez con el mismo número: una espera a la otra.
        v_huella := public.loyalty_amigo_huella(m.company_id, v_tel);
        perform pg_advisory_xact_lock(hashtextextended('loyalty:amigo:' || v_huella, 0));
        if exists (select 1 from public.loyalty_contacts k where k.member_id = p_inv and k.kind = 'phone' and k.value = v_tel) then
            return jsonb_build_object('status', 'mismo');
        end if;
        if exists (select 1 from public.loyalty_contacts k join public.loyalty_members x on x.id = k.member_id
                    where k.company_id = m.company_id and k.kind = 'phone' and k.value = v_tel
                      and k.member_id <> m.id and x.status <> 'deleted')
           or exists (select 1 from public.loyalty_amigos a where a.company_id = m.company_id and a.huella = v_huella) then
            return jsonb_build_object('status', 'ya_cliente');
        end if;
    elsif p_via = 'caja' or (select coalesce(s.registro ->> 'modo', 'nombre-celular') from public.loyalty_settings s
                              where s.company_id = m.company_id) = 'nombre-celular' then
        -- Sin celular no hay cómo saber si ya era cliente (con Google, la cuenta hace de celular).
        return jsonb_build_object('status', 'sin_celular');
    end if;

    -- Dos invitaciones a la vez no pasan las dos el tope del mes.
    perform 1 from public.loyalty_members where id = p_inv for update;
    if public.loyalty_regalos_quedan(p_inv) > 0 then v_texto := public.loyalty_regalo_de(m.company_id); end if;
    insert into public.loyalty_amigos (invitado_id, company_id, invitador_id, huella, regalo, via)
    values (m.id, m.company_id, p_inv, v_huella, v_texto, p_via);

    if v_texto is not null and c ->> 'regalo_tipo' = 'sello' then
        perform public.loyalty_amigos_mover(m.id, 1);
        v_sello := true;
    elsif v_texto is not null then
        v := public.loyalty_current_version(m.program_id);
        select coalesce(nullif(split_part(btrim(coalesce(i.alias, '')), ' ', 1), ''), 'un cliente') into v_quien
          from public.loyalty_members i where i.id = p_inv;
        insert into public.loyalty_rewards (company_id, member_id, program_id, version_id, description, threshold, expires_at, origen)
        values (m.company_id, m.id, m.program_id, v.id, v_texto || ' · regalo de ' || v_quien, 1,
                now() + make_interval(days => (c ->> 'regalo_dias')::int), 'regalo');
        update public.loyalty_members set rewards_available = rewards_available + 1, updated_at = now() where id = m.id;
        perform public.loyalty_enqueue_wallet(m.id);
    end if;
    perform public.loyalty_audit(m.company_id, 'amigos.anotar', 'loyalty_members', m.id::text,
                                 jsonb_build_object('invitador', p_inv, 'regalo', v_texto, 'via', p_via),
                                 case when p_via = 'public' then 'public' end);
    return jsonb_build_object('status', 'anotado', 'regalo', v_sello, 'regalo_texto', v_texto);
end $$;

create or replace function public.loyalty_srv_amigo_anotar(p_card_token text, p_codigo text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
    m public.loyalty_members;
    v_inv uuid;
begin
    perform public.loyalty_srv_check();
    select * into m from public.loyalty_members
     where card_token_hash = public.loyalty_hash(p_card_token) and status = 'active' and parent_member_id is null
     for update;
    if not found then return jsonb_build_object('status', 'invalido'); end if;
    if not public.loyalty_amigos_vivo(m.company_id) then return jsonb_build_object('status', 'apagado'); end if;
    select k.member_id into v_inv
      from public.loyalty_amigo_codigos k join public.loyalty_members x on x.id = k.member_id and x.status = 'active'
     where k.company_id = m.company_id and k.codigo = upper(btrim(coalesce(p_codigo, '')));
    if v_inv is null then return jsonb_build_object('status', 'invalido'); end if;
    if v_inv = m.id then return jsonb_build_object('status', 'mismo'); end if;
    -- Solo una tarjeta recién sacada.
    if m.created_at < now() - interval '1 hour' then return jsonb_build_object('status', 'ya_cliente'); end if;
    return public.loyalty_amigo_registrar(m, v_inv, 'public');
end $$;

-- «¿Quién le recomendó?»: la tarjeta se acaba de crear en el local.
create or replace function public.loyalty_amigo_anotar_panel(p_company text, p_member uuid, p_invitador uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
    m public.loyalty_members;
    v_inv uuid;
begin
    perform public.loyalty_require(p_company, 'members.create');
    select * into m from public.loyalty_members
     where company_id = p_company and id = p_member and status = 'active' and parent_member_id is null for update;
    if not found then perform public.loyalty_err('not_found'); end if;
    select x.id into v_inv from public.loyalty_members x
     where x.company_id = p_company and x.id = public.loyalty_persona(p_company, p_invitador) and x.status = 'active';
    if v_inv is null then perform public.loyalty_err('not_found'); end if;
    if not public.loyalty_amigos_vivo(p_company) then return jsonb_build_object('status', 'apagado'); end if;
    if m.created_at < now() - interval '24 hours' then return jsonb_build_object('status', 'ya_cliente'); end if;
    return public.loyalty_amigo_registrar(m, v_inv, 'caja');
end $$;

-- Los avisos de 0028, y si además ganó el sello.
create or replace function public.loyalty_srv_amigo_avisos(p_company text, p_member uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
    v_persona uuid;
    v_cada int;
    r jsonb;
begin
    perform public.loyalty_srv_check();
    v_persona := public.loyalty_persona(p_company, p_member);
    if v_persona is null then return '[]'::jsonb; end if;
    v_cada := (public.loyalty_amigos_cfg(p_company) ->> 'cada')::int;
    -- RETURNING da el valor NUEVO (null): el aviso pendiente se lee antes, bloqueado.
    with o as (
        select a.invitado_id, a.aviso from public.loyalty_amigos a
         where a.invitado_id = v_persona and a.company_id = p_company and a.aviso is not null
         for update),
    x as (
        update public.loyalty_amigos a set aviso = null from o
         where a.invitado_id = o.invitado_id
        returning a.invitador_id, o.aviso, a.reward_id, a.sello)
    select coalesce(jsonb_agg(jsonb_build_object(
               'invitador_id', x.invitador_id,
               'aviso', x.aviso,
               'sello', x.sello,
               'invitado', (select coalesce(nullif(split_part(btrim(coalesce(i.alias, '')), ' ', 1), ''), 'Tu amigo')
                             from public.loyalty_members i where i.id = v_persona),
               'premio', case when x.aviso = 'premio' then (select w.description from public.loyalty_rewards w where w.id = x.reward_id) end,
               'premio_siguiente', public.loyalty_amigos_cfg(p_company) ->> 'premio',
               'faltan', greatest(v_cada - (select count(*) from public.loyalty_amigos b
                                             where b.invitador_id = x.invitador_id and b.estado = 'contado' and b.reward_id is null), 0))),
           '[]'::jsonb) into r
      from x;
    return r;
end $$;

-- ── El celular que ya tiene tarjeta ───────────────────────────────────────────
-- Desde la calle: la petición llega por la API (request.headers) sin usuario. Cubre el alta, la
-- tarjeta y lo que venga. El panel (con usuario) y el SQL Editor no pasan por aquí.
create or replace function public.loyalty_tg_celular_unico()
returns trigger language plpgsql security definer set search_path = public as $$
begin
    if new.kind <> 'phone' or (select auth.uid()) is not null
       or nullif(current_setting('request.headers', true), '') is null then
        return new;
    end if;
    if tg_op = 'UPDATE' and new.value is not distinct from old.value then return new; end if;
    perform pg_advisory_xact_lock(hashtextextended('loyalty:celular:' || new.company_id || ':' || new.value, 0));
    if exists (select 1 from public.loyalty_contacts c join public.loyalty_members x on x.id = c.member_id
                where c.company_id = new.company_id and c.kind = 'phone' and c.value = new.value
                  and c.member_id <> new.member_id and x.status <> 'deleted') then
        perform public.loyalty_err('phone_in_use');
    end if;
    return new;
end $$;
drop trigger if exists tr_loyalty_celular_unico on public.loyalty_contacts;
create trigger tr_loyalty_celular_unico before insert or update of value on public.loyalty_contacts
    for each row execute function public.loyalty_tg_celular_unico();

-- También la suspendida: si no, quien fue suspendido sacaba otra con su mismo número. Y ya no dice
-- si esa tarjeta está guardada con Google: no es asunto de quien escribe un número cualquiera.
create or replace function public.loyalty_srv_celular_en_uso(p_slug text, p_phone text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
    s public.loyalty_settings;
    v_tel text;
begin
    perform public.loyalty_srv_check();
    select * into s from public.loyalty_settings where slug = lower(p_slug);
    if not found then return jsonb_build_object('existe', false); end if;
    begin
        v_tel := public.loyalty_norm_phone(p_phone);
    exception when others then
        return jsonb_build_object('existe', false);
    end;
    return jsonb_build_object('existe', exists (
        select 1 from public.loyalty_contacts c join public.loyalty_members x on x.id = c.member_id
         where c.company_id = s.company_id and c.kind = 'phone' and c.value = v_tel
           and x.status <> 'deleted' and x.parent_member_id is null));
end $$;

-- Quién puede tocar el acceso a una tarjeta ajena.
create or replace function public.loyalty_require_acceso(p_company text)
returns void language plpgsql security definer set search_path = public as $$
begin
    perform public.loyalty_require(p_company, 'members.create');
    if coalesce((select s.page_style ->> 'caja_solo_qr' from public.loyalty_settings s where s.company_id = p_company), '') = 'true'
       and not public.loyalty_can(p_company, 'members.manage') then
        perform public.loyalty_err('solo_encargado');
    end if;
end $$;

-- «Pasar a su celular»: lo anterior deja de servir, TODO. Los sellos y premios se quedan.
create or replace function public.loyalty_member_rotate_card(p_company text, p_member uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
    v_token text := public.loyalty_b64url(public.loyalty_random_bytes(24));
    v_persona uuid;
    v_wallet text;
    v_subs jsonb;
begin
    perform public.loyalty_require_acceso(p_company);
    v_persona := public.loyalty_persona(p_company, p_member);
    update public.loyalty_members
       set card_token_hash = public.loyalty_hash(v_token),
           qr_token = 'vq' || public.loyalty_b64url(public.loyalty_random_bytes(18)), updated_at = now()
     where company_id = p_company and id = v_persona and status = 'active';
    if not found then perform public.loyalty_err('member_inactive'); end if;
    update public.loyalty_members
       set qr_token = 'vq' || public.loyalty_b64url(public.loyalty_random_bytes(18)) where parent_member_id = v_persona;
    delete from public.loyalty_member_google where member_id = v_persona;
    select jsonb_agg(jsonb_build_object('endpoint', s.endpoint, 'p256dh', s.p256dh, 'auth', s.auth)) into v_subs
      from public.loyalty_push_subscriptions s where s.member_id = v_persona and s.revoked_at is null;
    update public.loyalty_push_subscriptions set revoked_at = now() where member_id = v_persona and revoked_at is null;
    -- El pase viejo se queda sin dueño (el servidor lo apaga en Google). Si guarda la tarjeta otra
    -- vez, sale un pase nuevo.
    delete from public.loyalty_wallet_passes where member_id = v_persona returning object_id into v_wallet;
    perform public.loyalty_audit(p_company, 'member.rotate_card', 'loyalty_members', v_persona::text, null);
    return jsonb_build_object(
        'card_token', v_token,
        'phone', case when public.loyalty_can(p_company, 'contacts.read') then
            (select c.value from public.loyalty_contacts c where c.member_id = v_persona and c.kind = 'phone') end,
        -- Para el servidor: avisar al teléfono de antes y apagar su pase. No llega al navegador.
        'antes', jsonb_build_object('wallet', v_wallet, 'push', coalesce(v_subs, '[]'::jsonb)));
end $$;

-- «Ese número es de otra persona»: se quita de esta tarjeta y queda libre.
create or replace function public.loyalty_member_liberar_celular(p_company text, p_member uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
    v_persona uuid;
    k public.loyalty_contacts;
begin
    perform public.loyalty_require_acceso(p_company);
    v_persona := public.loyalty_persona(p_company, p_member);
    select * into k from public.loyalty_contacts where company_id = p_company and member_id = v_persona and kind = 'phone' for update;
    if not found then perform public.loyalty_err('contact_missing'); end if;
    -- Comprobado en persona: no lo quita cualquiera.
    if k.verified_at is not null and not public.loyalty_can(p_company, 'members.manage') then
        perform public.loyalty_err('solo_encargado');
    end if;
    delete from public.loyalty_contacts where id = k.id;
    -- El regalo lo gastó otro con su número: a su dueño no se le descuenta.
    update public.loyalty_amigos set huella = null where invitado_id = v_persona;
    perform public.loyalty_audit(p_company, 'member.liberar_celular', 'loyalty_members', v_persona::text,
                                 jsonb_build_object('termina', right(k.value, 3)));
end $$;

-- ── Permisos ──────────────────────────────────────────────────────────────────
revoke execute on function public.loyalty_amigo_huella(text, text) from public, anon, authenticated;
revoke execute on function public.loyalty_amigos_cfg(text) from public, anon, authenticated;
revoke execute on function public.loyalty_amigos_sello_posible(text) from public, anon, authenticated;
revoke execute on function public.loyalty_regalo_de(text) from public, anon, authenticated;
revoke execute on function public.loyalty_regalos_quedan(uuid) from public, anon, authenticated;
revoke execute on function public.loyalty_amigos_mover(uuid, int) from public, anon, authenticated;
revoke execute on function public.loyalty_amigos_ledger() from public, anon, authenticated;
revoke execute on function public.loyalty_amigo_registrar(public.loyalty_members, uuid, text) from public, anon, authenticated;
revoke execute on function public.loyalty_tg_celular_unico() from public, anon, authenticated;
revoke execute on function public.loyalty_require_acceso(text) from public, anon, authenticated;
revoke execute on function public.loyalty_amigo_anotar_panel(text, uuid, uuid) from public, anon;
grant execute on function public.loyalty_amigo_anotar_panel(text, uuid, uuid) to authenticated;
revoke execute on function public.loyalty_member_rotate_card(text, uuid) from public, anon;
grant execute on function public.loyalty_member_rotate_card(text, uuid) to authenticated;
revoke execute on function public.loyalty_member_liberar_celular(text, uuid) from public, anon;
grant execute on function public.loyalty_member_liberar_celular(text, uuid) to authenticated;

-- ── El administrador también borra tarjetas ───────────────────────────────────
-- 3-dic-2026, Alvaro: «empezar de cero… admin también sería». El administrador del panel entra como
-- encargado (0027). La matriz de la 0002, con members.delete para el encargado.
create or replace function public.loyalty_role_can(p_role text, p_perm text)
returns boolean
language sql immutable
as $$
    select case p_role
        when 'platform_admin' then true
        when 'owner' then true
        when 'manager' then p_perm = any (array[
            'program.read', 'program.edit', 'members.read', 'members.create', 'members.manage', 'members.delete',
            'contacts.read', 'ops.record', 'ops.redeem', 'ops.refund', 'devices.manage',
            'links.manage', 'campaigns.manage', 'metrics.read', 'wallet.manage'])
        when 'cashier' then p_perm = any (array[
            'program.read', 'members.read', 'members.create', 'ops.record', 'ops.redeem'])
        when 'analyst' then p_perm = any (array['program.read', 'metrics.read'])
        else false
    end;
$$;

commit;

notify pgrst, 'reload schema';

-- Comprobación: «sí» en las cuatro.
select case when to_regprocedure('public.loyalty_amigo_anotar_panel(text,uuid,uuid)') is not null then 'sí' else 'NO' end as regalos,
       case when to_regprocedure('public.loyalty_member_liberar_celular(text,uuid)') is not null then 'sí' else 'NO' end as liberar,
       case when exists (select 1 from pg_trigger where tgname = 'tr_loyalty_celular_unico') then 'sí' else 'NO' end as celular_unico,
       case when public.loyalty_role_can('manager', 'members.delete') then 'sí' else 'NO' end as admin_borra;
