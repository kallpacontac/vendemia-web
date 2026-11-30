-- ═══════════════════════════════════════════════════════════════════════════════
-- TU PÁGINA · 0041: el descuento por reservar aquí, comprobado con Google (opcional)
-- ═══════════════════════════════════════════════════════════════════════════════
--
-- 30-nov-2026 (Alvaro, The 24/7): con la 0038 el «−20 % por reservar aquí» es uno por CELULAR, y
-- basta otro número para repetirlo. Ahora el negocio elige en Mi página:
--   · secciones.descuentoWeb.google = false (de serie): como hasta hoy, por celular.
--   · secciones.descuentoWeb.google = true: el descuento solo se aplica si el cliente entró con su
--     cuenta de Google, y es uno por CUENTA (y también por celular). Sin Google reserva igual, a
--     precio normal.
-- Lo único que se guarda es la HUELLA de Google (sha256 con prefijo, la misma de fideliza 0028),
-- nunca el identificador ni el correo. La comprueba el servidor de la página (token firmado).
--
-- cita_srv_descuento_web(slug, codigo, telefono, google): la de 3 argumentos sigue (sin Google).
-- Necesita 0038. Idempotente. Deshacer: 0041_descuento_con_google_deshacer.sql.
-- ═══════════════════════════════════════════════════════════════════════════════

begin;

alter table public.descuentos_web add column if not exists google text;
do $$
begin
    if not exists (select 1 from pg_constraint where conname = 'descuentos_web_google_chk') then
        alter table public.descuentos_web add constraint descuentos_web_google_chk check (google is null or google ~ '^[0-9a-f]{64}$');
    end if;
end $$;
create unique index if not exists descuentos_web_google on public.descuentos_web (company_id, google) where google is not null;

-- ¿Sigue en pie la cita de un descuento ya dado? Cancelada o apartada vencida = no se usó.
create or replace function public.v2_descuento_vivo(p_cita text)
returns boolean language sql stable security definer set search_path = public as $$
    select exists (select 1 from public.appointments a where a.id = p_cita
                    and (a.status in ('confirmed', 'completed', 'no_show')
                         or (a.status = 'pending_payment' and public.v2_ocupa_hora(a.status, a.created_at))));
$$;
revoke execute on function public.v2_descuento_vivo(text) from public, anon, authenticated;

create or replace function public.cita_srv_descuento_web(p_slug text, p_codigo text, p_telefono text, p_google text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
    v_pag    public.tu_pagina;
    v_pct    integer;
    v_tel    text := public.v2_telefono(p_telefono);
    v_google text := nullif(lower(btrim(coalesce(p_google, ''))), '');
    v_pide   boolean;
    v_cita   public.appointments;
    v_prev   public.descuentos_web;
    v_antes  numeric;
    v_total  numeric;
begin
    perform public.loyalty_srv_check();
    if v_google is not null and v_google !~ '^[0-9a-f]{64}$' then v_google := null; end if;
    select * into v_pag from public.tu_pagina where slug = lower(p_slug) and publicada;
    if not found then return jsonb_build_object('status', 'not_found'); end if;
    v_pct := public.v2_descuento_web_pct(v_pag.secciones);
    if v_pct is null then return jsonb_build_object('status', 'sin_descuento'); end if;
    if coalesce(v_tel, '') = '' then return jsonb_build_object('status', 'not_found'); end if;
    v_pide := coalesce((v_pag.secciones #>> '{descuentoWeb,google}')::boolean, false);
    if v_pide and v_google is null then return jsonb_build_object('status', 'sin_google'); end if;
    if not v_pide then v_google := null; end if;

    perform pg_advisory_xact_lock(hashtext('tu_pagina:' || v_pag.company_id));
    select a.* into v_cita
    from public.pagina_idem i
    join public.appointments a on a.id = i.ref_id and a.company_id = i.company_id
    join public.leads l on l.id = a.lead_id and l.company_id = a.company_id
    where i.company_id = v_pag.company_id and i.codigo = upper(btrim(p_codigo))
      and l.phone = v_tel and coalesce(a.slot_end, '') <> '' and a.status in ('confirmed', 'pending_payment');
    if v_cita.id is null then return jsonb_build_object('status', 'not_found'); end if;

    -- Por celular (como la 0038)…
    select * into v_prev from public.descuentos_web where company_id = v_pag.company_id and telefono = v_tel;
    if found then
        if v_prev.appointment_id = v_cita.id then
            return jsonb_build_object('status', 'ok', 'pct', v_prev.pct, 'precio_antes', v_prev.precio_antes, 'precio', v_prev.precio, 'repetido', true);
        end if;
        if public.v2_descuento_vivo(v_prev.appointment_id) then return jsonb_build_object('status', 'usado'); end if;
    end if;
    -- …y por cuenta de Google: otro celular con la misma cuenta tampoco vale.
    if v_google is not null then
        select * into v_prev from public.descuentos_web where company_id = v_pag.company_id and google = v_google;
        if found and v_prev.telefono <> v_tel then
            if public.v2_descuento_vivo(v_prev.appointment_id) then return jsonb_build_object('status', 'usado'); end if;
            -- El de antes no se usó (cancelada o vencida): queda libre para esta.
            delete from public.descuentos_web where company_id = v_pag.company_id and telefono = v_prev.telefono;
        end if;
    end if;

    select coalesce(sum(price), 0) into v_antes from public.appointment_services where appointment_id = v_cita.id;
    if v_antes <= 0 then return jsonb_build_object('status', 'sin_precio'); end if;
    update public.appointment_services set price = round(price * (100 - v_pct) / 100.0, 2) where appointment_id = v_cita.id;
    select coalesce(sum(price), 0) into v_total from public.appointment_services where appointment_id = v_cita.id;

    insert into public.descuentos_web (company_id, telefono, appointment_id, pct, precio_antes, precio, google)
    values (v_pag.company_id, v_tel, v_cita.id, v_pct, v_antes, v_total, v_google)
    on conflict (company_id, telefono) do update
        set appointment_id = excluded.appointment_id, pct = excluded.pct, precio_antes = excluded.precio_antes,
            precio = excluded.precio, google = excluded.google, created_at = now();
    return jsonb_build_object('status', 'ok', 'pct', v_pct, 'precio_antes', v_antes, 'precio', v_total, 'repetido', false);
end $$;
revoke execute on function public.cita_srv_descuento_web(text, text, text, text) from public, authenticated;
grant execute on function public.cita_srv_descuento_web(text, text, text, text) to anon;

-- La de la 0038 (sin Google): la misma regla, sin cuenta.
create or replace function public.cita_srv_descuento_web(p_slug text, p_codigo text, p_telefono text)
returns jsonb language sql security definer set search_path = public as $$
    select public.cita_srv_descuento_web(p_slug, p_codigo, p_telefono, null);
$$;
revoke execute on function public.cita_srv_descuento_web(text, text, text) from public, authenticated;
grant execute on function public.cita_srv_descuento_web(text, text, text) to anon;

commit;

notify pgrst, 'reload schema';

-- Comprobación: debe decir true, true.
select to_regprocedure('public.cita_srv_descuento_web(text, text, text, text)') is not null as con_google,
       exists (select 1 from information_schema.columns where table_name = 'descuentos_web' and column_name = 'google') as columna;
