-- Deshace la 0046 (recordatorios de mantenimiento). Borra los ajustes y el historial de envíos.
drop function if exists public.recordatorios_srv_encolar();
drop function if exists public.recordatorio_marcar(text, text, text, text, text);
drop function if exists public.recordatorios_de_hoy(text);
drop function if exists public.recordatorio_servicio_guardar(text, text, integer, boolean);
drop function if exists public.recordatorio_servicio_leer(text, text);
drop function if exists public.recordatorios_ajustes_guardar(text, text, integer, text, integer);
drop function if exists public.recordatorios_ajustes_leer(text);
drop function if exists public.recordatorios_pendientes_de(text, date);
drop function if exists public.recordatorio_hora();
drop function if exists public.recordatorio_hoy();
drop function if exists public.recordatorio_mensaje_serie();
drop table if exists public.recordatorios;
drop table if exists public.recordatorios_servicio;
drop table if exists public.recordatorios_ajustes;
