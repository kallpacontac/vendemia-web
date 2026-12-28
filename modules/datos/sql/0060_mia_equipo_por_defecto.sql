-- ════════════════════════════════════════════════════════════════════════════
-- datos 0060 · Mia y la daily, encendidas por defecto para todo el equipo (28-dic-2026)
-- ════════════════════════════════════════════════════════════════════════════
--
-- Pedido de Alvaro: «también para los admin, el dueño y los miembros del equipo;
-- configurable por miembro, y por defecto todos activos».
--
--   · Todos con jornada: el dueño, el admin y cada miembro tienen su fila en
--     mia_jornada con los valores de siempre (9:00 y 6:30 p. m., lunes a sábado,
--     aviso al celular, sin WhatsApp). Las de quien ya la tenía no se tocan. Quien
--     entra al equipo después la recibe sola (disparador en memberships).
--   · Un interruptor por persona: mia_jornada_poner_activa. El dueño y el admin lo
--     cambian a cualquiera del equipo, desde «Tu equipo» en la daily; cada persona,
--     el suyo.
--   · Apagada = apagada: hasta ahora `activa` solo callaba los avisos de la daily;
--     las reglas (R1–R6), los seguimientos a clientes (R4) y los resúmenes seguían
--     contando con esa persona. Ahora nada le llega si está apagada, y lo de sus
--     contactos va al dueño y al admin, como si no tuviera responsable.
--   · creada_sola: marca las filas que puso esta migración y que nadie tocó. Si
--     alguien cambia algo de su jornada (una persona, no el reloj), deja de estar
--     marcada. El deshacer borra solo las marcadas.
--
-- Las funciones que cambian son copias de su versión vigente (0056, 0057 y 0058)
-- con un solo cambio cada una, marcado «0060». Requiere la 0057 y la 0058
-- (mia_prioridad). Idempotente.
-- Prueba: tests/pruebas_0060_pglite.mjs. Deshacer: 0060_mia_equipo_por_defecto_deshacer.sql.
begin;

do $$
begin
    if to_regprocedure('public.mia_le_toca(text, uuid, text)') is null then
        raise exception 'Falta la datos 0057 (mia_le_toca): aplícala antes.';
    end if;
    if to_regprocedure('public.mia_lead_prioridad(text, text)') is null then
        raise exception 'Falta la datos 0058 (mia_prioridad): aplícala antes.';
    end if;
end $$;

-- ── 1 · Las filas por defecto ────────────────────────────────────────────────
alter table public.mia_jornada add column if not exists creada_sola boolean not null default false;

-- Una persona que cambia su jornada (o el dueño que la enciende o apaga) la hace suya.
-- El reloj (mia_daily_tic, sin sesión) no cuenta.
create or replace function public.mia_jornada_tg_humana() returns trigger
language plpgsql as $$
begin
    if auth.uid() is not null then new.creada_sola := false; end if;
    return new;
end $$;
drop trigger if exists tg_mia_jornada_humana on public.mia_jornada;
create trigger tg_mia_jornada_humana before update on public.mia_jornada
    for each row execute function public.mia_jornada_tg_humana();

-- La de una persona del equipo, si no la tiene.
create or replace function public.mia_jornada_por_defecto(p_company text, p_user text) returns void
language plpgsql security definer set search_path = public as $$
begin
    if coalesce(p_user, '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then return; end if;
    insert into public.mia_jornada (company_id, auth_user_id, creada_sola)
    values (p_company, p_user::uuid, true)
    on conflict (company_id, auth_user_id) do nothing;
end $$;
revoke execute on function public.mia_jornada_por_defecto(text, text) from public, anon, authenticated;

-- Quien entra al equipo después. Un fallo aquí nunca impide darlo de alta.
create or replace function public.mia_tg_membresia_jornada() returns trigger
language plpgsql security definer set search_path = public as $$
begin
    perform public.mia_jornada_por_defecto(new.company_id, new.auth_user_id::text);
    return null;
exception when others then
    raise warning 'mia_tg_membresia_jornada: %', sqlerrm;
    return null;
end $$;
revoke execute on function public.mia_tg_membresia_jornada() from public, anon, authenticated;
drop trigger if exists tg_mia_membresia_jornada on public.memberships;
create trigger tg_mia_membresia_jornada after insert on public.memberships
    for each row execute function public.mia_tg_membresia_jornada();

-- Los que ya están.
select public.mia_jornada_por_defecto(m.company_id, m.auth_user_id::text) from public.memberships m;

-- ── 2 · El interruptor por persona ───────────────────────────────────────────
-- El dueño y el admin, a cualquiera del equipo; cada persona, el suyo.
create or replace function public.mia_jornada_poner_activa(p_company text, p_user uuid, p_activa boolean) returns boolean
language plpgsql security definer set search_path = public as $$
declare
    v_uid uuid := auth.uid();
begin
    if v_uid is null or not public.is_member(p_company)
       or not (p_user = v_uid or public.avisos_recibe(v_uid, p_company)) then
        raise exception 'sin_permiso' using errcode = '42501';
    end if;
    if p_user is null or not public.mia_es_del_equipo(p_user, p_company) then
        raise exception 'Esa persona no es de tu equipo.' using errcode = '22023';
    end if;
    insert into public.mia_jornada (company_id, auth_user_id, activa)
    values (p_company, p_user, coalesce(p_activa, true))
    on conflict (company_id, auth_user_id) do update set activa = excluded.activa;
    return coalesce(p_activa, true);
end $$;
revoke execute on function public.mia_jornada_poner_activa(text, uuid, boolean) from public, anon;
grant execute on function public.mia_jornada_poner_activa(text, uuid, boolean) to authenticated;

-- ── 3 · Apagada = apagada ────────────────────────────────────────────────────
-- Copia de la 0057, con el cambio marcado.
create or replace function public.mia_le_toca(p_company text, p_user uuid, p_lead text) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare
    v_resp text;
begin
    if not public.mia_es_del_equipo(p_user, p_company) then return false; end if;
    if p_lead is null then return true; end if;
    select nullif(btrim(b.responsable), '') into v_resp
      from public.bandeja_contactos b where b.company_id = p_company and b.clave = 'lead:' || p_lead;
    if v_resp = p_user::text then return true; end if;
    if v_resp is not null and exists (
        select 1 from public.mia_jornada j
          join public.memberships m on m.company_id = j.company_id and m.auth_user_id = j.auth_user_id::text
         where j.company_id = p_company and j.auth_user_id::text = v_resp and j.activa) then  -- 0060: con la daily encendida
        return false;
    end if;
    return public.avisos_recibe(p_user, p_company);
end $$;
revoke execute on function public.mia_le_toca(text, uuid, text) from public, anon, authenticated;

-- Copia de la 0057, con el cambio marcado.
create or replace function public.mia_reglas_tic(p_ahora timestamptz default null) returns integer
language plpgsql security definer set search_path = public as $$
declare
    v_now   timestamptz := coalesce(p_ahora, now());
    v_local timestamp := v_now at time zone 'America/Lima';
    v_hoy   date := v_local::date;
    v_hora  time := v_local::time;
    -- «Ahora» para un post-it: dentro de la jornada, ahora; de noche, a las 9 del día siguiente hábil.
    v_ya    timestamptz;
    j       public.mia_jornada;
    r       record;
    v_c     timestamptz;
    n       integer := 0;
begin
    update public.mia_propuestas set estado = 'vencida' where estado = 'pendiente' and vence_at <= v_now;

    v_ya := case when v_hora between time '08:00' and time '20:00' then v_now
                 when v_hora < time '08:00' then (v_hoy + time '09:00') at time zone 'America/Lima'
                 else (v_hoy + 1 + time '09:00') at time zone 'America/Lima' end;

    for j in select * from public.mia_jornada where activa loop  -- 0060: apagada = Mia no le propone nada
        if not public.mia_es_del_equipo(j.auth_user_id, j.company_id) then continue; end if;

        -- R1 · Acordado con fecha y sin cita ese día (ni post-it de ese contacto ese día).
        for r in
            select q.lead_id, coalesce(nullif(l.name, ''), l.phone) as nombre,
                   coalesce(nullif(btrim(q.acordado ->> 'que'), ''), 'cita') as que,
                   (q.acordado ->> 'fecha')::date as fecha,
                   case when coalesce(q.acordado ->> 'hora', '') ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then (q.acordado ->> 'hora')::time end as hora
              from public.crm_quedo q
              join public.leads l on l.id = q.lead_id
             where q.company_id = j.company_id and q.acordado is not null
               and public.mia_le_toca(j.company_id, j.auth_user_id, q.lead_id)
               and coalesce(q.acordado ->> 'fecha', '') ~ '^\d{4}-\d{2}-\d{2}$'
               and q.acordado ->> 'fecha' >= to_char(v_hoy, 'YYYY-MM-DD')
               and not exists (select 1 from public.appointments a
                                where a.lead_id = q.lead_id and a.slot_start like (q.acordado ->> 'fecha') || '%'
                                  and coalesce(a.status, '') not in ('cancelled', 'no_show'))
               and not exists (select 1 from public.asistente_tareas t
                                where t.company_id = j.company_id and t.auth_user_id = j.auth_user_id and t.lead_id = q.lead_id
                                  and (t.cuando at time zone 'America/Lima')::date = (q.acordado ->> 'fecha')::date)
        loop
            v_c := (r.fecha + coalesce(r.hora, time '09:00')) at time zone 'America/Lima';
            continue when v_c < v_now;
            if public.mia_prop_crear(j, 'R1', 'postit', 'R1:' || r.lead_id || ':' || r.fecha, r.lead_id,
                   upper(left(r.que, 1)) || substr(r.que, 2) || ' con ' || r.nombre || ' · ' || public.mia_cuando_texto(r.fecha, r.hora),
                   'Lo acordaron en el chat y no estaba en la agenda.',
                   jsonb_build_object('titulo', left(upper(left(r.que, 1)) || substr(r.que, 2) || ' con ' || r.nombre, 120),
                                      'detalle', 'Quedó acordado en el chat. Si va con cita, créala también en la agenda.',
                                      'color', 'azul', 'cuando', v_c, 'aviso_min', case when r.hora is null then null else 60 end),
                   false, v_c, v_now, true) then n := n + 1; end if;
        end loop;

        -- R2 · Te toca contestar hace más de 2 h y nadie respondió (ni hay post-it vivo de ese contacto).
        for r in
            select q.lead_id, coalesce(nullif(l.name, ''), l.phone) as nombre, q.quedo, q.hasta_ts
              from public.crm_quedo q
              join public.leads l on l.id = q.lead_id
             where q.company_id = j.company_id and q.pendiente_de = 'nosotros'
               and public.mia_le_toca(j.company_id, j.auth_user_id, q.lead_id)
               and q.hasta_ts between v_now - interval '3 days' and v_now - interval '2 hours'
               and not exists (select 1 from public.messages m
                                where m.lead_id = q.lead_id and m.role <> 'user' and m.created_ts > q.hasta_ts)
               and not exists (select 1 from public.asistente_tareas t
                                where t.company_id = j.company_id and t.auth_user_id = j.auth_user_id
                                  and t.lead_id = q.lead_id and t.hecho_at is null)
             order by q.hasta_ts
             limit 5
        loop
            if public.mia_prop_crear(j, 'R2', 'postit', 'R2:' || r.lead_id || ':' || extract(epoch from r.hasta_ts)::bigint, r.lead_id,
                   'Contestar a ' || r.nombre,
                   'Te toca a ti desde ' || public.mia_cuando_texto((r.hasta_ts at time zone 'America/Lima')::date, (r.hasta_ts at time zone 'America/Lima')::time) || ': ' || r.quedo,
                   jsonb_build_object('titulo', left('Contestar a ' || r.nombre, 120), 'detalle', r.quedo,
                                      'color', 'rojo', 'cuando', v_ya, 'aviso_min', 0),
                   false, v_now + interval '1 day', v_now, j.modo_aprobacion = 'pedir') then n := n + 1; end if;
        end loop;

        -- R3 · Mañana hay algo que se prepara (demo, reunión, visita, llamada, cotización, asesoría).
        if v_hora between time '06:00' and time '20:00' then
            for r in
                select a.id, a.lead_id, a.service, coalesce(nullif(l.name, ''), l.phone) as nombre,
                       substr(a.slot_start, 12, 5) as hora
                  from public.appointments a
                  join public.leads l on l.id = a.lead_id
                 where a.company_id = j.company_id
                   and public.mia_le_toca(j.company_id, j.auth_user_id, a.lead_id)
                   and a.slot_start like to_char(v_hoy + 1, 'YYYY-MM-DD') || ' %'
                   and coalesce(a.status, '') not in ('cancelled', 'no_show')
                   and a.service ~* '(demo|reuni|visita|llamada|cotiza|asesor|presenta)'
                   and not exists (select 1 from public.asistente_tareas t
                                    where t.company_id = j.company_id and t.auth_user_id = j.auth_user_id
                                      and t.lead_id = a.lead_id and t.hecho_at is null)
            loop
                if public.mia_prop_crear(j, 'R3', 'postit', 'R3:' || r.id, r.lead_id,
                       'Preparar: ' || r.service || ' con ' || r.nombre || ' · mañana, ' || split_part(public.mia_cuando_texto(v_hoy + 1, r.hora::time), ', ', 2),
                       'Mañana tienes ' || lower(r.service) || ' con ' || r.nombre || '.',
                       jsonb_build_object('titulo', left('Preparar: ' || r.service || ' con ' || r.nombre, 120),
                                          'detalle', 'Es mañana a las ' || r.hora || '. Repasa lo que quedó en el chat y lo que vas a mostrar.',
                                          'color', 'azul', 'cuando', greatest(v_ya, (v_hoy + time '09:00') at time zone 'America/Lima'),
                                          'aviso_min', null),
                       false, (v_hoy + 1)::timestamp at time zone 'America/Lima', v_now, false) then n := n + 1; end if;
            end loop;
        end if;

        -- Una vez al día, desde las 6:00: R5 y R6.
        continue when v_hora < time '06:00';
        insert into public.mia_reglas_dia (company_id, auth_user_id, fecha) values (j.company_id, j.auth_user_id, v_hoy)
        on conflict do nothing;
        continue when not found;

        -- R5 · Le escribimos 3 días distintos desde su último mensaje y no contesta (máx. 3 al día).
        for r in
            with cand as (
                select l.id as lead_id, coalesce(nullif(l.name, ''), l.phone) as nombre,
                       (select max(m.created_ts) from public.messages m where m.lead_id = l.id and m.role = 'user') as ult_cli
                  from public.leads l
                 where l.company_id = j.company_id and coalesce(l.status, '') <> 'lost'
                   and public.avisos_recibe(j.auth_user_id, j.company_id)
                   and exists (select 1 from public.messages m where m.lead_id = l.id and m.created_ts > v_now - interval '45 days')
                   and not exists (select 1 from public.crm_etapas e where e.company_id = l.company_id and e.lead_id = l.id
                                    and e.etapa in ('no_interesa', 'cliente', 'demo', 'bot'))
                   and not exists (select 1 from public.appointments a where a.lead_id = l.id
                                    and coalesce(a.status, '') not in ('cancelled', 'no_show'))
            ), seg as (
                select c.*,
                       (select count(distinct (m.created_ts at time zone 'America/Lima')::date) from public.messages m
                         where m.lead_id = c.lead_id and m.role <> 'user' and (c.ult_cli is null or m.created_ts > c.ult_cli)) as dias,
                       (select min(m.created_ts) from public.messages m
                         where m.lead_id = c.lead_id and m.role <> 'user' and (c.ult_cli is null or m.created_ts > c.ult_cli)) as desde,
                       (select max(m.created_ts) from public.messages m where m.lead_id = c.lead_id and m.role <> 'user') as ult_nos
                  from cand c
            )
            select * from seg
             where dias >= 3 and ult_nos < v_now - interval '2 days'
             order by ult_nos
             limit 3
        loop
            if public.mia_prop_crear(j, 'R5', 'etapa', 'R5:' || r.lead_id || ':' || extract(epoch from r.ult_nos)::bigint, r.lead_id,
                   r.nombre,
                   'Le escribimos ' || r.dias || ' días distintos desde el '
                       || public.mia_cuando_texto((r.desde at time zone 'America/Lima')::date)
                       || case when r.ult_cli is null then ' y nunca contestó.' else ' y no contesta.' end,
                   jsonb_build_object('etapa', 'no_interesa'),
                   true, v_now + interval '5 days', v_now, false) then n := n + 1; end if;
        end loop;

        -- R6 · Post-its de ayer sin hacer, si no cerraste el día (si lo cerraste, ya decidiste).
        if not exists (select 1 from public.mia_daily d where d.company_id = j.company_id and d.auth_user_id = j.auth_user_id
                        and d.fecha = v_hoy - 1 and d.momento = 'cierre' and d.estado = 'hecha') then
            for r in
                select t.id, t.titulo, t.cuando from public.asistente_tareas t
                 where t.company_id = j.company_id and t.auth_user_id = j.auth_user_id and t.hecho_at is null
                   and (t.cuando at time zone 'America/Lima')::date = v_hoy - 1
                 order by t.cuando limit 10
            loop
                if public.mia_prop_crear(j, 'R6', 'mover', 'R6:' || r.id || ':' || v_hoy, null,
                       r.titulo,
                       'Quedó de ayer sin hacer.',
                       jsonb_build_object('tarea_id', r.id, 'cuando', r.cuando + interval '1 day'),
                       false, (v_hoy + 1)::timestamp at time zone 'America/Lima', v_now, false) then n := n + 1; end if;
            end loop;
        end if;
    end loop;
    return n;
end $$;
revoke execute on function public.mia_reglas_tic(timestamptz) from public, anon, authenticated;

-- Copia de la 0058, con el cambio marcado.
create or replace function public.mia_srv_r4_candidatos(p_limite integer default 5) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
    perform public.loyalty_srv_check();
    return coalesce((
        select jsonb_agg(jsonb_build_object(
                   'company_id', x.company_id, 'lead_id', x.lead_id, 'nombre', x.nombre, 'quedo', x.quedo,
                   'hasta', x.hasta_ts, 'negocio', x.negocio))
          from (
            select q.company_id, q.lead_id, q.quedo, q.hasta_ts, c.name as negocio,
                   coalesce(nullif(btrim(l.name), ''), '+' || l.phone) as nombre
              from public.crm_quedo q
              join public.leads l on l.id = q.lead_id and l.company_id = q.company_id
              join public.companies c on c.id = q.company_id
             where q.pendiente_de = 'cliente'
               and q.hasta_ts between now() - interval '7 days' and now() - interval '48 hours'
               and coalesce(l.status, '') <> 'lost'
               and exists (select 1 from public.mia_jornada j
                            where j.company_id = q.company_id and j.activa and public.mia_le_toca(q.company_id, j.auth_user_id, q.lead_id))
               -- Lo último es nuestro y no hay nada después del resumen.
               and (select m.role from public.messages m where m.lead_id = q.lead_id order by m.created_ts desc limit 1) <> 'user'
               and not exists (select 1 from public.messages m where m.lead_id = q.lead_id and m.created_ts > q.hasta_ts)
               and not exists (select 1 from public.crm_etapas e where e.company_id = q.company_id and e.lead_id = q.lead_id
                                and e.etapa in ('no_interesa', 'bot', 'cliente'))
               and not exists (select 1 from public.mia_propuestas p
                                where p.company_id = q.company_id and p.regla = 'R4'
                                  and p.clave like 'R4:' || q.lead_id || ':' || extract(epoch from q.hasta_ts)::bigint || '%')
               and (select count(distinct p.clave) from public.mia_propuestas p
                     where p.company_id = q.company_id and p.regla = 'R4' and p.lead_id = q.lead_id
                       and p.creada_at > now() - interval '14 days') < 2
             -- 0058: provincia y negocios nuevos primero; entre iguales, el que más lleva esperando.
             order by public.mia_lead_prioridad(q.company_id, q.lead_id) desc, q.hasta_ts
             limit greatest(least(coalesce(p_limite, 5), 20), 1)
          ) x), '[]'::jsonb);
end $$;
revoke execute on function public.mia_srv_r4_candidatos(integer) from public, anon, authenticated;
grant execute on function public.mia_srv_r4_candidatos(integer) to anon;

-- Copia de la 0057, con el cambio marcado.
create or replace function public.mia_srv_r4_proponer(
    p_company text, p_lead text, p_hasta timestamptz, p_texto text, p_motivo text)
returns integer language plpgsql security definer set search_path = public as $$
declare
    j public.mia_jornada;
    v_clave text := 'R4:' || p_lead || ':' || extract(epoch from p_hasta)::bigint;
    v_nombre text;
    n integer := 0;
begin
    perform public.loyalty_srv_check();
    select coalesce(nullif(btrim(l.name), ''), '+' || l.phone) into v_nombre
      from public.leads l where l.id = p_lead and l.company_id = p_company;
    if v_nombre is null then return 0; end if;

    for j in select * from public.mia_jornada where company_id = p_company and activa loop  -- 0060
        continue when not public.mia_le_toca(p_company, j.auth_user_id, p_lead);
        if coalesce(btrim(p_texto), '') = '' then
            insert into public.mia_propuestas (company_id, para, regla, tipo, clave, lead_id, titulo, motivo, critica, estado, vence_at)
            values (p_company, j.auth_user_id, 'R4', 'mensaje', v_clave, p_lead, v_nombre,
                    left(coalesce(p_motivo, 'No conviene insistir todavía.'), 300), true, 'vencida', now())
            on conflict (company_id, para, clave) do nothing;
        elsif public.mia_prop_crear(j, 'R4', 'mensaje', v_clave, p_lead, v_nombre,
                  left(coalesce(p_motivo, ''), 300),
                  jsonb_build_object('texto', left(btrim(p_texto), 1000)),
                  true, now() + interval '2 days', now(), false) then
            n := n + 1;
        end if;
    end loop;
    return n;
end $$;
revoke execute on function public.mia_srv_r4_proponer(text, text, timestamptz, text, text) from public, anon, authenticated;
grant execute on function public.mia_srv_r4_proponer(text, text, timestamptz, text, text) to anon;

-- Copia de la 0056, con el cambio marcado.
create or replace function public.mia_srv_quedo_por_hacer(p_limite integer default 15) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
    perform public.loyalty_srv_check();
    return coalesce((
        select jsonb_agg(jsonb_build_object('company_id', x.company_id, 'lead_id', x.lead_id, 'nombre', x.nombre) order by x.ultimo desc)
          from (
            select l.company_id, l.id as lead_id, coalesce(nullif(btrim(l.name), ''), '+' || l.phone) as nombre, max(m.created_ts) as ultimo
              from public.messages m
              join public.leads l on l.id = m.lead_id
             where m.created_ts > now() - interval '3 days'
               and l.company_id in (select distinct company_id from public.mia_jornada where activa)  -- 0060
               and not exists (select 1 from public.crm_etapas e where e.company_id = l.company_id and e.lead_id = l.id and e.etapa = 'bot')
             group by l.company_id, l.id, l.name, l.phone
            having max(m.created_ts) > coalesce((select q.hasta_ts from public.crm_quedo q
                                                  where q.company_id = l.company_id and q.lead_id = l.id), '-infinity')
             order by max(m.created_ts) desc
             limit greatest(least(coalesce(p_limite, 15), 40), 1)
          ) x), '[]'::jsonb);
end $$;
revoke execute on function public.mia_srv_quedo_por_hacer(integer) from public, anon, authenticated;
grant execute on function public.mia_srv_quedo_por_hacer(integer) to anon;

-- Copia de la 0056, con el cambio marcado.
create or replace function public.mia_servidor_disparar() returns void
language plpgsql security definer set search_path = public as $$
declare
    v_secreto text;
begin
    if not exists (select 1 from public.mia_jornada where activa) then  -- 0060
        return;
    end if;
    select decrypted_secret into v_secreto from vault.decrypted_secrets where name = 'vendemia_cron_secret' limit 1;
    if v_secreto is null then
        raise warning 'mia_servidor_disparar: falta el secreto vendemia_cron_secret en Vault';
        return;
    end if;
    perform net.http_post(
        url := public.avisos_base_url() || '/api/mia/servidor',
        headers := jsonb_build_object('Authorization', 'Bearer ' || v_secreto, 'Content-Type', 'application/json'),
        body := '{}'::jsonb,
        timeout_milliseconds := 55000
    );
end $$;
revoke execute on function public.mia_servidor_disparar() from public, anon, authenticated;

commit;

notify pgrst, 'reload schema';

-- Comprobar (una fila por cada persona de cada equipo):
--   select count(*) from mia_jornada;  select count(*) from memberships;
-- Apagar a alguien a mano:
--   update mia_jornada set activa = false where company_id = '<negocio>' and auth_user_id = '<persona>';
