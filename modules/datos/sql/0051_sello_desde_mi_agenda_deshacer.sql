-- Deshacer datos 0051: Mi agenda vuelve a cobrar sin sumar el sello (la Caja sigue igual).
drop function if exists public.mi_tarjeta_de_cita(text, text);
notify pgrst, 'reload schema';
