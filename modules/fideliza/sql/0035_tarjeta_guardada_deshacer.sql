-- Deshace 0035_tarjeta_guardada.sql. Los sellos de regalo ya dados se quedan en las tarjetas
-- (son movimientos del libro, created_by 'guardar'); solo se pierde el registro de quién la guardó.
begin;
drop function if exists public.loyalty_alcance(text);
drop function if exists public.loyalty_srv_tarjeta_guardada(text, text);
drop function if exists public.loyalty_srv_guardar_estado(text);
drop function if exists public.loyalty_regalo_guardar_huella(public.loyalty_members);
drop function if exists public.loyalty_regalo_guardar_vivo(text);
drop table if exists public.loyalty_regalo_guardar;
drop table if exists public.loyalty_tarjeta_guardada;
commit;
notify pgrst, 'reload schema';
