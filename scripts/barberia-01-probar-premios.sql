-- ═══════════════════════════════════════════════════════════════════════════════
-- barberia-01 (demo) · CLIENTES LISTOS PARA PROBAR sellos, premios y «Regala una visita» (4-dic-2026)
-- ═══════════════════════════════════════════════════════════════════════════════
--   Crea 5 clientes con su tarjeta, cada uno en el punto justo de una prueba:
--     Ana    900102001 · 1 sello                       → sumar un sello
--     Beto   900102002 · le falta 1                    → ganar el premio
--     Carla  900102003 · ya tiene su premio            → canjearlo al cobrar
--     Diego  900102004 · recomienda                    → invitar y ganar por su amigo
--     Elena  900102005 · la invitó Diego, sin venir    → usar su regalo
--   Y deja libre el 900102006 para que registres tú a un amigo desde el enlace de Diego.
--
--   CORRERLO OTRA VEZ = EMPEZAR DE CERO: borra SOLO las tarjetas de esos celulares y las crea de nuevo.
--   Los enlaces de las tarjetas cambian en cada vuelta: usa los de la última.
--
--   Si barberia-01 ya tiene su club y «Regala una visita», se usan como estén. Si no, se crean:
--   6 sellos = corte gratis; amigo y quien invita, S/ 10 de descuento cada uno.
--
--   Los celulares son de mentira. Borrar todo (tarjetas y cobros de prueba):
--   scripts/barberia-01-probar-premios-borrar.sql
--   Necesita fideliza 0033 y datos 0039.
-- ═══════════════════════════════════════════════════════════════════════════════

begin;

do $$
declare
    co      constant text := 'barberia-01';
    base    constant text := 'https://fideliza.vendemias.com/m/';
    v_user  text;
    v_prog  uuid;
    v       public.loyalty_program_versions;
    v_cfg   jsonb;
    v_meta  integer;
    v_cosa  text;
    v_gana  text;
    v_regalo text;
    r       record;
    k       integer;
    ana jsonb; beto jsonb; carla jsonb; diego jsonb; elena jsonb; otro jsonb;
begin
    if not exists (select 1 from public.companies where id = co) then raise exception 'No existe el negocio %.', co; end if;
    if to_regprocedure('public.caja_premios(text, text[], text)') is null then raise exception 'Falta datos 0039 (premio al cobrar).'; end if;
    if to_regprocedure('public.loyalty_amigo_anotar_panel(text, uuid, uuid)') is null then raise exception 'Falta fideliza 0033.'; end if;

    -- Actuar como el dueño: las funciones del panel comprueban sus permisos.
    select m.auth_user_id::text into v_user from public.memberships m
     where m.company_id = co and m.role = 'owner' and m.auth_user_id is not null limit 1;
    if v_user is null then select p.auth_user_id::text into v_user from public.platform_admins p limit 1; end if;
    if v_user is null then raise exception '% no tiene un dueño con cuenta.', co; end if;
    perform set_config('request.jwt.claim.sub', v_user, true);
    perform set_config('request.jwt.claims', jsonb_build_object('sub', v_user, 'role', 'authenticated')::text, true);

    -- ── El club, si no tiene ───────────────────────────────────────────────────────
    if (public.loyalty_live_program(co)).id is null then
        if not exists (select 1 from public.loyalty_settings where company_id = co) then
            perform public.loyalty_settings_save(co, jsonb_build_object(
                'slug', case when exists (select 1 from public.loyalty_settings where slug = 'barberia-01') then 'club-barberia-01' else 'barberia-01' end,
                'display_name', (select left(name, 40) from public.companies where id = co), 'tagline', 'Junta sellos y gana un corte', 'bg_color', '#1F2937'));
        end if;
        v_prog := public.loyalty_program_save(co, null, 'Club de la barbería', 'Un sello por visita', 'repeat',
            jsonb_build_object('rule_type', 'stamps', 'stamps_per_purchase', 1, 'reward_threshold', 6, 'reward_description', 'Corte gratis'));
        perform public.loyalty_program_publish(co, v_prog);
    end if;
    v := public.loyalty_current_version((public.loyalty_live_program(co)).id);
    if v.id is null or (public.loyalty_live_program(co)).status <> 'active' then
        raise exception 'El club de % está en pausa o vencido: actívalo en Fideliza › Mi club.', co;
    end if;
    v_meta := v.reward_threshold;
    v_cosa := case v.rule_type when 'points' then 'puntos' when 'visits' then 'visitas' else 'sellos' end;

    -- ── «Regala una visita», si está apagado ───────────────────────────────────────
    if not coalesce(public.loyalty_amigos_vivo(co), false) then
        perform public.loyalty_amigos_guardar(co, jsonb_build_object('activo', true, 'cada', 1, 'premio', 'S/ 10 de descuento',
            'regalo_tipo', 'monto', 'regalo_valor', 10, 'regalo_dias', 30, 'sello_amigo', false, 'vale_color', 'marca'));
    end if;
    v_cfg := public.loyalty_amigos_cfg(co);

    -- ── Las de la vuelta anterior, fuera ───────────────────────────────────────────
    for r in select distinct coalesce(m.parent_member_id, m.id) as id
               from public.loyalty_contacts c join public.loyalty_members m on m.id = c.member_id
              where c.company_id = co and c.kind = 'phone' and c.value ~ '^\+519001020(0[1-6]|1[1-4])$' loop
        perform public.loyalty_member_purge(co, r.id);
    end loop;

    -- ── Los 5 ──────────────────────────────────────────────────────────────────────
    ana   := public.loyalty_member_create(co, 'Ana Prueba',   '900102001', null, false, 'probar-' || gen_random_uuid(), 'panel');
    beto  := public.loyalty_member_create(co, 'Beto Prueba',  '900102002', null, false, 'probar-' || gen_random_uuid(), 'panel');
    carla := public.loyalty_member_create(co, 'Carla Prueba', '900102003', null, false, 'probar-' || gen_random_uuid(), 'panel');
    diego := public.loyalty_member_create(co, 'Diego Prueba', '900102004', null, false, 'probar-' || gen_random_uuid(), 'panel');
    elena := public.loyalty_member_create(co, 'Elena Prueba', '900102005', null, false, 'probar-' || gen_random_uuid(), 'panel');
    -- Como corrección, no como visita: así la espera entre visitas no frena la prueba.
    if v_meta > 2 then perform public.loyalty_adjust(co, (ana ->> 'member_id')::uuid, 1, 'Datos de prueba', 'probar-' || gen_random_uuid()); end if;
    if v_meta > 1 then perform public.loyalty_adjust(co, (beto ->> 'member_id')::uuid, v_meta - 1, 'Datos de prueba', 'probar-' || gen_random_uuid()); end if;
    perform public.loyalty_adjust(co, (carla ->> 'member_id')::uuid, v_meta, 'Datos de prueba', 'probar-' || gen_random_uuid());

    -- Si el premio pide varios amigos, los demás ya vinieron: con Elena, Diego lo gana.
    for k in 1 .. (v_cfg ->> 'cada')::int - 1 loop
        otro := public.loyalty_member_create(co, 'Amigo ' || k || ' Prueba', '90010201' || k, null, false, 'probar-' || gen_random_uuid(), 'panel');
        perform public.loyalty_amigo_anotar_panel(co, (otro ->> 'member_id')::uuid, (diego ->> 'member_id')::uuid);
        perform public.loyalty_record(co, (otro ->> 'member_id')::uuid, case when v.rule_type = 'visits' then 'visit' else 'purchase' end,
            greatest(3000, v.min_purchase_cents)::bigint, null, 'probar-' || left(gen_random_uuid()::text, 8), 'probar-' || gen_random_uuid(), 'caja');
    end loop;
    perform public.loyalty_amigo_anotar_panel(co, (elena ->> 'member_id')::uuid, (diego ->> 'member_id')::uuid);

    select description into v_gana from public.loyalty_rewards where member_id = (carla ->> 'member_id')::uuid and status = 'available' limit 1;
    select description into v_regalo from public.loyalty_rewards where member_id = (elena ->> 'member_id')::uuid and status = 'available' limit 1;

    -- ── La hoja de pruebas, para el resultado ──────────────────────────────────────
    perform set_config('probar.hoja', jsonb_build_array(
        jsonb_build_object('n', 1, 'cliente', 'Ana Prueba', 'celular', '900102001',
            'como_esta', format('Lleva %s de %s %s', case when v_meta > 2 then 1 else 0 end, v_meta, v_cosa),
            'que_haces', 'Cóbrale un corte', 'que_debe_salir', format('Sube sola (meta: %s %s)', v_meta, v_cosa), 'tarjeta', base || (ana ->> 'card_token')),
        jsonb_build_object('n', 2, 'cliente', 'Beto Prueba', 'celular', '900102002',
            'como_esta', format('Lleva %s de %s: le falta 1', v_meta - 1, v_meta),
            'que_haces', 'Cóbrale un corte; después, cóbrale otro', 'que_debe_salir', format('Gana «%s». En el segundo cobro sale «Usar»', v_gana), 'tarjeta', base || (beto ->> 'card_token')),
        jsonb_build_object('n', 3, 'cliente', 'Carla Prueba', 'celular', '900102003',
            'como_esta', format('Ya tiene «%s»', v_gana),
            'que_haces', 'Cóbrale un corte y toca «Usar»', 'que_debe_salir', 'El total baja y el premio queda canjeado', 'tarjeta', base || (carla ->> 'card_token')),
        jsonb_build_object('n', 4, 'cliente', 'Elena Prueba', 'celular', '900102005',
            'como_esta', case when v_regalo is not null then format('La invitó Diego. Tiene «%s»', v_regalo)
                              when v_cfg ->> 'regalo_tipo' = 'sello' then 'La invitó Diego. Su regalo fue 1 sello, ya puesto'
                              else 'La invitó Diego. Tu «Regala una visita» no le da nada al amigo' end,
            'que_haces', 'Cóbrale un corte' || case when v_regalo is not null then ' y toca «Usar»' else '' end,
            'que_debe_salir', format('%s Diego gana «%s»', case when v_regalo is not null then 'Elena paga menos.' else 'Elena suma.' end, v_cfg ->> 'premio'), 'tarjeta', base || (elena ->> 'card_token')),
        jsonb_build_object('n', 5, 'cliente', 'Diego Prueba', 'celular', '900102004',
            'como_esta', 'Gana cuando Elena pague (prueba 4)',
            'que_haces', 'Después de la 4, cóbrale un corte y toca «Usar»', 'que_debe_salir', format('Sale «%s»', v_cfg ->> 'premio'), 'tarjeta', base || (diego ->> 'card_token')),
        jsonb_build_object('n', 6, 'cliente', 'Fabio (lo creas tú)', 'celular', '900102006',
            'como_esta', 'No existe todavía',
            'que_haces', 'Abre la tarjeta de Diego, copia su invitación y regístrate en incógnito', 'que_debe_salir', 'La tarjeta de Fabio con el regalo de Diego', 'tarjeta', 'la de Diego, fila 5')
    )::text, false);
end $$;

commit;

-- LA HOJA: copia de aquí el celular y el enlace de cada tarjeta.
select x.n, x.cliente, x.celular, x.como_esta, x.que_haces, x.que_debe_salir, x.tarjeta
  from jsonb_to_recordset(current_setting('probar.hoja')::jsonb)
       as x(n int, cliente text, celular text, como_esta text, que_haces text, que_debe_salir text, tarjeta text)
 order by x.n;
