-- Deshace la 0039. DESPUÉS, vuelve a correr modules/tu-pagina/sql/0031_cobrar_ticket_en_caja.sql
-- (devuelve «Cobrar» como estaba). Los descuentos ya hechos y sus canjes se quedan como están.
-- La tabla premios_en_cita no se borra: es el registro de quién usó qué.
begin;
drop trigger if exists v2_comision_con_premio on public.comisiones_congeladas;
drop function if exists public.v2_tg_comision_con_premio();
drop function if exists public.caja_premio_quitar(text, text);
drop function if exists public.caja_premio_usar(text, text, jsonb);
drop function if exists public.v2_premio_cita(text, text);
drop function if exists public.caja_premios(text, text[], text);
commit;
notify pgrst, 'reload schema';
