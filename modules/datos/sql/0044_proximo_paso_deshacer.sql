-- DATOS · 0044 deshacer: quita próximo paso, responsable, notas internas y vincular.
-- Después, vuelve a correr la 0043 para que bandeja_marcar, bandeja_contacto,
-- bandeja_contactos_leer y correo_hilos queden como estaban.
begin;
drop function if exists public.correo_vincular(text, text, text);
drop function if exists public.bandeja_nota_borrar(text, bigint);
drop function if exists public.bandeja_notas_leer(text, text);
drop function if exists public.bandeja_nota_poner(text, text, text);
drop function if exists public.bandeja_equipo(text);
drop function if exists public.bandeja_nombre_de(text, text);
drop table if exists public.bandeja_notas;
alter table public.bandeja_contactos drop constraint if exists bandeja_paso;
alter table public.bandeja_contactos drop column if exists paso, drop column if exists paso_vence,
    drop column if exists responsable, drop column if exists revisado_at;
commit;
notify pgrst, 'reload schema';
