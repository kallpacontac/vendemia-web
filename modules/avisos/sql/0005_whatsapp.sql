-- ═══════════════════════════════════════════════════════════════════════════════
-- VENDEMIA AVISOS · 0005 · El segundo canal: WhatsApp desde un número dedicado (23-nov-2026)
--
-- Hasta la 0004 los avisos iban solo al celular por push (web). Este es el mismo aviso por
-- WhatsApp. El número dedicado de avisos (repo del bot: src/avisos, npm run avisos) le escribe al dueño,
-- a la caja, al profesional y al cliente de cada reserva. Sus tablas (migración 0048 del bot)
-- están cerradas: solo la clave de servicio las toca. El panel entra por estas dos funciones,
-- y solo el dueño o el administrador del negocio (tu_pagina_autorizar). En el panel: Ajustes,
-- tarjeta «Avisos por WhatsApp» (components/panel/AvisosWhatsapp.tsx), bajo «Avisos en este celular».
--
--   · wa_avisos_panel(company)          config + estado del número + equipo + últimos envíos
--   · wa_avisos_guardar(company, datos) PATCH de la config (lo que no viene se conserva)
--
-- Qué NO puede el panel: encender marketing (eso es del .env de la instancia) ni mandar
-- mensajes sueltos. Solo decide si su negocio usa el número y a quién se avisa.
--
-- REQUIERE la 0048 del bot (va ANTES que esta) (wa_avisos_*), la ficha del empleado (datos 0018) y
-- tu_pagina_autorizar (tu-pagina 0001). Idempotente. Deshacer: al final.
-- ═══════════════════════════════════════════════════════════════════════════════
begin;

do $$
begin
    if to_regclass('public.wa_avisos_config') is null then
        raise exception 'Falta la migración 0048 del bot (supabase/migrations/0048_avisos_whatsapp.sql): córrela antes.';
    end if;
    if to_regprocedure('public.tu_pagina_autorizar(text)') is null then
        raise exception 'Falta tu_pagina_autorizar (modules/tu-pagina/sql/0001_tu_pagina.sql).';
    end if;
end $$;

-- Un celular escrito como sea → cifras con código de país, o null si no sirve.
create or replace function public.wa_avisos_telefono(p text)
returns text language sql immutable as $$
    select case
        when d ~ '^9\d{8}$' then '51' || d
        when length(d) between 10 and 15 then d
        else null
    end
    from (select regexp_replace(coalesce(p, ''), '\D', '', 'g') as d) x
$$;

create or replace function public.wa_avisos_panel(p_company text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
    v_rol text;
begin
    v_rol := public.tu_pagina_autorizar(p_company);
    return jsonb_build_object(
        'rol', v_rol,
        'config', (select jsonb_build_object(
                'activo', c.activo, 'al_dueno', c.al_dueno, 'al_caja', c.al_caja,
                'al_barbero', c.al_barbero, 'al_cliente', c.al_cliente,
                'telefonos_dueno', to_jsonb(c.telefonos_dueno), 'telefonos_caja', to_jsonb(c.telefonos_caja),
                'recordar_cliente_min', c.recordar_cliente_min)
            from public.wa_avisos_config c where c.company_id = p_company),
        'dueno_por_defecto', (select coalesce(owner_phone, '') from public.companies where id = p_company),
        -- El número es de Vendemia, compartido: el negocio ve si está vivo y si ya envía.
        'servicio', (select jsonb_build_object(
                'numero', l.numero, 'estado', l.estado, 'modo', l.modo,
                'vivo', l.latido > now() - interval '90 seconds', 'latido', l.latido)
            from public.wa_avisos_latido l where l.id = 1),
        -- Quién del equipo recibe sus avisos: el celular de su ficha.
        'equipo', coalesce((select jsonb_agg(jsonb_build_object(
                'id', e.id, 'nombre', e.name,
                'telefono', coalesce(public.wa_avisos_telefono(f.telefono), '')) order by e.name)
            from public.employees e
            left join public.empleado_fichas f on f.company_id = e.company_id and f.employee_id = e.id
            where e.company_id = p_company and e.is_active = 1), '[]'::jsonb),
        'semana', coalesce((select jsonb_object_agg(x.estado, x.n) from (
                select w.estado, count(*) as n from public.wa_avisos w
                 where w.company_id = p_company and w.creado > now() - interval '7 days'
                 group by w.estado) x), '{}'::jsonb),
        'ultimos', coalesce((select jsonb_agg(to_jsonb(x) order by x.id desc) from (
                select w.id, w.tipo, w.rol, w.destino, w.texto, w.estado, w.motivo, w.creado, w.enviado_at, w.no_antes
                  from public.wa_avisos w
                 where w.company_id = p_company
                 order by w.id desc limit 40) x), '[]'::jsonb)
    );
end $$;

create or replace function public.wa_avisos_guardar(p_company text, p_datos jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
    v_actual public.wa_avisos_config;
    v_dueno  text[];
    v_caja   text[];
    v_min    integer;
    v_malo   text;
begin
    perform public.tu_pagina_autorizar(p_company);
    select * into v_actual from public.wa_avisos_config where company_id = p_company;

    -- Teléfonos: hasta 5 por lista, todos válidos (si uno no sirve, se dice cuál).
    if p_datos ? 'telefonos_dueno' then
        select string_agg(t, ', ') into v_malo from jsonb_array_elements_text(p_datos->'telefonos_dueno') t
         where public.wa_avisos_telefono(t) is null;
        if v_malo is not null then raise exception 'Revisa estos números del dueño: %', v_malo using errcode = '22023'; end if;
        select coalesce(array_agg(distinct public.wa_avisos_telefono(t)), '{}') into v_dueno
          from jsonb_array_elements_text(p_datos->'telefonos_dueno') t;
        if cardinality(v_dueno) > 5 then raise exception 'Como mucho 5 números del dueño.' using errcode = '22023'; end if;
    end if;
    if p_datos ? 'telefonos_caja' then
        select string_agg(t, ', ') into v_malo from jsonb_array_elements_text(p_datos->'telefonos_caja') t
         where public.wa_avisos_telefono(t) is null;
        if v_malo is not null then raise exception 'Revisa estos números de caja: %', v_malo using errcode = '22023'; end if;
        select coalesce(array_agg(distinct public.wa_avisos_telefono(t)), '{}') into v_caja
          from jsonb_array_elements_text(p_datos->'telefonos_caja') t;
        if cardinality(v_caja) > 5 then raise exception 'Como mucho 5 números de caja.' using errcode = '22023'; end if;
    end if;
    if p_datos ? 'recordar_cliente_min' then
        v_min := (p_datos->>'recordar_cliente_min')::integer;
        if v_min not in (0, 60, 120, 180, 1440) then raise exception 'Recordatorio no válido.' using errcode = '22023'; end if;
    end if;

    insert into public.wa_avisos_config as c (company_id, activo, al_dueno, al_caja, al_barbero, al_cliente,
                                              telefonos_dueno, telefonos_caja, recordar_cliente_min, actualizado)
    values (
        p_company,
        coalesce((p_datos->>'activo')::boolean, v_actual.activo, false),
        coalesce((p_datos->>'al_dueno')::boolean, v_actual.al_dueno, true),
        coalesce((p_datos->>'al_caja')::boolean, v_actual.al_caja, true),
        coalesce((p_datos->>'al_barbero')::boolean, v_actual.al_barbero, true),
        coalesce((p_datos->>'al_cliente')::boolean, v_actual.al_cliente, true),
        coalesce(v_dueno, v_actual.telefonos_dueno, '{}'),
        coalesce(v_caja, v_actual.telefonos_caja, '{}'),
        coalesce(v_min, v_actual.recordar_cliente_min, 120),
        now())
    on conflict (company_id) do update set
        activo = excluded.activo, al_dueno = excluded.al_dueno, al_caja = excluded.al_caja,
        al_barbero = excluded.al_barbero, al_cliente = excluded.al_cliente,
        telefonos_dueno = excluded.telefonos_dueno, telefonos_caja = excluded.telefonos_caja,
        recordar_cliente_min = excluded.recordar_cliente_min, actualizado = now();

    return public.wa_avisos_panel(p_company);
end $$;

revoke all on function public.wa_avisos_panel(text), public.wa_avisos_guardar(text, jsonb) from public, anon;
grant execute on function public.wa_avisos_panel(text), public.wa_avisos_guardar(text, jsonb) to authenticated;

commit;

-- Que la API vea las funciones nuevas sin esperar.
notify pgrst, 'reload schema';

-- ── Deshacer ─────────────────────────────────────────────────────────────────
-- begin;
-- drop function if exists public.wa_avisos_guardar(text, jsonb);
-- drop function if exists public.wa_avisos_panel(text);
-- drop function if exists public.wa_avisos_telefono(text);
-- commit;
