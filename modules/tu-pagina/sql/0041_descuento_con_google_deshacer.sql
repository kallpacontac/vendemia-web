-- Deshace tu-pagina 0041: el descuento vuelve a ser solo por celular (la función de la 0038).
-- La cuenta de Google guardada en descuentos_web se pierde; los descuentos dados siguen.
begin;
create or replace function public.cita_srv_descuento_web(p_slug text, p_codigo text, p_telefono text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
    v_pag   public.tu_pagina;
    v_pct   integer;
    v_tel   text := public.v2_telefono(p_telefono);
    v_cita  public.appointments;
    v_prev  public.descuentos_web;
    v_viva  boolean;
    v_antes numeric;
    v_total numeric;
begin
    perform public.loyalty_srv_check();
    select * into v_pag from public.tu_pagina where slug = lower(p_slug) and publicada;
    if not found then return jsonb_build_object('status', 'not_found'); end if;
    v_pct := public.v2_descuento_web_pct(v_pag.secciones);
    if v_pct is null then return jsonb_build_object('status', 'sin_descuento'); end if;
    if coalesce(v_tel, '') = '' then return jsonb_build_object('status', 'not_found'); end if;

    perform pg_advisory_xact_lock(hashtext('tu_pagina:' || v_pag.company_id));
    -- La cita recién hecha en la página, de ESE celular, sin grupo (las de grupo no tienen fin).
    select a.* into v_cita
    from public.pagina_idem i
    join public.appointments a on a.id = i.ref_id and a.company_id = i.company_id
    join public.leads l on l.id = a.lead_id and l.company_id = a.company_id
    where i.company_id = v_pag.company_id and i.codigo = upper(btrim(p_codigo))
    and l.phone = v_tel and coalesce(a.slot_end, '') <> '' and a.status in ('confirmed', 'pending_payment');
    if v_cita.id is null then return jsonb_build_object('status', 'not_found'); end if;

    select * into v_prev from public.descuentos_web where company_id = v_pag.company_id and telefono = v_tel;
    if found then
        if v_prev.appointment_id = v_cita.id then
            return jsonb_build_object('status', 'ok', 'pct', v_prev.pct, 'precio_antes', v_prev.precio_antes, 'precio', v_prev.precio, 'repetido', true);
        end if;
        -- ¿Sigue en pie la cita del descuento anterior? Cancelada o apartada vencida = no se usó.
        select exists (select 1 from public.appointments a where a.id = v_prev.appointment_id
                        and (a.status in ('confirmed', 'completed', 'no_show')
                            or (a.status = 'pending_payment' and public.v2_ocupa_hora(a.status, a.created_at))))
        into v_viva;
        if v_viva then return jsonb_build_object('status', 'usado'); end if;
    end if;

    select coalesce(sum(price), 0) into v_antes from public.appointment_services where appointment_id = v_cita.id;
    if v_antes <= 0 then return jsonb_build_object('status', 'sin_precio'); end if;
    update public.appointment_services set price = round(price * (100 - v_pct) / 100.0, 2) where appointment_id = v_cita.id;
    select coalesce(sum(price), 0) into v_total from public.appointment_services where appointment_id = v_cita.id;

    insert into public.descuentos_web (company_id, telefono, appointment_id, pct, precio_antes, precio)
    values (v_pag.company_id, v_tel, v_cita.id, v_pct, v_antes, v_total)
    on conflict (company_id, telefono) do update
        set appointment_id = excluded.appointment_id, pct = excluded.pct, precio_antes = excluded.precio_antes,
            precio = excluded.precio, created_at = now();
    return jsonb_build_object('status', 'ok', 'pct', v_pct, 'precio_antes', v_antes, 'precio', v_total, 'repetido', false);
end $$;
revoke execute on function public.cita_srv_descuento_web(text, text, text) from public, authenticated;
grant execute on function public.cita_srv_descuento_web(text, text, text) to anon;
drop function if exists public.cita_srv_descuento_web(text, text, text, text);
drop function if exists public.v2_descuento_vivo(text);
drop index if exists public.descuentos_web_google;
alter table public.descuentos_web drop constraint if exists descuentos_web_google_chk;
alter table public.descuentos_web drop column if exists google;
commit;
notify pgrst, 'reload schema';
