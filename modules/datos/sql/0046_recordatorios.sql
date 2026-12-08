-- ═══════════════════════════════════════════════════════════════════════════════
-- 0046 · Recordatorios de mantenimiento por tratamiento (8-dic-2026, BC Group)
--
-- «A las 6 semanas de tus extensiones, te escribimos para el mantenimiento.»
--
--   · recordatorios_ajustes: UNO por negocio. Modo apagado / con un toque / automático,
--     el plazo general en días, el mensaje y el tope diario.
--   · recordatorios_servicio: el plazo propio de un servicio del catálogo, o «no recordar».
--     Sin fila = usa el general. Va en una tabla aparte porque `catalog` es del bot (espejo).
--   · recordatorios: lo que ya se mandó o se omitió. UNO por visita y servicio: así cada
--     cliente recibe un solo recordatorio por tratamiento, y vuelve a tocar tras su próxima visita.
--
-- Qué toca hoy (recordatorios_pendientes_de):
--   la ÚLTIMA visita atendida del cliente para ese servicio (cita completed, o confirmed ya
--   pasada), + el plazo, cae entre hace 30 días y hoy; el cliente NO tiene otra cita después
--   (ni pasada ni futura, salvo canceladas o «no vino»); y no se le mandó ni se omitió antes.
--   Lo vencido hace más de 30 días no sale: eso ya es una campaña de reactivación, y al
--   encender los recordatorios no debe salir de golpe toda la base.
--
-- Modos:
--   · toque:      el CRM lo lista («Recordatorios de hoy») y una persona toca «Enviar».
--   · automatico: el cron diario (9:00 de Lima) encola `send_message` a nombre de quien lo
--                 dejó en automático (el bot comprueba su rol), hasta el tope diario y solo
--                 entre las 9:00 y las 19:00 de Lima.
--
-- APLICAR: después de la 0041 del bot (rol_en, memberships) y de fideliza 0002
-- (loyalty_srv_check). Idempotente. Prueba: tests/pruebas_0046_pglite.mjs.
-- Deshacer: 0046_recordatorios_deshacer.sql.
-- ═══════════════════════════════════════════════════════════════════════════════

create table if not exists public.recordatorios_ajustes (
    company_id   text primary key,
    modo         text not null default 'apagado' check (modo in ('apagado', 'toque', 'automatico')),
    dias         integer not null default 45 check (dias between 1 and 730),
    mensaje      text not null default '' check (length(mensaje) <= 1000),
    tope_diario  integer not null default 30 check (tope_diario between 1 and 500),
    -- Quién lo dejó en automático: los envíos salen a su nombre.
    autor        uuid,
    updated_at   timestamptz not null default now(),
    updated_by   uuid
);

create table if not exists public.recordatorios_servicio (
    company_id   text not null,
    catalog_id   text not null,
    dias         integer check (dias is null or dias between 1 and 730),
    apagado      boolean not null default false,
    updated_at   timestamptz not null default now(),
    updated_by   uuid,
    primary key (company_id, catalog_id)
);

create table if not exists public.recordatorios (
    id              uuid primary key default gen_random_uuid(),
    company_id      text not null,
    lead_id         text not null,
    catalog_id      text not null,
    appointment_id  text not null,
    vence           date not null,
    estado          text not null check (estado in ('enviado', 'omitido')),
    modo            text not null check (modo in ('toque', 'automatico')),
    texto           text not null default '',
    hecho_por       uuid,
    comando_id      uuid,
    -- El día de Lima en que se mandó u omitió: con él cuenta el tope diario.
    dia             date not null default (now() at time zone 'America/Lima')::date,
    created_at      timestamptz not null default now(),
    unique (company_id, appointment_id, catalog_id)
);
create index if not exists idx_recordatorios_dia on public.recordatorios(company_id, dia desc);

alter table public.recordatorios_ajustes  enable row level security;
alter table public.recordatorios_servicio enable row level security;
alter table public.recordatorios          enable row level security;
-- Sin políticas ni grants: todo pasa por las funciones de aquí.
revoke all on public.recordatorios_ajustes, public.recordatorios_servicio, public.recordatorios from anon, authenticated;

-- ── El mensaje de serie ─────────────────────────────────────────────────────────
create or replace function public.recordatorio_mensaje_serie()
returns text language sql immutable as $$
    select 'Hola {nombre} 👋 Ya pasaron unas semanas desde tu visita a {negocio} para {servicio}. '
        || '¿Te reservamos tu próxima cita? Respóndenos y te damos un horario.'
$$;

create or replace function public.recordatorio_hoy()
returns date language sql stable as $$ select (now() at time zone 'America/Lima')::date $$;

create or replace function public.recordatorio_hora()
returns integer language sql stable as $$ select extract(hour from now() at time zone 'America/Lima')::integer $$;

-- ── Lo que toca hoy en un negocio (interna, sin grant) ─────────────────────────
create or replace function public.recordatorios_pendientes_de(p_company text, p_hoy date)
returns table (lead_id text, nombre text, telefono text, catalog_id text, servicio text,
               appointment_id text, visita date, vence date, texto text)
language sql stable security definer set search_path = public as $$
    with aj as (
        select a.dias, coalesce(nullif(btrim(a.mensaje), ''), public.recordatorio_mensaje_serie()) as plantilla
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
        -- El servicio de la cita, por sus líneas (appointment_services)…
        select c.id as appointment_id, c.lead_id, s.catalog_item_id as catalog_id, s.name as servicio, c.slot_start, c.dia
          from citas c
          join public.appointment_services s on s.appointment_id = c.id and s.company_id = p_company
         where coalesce(s.catalog_item_id, '') <> ''
        union all
        -- …o, si la cita no tiene líneas, por el nombre del servicio.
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
    con_plazo as (
        select u.*, coalesce(rs.dias, aj.dias) as dias, coalesce(rs.apagado, false) as apagado, aj.plantilla
          from ultima u
         cross join aj
          left join public.recordatorios_servicio rs on rs.company_id = p_company and rs.catalog_id = u.catalog_id
    )
    select p.lead_id,
           coalesce(nullif(btrim(l.name), ''), '') as nombre,
           l.phone as telefono,
           p.catalog_id,
           p.servicio,
           p.appointment_id,
           p.dia as visita,
           p.dia + p.dias as vence,
           replace(replace(replace(p.plantilla,
               '{nombre}', coalesce(split_part(nullif(btrim(l.name), ''), ' ', 1), '')),
               '{servicio}', lower(p.servicio)),
               '{negocio}', coalesce((select co.name from public.companies co where co.id = p_company), '')) as texto
      from con_plazo p
      join public.leads l on l.id = p.lead_id and l.company_id = p_company
     where not p.apagado
       and p.dia + p.dias <= p_hoy
       and p.dia + p.dias > p_hoy - 30
       and coalesce(btrim(l.phone), '') <> ''
       and not exists (select 1 from public.recordatorios r
                        where r.company_id = p_company and r.appointment_id = p.appointment_id and r.catalog_id = p.catalog_id)
       and not exists (select 1 from public.appointments b
                        where b.company_id = p_company and b.lead_id = p.lead_id and b.id <> p.appointment_id
                          and coalesce(b.status, '') not in ('cancelled', 'no_show')
                          and b.slot_start ~ '^\d{4}-\d{2}-\d{2}'
                          and b.slot_start > p.slot_start)
     order by p.dia + p.dias, p.lead_id, p.catalog_id
$$;
revoke execute on function public.recordatorios_pendientes_de(text, date) from public, anon, authenticated;

-- ── Ajustes del negocio ────────────────────────────────────────────────────────
create or replace function public.recordatorios_ajustes_leer(p_company text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
    v_rol text := public.rol_en(p_company);
    a     public.recordatorios_ajustes;
    v_pend integer := 0;
begin
    if v_rol is null then raise exception 'No tienes acceso a este negocio.'; end if;
    select * into a from public.recordatorios_ajustes where company_id = p_company;
    if v_rol in ('dueno', 'admin') and coalesce(a.modo, 'apagado') <> 'apagado' then
        select count(*) into v_pend from public.recordatorios_pendientes_de(p_company, public.recordatorio_hoy());
    end if;
    return jsonb_build_object(
        'modo',          coalesce(a.modo, 'apagado'),
        'dias',          coalesce(a.dias, 45),
        'mensaje',       coalesce(a.mensaje, ''),
        'mensaje_serie', public.recordatorio_mensaje_serie(),
        'tope_diario',   coalesce(a.tope_diario, 30),
        'puede',         v_rol in ('dueno', 'admin'),
        'pendientes',    v_pend,
        'enviados_7d',   (select count(*) from public.recordatorios r
                           where r.company_id = p_company and r.estado = 'enviado' and r.dia > public.recordatorio_hoy() - 7)
    );
end $$;

create or replace function public.recordatorios_ajustes_guardar(p_company text, p_modo text, p_dias integer,
                                                               p_mensaje text, p_tope integer)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
    v_msg text := btrim(coalesce(p_mensaje, ''));
begin
    if coalesce(public.rol_en(p_company), '') not in ('dueno', 'admin') then
        raise exception 'Solo el dueño o el administrador cambian los recordatorios.';
    end if;
    if p_modo not in ('apagado', 'toque', 'automatico') then raise exception 'Modo no válido.'; end if;
    if p_dias is null or p_dias < 1 or p_dias > 730 then raise exception 'El plazo va de 1 a 730 días.'; end if;
    if p_tope is null or p_tope < 1 or p_tope > 500 then raise exception 'El tope diario va de 1 a 500 mensajes.'; end if;
    if length(v_msg) > 1000 then raise exception 'El mensaje es muy largo (máximo 1.000 caracteres).'; end if;
    if v_msg = public.recordatorio_mensaje_serie() then v_msg := ''; end if;

    insert into public.recordatorios_ajustes (company_id, modo, dias, mensaje, tope_diario, autor, updated_at, updated_by)
    values (p_company, p_modo, p_dias, v_msg, p_tope,
            case when p_modo = 'automatico' then auth.uid() end, now(), auth.uid())
    on conflict (company_id) do update set
        modo        = excluded.modo,
        dias        = excluded.dias,
        mensaje     = excluded.mensaje,
        tope_diario = excluded.tope_diario,
        -- Quien lo pone en automático firma los envíos; si solo cambia el texto, sigue el de antes.
        autor       = case when excluded.modo <> 'automatico' then null
                           when public.recordatorios_ajustes.modo = 'automatico' and public.recordatorios_ajustes.autor is not null
                                then public.recordatorios_ajustes.autor
                           else auth.uid() end,
        updated_at  = now(),
        updated_by  = auth.uid();
    return public.recordatorios_ajustes_leer(p_company);
end $$;

-- ── El plazo de un servicio del catálogo ───────────────────────────────────────
create or replace function public.recordatorio_servicio_leer(p_company text, p_catalog text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
    v_rol text := public.rol_en(p_company);
    rs    public.recordatorios_servicio;
begin
    if v_rol is null then raise exception 'No tienes acceso a este negocio.'; end if;
    select * into rs from public.recordatorios_servicio where company_id = p_company and catalog_id = p_catalog;
    return jsonb_build_object(
        'dias',         rs.dias,
        'apagado',      coalesce(rs.apagado, false),
        'general_dias', coalesce((select dias from public.recordatorios_ajustes where company_id = p_company), 45),
        'modo',         coalesce((select modo from public.recordatorios_ajustes where company_id = p_company), 'apagado'),
        'puede',        v_rol in ('dueno', 'admin')
    );
end $$;

-- p_dias null y p_apagado false = «usa el general».
create or replace function public.recordatorio_servicio_guardar(p_company text, p_catalog text, p_dias integer, p_apagado boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
    if coalesce(public.rol_en(p_company), '') not in ('dueno', 'admin') then
        raise exception 'Solo el dueño o el administrador cambian los recordatorios.';
    end if;
    if not exists (select 1 from public.catalog where company_id = p_company and id = p_catalog) then
        raise exception 'Ese servicio no existe en el catálogo.';
    end if;
    if p_dias is not null and (p_dias < 1 or p_dias > 730) then raise exception 'El plazo va de 1 a 730 días.'; end if;

    if p_dias is null and not coalesce(p_apagado, false) then
        delete from public.recordatorios_servicio where company_id = p_company and catalog_id = p_catalog;
    else
        insert into public.recordatorios_servicio (company_id, catalog_id, dias, apagado, updated_at, updated_by)
        values (p_company, p_catalog, case when coalesce(p_apagado, false) then null else p_dias end,
                coalesce(p_apagado, false), now(), auth.uid())
        on conflict (company_id, catalog_id) do update set
            dias = excluded.dias, apagado = excluded.apagado, updated_at = now(), updated_by = auth.uid();
    end if;
    return public.recordatorio_servicio_leer(p_company, p_catalog);
end $$;

-- ── Con un toque: la lista de hoy y marcar enviado u omitido ───────────────────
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
                   'visita', p.visita, 'vence', p.vence, 'texto', p.texto))
          from (select * from public.recordatorios_pendientes_de(p_company, public.recordatorio_hoy()) limit 200) p
    ), '[]'::jsonb);
end $$;

create or replace function public.recordatorio_marcar(p_company text, p_appointment text, p_catalog text,
                                                     p_estado text, p_texto text default '')
returns void language plpgsql security definer set search_path = public as $$
declare
    v_lead  text;
    v_dia   date;
begin
    if coalesce(public.rol_en(p_company), '') not in ('dueno', 'admin') then
        raise exception 'Solo el dueño o el administrador marcan los recordatorios.';
    end if;
    if p_estado not in ('enviado', 'omitido') then raise exception 'Estado no válido.'; end if;
    select c.lead_id, left(c.slot_start, 10)::date into v_lead, v_dia
      from public.appointments c
     where c.company_id = p_company and c.id = p_appointment and c.slot_start ~ '^\d{4}-\d{2}-\d{2}';
    if v_lead is null then raise exception 'Esa cita no es de este negocio.'; end if;

    insert into public.recordatorios (company_id, lead_id, catalog_id, appointment_id, vence, estado, modo, texto, hecho_por, dia)
    values (p_company, v_lead, p_catalog, p_appointment, public.recordatorio_hoy(), p_estado, 'toque',
            left(coalesce(p_texto, ''), 2000), auth.uid(), public.recordatorio_hoy())
    on conflict (company_id, appointment_id, catalog_id) do nothing;
end $$;

-- ── Automático: lo llama el cron con la clave del servidor ─────────────────────
create or replace function public.recordatorios_srv_encolar()
returns jsonb language plpgsql security definer set search_path = public as $$
declare
    a        record;
    p        record;
    v_hora   integer := public.recordatorio_hora();
    v_hoy    date := public.recordatorio_hoy();
    v_id     uuid;
    v_cmd    uuid;
    v_hechos integer;
    v_total  integer := 0;
    v_negocios integer := 0;
begin
    perform public.loyalty_srv_check();
    if v_hora < 9 or v_hora >= 19 then
        return jsonb_build_object('omitido', 'fuera de horario (9:00 a 19:00 de Lima)');
    end if;

    for a in
        select r.* from public.recordatorios_ajustes r
         where r.modo = 'automatico' and r.autor is not null
           -- Quien firma sigue siendo dueño o administrador de ese negocio.
           and exists (select 1 from public.memberships m
                        where m.company_id = r.company_id and m.auth_user_id = r.autor::text and m.role in ('owner', 'admin'))
    loop
        v_negocios := v_negocios + 1;
        -- El tope cuenta también lo que ya salió hoy (si el cron corre dos veces).
        select count(*) into v_hechos from public.recordatorios
         where company_id = a.company_id and modo = 'automatico' and dia = v_hoy;

        for p in select * from public.recordatorios_pendientes_de(a.company_id, v_hoy)
                 limit greatest(a.tope_diario - v_hechos, 0)
        loop
            insert into public.recordatorios (company_id, lead_id, catalog_id, appointment_id, vence, estado, modo, texto, hecho_por, dia)
            values (a.company_id, p.lead_id, p.catalog_id, p.appointment_id, p.vence, 'enviado', 'automatico', p.texto, a.autor, v_hoy)
            on conflict (company_id, appointment_id, catalog_id) do nothing
            returning id into v_id;
            continue when v_id is null;

            insert into public.commands (company_id, type, payload, created_by)
            values (a.company_id, 'send_message',
                    jsonb_build_object('lead_id', p.lead_id, 'text', p.texto, 'client_msg_id', 'recordatorio-' || v_id::text),
                    a.autor)
            returning id into v_cmd;
            update public.recordatorios set comando_id = v_cmd where id = v_id;
            v_total := v_total + 1;
            v_id := null;
        end loop;
    end loop;
    return jsonb_build_object('negocios', v_negocios, 'encolados', v_total);
end $$;

revoke execute on function public.recordatorios_srv_encolar() from public, authenticated;
grant  execute on function public.recordatorios_srv_encolar() to anon;

revoke execute on function public.recordatorios_ajustes_leer(text)                             from public, anon;
revoke execute on function public.recordatorios_ajustes_guardar(text, text, integer, text, integer) from public, anon;
revoke execute on function public.recordatorio_servicio_leer(text, text)                       from public, anon;
revoke execute on function public.recordatorio_servicio_guardar(text, text, integer, boolean)  from public, anon;
revoke execute on function public.recordatorios_de_hoy(text)                                   from public, anon;
revoke execute on function public.recordatorio_marcar(text, text, text, text, text)            from public, anon;
grant execute on function public.recordatorios_ajustes_leer(text)                              to authenticated;
grant execute on function public.recordatorios_ajustes_guardar(text, text, integer, text, integer) to authenticated;
grant execute on function public.recordatorio_servicio_leer(text, text)                        to authenticated;
grant execute on function public.recordatorio_servicio_guardar(text, text, integer, boolean)   to authenticated;
grant execute on function public.recordatorios_de_hoy(text)                                    to authenticated;
grant execute on function public.recordatorio_marcar(text, text, text, text, text)             to authenticated;
