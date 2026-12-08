-- Deshace la 0048: «Al abrir» pasa a hora fija 9:00. Después vuelve a correr la 0047
-- (repone recordatorios_ajustes_leer, el guardar con hora y recordatorios_encolar de la 0047).
update public.recordatorios_ajustes set hora = 9 where hora is null;
alter table public.recordatorios_ajustes alter column hora set default 9;
alter table public.recordatorios_ajustes alter column hora set not null;
drop function if exists public.recordatorio_horario_semana(text);
drop function if exists public.recordatorio_tramo(text, date);
