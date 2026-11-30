-- Permite registrar transferencias con foto desde Mi agenda cuando no hay celular de cobros.
-- Después de lector 0004. Deshacer: 0005_transferencia_del_barbero_deshacer.sql.

begin;

create or replace function public.empleado_cobrar_saldo(p_company text, p_appointment text, p_metodo text, p_foto jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
    v_ficha   text := public.v2_empleado_puede_cobrar(p_company);
    v_metodo  text := btrim(coalesce(p_metodo, ''));
    v_cita    public.appointments;
    v_item    text;
    v_total   numeric;
    v_pagado  numeric;
    v_falta   numeric;
    v_hay     boolean := p_foto is not null and jsonb_typeof(p_foto) = 'object'
                         and (btrim(coalesce(p_foto->>'url', '')) <> '' or btrim(coalesce(p_foto->>'hash', '')) <> '');
    v_foto    jsonb;
    v_pago_id text;
    v_r       jsonb;
begin
    if v_metodo not in ('cash', 'yape', 'plin', 'bank_transfer') then raise exception 'Elige cómo te pagaron: efectivo, Yape, Plin o transferencia.'; end if;
    if v_metodo <> 'cash' and public.lector_conectado(p_company) then
        raise exception 'Con el celular de cobros conectado, elige el pago que llegó o toca «No llegó el pago».';
    end if;
    -- La foto es obligatoria para pagos digitales. En efectivo depende de la configuración del negocio.
    if not v_hay and not (v_metodo = 'cash'
                          and coalesce((select efectivo_foto from public.cobro_ajustes where company_id = p_company), 'obligatoria') = 'opcional') then
        raise exception 'Para cobrar necesitas la foto del comprobante o del efectivo que recibiste.';
    end if;
    perform pg_advisory_xact_lock(hashtext('tu_pagina:' || p_company));

    select * into v_cita from public.appointments where id = p_appointment and company_id = p_company;
    if not found then raise exception 'Eso no existe en este negocio.'; end if;
    if coalesce(v_cita.employee_id, '') <> '' and v_cita.employee_id is distinct from nullif(v_ficha, '') then
        raise exception 'Esa no es tuya: la cobra quien la atiende o la caja.' using errcode = '42501';
    end if;
    if v_cita.status not in ('pending_payment', 'confirmed', 'completed') then
        raise exception 'Está cancelada: no se le cobra nada.';
    end if;
    if coalesce(v_cita.pagado_por, '') <> '' then raise exception 'Ya está cobrada completa.'; end if;
    if v_cita.status = 'pending_payment' then
        select s.catalog_item_id into v_item from public.appointment_services s
         where s.appointment_id = v_cita.id order by s.sort_order limit 1;
        if not public.v2_es_cancha(p_company, coalesce(v_item, '')) then
            raise exception 'Está apartada, todavía sin confirmar: la confirma la caja.';
        end if;
    end if;

    if v_hay then v_foto := public.v2_foto_pago_validar(p_company, v_metodo, p_foto); end if;

    select coalesce(sum(s.price), 0) into v_total from public.appointment_services s where s.appointment_id = v_cita.id;
    select coalesce(sum(p.amount), 0) into v_pagado from public.pending_payments p
     where p.company_id = p_company and p.appointment_id = v_cita.id;
    v_falta := v_total - v_pagado;
    if v_falta <= 0 then raise exception 'No le falta nada por pagar.'; end if;

    v_r := public.v2_comprobante_aplicar(v_cita, v_falta, v_metodo,
                                         coalesce(nullif(v_foto->>'op', ''), 'empleado:' || gen_random_uuid()),
                                         coalesce(v_foto->>'hash', ''), coalesce(v_foto->>'url', ''), 'panel');
    if v_r->>'resultado' = 'sin_sitio' then
        raise exception 'No se puede confirmar: %. Que la caja la mueva a otra hora.', v_r->>'motivo';
    end if;
    if v_foto is not null then
        select id into v_pago_id from public.pending_payments
         where company_id = p_company and appointment_id = v_cita.id and image_hash = v_foto->>'hash' limit 1;
        perform public.v2_foto_pago_guardar(p_company, 'appointment', v_cita.id, v_pago_id, 'empleado', v_foto, v_metodo, v_falta);
    end if;
    return v_r || jsonb_build_object('cobrado', v_falta, 'metodo', v_metodo);
end $$;
revoke execute on function public.empleado_cobrar_saldo(text, text, text, jsonb) from public, anon;
grant execute on function public.empleado_cobrar_saldo(text, text, text, jsonb) to authenticated;

commit;

notify pgrst, 'reload schema';
