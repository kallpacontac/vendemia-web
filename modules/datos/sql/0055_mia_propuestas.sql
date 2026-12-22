-- ════════════════════════════════════════════════════════════════════════════
-- datos 0055 · Mia proactiva: reglas sin IA que hacen o proponen (21-dic-2026)
-- ════════════════════════════════════════════════════════════════════════════
--
-- Fase 2 de docs/mia-proactiva-daily-y-disparadores.md. «Que Mia me agende
-- actividades de forma proactiva (no siempre necesitaríamos IA)… configurable:
-- pedir aprobación / automático, solo lo crítico pide aprobación (por defecto)»
-- (Alvaro, 21-dic).
--
-- Hechos → reglas (SQL, sin IA) → mia_propuestas → se hace sola o espera tu OK.
--
--   R1  «Lo que quedó» (0053) tiene un acordado con fecha y no hay cita ese día
--       → post-it a esa hora, con aviso 1 h antes («Demo con Nancy»).
--   R2  Te toca contestar (quedó = nosotros) hace 2 h y nadie respondió
--       → post-it «Contestar a X» ahora, que avisa al momento.
--   R3  Mañana hay una demo, reunión o visita → post-it «Preparar…» para hoy.
--   R5  Le escribimos 3 días distintos y no contesta → descartarlo (no_interesa).
--       CRÍTICA: siempre espera tu OK.
--   R6  Un post-it de ayer quedó sin hacer y no cerraste el día → pasarlo a hoy.
--
-- Quién: cada persona que activó su jornada (mia_jornada, 0054) y recibe avisos
-- (dueño o administrador). Su modo_aprobacion decide:
--   · auto  (por defecto): lo no crítico se hace solo (estado 'hecha') y se
--           puede deshacer desde la daily; lo crítico queda 'pendiente'.
--   · pedir: todo queda 'pendiente' hasta que lo aceptes.
-- Nunca dos veces: clave única por persona. Una descartada o deshecha no vuelve.
-- Lo pendiente vence solo (vence_at). R1 y R2 avisan al celular.
--
-- Requiere la 0054 (mia_jornada) y la 0052 (crm_etapa_poner con no_interesa).
-- Idempotente. Deshacer: 0055_mia_propuestas_deshacer.sql.
begin;

do $$
begin
    if to_regclass('public.mia_jornada') is null then
        raise exception 'Falta la datos 0054 (mia_jornada): aplícala antes.';
    end if;
    if to_regprocedure('public.crm_etapa_poner(text, text, text)') is null then
        raise exception 'Falta crm_etapa_poner (datos 0035/0052): aplícalas antes.';
    end if;
end $$;

-- ── 1 · Las propuestas ───────────────────────────────────────────────────────
create table if not exists public.mia_propuestas (
    id           uuid primary key default gen_random_uuid(),
    company_id   text not null references public.companies(id) on delete cascade,
    para         uuid not null,
    regla        text not null check (regla in ('R1', 'R2', 'R3', 'R5', 'R6')),
    tipo         text not null check (tipo in ('postit', 'mover', 'etapa')),
    clave        text not null check (char_length(clave) <= 200),
    lead_id      text,
    -- Qué, en una línea y sin verbo («Demo con Nancy · mar 22 dic, 6 p. m.»): el verbo lo pone la pantalla.
    titulo       text not null check (char_length(titulo) between 1 and 200),
    -- Por qué, en una frase.
    motivo       text not null default '' check (char_length(motivo) <= 300),
    payload      jsonb not null default '{}'::jsonb check (jsonb_typeof(payload) = 'object'),
    critica      boolean not null default false,
    estado       text not null default 'pendiente'
                 check (estado in ('pendiente', 'hecha', 'aceptada', 'descartada', 'deshecha', 'vencida')),
    resultado    jsonb not null default '{}'::jsonb,
    creada_at    timestamptz not null default now(),
    decidida_at  timestamptz,
    vence_at     timestamptz not null,
    unique (company_id, para, clave)
);
create index if not exists ix_mia_propuestas_para on public.mia_propuestas (company_id, para, creada_at desc);
create index if not exists ix_mia_propuestas_pend on public.mia_propuestas (vence_at) where estado = 'pendiente';

alter table public.mia_propuestas enable row level security;
revoke all on public.mia_propuestas from public, anon, authenticated;

-- Qué reglas de una vez al día ya corrieron (R5, R6), por persona.
create table if not exists public.mia_reglas_dia (
    company_id   text not null references public.companies(id) on delete cascade,
    auth_user_id uuid not null,
    fecha        date not null,
    primary key (company_id, auth_user_id, fecha)
);
alter table public.mia_reglas_dia enable row level security;
revoke all on public.mia_reglas_dia from public, anon, authenticated;

-- ── 2 · Ayudas ───────────────────────────────────────────────────────────────
-- «mar 22 dic, 6 p. m.» (sin depender del idioma de la base).
create or replace function public.mia_cuando_texto(p_fecha date, p_hora time default null) returns text
language sql immutable as $$
    select (array['lun', 'mar', 'mié', 'jue', 'vie', 'sáb', 'dom'])[extract(isodow from p_fecha)::int]
        || ' ' || extract(day from p_fecha)::int || ' '
        || (array['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'set', 'oct', 'nov', 'dic'])[extract(month from p_fecha)::int]
        || case when p_hora is null then '' else
             ', ' || (case when extract(hour from p_hora)::int % 12 = 0 then 12 else extract(hour from p_hora)::int % 12 end)
             || case when extract(minute from p_hora)::int = 0 then '' else ':' || to_char(p_hora, 'MI') end
             || case when extract(hour from p_hora) < 12 then ' a. m.' else ' p. m.' end end
$$;

-- Hace lo que dice una propuesta (post-it o mover). La etapa no: esa la pone la persona.
create or replace function public.mia_prop_ejecutar(p_id uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
    p public.mia_propuestas;
    v_id uuid;
    v_antes timestamptz;
begin
    select * into p from public.mia_propuestas where id = p_id;
    if p.tipo = 'postit' then
        insert into public.asistente_tareas (company_id, auth_user_id, titulo, detalle, color, cuando, aviso_min, lead_id)
        values (p.company_id, p.para,
                left(p.payload ->> 'titulo', 120),
                left(coalesce(p.payload ->> 'detalle', ''), 1500),
                coalesce(p.payload ->> 'color', 'amarillo'),
                (p.payload ->> 'cuando')::timestamptz,
                (p.payload ->> 'aviso_min')::int,
                p.lead_id)
        returning id into v_id;
        return jsonb_build_object('tarea_id', v_id);
    elsif p.tipo = 'mover' then
        select cuando into v_antes from public.asistente_tareas
         where id = (p.payload ->> 'tarea_id')::uuid and hecho_at is null;
        if v_antes is null then
            return jsonb_build_object('nada', true);
        end if;
        update public.asistente_tareas set cuando = (p.payload ->> 'cuando')::timestamptz
         where id = (p.payload ->> 'tarea_id')::uuid;
        return jsonb_build_object('tarea_id', p.payload ->> 'tarea_id', 'cuando_antes', v_antes);
    end if;
    return '{}'::jsonb;
end $$;
revoke execute on function public.mia_prop_ejecutar(uuid) from public, anon, authenticated;

-- Crea una propuesta (si no existió nunca) y, en automático y si no es crítica, la hace.
create or replace function public.mia_prop_crear(
    j public.mia_jornada, p_regla text, p_tipo text, p_clave text, p_lead text,
    p_titulo text, p_motivo text, p_payload jsonb, p_critica boolean, p_vence timestamptz,
    p_ahora timestamptz, p_push boolean)
returns boolean language plpgsql security definer set search_path = public as $$
declare
    v_id uuid;
    v_sola boolean := not p_critica and j.modo_aprobacion = 'auto';
    v_tit text;
begin
    insert into public.mia_propuestas (company_id, para, regla, tipo, clave, lead_id, titulo, motivo, payload, critica, vence_at, creada_at)
    values (j.company_id, j.auth_user_id, p_regla, p_tipo, p_clave, p_lead, left(p_titulo, 200), left(coalesce(p_motivo, ''), 300),
            p_payload, p_critica, p_vence, p_ahora)
    on conflict (company_id, para, clave) do nothing
    returning id into v_id;
    if v_id is null then
        return false;
    end if;

    if v_sola then
        update public.mia_propuestas set estado = 'hecha', decidida_at = p_ahora, resultado = public.mia_prop_ejecutar(v_id)
         where id = v_id;
    end if;

    if p_push then
        v_tit := case
            when v_sola and p_regla = 'R1' then 'Te agendé: ' || p_titulo
            when v_sola then p_titulo
            when p_regla = 'R1' then '¿Te agendo «' || p_titulo || '»?'
            when p_regla = 'R2' then '¿Te dejo «' || p_titulo || '» para ahora?'
            else 'Mia te pregunta: ' || p_titulo end;
        insert into public.panel_push_events (company_id, tipo, ref, datos, not_before, estado)
        values (j.company_id, 'dia', 'mia:' || v_id,
                jsonb_build_object('para', j.auth_user_id::text, 'clase', 'mia',
                                   'titulo', left(v_tit, 120),
                                   'cuerpo', left(p_motivo || case when v_sola then ' Si no va, lo deshaces en la daily.' else ' Lo apruebas en la daily.' end, 300),
                                   'url', '/panel/dia/daily'),
                p_ahora, 'pendiente')
        on conflict (company_id, tipo, ref) do nothing;
    end if;
    return true;
exception when others then
    raise warning 'mia_prop_crear %: %', p_clave, sqlerrm;
    return false;
end $$;
revoke execute on function public.mia_prop_crear(public.mia_jornada, text, text, text, text, text, text, jsonb, boolean, timestamptz, timestamptz, boolean) from public, anon, authenticated;

-- ── 3 · Las reglas ───────────────────────────────────────────────────────────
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

    for j in select * from public.mia_jornada loop
        if not public.avisos_recibe(j.auth_user_id, j.company_id) then continue; end if;

        -- R1 · Acordado con fecha y sin cita ese día (ni post-it de ese contacto ese día).
        for r in
            select q.lead_id, coalesce(nullif(l.name, ''), l.phone) as nombre,
                   coalesce(nullif(btrim(q.acordado ->> 'que'), ''), 'cita') as que,
                   (q.acordado ->> 'fecha')::date as fecha,
                   case when coalesce(q.acordado ->> 'hora', '') ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then (q.acordado ->> 'hora')::time end as hora
              from public.crm_quedo q
              join public.leads l on l.id = q.lead_id
             where q.company_id = j.company_id and q.acordado is not null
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

-- ── 4 · Desde el panel ───────────────────────────────────────────────────────
-- Lo que espera tu OK y lo que Mia hizo sola en las últimas 36 h.
create or replace function public.mia_propuestas_leer(p_company text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
    if auth.uid() is null or not public.is_member(p_company) then
        raise exception 'sin_permiso' using errcode = '42501';
    end if;
    return coalesce((select jsonb_agg(jsonb_build_object(
            'id', p.id, 'regla', p.regla, 'tipo', p.tipo, 'lead_id', p.lead_id, 'titulo', p.titulo,
            'motivo', p.motivo, 'critica', p.critica, 'estado', p.estado, 'creada_at', p.creada_at)
            order by p.estado <> 'pendiente', p.creada_at desc)
          from public.mia_propuestas p
         where p.company_id = p_company and p.para = auth.uid()
           and ((p.estado = 'pendiente' and p.vence_at > now())
                or (p.estado in ('hecha', 'aceptada') and coalesce(p.decidida_at, p.creada_at) > now() - interval '36 hours'))),
        '[]'::jsonb);
end $$;
revoke execute on function public.mia_propuestas_leer(text) from public, anon;
grant execute on function public.mia_propuestas_leer(text) to authenticated;

-- aceptar · descartar (las pendientes) · deshacer (las hechas o aceptadas).
create or replace function public.mia_propuesta_decidir(p_id uuid, p_accion text) returns text
language plpgsql security definer set search_path = public as $$
declare
    p public.mia_propuestas;
    v_res jsonb;
begin
    select * into p from public.mia_propuestas where id = p_id for update;
    if p.id is null or auth.uid() is null or p.para <> auth.uid() or not public.is_member(p.company_id) then
        raise exception 'sin_permiso' using errcode = '42501';
    end if;

    if p_accion = 'descartar' then
        if p.estado <> 'pendiente' then return p.estado; end if;
        update public.mia_propuestas set estado = 'descartada', decidida_at = now() where id = p_id;
        return 'descartada';
    elsif p_accion = 'aceptar' then
        if p.estado <> 'pendiente' then return p.estado; end if;
        if p.vence_at <= now() then
            update public.mia_propuestas set estado = 'vencida' where id = p_id;
            return 'vencida';
        end if;
        if p.tipo = 'etapa' then
            -- Con los permisos de quien acepta (crm_etapa_poner los revisa).
            perform public.crm_etapa_poner(p.company_id, p.lead_id, p.payload ->> 'etapa');
            v_res := jsonb_build_object('etapa', p.payload ->> 'etapa');
        else
            v_res := public.mia_prop_ejecutar(p_id);
        end if;
        update public.mia_propuestas set estado = 'aceptada', decidida_at = now(), resultado = v_res where id = p_id;
        return 'aceptada';
    elsif p_accion = 'deshacer' then
        if p.estado not in ('hecha', 'aceptada') then return p.estado; end if;
        if p.tipo = 'postit' and p.resultado ? 'tarea_id' then
            delete from public.asistente_tareas
             where id = (p.resultado ->> 'tarea_id')::uuid and auth_user_id = p.para and hecho_at is null;
        elsif p.tipo = 'mover' and p.resultado ? 'cuando_antes' then
            update public.asistente_tareas set cuando = (p.resultado ->> 'cuando_antes')::timestamptz
             where id = (p.resultado ->> 'tarea_id')::uuid and auth_user_id = p.para and hecho_at is null;
        elsif p.tipo = 'etapa' then
            -- Solo si sigue descartado: si alguien lo movió después, no se pisa.
            if exists (select 1 from public.crm_etapas e where e.company_id = p.company_id and e.lead_id = p.lead_id
                        and e.etapa = p.payload ->> 'etapa') then
                perform public.crm_etapa_poner(p.company_id, p.lead_id, null);
            end if;
        end if;
        update public.mia_propuestas set estado = 'deshecha', decidida_at = now() where id = p_id;
        return 'deshecha';
    end if;
    raise exception 'accion_invalida';
end $$;
revoke execute on function public.mia_propuesta_decidir(uuid, text) from public, anon;
grant execute on function public.mia_propuesta_decidir(uuid, text) to authenticated;

-- ── 5 · Cada 10 minutos ──────────────────────────────────────────────────────
do $$
begin
    if to_regprocedure('cron.schedule(text,text,text)') is not null then
        perform cron.unschedule(jobid) from cron.job where jobname = 'vendemia-mia-reglas';
        perform cron.schedule('vendemia-mia-reglas', '*/10 * * * *', 'select public.mia_reglas_tic()');
    end if;
end $$;

commit;

notify pgrst, 'reload schema';

-- Comprobar (debe dar 2 y 1):
--   select count(*) from information_schema.tables where table_name in ('mia_propuestas', 'mia_reglas_dia');
--   select count(*) from cron.job where jobname = 'vendemia-mia-reglas';
