-- Deshace avisos 0009. Los post-its quedan; se pierden su tipo, duración, lugar,
-- enlace de Meet y la rutina de cada persona.
begin;
select cron.unschedule(jobid) from cron.job where jobname = 'vendemia-asistente-rutina';
drop function if exists public.asistente_rutina_preparar(text);
drop function if exists public.asistente_rutina_generar(date, integer, text, uuid);
alter table public.asistente_tablero drop constraint if exists asistente_tablero_rutina_chk;
alter table public.asistente_tablero drop column if exists rutina;
alter table public.asistente_tareas drop constraint if exists asistente_tareas_rutina_uq;
alter table public.asistente_tareas
    drop column if exists rutina_clave,
    drop column if exists enlace,
    drop column if exists lugar,
    drop column if exists duracion_min,
    drop column if exists tipo;
commit;
