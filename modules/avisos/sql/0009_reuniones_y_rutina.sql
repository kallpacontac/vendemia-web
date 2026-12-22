-- ════════════════════════════════════════════════════════════════════════════
-- avisos 0009 · Reuniones, llamadas y eventos dictados, y la rutina (21-dic-2026)
-- ════════════════════════════════════════════════════════════════════════════
--
-- «Eventos, actividades, tareas, reuniones, también dictándolo con fecha y todo»
-- y «configurar el día dictándolo» (Alvaro, 21-dic). En «Mi día»:
--
--   · asistente_tareas.tipo          tarea · reunion · llamada · evento.
--   · asistente_tareas.duracion_min  cuánto dura (la reunión 60, la llamada 15…).
--   · asistente_tareas.lugar         dónde, si no es por Meet.
--   · asistente_tareas.enlace        el Meet que creó Google Calendar.
--   · asistente_tareas.rutina_clave  '<id de la rutina>:<día>' si salió de la rutina:
--                                    el mismo día no se crea dos veces.
--   · asistente_tablero.rutina       lo que se repite: [{id, titulo, detalle, dias
--                                    (1 = lunes … 7 = domingo), hora, duracion_min,
--                                    tipo, color, aviso_min}].
--
-- La rutina se vuelve post-its de verdad (con su aviso, por el trigger de la 0007):
--   · al guardarla, los de hoy y mañana (asistente_rutina_preparar, desde el panel);
--   · cada noche a las 00:05 de Lima, los de mañana (pg_cron).
--   Así cada día se crea una sola vez, y uno que borraste no vuelve a salir.
--
-- Requiere avisos 0007 y 0008. Se puede correr más de una vez.
-- Deshacer: 0009_reuniones_y_rutina_deshacer.sql
begin;

alter table public.asistente_tareas
    add column if not exists tipo         text not null default 'tarea',
    add column if not exists duracion_min integer,
    add column if not exists lugar        text,
    add column if not exists enlace       text,
    add column if not exists rutina_clave text;

alter table public.asistente_tareas drop constraint if exists asistente_tareas_tipo_chk;
alter table public.asistente_tareas add constraint asistente_tareas_tipo_chk
    check (tipo in ('tarea', 'reunion', 'llamada', 'evento'));
alter table public.asistente_tareas drop constraint if exists asistente_tareas_duracion_chk;
alter table public.asistente_tareas add constraint asistente_tareas_duracion_chk
    check (duracion_min is null or duracion_min between 5 and 1440);
alter table public.asistente_tareas drop constraint if exists asistente_tareas_lugar_chk;
alter table public.asistente_tareas add constraint asistente_tareas_lugar_chk
    check (lugar is null or char_length(lugar) <= 200);
alter table public.asistente_tareas drop constraint if exists asistente_tareas_enlace_chk;
alter table public.asistente_tareas add constraint asistente_tareas_enlace_chk
    check (enlace is null or (char_length(enlace) <= 300 and enlace ~ '^https://'));
alter table public.asistente_tareas drop constraint if exists asistente_tareas_rutina_chk;
alter table public.asistente_tareas add constraint asistente_tareas_rutina_chk
    check (rutina_clave is null or char_length(rutina_clave) <= 80);

-- Los null no chocan entre sí: solo cuentan los que salieron de la rutina.
alter table public.asistente_tareas drop constraint if exists asistente_tareas_rutina_uq;
alter table public.asistente_tareas add constraint asistente_tareas_rutina_uq
    unique (company_id, auth_user_id, rutina_clave);

alter table public.asistente_tablero
    add column if not exists rutina jsonb not null default '[]'::jsonb;
alter table public.asistente_tablero drop constraint if exists asistente_tablero_rutina_chk;
alter table public.asistente_tablero add constraint asistente_tablero_rutina_chk
    check (jsonb_typeof(rutina) = 'array' and jsonb_array_length(rutina) <= 30 and pg_column_size(rutina) <= 12000);

-- ── La rutina → post-its, de p_desde y los p_dias siguientes ─────────────────
-- Sin p_company / p_user: para todos. Lo de hoy cuya hora ya pasó no se crea.
create or replace function public.asistente_rutina_generar(
    p_desde date, p_dias integer, p_company text default null, p_user uuid default null)
returns integer
language plpgsql security definer set search_path = public as $$
declare
    v_hoy date := (now() at time zone 'America/Lima')::date;
    n integer;
begin
    with items as (
        select b.company_id, b.auth_user_id, i
          from public.asistente_tablero b
         cross join lateral jsonb_array_elements(case when jsonb_typeof(b.rutina) = 'array' then b.rutina else '[]'::jsonb end) i
         where (p_company is null or b.company_id = p_company)
           and (p_user is null or b.auth_user_id = p_user)
           and jsonb_typeof(i) = 'object'
           and coalesce(i ->> 'id', '') ~ '^[a-z0-9-]{1,40}$'
           and char_length(btrim(coalesce(i ->> 'titulo', ''))) between 1 and 120
    ), dias as (
        select it.*, (p_desde + k) as d,
               case when coalesce(it.i ->> 'hora', '') ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then (it.i ->> 'hora')::time end as hora
          from items it
         cross join generate_series(0, greatest(least(p_dias, 14), 1) - 1) k
         where exists (
               select 1 from jsonb_array_elements_text(case when jsonb_typeof(it.i -> 'dias') = 'array' then it.i -> 'dias' else '[]'::jsonb end) x
                where x = extract(isodow from p_desde + k)::int::text)
    ), filas as (
        select dd.*, ((dd.d + coalesce(dd.hora, time '09:00')) at time zone 'America/Lima') as cuando
          from dias dd
    )
    insert into public.asistente_tareas
        (company_id, auth_user_id, titulo, detalle, color, cuando, aviso_min, tipo, duracion_min, rutina_clave)
    select f.company_id, f.auth_user_id,
           btrim(f.i ->> 'titulo'),
           left(coalesce(f.i ->> 'detalle', ''), 1500),
           case when f.i ->> 'color' in ('amarillo', 'rojo', 'azul', 'verde', 'morado', 'gris') then f.i ->> 'color' else 'amarillo' end,
           f.cuando,
           case when f.hora is null then null
                when coalesce(f.i ->> 'aviso_min', '') ~ '^[0-9]{1,4}$' then least((f.i ->> 'aviso_min')::int, 1440)
                else 10 end,
           case when f.i ->> 'tipo' in ('tarea', 'reunion', 'llamada', 'evento') then f.i ->> 'tipo' else 'tarea' end,
           case when f.hora is not null and coalesce(f.i ->> 'duracion_min', '') ~ '^[0-9]{1,4}$'
                     and (f.i ->> 'duracion_min')::int between 5 and 1440 then (f.i ->> 'duracion_min')::int end,
           (f.i ->> 'id') || ':' || to_char(f.d, 'YYYY-MM-DD')
      from filas f
     where not (f.d = v_hoy and f.hora is not null and f.cuando < now())
    on conflict (company_id, auth_user_id, rutina_clave) do nothing;
    get diagnostics n = row_count;
    return n;
end $$;
revoke execute on function public.asistente_rutina_generar(date, integer, text, uuid) from public, anon, authenticated;

-- Desde el panel, al guardar la rutina: los de hoy y mañana de quien la guarda.
create or replace function public.asistente_rutina_preparar(p_company text) returns integer
language plpgsql security definer set search_path = public as $$
begin
    if auth.uid() is null or not public.is_member(p_company) then
        raise exception 'sin_permiso' using errcode = '42501';
    end if;
    return public.asistente_rutina_generar((now() at time zone 'America/Lima')::date, 2, p_company, auth.uid());
end $$;
revoke execute on function public.asistente_rutina_preparar(text) from public, anon;
grant execute on function public.asistente_rutina_preparar(text) to authenticated;

-- 05:05 UTC = 00:05 de Lima: los de mañana de todos.
select cron.unschedule(jobid) from cron.job where jobname = 'vendemia-asistente-rutina';
select cron.schedule('vendemia-asistente-rutina', '5 5 * * *',
    $$select public.asistente_rutina_generar((now() at time zone 'America/Lima')::date + 1, 1)$$);

commit;

-- Comprobar (debe dar 5 filas, 1 y 1):
--   select column_name from information_schema.columns
--    where table_name = 'asistente_tareas' and column_name in ('tipo', 'duracion_min', 'lugar', 'enlace', 'rutina_clave');
--   select count(*) from information_schema.columns where table_name = 'asistente_tablero' and column_name = 'rutina';
--   select count(*) from cron.job where jobname = 'vendemia-asistente-rutina';
