-- Deshace modules/avisos/sql/0008_tablero_de_postits.sql.
-- ⚠️ Se pierden el orden a mano, las columnas propias y los adjuntos de los
-- post-its (los ficheros siguen en Cloudinary). Los post-its quedan.
begin;

drop table if exists public.asistente_tablero;

alter table public.asistente_tareas drop constraint if exists asistente_tareas_adjuntos_chk;
alter table public.asistente_tareas drop constraint if exists asistente_tareas_columna_chk;
alter table public.asistente_tareas
    drop column if exists adjuntos,
    drop column if exists columna,
    drop column if exists orden;

commit;
