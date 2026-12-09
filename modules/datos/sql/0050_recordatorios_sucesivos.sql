-- ═══════════════════════════════════════════════════════════════════════════════
-- 0050 · Recordatorios sucesivos (8-dic-2026, BC Group)
--
-- Prometido en la adenda: si la clienta no reserva con el primer recordatorio, le llega otro,
-- hasta 3 de serie (configurable: 1, 2, 3 o «hasta que reserve»).
--
--   · recordatorios_ajustes.repetir     cuántos en total por visita: 1, 2, 3, o 0 = hasta que reserve
--                                       (con un techo de seguridad de 6, recordatorio_max_sin_tope()).
--   · recordatorios_ajustes.cada_dias   días entre uno y el siguiente (de serie 7).
--   · recordatorios_ajustes.mensaje_otra el texto del 2.º en adelante ('' = el de serie, que no
--                                       repite el primero palabra por palabra).
--   · recordatorios.intento             1, 2, 3…; la fila única pasa a ser (visita, servicio, intento).
--
-- Cuándo sale el siguiente (recordatorios_pendientes_de):
--   el anterior se ENVIÓ hace `cada_dias` o más (y no más de 30 días tarde, como el primero); no
--   llegó al tope; la cadena no tiene un «omitido» (Omitir en el CRM = no insistir más con esa
--   visita); y el cliente sigue sin otra cita después de la visita (si reserva, se corta solo).
--   El plazo propio del servicio y «no recordar» del catálogo valen igual.
--
-- Con un toque: recordatorio_marcar y recordatorio_enviar toman el intento que toca HOY; si ya no
-- toca (doble toque), no hacen nada. Automático: un intento por visita y servicio en cada corrida.
--
-- APLICAR: después de la 0049. Idempotente. Prueba: tests/pruebas_0046_pglite.mjs (cubre 0046–0050).
-- Deshacer: 0050_recordatorios_sucesivos_deshacer.sql y luego volver a correr la 0049.
-- ═══════════════════════════════════════════════════════════════════════════════

alter table public.recordatorios_ajustes add column if not exists repetir      integer not null default 3;
alter table public.recordatorios_ajustes add column if not exists cada_dias    integer not null default 7;
alter table public.recordatorios_ajustes add column if not exists mensaje_otra text    not null default '';
do $$ begin
    alter table public.recordatorios_ajustes add constraint recordatorios_repetir_chk check (repetir between 0 and 3);
exception when duplicate_object then null; end $$;
do $$ begin
    alter table public.recordatorios_ajustes add constraint recordatorios_cada_dias_chk check (cada_dias between 1 and 60);
exception when duplicate_object then null; end $$;
do $$ begin
    alter table public.recordatorios_ajustes add constraint recordatorios_mensaje_otra_chk check (length(mensaje_otra) <= 1000);
exception when duplicate_object then null; end $$;

alter table public.recordatorios add column if not exists intento integer not null default 1;
-- La fila única: una por visita, servicio e intento.
alter table public.recordatorios drop constraint if exists recordatorios_company_id_appointment_id_catalog_id_key;
create unique index if not exists recordatorios_visita_intento_uq
    on public.recordatorios(company_id, appointment_id, catalog_id, intento);

-- «Hasta que reserve» no es infinito: 6 en total (con cada 7 días, mes y medio insistiendo).
create or replace function public.recordatorio_max_sin_tope()
returns integer language sql immutable as $$ select 6 $$;

create or replace function public.recordatorio_mensaje_otra_serie()
returns text language sql immutable as $$
    select 'Hola {nombre} 👋 Seguimos guardándote un espacio en {negocio} para tu {servicio}. '
        || '¿Te reservamos la cita?'
$$;

-- ── Lo que toca hoy: ahora con el intento ──────────────────────────────────────
drop function if exists public.recordatorios_pendientes_de(text, date);
create function public.recordatorios_pendientes_de(p_company text, p_hoy date)
returns table (lead_id text, nombre text, telefono text, catalog_id text, servicio text,
               appointment_id text, visita date, vence date, texto text, intento integer)
language sql stable security definer set search_path = public as $$
    with aj as (
        select a.dias,
               coalesce(nullif(btrim(a.mensaje), ''), public.recordatorio_mensaje_serie()) as plantilla,
               coalesce(nullif(btrim(a.mensaje_otra), ''), public.recordatorio_mensaje_otra_serie()) as plantilla_otra,
               case when a.repetir = 0 then public.recordatorio_max_sin_tope() else a.repetir end as tope,
               a.cada_dias
          from public.recordatorios_ajustes a
         where a.company_id = p_company and a.modo <> 'apagado'
    ),
    citas as (
        select c.id, c.lead_id, c.service, c.slot_start, left(c.slot_start, 10)::date as dia
          from public.appointments c
         where c.company_id = p_company
           and c.status in ('completed', 'confirmed')
           and c.slot_start ~ '^\d{4}-\d{2}-\d{2}'
           and left(c.slot_start, 10)::date < p_hoy
    ),
    visitas as (
        select c.id as appointment_id, c.lead_id, s.catalog_item_id as catalog_id, s.name as servicio, c.slot_start, c.dia
          from citas c
          join public.appointment_services s on s.appointment_id = c.id and s.company_id = p_company
         where coalesce(s.catalog_item_id, '') <> ''
        union all
        select c.id, c.lead_id, k.id, k.name, c.slot_start, c.dia
          from citas c
          join public.catalog k on k.company_id = p_company and lower(btrim(k.name)) = lower(btrim(c.service))
         where coalesce(btrim(c.service), '') <> ''
           and not exists (select 1 from public.appointment_services s where s.appointment_id = c.id and s.company_id = p_company)
    ),
    ultima as (
        select distinct on (v.lead_id, v.catalog_id) v.*
          from visitas v
         order by v.lead_id, v.catalog_id, v.slot_start desc
    ),
    hechos as (
        select r.appointment_id, r.catalog_id, max(r.intento) as n, max(r.dia) as ultimo,
               bool_or(r.estado = 'omitido') as omitido
          from public.recordatorios r
         where r.company_id = p_company
         group by r.appointment_id, r.catalog_id
    ),
    con_plazo as (
        select u.*, aj.plantilla, aj.plantilla_otra, aj.tope,
               coalesce(rs.apagado, false) as apagado,
               coalesce(h.n, 0) + 1 as sig,
               case when h.n is null then u.dia + coalesce(rs.dias, aj.dias)
                    else h.ultimo + aj.cada_dias end as vence,
               coalesce(h.omitido, false) as omitido
          from ultima u
         cross join aj
          left join public.recordatorios_servicio rs on rs.company_id = p_company and rs.catalog_id = u.catalog_id
          left join hechos h on h.appointment_id = u.appointment_id and h.catalog_id = u.catalog_id
    )
    select p.lead_id,
           coalesce(nullif(btrim(l.name), ''), '') as nombre,
           l.phone as telefono,
           p.catalog_id,
           p.servicio,
           p.appointment_id,
           p.dia as visita,
           p.vence,
           replace(replace(replace(case when p.sig = 1 then p.plantilla else p.plantilla_otra end,
               '{nombre}', coalesce(split_part(nullif(btrim(l.name), ''), ' ', 1), '')),
               '{servicio}', lower(p.servicio)),
               '{negocio}', coalesce((select co.name from public.companies co where co.id = p_company), '')) as texto,
           p.sig as intento
      from con_plazo p
      join public.leads l on l.id = p.lead_id and l.company_id = p_company
     where not p.apagado
       and not p.omitido
       and p.sig <= p.tope
       and p.vence <= p_hoy
       and p.vence > p_hoy - 30
       and coalesce(btrim(l.phone), '') <> ''
       and not exists (select 1 from public.appointments b
                        where b.company_id = p_company and b.lead_id = p.lead_id and b.id <> p.appointment_id
                          and coalesce(b.status, '') not in ('cancelled', 'no_show')
                          and b.slot_start ~ '^\d{4}-\d{2}-\d{2}'
                          and b.slot_start > p.slot_start)
     order by p.vence, p.lead_id, p.catalog_id
$$;
revoke execute on function public.recordatorios_pendientes_de(text, date) from public, anon, authenticated;

-- ── Ajustes: leer (lo de la 0049 + lo sucesivo) y guardar lo sucesivo ─────────────
create or replace function public.recordatorios_ajustes_leer(p_company text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
    v_rol text := public.rol_en(p_company);
    a     public.recordatorios_ajustes;
    v_pend integer := 0;
    v_sem  jsonb;
begin
    if v_rol is null then raise exception 'No tienes acceso a este negocio.'; end if;
    select * into a from public.recordatorios_ajustes where company_id = p_company;
    if v_rol in ('dueno', 'admin') and coalesce(a.modo, 'apagado') <> 'apagado' then
        select count(*) into v_pend from public.recordatorios_pendientes_de(p_company, public.recordatorio_hoy());
    end if;
    v_sem := public.recordatorio_horario_semana(p_company);
    return jsonb_build_object(
        'modo',          coalesce(a.modo, 'apagado'),
        'dias',          coalesce(a.dias, 45),
        'mensaje',       coalesce(a.mensaje, ''),
        'mensaje_serie', public.recordatorio_mensaje_serie(),
        'tope_diario',   coalesce(a.tope_diario, 30),
        'hora',          a.hora,
        'abre',          v_sem->'abre',
        'cierra',        v_sem->'cierra',
        'canales',       jsonb_build_object('tarjeta',  coalesce(a.canal_tarjeta, true),
                                            'correo',   coalesce(a.canal_correo, true),
                                            'whatsapp', coalesce(a.canal_whatsapp, true)),
        'repetir',       coalesce(a.repetir, 3),
        'cada_dias',     coalesce(a.cada_dias, 7),
        'mensaje_otra',  coalesce(a.mensaje_otra, ''),
        'mensaje_otra_serie', public.recordatorio_mensaje_otra_serie(),
        'max_sin_tope',  public.recordatorio_max_sin_tope(),
        'con_reserva',   public.recordatorio_url_reserva(p_company) is not null,
        'puede',         v_rol in ('dueno', 'admin'),
        'pendientes',    v_pend,
        'enviados_hoy',  (select count(*) from public.recordatorios r
                           where r.company_id = p_company and r.estado = 'enviado' and r.dia = public.recordatorio_hoy()),
        'enviados_7d',   (select count(*) from public.recordatorios r
                           where r.company_id = p_company and r.estado = 'enviado' and r.dia > public.recordatorio_hoy() - 7),
        'por_canal_7d',  coalesce((select jsonb_object_agg(k, n) from (
                              select coalesce(r.canal, 'whatsapp') as k, count(*) as n from public.recordatorios r
                               where r.company_id = p_company and r.estado = 'enviado' and r.dia > public.recordatorio_hoy() - 7
                               group by 1) x), '{}'::jsonb)
    );
end $$;

create or replace function public.recordatorios_sucesivos_guardar(p_company text, p_repetir integer, p_cada_dias integer, p_mensaje text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
    v_msg text := btrim(coalesce(p_mensaje, ''));
begin
    if coalesce(public.rol_en(p_company), '') not in ('dueno', 'admin') then
        raise exception 'Solo el dueño o el administrador cambian los recordatorios.';
    end if;
    if p_repetir is null or p_repetir < 0 or p_repetir > 3 then raise exception 'Elige 1, 2, 3 o «hasta que reserve».'; end if;
    if p_cada_dias is null or p_cada_dias < 1 or p_cada_dias > 60 then raise exception 'Entre uno y otro van de 1 a 60 días.'; end if;
    if length(v_msg) > 1000 then raise exception 'El mensaje es muy largo (máximo 1.000 caracteres).'; end if;
    if v_msg = public.recordatorio_mensaje_otra_serie() then v_msg := ''; end if;

    insert into public.recordatorios_ajustes (company_id, repetir, cada_dias, mensaje_otra, updated_at, updated_by)
    values (p_company, p_repetir, p_cada_dias, v_msg, now(), auth.uid())
    on conflict (company_id) do update set
        repetir = excluded.repetir, cada_dias = excluded.cada_dias, mensaje_otra = excluded.mensaje_otra,
        updated_at = now(), updated_by = auth.uid();
    return public.recordatorios_ajustes_leer(p_company);
end $$;

-- ── Con un toque: la lista dice el intento ─────────────────────────────────────
create or replace function public.recordatorios_de_hoy(p_company text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
    if coalesce(public.rol_en(p_company), '') not in ('dueno', 'admin') then
        raise exception 'Solo el dueño o el administrador ven los recordatorios.';
    end if;
    return coalesce((
        select jsonb_agg(jsonb_build_object(
                   'lead_id', p.lead_id, 'nombre', p.nombre, 'telefono', p.telefono,
                   'catalog_id', p.catalog_id, 'servicio', p.servicio, 'appointment_id', p.appointment_id,
                   'visita', p.visita, 'vence', p.vence, 'texto', p.texto, 'intento', p.intento,
                   'canal', public.recordatorio_canal(p_company, p.lead_id)->>'canal'))
          from (select * from public.recordatorios_pendientes_de(p_company, public.recordatorio_hoy()) limit 200) p
    ), '[]'::jsonb);
end $$;

-- El intento que le toca hoy a esa visita y servicio, o null si hoy no toca (ya se mandó).
create or replace function public.recordatorio_intento_de_hoy(p_company text, p_appointment text, p_catalog text)
returns integer language sql stable security definer set search_path = public as $$
    select p.intento from public.recordatorios_pendientes_de(p_company, public.recordatorio_hoy()) p
     where p.appointment_id = p_appointment and p.catalog_id = p_catalog
     limit 1
$$;
revoke execute on function public.recordatorio_intento_de_hoy(text, text, text) from public, anon, authenticated;

create or replace function public.recordatorio_enviar(p_company text, p_appointment text, p_catalog text, p_texto text)
returns text language plpgsql security definer set search_path = public as $$
declare
    v_lead    text;
    v_canal   jsonb;
    v_id      uuid;
    v_intento integer;
    v_texto   text := left(btrim(coalesce(p_texto, '')), 1000);
begin
    if coalesce(public.rol_en(p_company), '') not in ('dueno', 'admin') then
        raise exception 'Solo el dueño o el administrador envían los recordatorios.';
    end if;
    if v_texto = '' then raise exception 'Escribe el mensaje.'; end if;
    select c.lead_id into v_lead from public.appointments c where c.company_id = p_company and c.id = p_appointment;
    if v_lead is null then raise exception 'Esa cita no es de este negocio.'; end if;
    v_canal := public.recordatorio_canal(p_company, v_lead);
    if v_canal is null then raise exception 'Este cliente no tiene ningún canal prendido para recibirlo.'; end if;
    if v_canal->>'canal' = 'whatsapp' then return 'whatsapp'; end if;

    v_intento := public.recordatorio_intento_de_hoy(p_company, p_appointment, p_catalog);
    if v_intento is null then return v_canal->>'canal'; end if;   -- ya salió hoy: no se repite

    insert into public.recordatorios (company_id, lead_id, catalog_id, appointment_id, vence, estado, modo, texto, hecho_por, dia, canal, intento)
    values (p_company, v_lead, p_catalog, p_appointment, public.recordatorio_hoy(), 'enviado', 'toque', v_texto, auth.uid(),
            public.recordatorio_hoy(), v_canal->>'canal', v_intento)
    on conflict (company_id, appointment_id, catalog_id, intento) do nothing
    returning id into v_id;
    if v_id is null then return v_canal->>'canal'; end if;
    perform public.recordatorio_encolar_envio(p_company, v_id, v_canal, v_texto);
    perform public.recordatorio_tapar_volver(p_company, (v_canal->>'member_id')::uuid);
    return v_canal->>'canal';
end $$;

create or replace function public.recordatorio_marcar(p_company text, p_appointment text, p_catalog text,
                                                     p_estado text, p_texto text default '')
returns void language plpgsql security definer set search_path = public as $$
declare
    v_lead    text;
    v_id      uuid;
    v_intento integer;
begin
    if coalesce(public.rol_en(p_company), '') not in ('dueno', 'admin') then
        raise exception 'Solo el dueño o el administrador marcan los recordatorios.';
    end if;
    if p_estado not in ('enviado', 'omitido') then raise exception 'Estado no válido.'; end if;
    select c.lead_id into v_lead
      from public.appointments c
     where c.company_id = p_company and c.id = p_appointment and c.slot_start ~ '^\d{4}-\d{2}-\d{2}';
    if v_lead is null then raise exception 'Esa cita no es de este negocio.'; end if;

    v_intento := public.recordatorio_intento_de_hoy(p_company, p_appointment, p_catalog);
    if v_intento is null then return; end if;   -- hoy ya no toca (doble toque)

    insert into public.recordatorios (company_id, lead_id, catalog_id, appointment_id, vence, estado, modo, texto, hecho_por, dia, canal, intento)
    values (p_company, v_lead, p_catalog, p_appointment, public.recordatorio_hoy(), p_estado, 'toque',
            left(coalesce(p_texto, ''), 2000), auth.uid(), public.recordatorio_hoy(),
            case when p_estado = 'enviado' then 'whatsapp' end, v_intento)
    on conflict (company_id, appointment_id, catalog_id, intento) do nothing
    returning id into v_id;
    if v_id is not null and p_estado = 'enviado' then
        perform public.recordatorio_tapar_volver(p_company, public.recordatorio_tarjeta_de(p_company, v_lead));
    end if;
end $$;

-- ── Automático: igual que la 0049, guardando el intento ─────────────────────────
create or replace function public.recordatorios_encolar(p_hoy date, p_hora integer)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
    a        record;
    p        record;
    t        jsonb;
    v_canal  jsonb;
    v_id     uuid;
    v_cmd    uuid;
    v_wa     integer;
    v_total  integer := 0;
    v_negocios integer := 0;
    v_por    jsonb := '{}'::jsonb;
begin
    for a in
        select r.* from public.recordatorios_ajustes r
         where r.modo = 'automatico' and r.autor is not null
           and exists (select 1 from public.memberships m
                        where m.company_id = r.company_id and m.auth_user_id = r.autor::text and m.role in ('owner', 'admin'))
    loop
        if a.hora is not null then
            continue when a.hora > p_hora;
        else
            t := public.recordatorio_tramo(a.company_id, p_hoy);
            if t is null then
                continue when p_hora < 9;
            else
                continue when t ? 'cerrado';
                continue when p_hora * 60 < (t->>'abre')::integer
                           or p_hora * 60 >= (t->>'cierra')::integer;
            end if;
        end if;

        v_negocios := v_negocios + 1;
        select count(*) into v_wa from public.recordatorios
         where company_id = a.company_id and modo = 'automatico' and dia = p_hoy and coalesce(canal, 'whatsapp') = 'whatsapp';

        for p in select * from public.recordatorios_pendientes_de(a.company_id, p_hoy) limit 500
        loop
            v_canal := public.recordatorio_canal(a.company_id, p.lead_id);
            continue when v_canal is null;
            continue when v_canal->>'canal' = 'whatsapp' and v_wa >= a.tope_diario;

            v_id := null;
            insert into public.recordatorios (company_id, lead_id, catalog_id, appointment_id, vence, estado, modo, texto, hecho_por, dia, canal, intento)
            values (a.company_id, p.lead_id, p.catalog_id, p.appointment_id, p.vence, 'enviado', 'automatico', p.texto, a.autor, p_hoy,
                    v_canal->>'canal', p.intento)
            on conflict (company_id, appointment_id, catalog_id, intento) do nothing
            returning id into v_id;
            continue when v_id is null;

            if v_canal->>'canal' = 'whatsapp' then
                insert into public.commands (company_id, type, payload, created_by)
                values (a.company_id, 'send_message',
                        jsonb_build_object('lead_id', p.lead_id, 'text', p.texto, 'client_msg_id', 'recordatorio-' || v_id::text),
                        a.autor)
                returning id into v_cmd;
                update public.recordatorios set comando_id = v_cmd where id = v_id;
                v_wa := v_wa + 1;
            else
                perform public.recordatorio_encolar_envio(a.company_id, v_id, v_canal, p.texto);
            end if;
            perform public.recordatorio_tapar_volver(a.company_id, (v_canal->>'member_id')::uuid);
            v_por := jsonb_set(v_por, array[v_canal->>'canal'], to_jsonb(coalesce((v_por->>(v_canal->>'canal'))::integer, 0) + 1));
            v_total := v_total + 1;
        end loop;
    end loop;
    return jsonb_build_object('negocios', v_negocios, 'encolados', v_total, 'por_canal', v_por);
end $$;
revoke execute on function public.recordatorios_encolar(date, integer) from public, anon, authenticated;

revoke execute on function public.recordatorios_sucesivos_guardar(text, integer, integer, text) from public, anon;
grant  execute on function public.recordatorios_sucesivos_guardar(text, integer, integer, text) to authenticated;

notify pgrst, 'reload schema';
