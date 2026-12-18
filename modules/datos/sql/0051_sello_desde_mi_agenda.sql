-- ═══════════════════════════════════════════════════════════════════════════════
-- DATOS · 0051: el sello de la tarjeta también al cobrar desde Mi agenda
-- ═══════════════════════════════════════════════════════════════════════════════
--
-- 17-dic-2026 (Alvaro): «el sello se confirma SIEMPRE con el cobro, desde donde se cobre» (14-dic).
-- La Caja ya lo hace (components/panel/selloDeCita.ts): busca la tarjeta por el celular del cliente.
-- El barbero no ve ese celular (ClienteDelEquipo no lo trae), así que el enlace cita → tarjeta lo
-- hace la base y solo devuelve de quién es la tarjeta, nunca el número.
--
--   · mi_tarjeta_de_cita(company, cita): solo de una cita YA cobrada (pagado_por) y, si es empleado,
--     solo de las suyas (o sin barbero), como caja_premios. Devuelve las tarjetas activas de ese
--     celular (normalmente una), lo cobrado y si salió gratis con un premio (no suma, datos 0039).
--   · El sello lo pone después caja.registrar con la misma clave que la Caja (`cita-<id>`):
--     cobrada en los dos sitios, suma UNA vez. Y por ese camino sale el aviso «Ana vino» (0028).
--
-- Solo lee. Idempotente. Deshacer: 0051_sello_desde_mi_agenda_deshacer.sql
-- ═══════════════════════════════════════════════════════════════════════════════

create or replace function public.mi_tarjeta_de_cita(p_company text, p_cita text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
    v_rol   text := public.rol_en(p_company);
    v_ficha text := '';
    a       record;
    v_n     text;
    v_total numeric;
    v_gratis boolean;
    v_ids   jsonb;
begin
    if v_rol is null then raise exception 'No tienes acceso a este negocio.' using errcode = '42501'; end if;
    if v_rol = 'empleado' then v_ficha := coalesce(public.mi_empleado(p_company), ''); end if;

    select x.id, x.lead_id, x.employee_id, x.pagado_por into a
      from public.appointments x
     where x.company_id = p_company and x.id = p_cita
       and (v_rol <> 'empleado' or coalesce(x.employee_id, '') = '' or x.employee_id = v_ficha);
    if not found then return jsonb_build_object('status', 'no_encontrada'); end if;
    if coalesce(a.pagado_por, '') = '' then return jsonb_build_object('status', 'sin_cobrar'); end if;

    select right(regexp_replace(coalesce(l.phone, ''), '\D', '', 'g'), 9) into v_n
      from public.leads l where l.id = a.lead_id and l.company_id = p_company;
    if coalesce(length(v_n), 0) <> 9 then return jsonb_build_object('status', 'sin_celular'); end if;

    -- La persona (no sus líneas): caja.registrar ya elige la línea. Con su regla, para saber si es
    -- visita o compra (como caja.buscar).
    select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'rule_type', (public.loyalty_current_version(t.program_id)).rule_type)), '[]'::jsonb)
      into v_ids
      from (select distinct m.id, m.program_id
              from public.loyalty_contacts c
              join public.loyalty_members m on m.id = c.member_id and m.status = 'active' and m.parent_member_id is null
             where c.company_id = p_company and c.kind = 'phone' and c.value like '%' || v_n) t;
    if jsonb_array_length(v_ids) = 0 then return jsonb_build_object('status', 'sin_tarjeta'); end if;

    -- Las líneas ya llevan el precio con el premio descontado (caja_ticket / v2_premio_usar).
    select greatest(coalesce(sum(s.price), 0), 0) into v_total
      from public.appointment_services s where s.appointment_id = a.id;
    v_gratis := exists (select 1 from public.premios_en_cita u where u.appointment_id = a.id and u.company_id = p_company)
                and v_total <= 0;

    return jsonb_build_object('status', 'ok', 'miembros', v_ids, 'total', v_total, 'gratis', v_gratis);
end $$;

revoke execute on function public.mi_tarjeta_de_cita(text, text) from public, anon;
grant execute on function public.mi_tarjeta_de_cita(text, text) to authenticated;

notify pgrst, 'reload schema';

-- Comprobación: debe decir «sí».
select case when exists (select 1 from pg_proc where proname = 'mi_tarjeta_de_cita') then 'sí' else 'NO' end as mi_tarjeta_de_cita;
