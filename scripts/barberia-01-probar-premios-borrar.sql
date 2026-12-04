-- ═══════════════════════════════════════════════════════════════════════════════
-- barberia-01 (demo) · BORRAR lo de scripts/barberia-01-probar-premios.sql
-- ═══════════════════════════════════════════════════════════════════════════════
--   Solo en barberia-01 y solo los celulares de prueba 900102001–006 y 900102011–014: sus tarjetas,
--   los cobros que les hiciste y su ficha de cliente. El club y «Regala una visita» se quedan.
-- ═══════════════════════════════════════════════════════════════════════════════

begin;

do $$
declare
    co      constant text := 'barberia-01';
    v_user  text;
    v_leads text[];
    v_citas text[];
    r       record;
begin
    select m.auth_user_id::text into v_user from public.memberships m
     where m.company_id = co and m.role = 'owner' and m.auth_user_id is not null limit 1;
    if v_user is null then select p.auth_user_id::text into v_user from public.platform_admins p limit 1; end if;
    perform set_config('request.jwt.claim.sub', v_user, true);
    perform set_config('request.jwt.claims', jsonb_build_object('sub', v_user, 'role', 'authenticated')::text, true);

    for r in select distinct coalesce(m.parent_member_id, m.id) as id
               from public.loyalty_contacts c join public.loyalty_members m on m.id = c.member_id
              where c.company_id = co and c.kind = 'phone' and c.value ~ '^\+519001020(0[1-6]|1[1-4])$' loop
        perform public.loyalty_member_purge(co, r.id);
    end loop;

    select coalesce(array_agg(id), '{}') into v_leads from public.leads
     where company_id = co and phone ~ '^\+?(51)?9001020(0[1-6]|1[1-4])$';
    select coalesce(array_agg(id), '{}') into v_citas from public.appointments
     where company_id = co and lead_id = any (v_leads);

    delete from public.premios_en_cita where company_id = co and appointment_id = any (v_citas);
    if to_regclass('public.comprobantes_cobro') is not null then
        execute 'delete from public.comprobantes_cobro where company_id = $1 and ref_id = any ($2)' using co, v_citas;
    end if;
    delete from public.pending_payments where company_id = co and (appointment_id = any (v_citas) or lead_id = any (v_leads));
    delete from public.comisiones_congeladas where company_id = co and appointment_id = any (v_citas);
    delete from public.appointment_services where appointment_id = any (v_citas);
    delete from public.appointments where company_id = co and id = any (v_citas);
    delete from public.leads where company_id = co and id = any (v_leads);
end $$;

commit;

-- Debe salir 0 y 0.
select (select count(*) from public.loyalty_contacts where company_id = 'barberia-01' and kind = 'phone' and value ~ '^\+519001020(0[1-6]|1[1-4])$') as tarjetas_que_quedan,
       (select count(*) from public.leads where company_id = 'barberia-01' and phone ~ '^\+?(51)?9001020(0[1-6]|1[1-4])$') as clientes_que_quedan;
