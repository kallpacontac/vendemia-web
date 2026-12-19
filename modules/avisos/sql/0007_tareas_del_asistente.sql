-- ═══════════════════════════════════════════════════════════════════════════════
-- VENDEMIA AVISOS · 0007 · Los pendientes del asistente: post-its con aviso (19-dic-2026)
--
-- Pedido de Alvaro: «recuérdame esto», «genérame una tarjeta para tal fecha con
-- esta descripción», que avise UNA HORA ANTES por defecto y que al empezar el día
-- diga «tienes estos pendientes». Para él (agencia) y para Fundexa.
--
--   · asistente_tareas: un post-it. De UNA persona en UN negocio: cada uno ve solo
--     los suyos (RLS). Título, detalle (para qué, qué necesito, siguiente paso),
--     color, cuándo, minutos de aviso (60 por defecto; null = sin aviso), invitados
--     y el id del evento de Google si se creó.
--   · Tipo de aviso 'tarea': el trigger de la tabla lo deja programado en
--     panel_push_events (not_before = cuando − aviso). Si la tarea cambia de hora,
--     se marca hecha o se borra, el aviso pendiente se cancela y se programa otro.
--     El reloj de cada minuto (avisos_disparar, 0001/0032) ya lo despacha.
--   · Tipo de aviso 'dia': el resumen de las 8:00 de Lima, uno por persona y
--     negocio, solo si tiene algo (citas de hoy, pendientes de hoy o vencidos).
--     Lo genera asistente_generar_dia() desde pg_cron.
--   · Los dos van SOLO a quien es (datos.para), saltan el horario de silencio (los
--     pidió la persona) y no entran en el resumen de «Mientras descansabas».
--
-- APLICAR después de la 0004 de este módulo y de tu-pagina/0015 (la última versión
-- de panel_push_srv_pendientes, que aquí se reescribe con dos cambios marcados
-- «0007»). Deshacer: 0007_tareas_del_asistente_deshacer.sql.
-- ═══════════════════════════════════════════════════════════════════════════════

begin;

do $$
begin
    if not exists (select 1 from pg_constraint where conname = 'panel_push_events_tipo_chk') then
        raise exception 'Falta la 0003/0004 de avisos: aplícalas antes.';
    end if;
    if to_regprocedure('public.avisos_para_equipo(uuid, text, text, jsonb)') is null then
        raise exception 'Falta la 0004 de avisos (avisos_para_equipo): aplícala antes.';
    end if;
end $$;

-- ── 1 · Los tipos ─────────────────────────────────────────────────────────────
alter table public.panel_push_events drop constraint panel_push_events_tipo_chk;
alter table public.panel_push_events add constraint panel_push_events_tipo_chk
    check (tipo in ('pago', 'reserva', 'whatsapp', 'plan', 'persona', 'stock', 'por_aprobar',
                    'mi_agenda', 'recordatorio', 'tarea', 'dia'));

-- ── 2 · Los post-its ──────────────────────────────────────────────────────────
create table if not exists public.asistente_tareas (
    id            uuid primary key default gen_random_uuid(),
    company_id    text not null references public.companies(id) on delete cascade,
    auth_user_id  uuid not null default auth.uid(),
    titulo        text not null check (char_length(btrim(titulo)) between 1 and 120),
    detalle       text not null default '' check (char_length(detalle) <= 1500),
    color         text not null default 'amarillo' check (color in ('amarillo', 'rojo', 'azul', 'verde', 'morado', 'gris')),
    cuando        timestamptz,
    -- Minutos antes de `cuando` para el aviso. null = sin aviso. 0 = a la hora.
    aviso_min     integer default 60 check (aviso_min is null or aviso_min between 0 and 10080),
    lead_id       text,
    invitados     text[] not null default '{}' check (cardinality(invitados) <= 20),
    google_evento text check (google_evento is null or char_length(google_evento) <= 300),
    hecho_at      timestamptz,
    created_at    timestamptz not null default now(),
    updated_at    timestamptz not null default now()
);
create index if not exists ix_asistente_tareas_vivas on public.asistente_tareas (company_id, auth_user_id, cuando) where hecho_at is null;

alter table public.asistente_tareas enable row level security;
grant select, insert, update, delete on public.asistente_tareas to authenticated;

drop policy if exists p_asistente_tareas_own on public.asistente_tareas;
create policy p_asistente_tareas_own on public.asistente_tareas
    for all to authenticated
    using (auth_user_id = auth.uid() and public.is_member(company_id))
    with check (auth_user_id = auth.uid() and public.is_member(company_id));

-- ── 3 · El aviso de cada post-it ──────────────────────────────────────────────
-- ref = '<tarea>:<epoch de cuando>:<aviso>': si cambian la hora o el aviso es otra
-- ref, y la vieja se cancela. Volver a guardar lo mismo re-arma la que había.
create or replace function public.asistente_tg_tarea() returns trigger
language plpgsql security definer set search_path = public as $$
declare
    t public.asistente_tareas;
    v_aviso timestamptz;
begin
    t := case when tg_op = 'DELETE' then old else new end;

    update public.panel_push_events set estado = 'cancelado'
     where company_id = t.company_id and tipo = 'tarea' and estado = 'pendiente'
       and ref like t.id::text || ':%';

    if tg_op = 'DELETE' or t.hecho_at is not null or t.cuando is null or t.aviso_min is null then
        return null;
    end if;
    v_aviso := t.cuando - make_interval(mins => t.aviso_min);
    -- Un aviso que ya pasó hace rato no se manda (la tarea se apuntó tarde).
    if v_aviso < now() - interval '5 minutes' then
        return null;
    end if;

    insert into public.panel_push_events (company_id, tipo, ref, datos, not_before, estado)
    values (
        t.company_id, 'tarea',
        t.id::text || ':' || extract(epoch from t.cuando)::bigint || ':' || t.aviso_min,
        jsonb_build_object(
            'para', t.auth_user_id::text,
            'tarea', t.id::text,
            'titulo', left(t.titulo, 120),
            'detalle', left(t.detalle, 160),
            'cuando', to_char(t.cuando at time zone 'America/Lima', 'YYYY-MM-DD HH24:MI'),
            'aviso_min', t.aviso_min
        ),
        greatest(v_aviso, now()), 'pendiente'
    )
    on conflict (company_id, tipo, ref) do update
       set estado = case when panel_push_events.estado = 'cancelado' then 'pendiente' else panel_push_events.estado end,
           datos = excluded.datos,
           not_before = excluded.not_before;
    return null;
exception when others then
    -- Un aviso nunca tumba el guardado de la tarea.
    raise warning 'asistente_tg_tarea: %', sqlerrm;
    return null;
end $$;
revoke execute on function public.asistente_tg_tarea() from public, anon, authenticated;

drop trigger if exists tg_asistente_tarea on public.asistente_tareas;
create trigger tg_asistente_tarea
    after insert or delete or update of cuando, aviso_min, hecho_at, titulo, detalle on public.asistente_tareas
    for each row execute function public.asistente_tg_tarea();

-- updated_at
create or replace function public.asistente_tg_tocar() returns trigger language plpgsql as $$
begin new.updated_at := now(); return new; end $$;
drop trigger if exists tg_asistente_tarea_tocar on public.asistente_tareas;
create trigger tg_asistente_tarea_tocar before update on public.asistente_tareas
    for each row execute function public.asistente_tg_tocar();

-- ── 4 · El resumen de las 8:00 ────────────────────────────────────────────────
-- Uno por persona y negocio con avisos activados (dueño o administrador), solo si
-- hay algo: citas de hoy del negocio, post-its de hoy o vencidos.
create or replace function public.asistente_generar_dia() returns integer
language plpgsql security definer set search_path = public as $$
declare
    v_hoy date := (now() at time zone 'America/Lima')::date;
    v_ini timestamptz := v_hoy::timestamp at time zone 'America/Lima';
    v_fin timestamptz := (v_hoy + 1)::timestamp at time zone 'America/Lima';
    n integer := 0;
    r record;
begin
    for r in
        select distinct s.company_id, s.auth_user_id
          from public.panel_push_subscriptions s
         where s.revoked_at is null
           and coalesce((s.prefs ->> 'dia')::boolean, true)
           and public.avisos_recibe(s.auth_user_id, s.company_id)
    loop
        declare
            v_citas integer;
            v_hoy_n integer;
            v_vencidas integer;
            v_titulos jsonb;
        begin
            select count(*) into v_citas from public.appointments a
             where a.company_id = r.company_id and a.slot_start like to_char(v_hoy, 'YYYY-MM-DD') || ' %'
               and coalesce(a.status, '') not in ('cancelled', 'no_show');
            select count(*) filter (where t.cuando >= v_ini and t.cuando < v_fin),
                   count(*) filter (where t.cuando < v_ini)
              into v_hoy_n, v_vencidas
              from public.asistente_tareas t
             where t.company_id = r.company_id and t.auth_user_id = r.auth_user_id and t.hecho_at is null;
            if v_citas + v_hoy_n + v_vencidas = 0 then
                continue;
            end if;
            select coalesce(jsonb_agg(x.titulo), '[]'::jsonb) into v_titulos from (
                select t.titulo from public.asistente_tareas t
                 where t.company_id = r.company_id and t.auth_user_id = r.auth_user_id and t.hecho_at is null
                   and t.cuando < v_fin
                 order by t.cuando limit 3) x;
            insert into public.panel_push_events (company_id, tipo, ref, datos, not_before, estado)
            values (r.company_id, 'dia', 'dia:' || r.auth_user_id::text || ':' || v_hoy,
                    jsonb_build_object('para', r.auth_user_id::text, 'citas', v_citas, 'hoy', v_hoy_n,
                                       'vencidas', v_vencidas, 'titulos', v_titulos),
                    now(), 'pendiente')
            on conflict (company_id, tipo, ref) do nothing;
            n := n + 1;
        end;
    end loop;
    return n;
end $$;
revoke execute on function public.asistente_generar_dia() from public, anon, authenticated;

-- 13:00 UTC = 8:00 de Lima (Perú no cambia de hora). avisos_disparar lo despacha al minuto.
select cron.unschedule(jobid) from cron.job where jobname = 'vendemia-asistente-dia';
select cron.schedule('vendemia-asistente-dia', '0 13 * * *', $$select public.asistente_generar_dia()$$);

-- ── 5 · El despachador (la de tu-pagina 0015) con los dos cambios «0007» ──────
create or replace function public.panel_push_srv_pendientes()
returns jsonb language plpgsql security definer set search_path = public as $$
declare
    v_eventos jsonb;
    v_resumenes jsonb;
begin
    perform public.loyalty_srv_check();

    with vencidos as (
        update public.panel_push_events e set estado = 'enviado', enviado_at = now()
         where e.id in (select id from public.panel_push_events
                         where estado = 'pendiente' and not_before <= now()
                         order by id limit 300 for update skip locked)
        returning e.*
    )
    select coalesce(jsonb_agg(jsonb_build_object(
        'id', v.id, 'company_id', v.company_id, 'tipo', v.tipo, 'datos', v.datos, 'creado', v.creado,
        'negocio', c.name, 'modo', c.business_mode,
        -- Al equipo, el nombre y nunca el teléfono.
        'cliente', case when v.tipo in ('mi_agenda', 'recordatorio') then nullif(l.name, '')
                        else coalesce(nullif(l.name, ''), l.phone) end,
        'destinos', coalesce((
            select jsonb_agg(jsonb_build_object('id', s.id, 'endpoint', s.endpoint, 'p256dh', s.p256dh, 'auth', s.auth))
              from public.panel_push_subscriptions s
             where s.company_id = v.company_id and s.revoked_at is null
               and case when v.tipo in ('mi_agenda', 'recordatorio')
                        then public.avisos_para_equipo(s.auth_user_id, s.company_id, v.tipo, v.datos)
                        else public.avisos_recibe(s.auth_user_id, s.company_id)
                             and (v.datos ->> 'para' is null or s.auth_user_id::text = v.datos ->> 'para')
                   end
               and coalesce((s.prefs ->> v.tipo)::boolean, v.tipo <> 'persona')
               -- Una mesa esperando no respeta el silencio: es el horario de la cena.
               -- 0007: tampoco los post-its ni el resumen del día: los pidió la persona.
               and (v.datos ->> 'clase' = 'web_mesa' or v.tipo in ('tarea', 'dia')
                    or not public.avisos_en_silencio(s.silencio_desde, s.silencio_hasta))
        ), '[]'::jsonb)
    ) order by v.id), '[]'::jsonb)
      into v_eventos
      from vencidos v
      join public.companies c on c.id = v.company_id
      left join public.leads l on l.id = v.datos ->> 'lead_id';

    with listas as (
        select s.*,
               ((now() at time zone 'America/Lima')::date + s.silencio_hasta) at time zone 'America/Lima' as fin
          from public.panel_push_subscriptions s
         where s.revoked_at is null and s.silencio_desde is not null and s.silencio_hasta is not null
           and s.silencio_desde <> s.silencio_hasta
           and (s.ultimo_resumen is null or s.ultimo_resumen < (now() at time zone 'America/Lima')::date)
           and public.avisos_recibe(s.auth_user_id, s.company_id)
    ), tocan as (
        select l.*,
               (case when l.silencio_desde > l.silencio_hasta
                     then ((now() at time zone 'America/Lima')::date - 1 + l.silencio_desde)
                     else ((now() at time zone 'America/Lima')::date + l.silencio_desde) end) at time zone 'America/Lima' as inicio
          from listas l
         where now() >= l.fin and now() < l.fin + interval '15 minutes'
    ), marcadas as (
        update public.panel_push_subscriptions s set ultimo_resumen = (now() at time zone 'America/Lima')::date
          from tocan t where s.id = t.id
        returning s.id
    )
    select coalesce(jsonb_agg(jsonb_build_object(
        'id', t.id, 'endpoint', t.endpoint, 'p256dh', t.p256dh, 'auth', t.auth,
        'negocio', c.name, 'modo', c.business_mode,
        'conteos', (select coalesce(jsonb_object_agg(x.tipo, x.n), '{}'::jsonb) from (
            select e.tipo, count(*) as n from public.panel_push_events e
             where e.company_id = t.company_id and e.estado in ('enviado', 'pendiente')
               and e.creado >= t.inicio and e.creado < t.fin
               -- 0007: los post-its y el resumen del día no son «lo que pasó mientras descansabas».
               and e.tipo not in ('mi_agenda', 'recordatorio', 'tarea', 'dia')
               and coalesce(e.datos ->> 'clase', '') <> 'web_mesa'
               and (e.datos ->> 'para' is null or t.auth_user_id::text = e.datos ->> 'para')
               and coalesce((t.prefs ->> e.tipo)::boolean, e.tipo <> 'persona')
             group by e.tipo) x)
    )), '[]'::jsonb)
      into v_resumenes
      from tocan t join public.companies c on c.id = t.company_id
     where t.id in (select id from marcadas);

    return jsonb_build_object('eventos', v_eventos, 'resumenes', v_resumenes);
end $$;
revoke execute on function public.panel_push_srv_pendientes() from public, anon, authenticated;
-- El despachador entra con la clave anon + x-fideliza-key (loyalty_srv_check la cierra dentro).
grant execute on function public.panel_push_srv_pendientes() to anon;

commit;
