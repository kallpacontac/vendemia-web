-- Repone el régimen de lector 0005, incluido el cobro manual del equipo.

begin;

create or replace function public.lector_quien_cobra(p_company text)
returns text language plpgsql stable security definer set search_path = public as $$
declare
    v_rol text := public.rol_en(p_company);
begin
    if v_rol is null then raise exception 'No tienes acceso a este negocio.' using errcode = '42501'; end if;
    if v_rol in ('dueno', 'admin') then return null; end if;
    if v_rol = 'empleado' then return coalesce(public.v2_empleado_puede_cobrar(p_company), ''); end if;
    raise exception 'No puedes cobrar en este negocio.' using errcode = '42501';
end $$;
revoke execute on function public.lector_quien_cobra(text) from public, anon, authenticated;

drop function if exists public.lector_equipo_habilitado(text);
drop function if exists public.lector_equipo_activo(text);
grant execute on function public.empleado_cobrar_saldo(text, text, text, jsonb) to authenticated;

commit;

notify pgrst, 'reload schema';
