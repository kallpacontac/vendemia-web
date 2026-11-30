-- Después de lector 0005. El equipo solo confirma pagos recibidos por un lector activo.
-- La foto del ticket queda disponible en Caja. El cobro manual se registra en Caja.

begin;

revoke execute on function public.empleado_cobrar_saldo(text, text, text, jsonb) from public, anon, authenticated;

-- La misma ventana de señal de Configuración › Celular de cobros.
create or replace function public.lector_equipo_activo(p_company text)
returns boolean language sql stable security definer set search_path = public as $$
    select exists (
        select 1 from public.lector_dispositivos
         where company_id = p_company and revocado_at is null
           and greatest(ultimo_latido, ultimo_aviso) > now() - interval '30 minutes'
    );
$$;
revoke execute on function public.lector_equipo_activo(text) from public, anon, authenticated;

create or replace function public.lector_equipo_habilitado(p_company text)
returns boolean language sql stable security definer set search_path = public as $$
    select coalesce(public.rol_en(p_company) = 'empleado', false)
       and public.agenda_en_nube(p_company)
       and public.v2_empleado_cobra(p_company)
       and public.lector_equipo_activo(p_company);
$$;
revoke execute on function public.lector_equipo_habilitado(text) from public, anon;
grant execute on function public.lector_equipo_habilitado(text) to authenticated;

-- Puerta común a la lista del lector, la confirmación y la entrega de evidencia pendiente.
create or replace function public.lector_quien_cobra(p_company text)
returns text language plpgsql stable security definer set search_path = public as $$
declare
    v_rol text := public.rol_en(p_company);
    v_ficha text;
begin
    if v_rol is null then raise exception 'No tienes acceso a este negocio.' using errcode = '42501'; end if;
    if v_rol in ('dueno', 'admin') then return null; end if;
    if v_rol = 'empleado' then
        v_ficha := public.v2_empleado_puede_cobrar(p_company);
        if not public.lector_equipo_activo(p_company) then
            raise exception 'El lector no está activo. El pago se confirma en Caja.' using errcode = '42501';
        end if;
        return coalesce(v_ficha, '');
    end if;
    raise exception 'No puedes cobrar en este negocio.' using errcode = '42501';
end $$;
revoke execute on function public.lector_quien_cobra(text) from public, anon, authenticated;

commit;

notify pgrst, 'reload schema';
