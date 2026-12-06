-- Deshace la 0041 (correo en la bandeja). Borra las cuentas conectadas y TODOS los correos guardados.
begin;
select cron.unschedule(jobid) from cron.job where jobname = 'vendemia-correo';
drop function if exists public.correo_disparar();
drop function if exists public.correo_hilo(text, text);
drop function if exists public.correo_hilos(text);
drop function if exists public.correo_estado(text);
drop function if exists public.correo_autorizar(text);
drop table if exists public.correos;
drop table if exists public.correo_cuentas;
commit;
notify pgrst, 'reload schema';
