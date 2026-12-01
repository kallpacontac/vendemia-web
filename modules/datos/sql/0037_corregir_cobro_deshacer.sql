-- Deshace datos 0037 (corregir un cobro). Las correcciones ya hechas se quedan hechas: esto solo
-- quita las funciones y el historial. Borra `cobros_corregidos`: si quieres guardarlo, cópialo antes.
begin;
drop function if exists public.caja_corregir_cobro(text, text, text, text, text, text);
drop function if exists public.caja_cobro_detalle(text, text);
drop function if exists public.v2_boleta_de_cita(text, text);
drop function if exists public.v2_origen_pago(public.pending_payments);
drop table if exists public.cobros_corregidos;
commit;
notify pgrst, 'reload schema';
