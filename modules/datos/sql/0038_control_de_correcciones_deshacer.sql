-- Deshace datos 0038: vuelve la caja_corregir_cobro de la 0037 (sin motivo obligatorio ni interruptor
-- del administrador). El historial cobros_corregidos (0037) se queda.
begin;
drop function if exists public.admin_permisos_guardar(text, boolean);
drop function if exists public.admin_permisos(text);
drop function if exists public.caja_correcciones_del_dia(text, text);
do $$
begin
    if to_regprocedure('public.v2_corregir_cobro_base(text, text, text, text, text, text)') is not null then
        drop function if exists public.caja_corregir_cobro(text, text, text, text, text, text);
        alter function public.v2_corregir_cobro_base(text, text, text, text, text, text) rename to caja_corregir_cobro;
    end if;
end $$;
revoke execute on function public.caja_corregir_cobro(text, text, text, text, text, text) from public, anon;
grant  execute on function public.caja_corregir_cobro(text, text, text, text, text, text) to authenticated;
drop function if exists public.v2_nombre_usuario(text, uuid);
drop function if exists public.v2_admin_corrige(text);
alter table public.cobro_ajustes drop column if exists admin_corrige_at, drop column if exists admin_corrige_por,
    drop column if exists admin_corrige;
commit;
notify pgrst, 'reload schema';
