-- ═══════════════════════════════════════════════════════════════════════════════
-- ALTA · Saray Hair Style (SARAY HAIR S.A.C., RUC 20610514163), cliente de BC Group.
-- 18-dic-2026: pagó el primer mes; la puesta en marcha se entrega el mié 30-dic.
-- ═══════════════════════════════════════════════════════════════════════════════
--
-- Deja el NEGOCIO listo para cargarle lo demás desde el panel, sin WhatsApp ni Instagram
-- (Alvaro: «todo menos la conexión con WhatsApp e IG»).
--
-- ANTES: llena el bloque REVISA. Solo v_email es obligatorio; lo demás puede ir vacío y se
-- completa después en el panel (Ajustes, Mi página, Catálogo, Equipo).
--   · Si la cuenta de v_email no existe, la crea con la contraseña de v_clave (ya confirmada),
--     como the247-alta.sql. Podrá entrar con ella o con «Continuar con Google» si es Gmail.
--
-- Lo que deja, en una sola transacción:
--   · Negocio `sarayhair`, de citas, plan Best Seller, en la nube. Dueña: v_email.
--     Soporte (kallpa.contacto.peru@gmail.com) como administrador.
--   · Horario del negocio con v_dias / v_abre / v_cierra (cámbialo en Ajustes › Horario).
--   · Sus sedes (v_sedes): en la página, al reservar y como sucursales de la tarjeta.
--   · Página agenda.vendemias.com/saray SIN PUBLICAR (falta logo, fotos y servicios).
--   · Fideliza con su nombre y sucursales, SIN club todavía (falta el premio).
--   · Recordatorios de mantenimiento en automático, «Al abrir» (lo de saray-recordatorios.sql).
--
-- No carga servicios, equipo ni clientes: llegan de Saray. Clientes = Clientes › Importar
-- (necesita la datos 0045). No conecta WhatsApp, Instagram ni Messenger.
-- Deshacer: scripts/saray-alta-deshacer.sql
-- ═══════════════════════════════════════════════════════════════════════════════

begin;

do $$
declare
    -- ▼▼▼ REVISA ▼▼▼
    v_email     text := '';                                -- correo de Saray (dueña). OBLIGATORIO
    v_clave     text := '';                                -- solo si hay que crear su cuenta (8+). Que la cambie luego
    v_soporte   text := 'kallpa.contacto.peru@gmail.com';  -- '' = sin acceso de soporte
    v_whatsapp  text := '';                                -- 51 + 9 cifras; '' = después
    v_yape      text := '';                                -- 51 + 9 cifras; '' = después
    v_titular   text := '';                                -- a nombre de quién está el Yape
    v_dias      text[] := array['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];  -- los que abre
    v_abre      text := '10:00';
    v_cierra    text := '20:00';
    v_por_sede  integer := 2;                              -- citas a la vez en cada sede
    -- Cada sede: nombre (lo que ve la clienta y se guarda en la cita) y dirección. Vacío = después.
    v_sedes     jsonb := '[]'::jsonb;
    -- p. ej. '[{"nombre":"Saray · Miraflores","direccion":"Av. José Pardo 537 Int. 107, Miraflores"},
    --          {"nombre":"Saray · Cercado","direccion":"Av. Abancay cdra. 1, Cercado de Lima"}]'
    -- ▲▲▲ REVISA ▲▲▲

    v_id        constant text := 'sarayhair';
    v_slug      constant text := 'saray';
    v_nombre    constant text := 'Saray Hair Style';
    v_cliente   uuid;
    v_admin     uuid;
    v_horario   jsonb := '{}'::jsonb;
    v_dia       text;
    v_n_sedes   integer;
    v_sede      jsonb;
    v_lugar     text;
    v_otros     text;
begin
    -- ── Comprobaciones ──────────────────────────────────────────────────────────
    if btrim(v_email) = '' then raise exception 'Falta v_email: el correo de Saray (la dueña).'; end if;
    if v_whatsapp <> '' and v_whatsapp !~ '^51\d{9}$' then raise exception 'v_whatsapp va con 51 delante y 9 cifras.'; end if;
    if v_yape <> '' and v_yape !~ '^51\d{9}$' then raise exception 'v_yape va con 51 delante y 9 cifras.'; end if;
    if v_yape = '51947144701' or v_whatsapp = '51947144701' then raise exception 'Ese es tu número. Pon el de Saray.'; end if;
    if v_abre !~ '^\d{2}:\d{2}$' or v_cierra !~ '^\d{2}:\d{2}$' or v_abre >= v_cierra then
        raise exception 'v_abre y v_cierra van como 10:00 y 20:00, y abre antes de cerrar.';
    end if;
    if jsonb_typeof(v_sedes) <> 'array' or jsonb_array_length(v_sedes) > 6 then raise exception 'v_sedes: una lista de hasta 6.'; end if;
    for v_sede in select * from jsonb_array_elements(v_sedes) loop
        if btrim(coalesce(v_sede ->> 'nombre', '')) = '' or btrim(coalesce(v_sede ->> 'direccion', '')) = '' then
            raise exception 'Cada sede necesita nombre y direccion: %', v_sede;
        end if;
    end loop;
    v_n_sedes := jsonb_array_length(v_sedes);
    if exists (select 1 from public.companies where id = v_id) then
        raise exception 'Ya existe el negocio %. Para empezar de cero: scripts/saray-alta-deshacer.sql.', v_id;
    end if;
    if exists (select 1 from public.tu_pagina where slug = v_slug) or exists (select 1 from public.loyalty_settings where slug = v_id) then
        raise exception 'La dirección % (o %) ya la usa otro negocio. No se toca nada.', v_slug, v_id;
    end if;
    select id into v_cliente from auth.users where lower(email) = lower(btrim(v_email));
    if btrim(v_soporte) <> '' then
        select id into v_admin from auth.users where lower(email) = lower(btrim(v_soporte));
        if v_admin is null then raise exception 'No hay cuenta con el correo de soporte «%». Déjalo en blanco o corrígelo.', v_soporte; end if;
        if v_admin = v_cliente then v_admin := null; end if;
    end if;

    -- ── 0 · La cuenta de Saray (como en the247-alta.sql) ────────────────────────
    if v_cliente is null then
        if length(v_clave) < 8 then raise exception 'No hay cuenta con «%». Pon una contraseña de 8+ caracteres en v_clave.', v_email; end if;
        v_cliente := gen_random_uuid();
        insert into auth.users (
            instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
            raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
            -- Vacíos y no null: con null, GoTrue falla al iniciar sesión.
            confirmation_token, recovery_token, email_change_token_new, email_change,
            email_change_token_current, phone_change, phone_change_token, reauthentication_token)
        values (
            '00000000-0000-0000-0000-000000000000', v_cliente, 'authenticated', 'authenticated', lower(btrim(v_email)),
            extensions.crypt(v_clave, extensions.gen_salt('bf')), now(),
            '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb, now(), now(),
            '', '', '', '', '', '', '', '');
        insert into auth.identities (id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
        values (gen_random_uuid(), v_cliente, v_cliente::text,
                jsonb_build_object('sub', v_cliente::text, 'email', lower(btrim(v_email)), 'email_verified', true),
                'email', now(), now(), now());
        raise notice 'Cuenta creada: % (contraseña de v_clave).', v_email;
    end if;

    -- ── 1 · El negocio ──────────────────────────────────────────────────────────
    -- Aforo del negocio = la suma de las sedes (el de cada sede lo controla la página).
    foreach v_dia in array array['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'] loop
        v_horario := v_horario || jsonb_build_object(v_dia, jsonb_build_object(
            'open', v_abre, 'close', v_cierra, 'closed', not (v_dia = any (v_dias)),
            'slot_minutes', 30, 'capacity', greatest(v_n_sedes, 1) * v_por_sede));
    end loop;
    select string_agg((s ->> 'nombre') || ': ' || (s ->> 'direccion'), ' · ') into v_lugar from jsonb_array_elements(v_sedes) s;

    insert into public.companies (id, name, bot_name, bot_tone, owner_phone, whatsapp_phone, plan, business_mode, slot_minutes, schedule,
                                  payment_methods, require_payment_to_confirm, verify_vouchers, location, business_description,
                                  custom_rules, reminder_config, request_location, proactive_venue, ask_employee)
    values (v_id, v_nombre, 'Mia', 'cálido, cercano y profesional', v_whatsapp, v_whatsapp, 'best_seller', 'appointment', 30, v_horario::text,
            case when v_yape = '' then '[]'
                 else jsonb_build_array(jsonb_build_object('type', 'yape', 'number', v_yape, 'name', v_titular))::text end,
            0, 0,
            coalesce(v_lugar, ''),
            'Salón de belleza especializado en extensiones de cabello, con locales en Lima.',
            '',
            '{"lead_hours_min":2,"lead_hours_max":24}', 0, 1, 1);

    -- Nace en la nube: sin esto la página diría «ya no recibe reservas en línea».
    insert into public.datos_v2_empresas (company_id, config_en_nube, agenda_en_nube)
    values (v_id, true, true)
    on conflict (company_id) do update set config_en_nube = true, agenda_en_nube = true;

    -- ── 2 · Accesos ─────────────────────────────────────────────────────────────
    insert into public.memberships (id, auth_user_id, company_id, role)
    values ('m-' || gen_random_uuid(), v_cliente::text, v_id, 'owner');
    if v_admin is not null then
        insert into public.memberships (id, auth_user_id, company_id, role)
        values ('m-' || gen_random_uuid(), v_admin::text, v_id, 'admin');
    end if;

    -- ── 3 · La página, sin publicar ─────────────────────────────────────────────
    insert into public.tu_pagina (company_id, slug, titulo, frase, whatsapp, plantilla, color, publicada, secciones)
    values (v_id, v_slug, v_nombre, 'Extensiones y cuidado del cabello. Separa tu cita en línea.',
            v_whatsapp, 'luxury', '#B08D57', false,
            jsonb_build_object('reservar', true, 'catalogo', false, 'envios', false,
                'citas', jsonb_build_object('sedes', (
                    select coalesce(jsonb_agg(jsonb_build_object('nombre', btrim(s ->> 'nombre'), 'direccion', btrim(s ->> 'direccion'),
                                                                 'capacidad', v_por_sede)), '[]'::jsonb)
                      from jsonb_array_elements(v_sedes) s)),
                'apariencia', jsonb_build_object('plantillaActiva', true, 'mostrarWhatsapp', v_whatsapp <> '', 'mostrarHorario', true)));

    -- ── 4 · Fideliza: nombre y sucursales; el club, cuando digan el premio ──────
    -- Con las mismas funciones que usa el panel, actuando como la dueña: pasan sus comprobaciones.
    perform set_config('request.jwt.claim.sub', v_cliente::text, true);
    perform set_config('request.jwt.claims', jsonb_build_object('sub', v_cliente::text, 'role', 'authenticated')::text, true);
    perform public.loyalty_settings_save(v_id, jsonb_build_object(
        'slug', v_id, 'display_name', v_nombre, 'tagline', 'Cada visita suma', 'bg_color', '#1A1A1A'));
    for v_sede in select * from jsonb_array_elements(v_sedes) loop
        perform public.loyalty_location_save(v_id, null, btrim(v_sede ->> 'nombre'), true);
    end loop;

    -- ── 5 · Recordatorios de mantenimiento: automático, «Al abrir» ──────────────
    -- Los plazos por servicio se ponen al cargar el catálogo (cada servicio, en su ficha).
    insert into public.recordatorios_ajustes (company_id, modo, hora, autor, updated_at, updated_by)
    values (v_id, 'automatico', null, v_cliente, now(), v_cliente)
    on conflict (company_id) do update set modo = 'automatico', hora = null, autor = excluded.autor,
        updated_at = now(), updated_by = excluded.updated_by;

    -- ── 6 · ¿Creó otro negocio al entrar? Solo se avisa ─────────────────────────
    select string_agg(m.company_id, ', ') into v_otros
      from public.memberships m where m.auth_user_id = v_cliente::text and m.company_id <> v_id;
    if v_otros is not null then
        raise notice 'Ojo: Saray también está en: %. Si lo creó sin querer al entrar, bórralo aparte.', v_otros;
    end if;
    raise notice 'Listo: % creado. Página agenda.vendemias.com/% sin publicar.', v_id, v_slug;
end $$;

commit;

notify pgrst, 'reload schema';

-- Comprobación: una fila. Espera accesos «owner, admin», recordatorios automático con hora null
-- y tantas sedes como pusiste.
select c.id, c.plan, c.business_mode,
       (select string_agg(m.role, ', ') from public.memberships m where m.company_id = c.id) as accesos,
       (select p.publicada from public.tu_pagina p where p.company_id = c.id) as pagina_publicada,
       (select jsonb_array_length(coalesce(p.secciones #> '{citas,sedes}', '[]')) from public.tu_pagina p where p.company_id = c.id) as sedes,
       (select r.modo || ' · hora ' || coalesce(r.hora::text, 'al abrir') from public.recordatorios_ajustes r where r.company_id = c.id) as recordatorios
  from public.companies c
 where c.id = 'sarayhair';
