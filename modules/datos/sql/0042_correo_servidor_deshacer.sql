-- Deshace la 0042 (funciones de servidor del correo). Las tablas de la 0041 se quedan.
begin;
drop function if exists public.correo_srv_guardar_cuenta(text, jsonb);
drop function if exists public.correo_srv_borrar_cuenta(text);
drop function if exists public.correo_srv_cuentas(text);
drop function if exists public.correo_srv_marcar(text, jsonb);
drop function if exists public.correo_srv_guardar(text, jsonb);
drop function if exists public.correo_srv_ultima(text, text);
drop function if exists public.correo_srv_negocio(text);
commit;
notify pgrst, 'reload schema';
