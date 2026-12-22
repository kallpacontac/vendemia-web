-- Deshace la 0053 («Lo que quedó»). Los resúmenes se pierden; se vuelven a generar si se corre otra vez.
begin;
drop function if exists public.crm_quedo_guardar(text, text, text, text, jsonb, timestamptz);
drop function if exists public.crm_quedo_leer(text, text[]);
drop table if exists public.crm_quedo;
commit;
notify pgrst, 'reload schema';
