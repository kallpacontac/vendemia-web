-- Deshace la 0043 (bandeja ordenada). Los correos se quedan; se pierde su tipo, las etiquetas y el «hecho».
-- correo_hilos y correo_srv_guardar vuelven a la versión de la 0041 / 0042: córrelas después de esto.
begin;
drop function if exists public.bandeja_marcar(text, text, jsonb);
drop function if exists public.bandeja_contacto(text, text);
drop function if exists public.bandeja_contactos_leer(text);
drop function if exists public.correo_tipo_poner(text, text, text);
drop function if exists public.bandeja_autorizar(text, text);
drop function if exists public.bandeja_limpiar_etiquetas(jsonb);
drop table if exists public.bandeja_contactos;
drop index if exists public.correos_tipo;
alter table public.correos drop constraint if exists correos_tipo;
alter table public.correos drop column if exists tipo;
commit;
notify pgrst, 'reload schema';
