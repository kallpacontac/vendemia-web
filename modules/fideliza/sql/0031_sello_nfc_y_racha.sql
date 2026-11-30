-- ═══════════════════════════════════════════════════════════════════════════════
-- FIDELIZA · 0031: el SELLO NFC (fotocheck del profe) y la constancia (racha y nivel cerca)
-- ═══════════════════════════════════════════════════════════════════════════════
--
-- 30-nov-2026 (Alvaro, para Kallpa y en general):
--
-- EL SELLO NFC
--   · Un chip (fotocheck, llavero, sello de madera) que lleva el profe o el cajero. Tiene grabado
--     https://fideliza.vendemias.com/s/<codigo>. El alumno acerca SU celular: se abre esa página,
--     reconoce su tarjeta (la que el teléfono recuerda) y suma una visita/sello. Sin cámara, sin
--     buscar nombres, sin tocar el panel. El mismo enlace en QR sirve a quien no tiene NFC.
--   · Sin tarjeta en ese teléfono: el alta del negocio y, al crearla, se le suma el sello.
--   · loyalty_nfc_sellos: un negocio puede tener varios (uno por profe, o uno para «Compra»).
--     Cada uno dice a qué LÍNEA suma (null = la principal), en qué horario y qué días vale.
--   · El enlace es FIJO (NTAG213/215 normal). Lo frenan: el horario, la espera de la regla
--     (cooldown, 0015: un toque de más no suma), la ESPERA DEL SELLO (espera_min por persona,
--     de fábrica 60; 0 = sin espera, para probar) y «Cambiar enlace» si se pierde el fotocheck.
--     La espera de la regla manda siempre: si la tarjeta pide 12 h, el sello no la acorta.
--     Cuando llegue el NTAG 424 DNA, la misma ruta aceptará el enlace firmado.
--   · EL QR QUE CAMBIA (30-nov, Alvaro: «un QR que el profe muestre con su cuenta»): la Caja
--     enseña /s/<codigo>?q=<q>, y q cambia cada 30 s (sha256 de un secreto del sello y la ventana
--     de tiempo). Al abrirlo, el servidor da un PASE de 20 min a la página (su clave): alcanza
--     para sacar la tarjeta y que se selle. Una foto o un reenvío del QR caduca en ~1 minuto.
--     `solo_qr`: el sello SOLO suma con ese QR (el enlace fijo deja de sumar: «pide_qr»).
--   · La operación queda como cualquier otra (source 'nfc', sin staff_user_id): Clientes, la
--     ficha, Números, «Restar» y la devolución la ven igual.
--
-- LA CONSTANCIA (loyalty_settings.constancia)
--   { racha: bool, por_semana: 1–6 (3), nivel: bool, dias: [1..7] (lunes a sábado) }
--   · Racha: semanas seguidas (lunes a domingo, hora de Lima) con `por_semana` visitas o más en
--     la línea principal. Un COMODÍN al mes tapa una semana floja entre dos cumplidas.
--   · loyalty_srv_constancia_hoy(): lo que el cron de las 9:00 manda hoy, como mucho UN aviso por
--     persona al día y 3 por semana (contando solo estos), y nunca dos veces el mismo:
--       racha_cortada / comodin  (lunes)     · racha_riesgo (le quedan justo los días que necesita)
--       nivel_cerca (margen de 2 días y último día posible, solo si es alcanzable)
--     Marca lo elegido en loyalty_constancia_envios ANTES de mandarlo (como las reseñas, 0026).
--   · loyalty_srv_racha(): para sumar «Semana cumplida ✅ · Racha: N» al aviso del sello.
--
-- Necesita 0001–0017 (líneas) y 0015 (espera, niveles del mes). Idempotente.
-- Deshacer: 0031_sello_nfc_y_racha_deshacer.sql
-- ═══════════════════════════════════════════════════════════════════════════════

begin;

alter table public.loyalty_settings add column if not exists constancia jsonb not null default '{}'::jsonb;

create table if not exists public.loyalty_nfc_sellos (
    id          uuid primary key default gen_random_uuid(),
    company_id  text not null,
    codigo      text not null unique check (codigo ~ '^[A-Za-z0-9_-]{16,40}$'),
    nombre      text not null check (char_length(nombre) between 1 and 40),
    program_id  uuid,
    activo      boolean not null default true,
    desde       time not null default '05:00',
    hasta       time not null default '22:00',
    dias        smallint[] not null default '{1,2,3,4,5,6}',
    usos        integer not null default 0,
    ultimo_uso  timestamptz,
    created_at  timestamptz not null default now(),
    updated_at  timestamptz not null default now(),
    check (dias <@ '{1,2,3,4,5,6,7}'::smallint[] and cardinality(dias) between 1 and 7)
);
create index if not exists loyalty_nfc_sellos_company on public.loyalty_nfc_sellos (company_id);
-- 30-nov (Alvaro): la espera del sello, configurable (0 = sin espera; hasta 7 días).
alter table public.loyalty_nfc_sellos add column if not exists espera_min integer not null default 60;
alter table public.loyalty_nfc_sellos drop constraint if exists loyalty_nfc_sellos_espera_ck;
alter table public.loyalty_nfc_sellos add constraint loyalty_nfc_sellos_espera_ck check (espera_min between 0 and 10080);

-- Qué sello dio cada operación (external_ref no sirve: es único por fuente).
create table if not exists public.loyalty_nfc_usos (
    transaction_id  uuid primary key,
    sello_id        uuid not null references public.loyalty_nfc_sellos (id) on delete cascade,
    company_id      text not null,
    created_at      timestamptz not null default now()
);
create index if not exists loyalty_nfc_usos_sello on public.loyalty_nfc_usos (sello_id, created_at);

create table if not exists public.loyalty_constancia_envios (
    member_id   uuid not null,
    clave       text not null,
    company_id  text not null,
    tipo        text not null,
    created_at  timestamptz not null default now(),
    primary key (member_id, clave)
);
create index if not exists loyalty_constancia_envios_reciente on public.loyalty_constancia_envios (member_id, created_at);

revoke all on public.loyalty_nfc_sellos from public, anon, authenticated;
revoke all on public.loyalty_nfc_usos from public, anon, authenticated;

-- El QR que cambia: secreto por sello (se renueva con «cambiar enlace») y si SOLO vale ese QR.
alter table public.loyalty_nfc_sellos add column if not exists qr_secreto text not null
    default public.loyalty_b64url(public.loyalty_random_bytes(18));
alter table public.loyalty_nfc_sellos add column if not exists solo_qr boolean not null default false;

-- El pase: la clave de la página que abrió un QR vigente. Vale 20 minutos.
create table if not exists public.loyalty_nfc_pases (
    clave     text primary key check (clave ~ '^[A-Za-z0-9_-]{16,40}$'),
    sello_id  uuid not null references public.loyalty_nfc_sellos (id) on delete cascade,
    expira    timestamptz not null
);
create index if not exists loyalty_nfc_pases_expira on public.loyalty_nfc_pases (expira);
revoke all on public.loyalty_nfc_pases from public, anon, authenticated;

-- q de una ventana de 30 s.
create or replace function public.loyalty_nfc_q(p_secreto text, p_ventana bigint)
returns text language sql immutable as $$
    select left(public.loyalty_b64url(sha256(convert_to(p_secreto || ':' || p_ventana, 'UTF8'))), 10);
$$;
revoke all on public.loyalty_constancia_envios from public, anon, authenticated;

-- ── Configuración de la constancia, normalizada ──────────────────────────────────
create or replace function public.loyalty_constancia_cfg(p_company text)
returns jsonb language sql stable security definer set search_path = public as $$
    select jsonb_build_object(
        'racha', coalesce((c ->> 'racha')::boolean, false),
        'por_semana', least(greatest(coalesce((c ->> 'por_semana')::int, 3), 1), 6),
        'nivel', coalesce((c ->> 'nivel')::boolean, false),
        'dias', case when jsonb_typeof(c -> 'dias') = 'array' and jsonb_array_length(c -> 'dias') between 1 and 7
                     then c -> 'dias' else '[1,2,3,4,5,6]'::jsonb end)
      from (select coalesce((select s.constancia from public.loyalty_settings s where s.company_id = p_company), '{}'::jsonb) c) x;
$$;

-- Días de atención que quedan desde p_desde hasta p_hasta (ambos incluidos).
create or replace function public.loyalty_dias_abiertos(p_desde date, p_hasta date, p_dias jsonb)
returns integer language sql immutable as $$
    select count(*)::int from generate_series(p_desde, p_hasta, interval '1 day') d
     where p_dias @> to_jsonb(extract(isodow from d)::int);
$$;

-- ── La racha ─────────────────────────────────────────────────────────────────────
-- La racha al cerrar la semana p_semana (un lunes), recorriendo de la más vieja a la más nueva:
-- cada semana cumplida suma; una floja la tapa el COMODÍN de su mes (uno por mes, y nunca dos
-- flojas seguidas); si no, la racha vuelve a 0. Devuelve {racha, comodin, previa}: comodin =
-- p_semana fue tapada; previa = la racha al cerrar la semana anterior a p_semana.
create or replace function public.loyalty_racha_desde(p_mapa jsonb, p_semana date, p_meta int)
returns jsonb language plpgsql immutable as $$
declare
    v_w date := p_semana - 7 * 109;
    v_racha int := 0;
    v_previa int := 0;
    v_meses date[] := '{}';
    v_tapada boolean := false;
    v_mes date;
begin
    while v_w <= p_semana loop
        v_previa := v_racha;
        if coalesce((p_mapa ->> v_w::text)::int, 0) >= p_meta then
            v_racha := v_racha + 1;
            v_tapada := false;
        else
            v_mes := date_trunc('month', v_w::timestamp)::date;
            if v_racha > 0 and not v_tapada and not (v_mes = any (v_meses)) then
                v_meses := v_meses || v_mes;
                v_tapada := true;
            else
                v_racha := 0;
                v_tapada := false;
            end if;
        end if;
        v_w := v_w + 7;
    end loop;
    return jsonb_build_object('racha', v_racha, 'comodin', v_tapada, 'previa', v_previa);
end $$;

-- La racha de una persona (su miembro de la línea principal).
--   semana: visitas de esta semana · meta · racha: semanas cumplidas ANTES de esta (con comodín)
--   comodin: la semana pasada la tapó el comodín · cortada: la racha que se cortó la semana
--   pasada (0 si no se cortó) · hora: la hora a la que suele venir (null si aún no hay costumbre)
create or replace function public.loyalty_racha(p_member uuid, p_meta int, p_hoy date default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
    v_hoy date := coalesce(p_hoy, (now() at time zone 'America/Lima')::date);
    v_lunes date := v_hoy - (extract(isodow from v_hoy)::int - 1);
    v_mapa jsonb;
    r jsonb;
    v_cortada int := 0;
    v_hora int;
begin
    select coalesce(jsonb_object_agg(w::text, n), '{}'::jsonb) into v_mapa from (
        select date_trunc('week', t.created_at at time zone 'America/Lima')::date w, count(*) n
          from public.loyalty_transactions t
         where t.member_id = p_member and t.kind in ('purchase', 'visit')
           and t.created_at >= ((v_lunes - 7 * 112)::timestamp at time zone 'America/Lima')
           and t.created_at < ((v_lunes + 7)::timestamp at time zone 'America/Lima')
           and not exists (select 1 from public.loyalty_transactions x where x.reverses_id = t.id and x.kind = 'refund')
         group by 1) s;
    r := public.loyalty_racha_desde(v_mapa, v_lunes - 7, p_meta);
    if (r ->> 'racha')::int = 0 then v_cortada := (r ->> 'previa')::int; end if;
    -- La hora de costumbre: la más repetida en sus últimas 20 visitas, si se repite 3 veces o más.
    select h into v_hora from (
        select extract(hour from t.created_at at time zone 'America/Lima')::int h
          from public.loyalty_transactions t
         where t.member_id = p_member and t.kind in ('purchase', 'visit')
         order by t.created_at desc limit 20) u
     group by h having count(*) >= 3 order by count(*) desc, h limit 1;
    return jsonb_build_object(
        'semana', coalesce((v_mapa ->> v_lunes::text)::int, 0),
        'meta', p_meta,
        'racha', (r ->> 'racha')::int,
        'comodin', (r ->> 'comodin')::boolean,
        'cortada', v_cortada,
        'hora', v_hora);
end $$;

-- Para el aviso del sello: la racha de la persona, si el negocio la tiene prendida y el sello fue
-- en la línea principal. {activa:false} si no.
create or replace function public.loyalty_srv_racha(p_company text, p_member uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
    c jsonb := public.loyalty_constancia_cfg(p_company);
    m public.loyalty_members;
begin
    perform public.loyalty_srv_check();
    if not (c ->> 'racha')::boolean then return jsonb_build_object('activa', false); end if;
    select * into m from public.loyalty_members where company_id = p_company and id = p_member and status = 'active';
    if not found or m.parent_member_id is not null then return jsonb_build_object('activa', false); end if;
    return public.loyalty_racha(m.id, (c ->> 'por_semana')::int) || jsonb_build_object('activa', true);
end $$;

-- ── El sello NFC: el panel ───────────────────────────────────────────────────────
create or replace function public.loyalty_nfc_json(s public.loyalty_nfc_sellos)
returns jsonb language sql stable security definer set search_path = public as $$
    select jsonb_build_object(
        'id', s.id, 'codigo', s.codigo, 'nombre', s.nombre, 'program_id', s.program_id, 'activo', s.activo,
        'desde', to_char(s.desde, 'HH24:MI'), 'hasta', to_char(s.hasta, 'HH24:MI'), 'dias', to_jsonb(s.dias),
        'usos', s.usos, 'ultimo_uso', s.ultimo_uso, 'espera_min', s.espera_min, 'solo_qr', s.solo_qr,
        'linea', (select coalesce(nullif(p.line_label, ''), p.name) from public.loyalty_programs p where p.id = s.program_id),
        'hoy', (select count(*)::int from public.loyalty_nfc_usos u
                 where u.sello_id = s.id
                   and u.created_at >= ((now() at time zone 'America/Lima')::date::timestamp at time zone 'America/Lima')));
$$;

create or replace function public.loyalty_nfc_listar(p_company text)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
    perform public.loyalty_require(p_company, 'devices.manage');
    return jsonb_build_object(
        'sellos', coalesce((select jsonb_agg(public.loyalty_nfc_json(s) order by s.created_at)
                              from public.loyalty_nfc_sellos s where s.company_id = p_company), '[]'::jsonb),
        'constancia', public.loyalty_constancia_cfg(p_company));
end $$;

-- Crear (p_id null) o cambiar. p_datos: { nombre, program_id, activo, desde, hasta, dias }.
create or replace function public.loyalty_nfc_guardar(p_company text, p_id uuid, p_datos jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
    s public.loyalty_nfc_sellos;
    v_prog uuid := nullif(p_datos ->> 'program_id', '')::uuid;
    v_vivo public.loyalty_programs := public.loyalty_live_program(p_company);
    v_dias smallint[];
    v_nombre text := btrim(coalesce(p_datos ->> 'nombre', ''));
begin
    perform public.loyalty_require(p_company, 'devices.manage');
    if v_vivo.id is null then perform public.loyalty_err('program_not_active'); end if;
    if v_prog is not null and not exists (
        select 1 from public.loyalty_programs p
         where p.company_id = p_company and p.id = v_prog and (p.id = v_vivo.id or p.parent_program_id = v_vivo.id)) then
        perform public.loyalty_err('line_not_found');
    end if;
    if v_prog = v_vivo.id then v_prog := null; end if;
    if p_datos ? 'dias' then
        select array_agg(distinct x::smallint order by x::smallint) into v_dias
          from jsonb_array_elements_text(p_datos -> 'dias') x where x ~ '^[1-7]$';
        if v_dias is null then perform public.loyalty_err('invalid_input', 'dias'); end if;
    end if;
    if (p_datos ? 'desde' and (p_datos ->> 'desde') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$')
       or (p_datos ? 'hasta' and (p_datos ->> 'hasta') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$') then
        perform public.loyalty_err('invalid_input', 'hora');
    end if;
    if p_datos ? 'solo_qr' and jsonb_typeof(p_datos -> 'solo_qr') <> 'boolean' then
        perform public.loyalty_err('invalid_input', 'solo_qr');
    end if;
    if p_datos ? 'espera_min' and ((p_datos ->> 'espera_min') !~ '^[0-9]{1,5}$' or (p_datos ->> 'espera_min')::int > 10080) then
        perform public.loyalty_err('invalid_input', 'espera');
    end if;

    if p_id is null then
        if (select count(*) from public.loyalty_nfc_sellos where company_id = p_company) >= 20 then
            perform public.loyalty_err('too_many');
        end if;
        insert into public.loyalty_nfc_sellos (company_id, codigo, nombre, program_id, activo, desde, hasta, dias, espera_min, solo_qr)
        values (p_company, public.loyalty_b64url(public.loyalty_random_bytes(15)),
                coalesce(nullif(left(v_nombre, 40), ''), 'Sello NFC'), v_prog,
                coalesce((p_datos ->> 'activo')::boolean, true),
                coalesce((p_datos ->> 'desde')::time, '05:00'), coalesce((p_datos ->> 'hasta')::time, '22:00'),
                coalesce(v_dias, '{1,2,3,4,5,6}'), coalesce((p_datos ->> 'espera_min')::int, 60),
                coalesce((p_datos ->> 'solo_qr')::boolean, false))
        returning * into s;
        perform public.loyalty_audit(p_company, 'nfc.create', 'loyalty_nfc_sellos', s.id::text, null);
    else
        update public.loyalty_nfc_sellos set
            nombre = case when p_datos ? 'nombre' then coalesce(nullif(left(v_nombre, 40), ''), nombre) else nombre end,
            program_id = case when p_datos ? 'program_id' then v_prog else program_id end,
            activo = coalesce((p_datos ->> 'activo')::boolean, activo),
            desde = coalesce((p_datos ->> 'desde')::time, desde),
            hasta = coalesce((p_datos ->> 'hasta')::time, hasta),
            dias = coalesce(v_dias, dias),
            espera_min = coalesce((p_datos ->> 'espera_min')::int, espera_min),
            solo_qr = coalesce((p_datos ->> 'solo_qr')::boolean, solo_qr),
            updated_at = now()
         where company_id = p_company and id = p_id
        returning * into s;
        if not found then perform public.loyalty_err('not_found'); end if;
        perform public.loyalty_audit(p_company, 'nfc.update', 'loyalty_nfc_sellos', s.id::text, p_datos);
    end if;
    return public.loyalty_nfc_json(s);
end $$;

-- Fotocheck perdido: enlace nuevo; el viejo deja de servir al instante (hay que regrabar el chip).
create or replace function public.loyalty_nfc_nuevo_codigo(p_company text, p_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.loyalty_nfc_sellos;
begin
    perform public.loyalty_require(p_company, 'devices.manage');
    update public.loyalty_nfc_sellos set codigo = public.loyalty_b64url(public.loyalty_random_bytes(15)),
           qr_secreto = public.loyalty_b64url(public.loyalty_random_bytes(18)), updated_at = now()
     where company_id = p_company and id = p_id returning * into s;
    if not found then perform public.loyalty_err('not_found'); end if;
    perform public.loyalty_audit(p_company, 'nfc.rotate', 'loyalty_nfc_sellos', s.id::text, null);
    return public.loyalty_nfc_json(s);
end $$;

create or replace function public.loyalty_nfc_borrar(p_company text, p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
    perform public.loyalty_require(p_company, 'devices.manage');
    delete from public.loyalty_nfc_sellos where company_id = p_company and id = p_id;
    if not found then perform public.loyalty_err('not_found'); end if;
    perform public.loyalty_audit(p_company, 'nfc.delete', 'loyalty_nfc_sellos', p_id::text, null);
end $$;

create or replace function public.loyalty_constancia_guardar(p_company text, p_cfg jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v jsonb;
begin
    perform public.loyalty_require(p_company, 'campaigns.manage');
    if not exists (select 1 from public.loyalty_settings where company_id = p_company) then perform public.loyalty_err('not_found'); end if;
    v := (select s.constancia from public.loyalty_settings s where s.company_id = p_company)
         || jsonb_strip_nulls(jsonb_build_object(
                'racha', case when jsonb_typeof(p_cfg -> 'racha') = 'boolean' then p_cfg -> 'racha' end,
                'nivel', case when jsonb_typeof(p_cfg -> 'nivel') = 'boolean' then p_cfg -> 'nivel' end,
                'por_semana', case when (p_cfg ->> 'por_semana') ~ '^[1-6]$' then p_cfg -> 'por_semana' end,
                'dias', case when jsonb_typeof(p_cfg -> 'dias') = 'array' and jsonb_array_length(p_cfg -> 'dias') between 1 and 7
                              and not exists (select 1 from jsonb_array_elements_text(p_cfg -> 'dias') x where x !~ '^[1-7]$')
                             then p_cfg -> 'dias' end));
    update public.loyalty_settings set constancia = v, updated_at = now() where company_id = p_company;
    perform public.loyalty_audit(p_company, 'constancia.save', 'loyalty_settings', p_company, v);
    return public.loyalty_constancia_cfg(p_company);
end $$;

-- ── El sello NFC: lo público ─────────────────────────────────────────────────────
-- Lo que la página /s/<codigo> necesita antes de sellar: de qué negocio es.
create or replace function public.loyalty_srv_nfc_info(p_codigo text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
    s public.loyalty_nfc_sellos;
    st public.loyalty_settings;
begin
    perform public.loyalty_srv_check();
    select * into s from public.loyalty_nfc_sellos where codigo = p_codigo;
    if not found then return jsonb_build_object('status', 'not_found'); end if;
    select * into st from public.loyalty_settings where company_id = s.company_id;
    return jsonb_build_object(
        'status', case when s.activo and (public.loyalty_live_program(s.company_id)).id is not null then 'ok' else 'inactivo' end,
        'slug', st.slug, 'negocio', st.display_name, 'logo', st.logo_url, 'color', st.bg_color, 'sello', s.nombre);
end $$;

-- Sellar. p_clave: la de la página (o la del alta) → reintentar no suma dos veces.
-- status: created | replayed | sin_tarjeta | fuera_de_horario | cooldown | inactivo | not_found
create or replace function public.loyalty_srv_nfc_sellar(p_codigo text, p_card_token text, p_clave text, p_ahora timestamptz default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
    v_ahora timestamptz := coalesce(p_ahora, now());
    v_local timestamp := v_ahora at time zone 'America/Lima';
    s public.loyalty_nfc_sellos;
    persona public.loyalty_members;
    m public.loyalty_members;
    p public.loyalty_programs;
    v public.loyalty_program_versions;
    v_tx public.loyalty_transactions;
    v_key text;
    v_kind text;
    v_units integer;
    v_issued integer;
    v_line uuid;
    v_err text;
    v_detail text;
    v_ultimo timestamptz;
    x jsonb;
begin
    perform public.loyalty_srv_check();
    if p_clave is null or p_clave !~ '^[A-Za-z0-9_-]{16,40}$' then perform public.loyalty_err('invalid_input'); end if;
    select * into s from public.loyalty_nfc_sellos where codigo = p_codigo;
    if not found then return jsonb_build_object('status', 'not_found'); end if;
    if not s.activo then return jsonb_build_object('status', 'inactivo'); end if;

    if p_card_token is null or p_card_token !~ '^[A-Za-z0-9_-]{30,64}$' then
        return jsonb_build_object('status', 'sin_tarjeta');
    end if;
    select * into persona from public.loyalty_members
     where company_id = s.company_id and card_token_hash = public.loyalty_hash(p_card_token)
       and status = 'active' and parent_member_id is null;
    if not found then return jsonb_build_object('status', 'sin_tarjeta'); end if;

    -- Solo con el QR que cambia: la clave tiene que ser la de un pase vigente de ESTE sello.
    if s.solo_qr and not exists (select 1 from public.loyalty_nfc_pases x
                                  where x.clave = p_clave and x.sello_id = s.id and x.expira > now()) then
        return jsonb_build_object('status', 'pide_qr');
    end if;

    v_key := 'nfc-' || p_clave;
    -- ¿Reintento? (recargar la página, o la página tras el alta que ya selló)
    select * into v_tx from public.loyalty_transactions where company_id = s.company_id and idempotency_key = v_key;
    if found then
        return public.loyalty_tx_result(v_tx.id, 'replayed') || jsonb_build_object('person_id', persona.id, 'company_id', s.company_id);
    end if;

    if not (s.dias @> array[extract(isodow from v_local)::smallint])
       or v_local::time < s.desde or v_local::time > s.hasta then
        return jsonb_build_object('status', 'fuera_de_horario', 'desde', to_char(s.desde, 'HH24:MI'),
                                  'hasta', to_char(s.hasta, 'HH24:MI'), 'dias', to_jsonb(s.dias));
    end if;

    -- La línea: la principal o la del sello (su miembro se crea la primera vez, como en 0017).
    if s.program_id is null or s.program_id = persona.program_id then
        v_line := persona.id;
    else
        select * into p from public.loyalty_programs
         where company_id = s.company_id and id = s.program_id and parent_program_id = persona.program_id;
        if not found or p.status <> 'active' then return jsonb_build_object('status', 'inactivo'); end if;
        select id into v_line from public.loyalty_members where parent_member_id = persona.id and program_id = p.id;
        if v_line is null then
            x := public.loyalty_insert_member(s.company_id, p.id, null, 'caja', null, null);
            v_line := (x ->> 'member_id')::uuid;
            update public.loyalty_members set parent_member_id = persona.id where id = v_line;
        end if;
    end if;

    select * into m from public.loyalty_members where id = v_line for update;
    if m.status <> 'active' then return jsonb_build_object('status', 'inactivo'); end if;
    select * into v_tx from public.loyalty_transactions where company_id = s.company_id and idempotency_key = v_key;
    if found then
        return public.loyalty_tx_result(v_tx.id, 'replayed') || jsonb_build_object('person_id', persona.id, 'company_id', s.company_id);
    end if;
    select * into p from public.loyalty_programs where id = m.program_id;
    if p.status <> 'active' then return jsonb_build_object('status', 'inactivo'); end if;
    v := public.loyalty_current_version(p.id);
    if v.id is null or v.rule_type = 'points' then return jsonb_build_object('status', 'inactivo'); end if;
    -- La espera DEL SELLO (espera_min por persona; 0 = sin espera): quien lo acerca dos veces
    -- seguidas no suma dos. La de la regla (0015) la pone aparte el trigger, y manda igual.
    if s.espera_min > 0 then
        select t.created_at into v_ultimo from public.loyalty_nfc_usos u
          join public.loyalty_transactions t on t.id = u.transaction_id
         where u.sello_id = s.id and t.member_id = m.id and t.created_at > now() - make_interval(mins => s.espera_min)
           and not exists (select 1 from public.loyalty_transactions x where x.reverses_id = t.id and x.kind = 'refund')
         order by t.created_at desc limit 1;
        if v_ultimo is not null then
            return jsonb_build_object('status', 'cooldown',
                                      'hasta', to_char((v_ultimo + make_interval(mins => s.espera_min)) at time zone 'America/Lima', 'DD/MM HH24:MI'),
                                      'member', public.loyalty_member_card(m.id), 'person_id', persona.id, 'company_id', s.company_id);
        end if;
    end if;
    v_kind := case when v.rule_type = 'visits' then 'visit' else 'purchase' end;
    v_units := public.loyalty_units_for(v, v_kind, 0);

    begin
        insert into public.loyalty_transactions (company_id, program_id, version_id, member_id, location_id, kind,
                                                 source, external_ref, idempotency_key, request_hash,
                                                 amount_cents, units, staff_user_id)
        values (s.company_id, p.id, v.id, m.id, null, v_kind, 'nfc', null, v_key,
                md5(concat_ws('|', m.id, v_kind, 0, s.id)), 0, v_units, null)
        returning * into v_tx;
    exception when others then
        get stacked diagnostics v_err = message_text, v_detail = pg_exception_detail;
        if v_err = 'loyalty:cooldown' then
            return jsonb_build_object('status', 'cooldown', 'hasta', v_detail,
                                      'member', public.loyalty_member_card(m.id), 'person_id', persona.id,
                                      'company_id', s.company_id);
        end if;
        raise;
    end;

    if v_units <> 0 then perform public.loyalty_move(m, v_units, 'earn', v_tx.id); end if;
    update public.loyalty_members
       set ops_count = ops_count + 1, first_op_at = coalesce(first_op_at, v_tx.created_at),
           last_op_at = v_tx.created_at, updated_at = now()
     where id = m.id;
    v_issued := public.loyalty_issue_rewards(m.id, v, v_tx.id);
    perform public.loyalty_enqueue_wallet(m.id);
    insert into public.loyalty_campaign_events (company_id, campaign_id, member_id, stage, detail)
    select distinct on (e.campaign_id) e.company_id, e.campaign_id, e.member_id, 'validated_purchase_after', v_tx.id::text
      from public.loyalty_campaign_events e
     where e.member_id = m.id and e.stage = 'provider_accepted' and e.created_at > now() - interval '14 days'
       and not exists (select 1 from public.loyalty_campaign_events y
                        where y.member_id = m.id and y.campaign_id = e.campaign_id
                          and y.stage = 'validated_purchase_after' and y.created_at > e.created_at)
     order by e.campaign_id, e.created_at desc;
    perform public.loyalty_cancel_member_pushes(m.id, 'purchase', true);
    insert into public.loyalty_nfc_usos (transaction_id, sello_id, company_id) values (v_tx.id, s.id, s.company_id);
    update public.loyalty_nfc_sellos set usos = usos + 1, ultimo_uso = now() where id = s.id;

    return public.loyalty_tx_result(v_tx.id, 'created', v_issued) || jsonb_build_object('person_id', persona.id, 'company_id', s.company_id);
end $$;

-- ── El QR que cambia ─────────────────────────────────────────────────────────────
-- Para la Caja: el q vigente de cada sello prendido y cuántos segundos le quedan.
create or replace function public.loyalty_nfc_qr(p_company text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
    v_epoch bigint := floor(extract(epoch from now()))::bigint;
    v_ventana bigint := v_epoch / 30;
begin
    perform public.loyalty_require(p_company, 'ops.record');
    return jsonb_build_object(
        'cada', 30,
        'vence_en', 30 - (v_epoch % 30),
        'sellos', coalesce((select jsonb_agg(jsonb_build_object(
                        'id', s.id, 'nombre', s.nombre, 'codigo', s.codigo, 'solo_qr', s.solo_qr,
                        'q', public.loyalty_nfc_q(s.qr_secreto, v_ventana),
                        'linea', (select coalesce(nullif(p.line_label, ''), p.name) from public.loyalty_programs p where p.id = s.program_id))
                        order by s.created_at)
                      from public.loyalty_nfc_sellos s where s.company_id = p_company and s.activo), '[]'::jsonb));
end $$;

-- La página /s/<codigo>?q=: si q es de esta ventana o de las 3 anteriores (≤ 2 min), un pase.
create or replace function public.loyalty_srv_nfc_pase(p_codigo text, p_q text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
    s public.loyalty_nfc_sellos;
    v_ventana bigint := floor(extract(epoch from now()))::bigint / 30;
    v_clave text;
begin
    perform public.loyalty_srv_check();
    select * into s from public.loyalty_nfc_sellos where codigo = p_codigo and activo;
    if not found or p_q is null or p_q !~ '^[A-Za-z0-9_-]{10}$' then return jsonb_build_object('status', 'qr_vencido'); end if;
    if not exists (select 1 from generate_series(0, 3) g where public.loyalty_nfc_q(s.qr_secreto, v_ventana - g) = p_q) then
        return jsonb_build_object('status', 'qr_vencido');
    end if;
    delete from public.loyalty_nfc_pases where expira < now() - interval '1 day';
    v_clave := public.loyalty_b64url(public.loyalty_random_bytes(16));
    insert into public.loyalty_nfc_pases (clave, sello_id, expira) values (v_clave, s.id, now() + interval '20 minutes');
    return jsonb_build_object('status', 'ok', 'clave', v_clave);
end $$;

-- ── Los avisos de constancia de hoy (cron de las 9:00) ───────────────────────────
create or replace function public.loyalty_srv_constancia_hoy(p_ahora timestamptz default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
    v_ahora timestamptz := coalesce(p_ahora, now());
    v_hoy date := (v_ahora at time zone 'America/Lima')::date;
    v_dow int := extract(isodow from v_hoy)::int;
    v_lunes date := v_hoy - (v_dow - 1);
    v_fin_mes date := (date_trunc('month', v_hoy::timestamp) + interval '1 month - 1 day')::date;
    r record;
    mm public.loyalty_members;
    c jsonb;
    ra jsonb;
    v_out jsonb := '[]'::jsonb;
    v_tipo text;
    v_clave text;
    v_titulo text;
    v_texto text;
    v_faltan int;
    v_quedan int;
    v_saldo int;
    v_meta int;
    v_premio text;
    v_linea text;
    v_hora text;
begin
    perform public.loyalty_srv_check();
    for r in
        select m.id, m.company_id, m.program_id, m.parent_member_id, p.parent_program_id is null as principal
          from public.loyalty_members m
          join public.loyalty_programs p on p.id = m.program_id and p.status = 'active'
          join public.loyalty_settings st on st.company_id = m.company_id
         where m.status = 'active'
           and ((st.constancia ->> 'racha')::boolean is true or (st.constancia ->> 'nivel')::boolean is true)
           and exists (select 1 from public.loyalty_push_subscriptions ps
                        where ps.member_id = coalesce(m.parent_member_id, m.id) and ps.revoked_at is null)
           and public.loyalty_consents_now(coalesce(m.parent_member_id, m.id), 'push')
           and m.last_op_at > v_ahora - interval '75 days'
         order by m.company_id, coalesce(m.parent_member_id, m.id), p.parent_program_id nulls first
    loop
        c := public.loyalty_constancia_cfg(r.company_id);
        if not (c -> 'dias' @> to_jsonb(v_dow)) then continue; end if;
        -- Un aviso por persona al día y 3 por semana (solo de estos).
        if exists (select 1 from public.loyalty_constancia_envios e
                    where e.member_id = coalesce(r.parent_member_id, r.id)
                      and e.created_at >= (v_hoy::timestamp at time zone 'America/Lima')) then continue; end if;
        if (select count(*) from public.loyalty_constancia_envios e
             where e.member_id = coalesce(r.parent_member_id, r.id) and e.created_at > v_ahora - interval '7 days') >= 3 then continue; end if;
        v_tipo := null;

        -- 1 · Racha (solo la línea principal).
        if r.principal and (c ->> 'racha')::boolean then
            ra := public.loyalty_racha(r.id, (c ->> 'por_semana')::int, v_hoy);
            v_meta := (ra ->> 'meta')::int;
            if v_dow = 1 and (ra ->> 'comodin')::boolean and (ra ->> 'racha')::int >= 2 then
                v_tipo := 'comodin';
                v_clave := 'comodin-' || v_lunes;
                v_titulo := 'Usamos tu comodín del mes';
                v_texto := format('La semana pasada fue floja, pero tu racha de %s semanas sigue. Esta semana, %s visitas y crece.',
                                  ra ->> 'racha', v_meta);
            elsif v_dow = 1 and (ra ->> 'cortada')::int >= 2 then
                v_tipo := 'racha_cortada';
                v_clave := 'cortada-' || v_lunes;
                v_titulo := format('Tu racha llegó a %s semanas', ra ->> 'cortada');
                v_texto := format('Se cortó la semana pasada, pero lo que avanzaste queda. Empieza otra hoy: %s %s esta semana.',
                                  v_meta, case when v_meta = 1 then 'visita' else 'visitas' end);
            else
                v_faltan := v_meta - (ra ->> 'semana')::int;
                v_quedan := public.loyalty_dias_abiertos(v_hoy, v_lunes + 6, c -> 'dias');
                if v_faltan >= 1 and v_faltan = v_quedan and (ra ->> 'racha')::int >= 2 then
                    v_tipo := 'racha_riesgo';
                    v_clave := 'riesgo-' || v_lunes;
                    v_hora := case when ra ->> 'hora' is null then null
                                   else to_char(make_time((ra ->> 'hora')::int, 0, 0), 'FMHH12 am') end;
                    v_titulo := format('Tus %s semanas siguen en pie', ra ->> 'racha');
                    v_texto := format('Te %s %s %s esta semana para no cortarla.%s',
                                      case when v_faltan = 1 then 'falta' else 'faltan' end, v_faltan,
                                      case when v_faltan = 1 then 'visita' else 'visitas' end,
                                      case when v_hora is not null then format(' ¿Hoy a las %s, como siempre?', replace(replace(v_hora, 'am', 'a. m.'), 'pm', 'p. m.'))
                                           else ' Hoy cuenta.' end);
                end if;
            end if;
        end if;

        if v_tipo is not null and exists (select 1 from public.loyalty_constancia_envios e
                                           where e.member_id = coalesce(r.parent_member_id, r.id) and e.clave = v_clave) then
            v_tipo := null;
        end if;

        -- 2 · Nivel cerca (líneas con niveles del mes), si no salió nada de racha.
        if v_tipo is null and (c ->> 'nivel')::boolean then
            declare
                v public.loyalty_program_versions := public.loyalty_current_version(r.program_id);
            begin
                if v.id is not null and v.period = 'month' and v.tiers is not null then
                    -- El saldo del mes de HOY (como loyalty_shown_balance, pero con la fecha dada).
                    select * into mm from public.loyalty_members where id = r.id;
                    v_saldo := case when mm.period_start is null or mm.period_start < date_trunc('month', v_hoy::timestamp)::date
                                    then 0 else mm.balance end;
                    select (t ->> 'at')::int, t ->> 'level' into v_meta, v_premio
                      from jsonb_array_elements(v.tiers) with ordinality x(t, i)
                     where (t ->> 'at')::int > v_saldo order by i limit 1;
                    if v_meta is not null and v_saldo > 0 then
                        v_faltan := v_meta - v_saldo;
                        v_quedan := public.loyalty_dias_abiertos(v_hoy, v_fin_mes, c -> 'dias');
                        if v_faltan >= 1 and v_faltan <= v_quedan and v_quedan - v_faltan in (0, 1, 2) then
                            v_clave := format('nivel-%s-%s-%s', to_char(v_hoy, 'YYYY-MM'), v_meta,
                                              case when v_quedan = v_faltan then 'ultimo' else 'cerca' end);
                            v_tipo := case when exists (select 1 from public.loyalty_constancia_envios e
                                                         where e.member_id = coalesce(r.parent_member_id, r.id) and e.clave = v_clave)
                                           then null else 'nivel_cerca' end;
                            v_linea := (select coalesce(nullif(p.line_label, ''), '') from public.loyalty_programs p
                                         where p.id = r.program_id and p.parent_program_id is not null);
                            v_titulo := case when v_quedan = v_faltan
                                             then format('Último empujón: %s %s', v_faltan, case when v_faltan = 1 then 'visita' else 'visitas' end)
                                             else format('Te %s %s para tu siguiente nivel', case when v_faltan = 1 then 'falta' else 'faltan' end, v_faltan) end;
                            v_texto := format('Llevas %s este mes%s. Con %s llegas a: %s. %s',
                                              v_saldo, case when coalesce(v_linea, '') <> '' then ' en ' || v_linea else '' end,
                                              v_meta, v_premio,
                                              case when v_quedan = v_faltan then 'Aún llegas si vienes cada día que queda.'
                                                   else format('Quedan %s días de atención.', v_quedan) end);
                        end if;
                    end if;
                end if;
            end;
        end if;

        if v_tipo is not null then
            begin
                insert into public.loyalty_constancia_envios (member_id, clave, company_id, tipo, created_at)
                values (coalesce(r.parent_member_id, r.id), v_clave, r.company_id, v_tipo, v_ahora);
                v_out := v_out || jsonb_build_object('company_id', r.company_id, 'member_id', coalesce(r.parent_member_id, r.id),
                                                     'tipo', v_tipo, 'titulo', left(v_titulo, 60), 'texto', left(v_texto, 180));
            exception when unique_violation then
                null;
            end;
        end if;
    end loop;
    return v_out;
end $$;

-- ── Permisos ─────────────────────────────────────────────────────────────────────
revoke execute on function public.loyalty_constancia_cfg(text) from public, anon, authenticated;
revoke execute on function public.loyalty_dias_abiertos(date, date, jsonb) from public, anon, authenticated;
revoke execute on function public.loyalty_racha_desde(jsonb, date, int) from public, anon, authenticated;
revoke execute on function public.loyalty_racha(uuid, int, date) from public, anon, authenticated;
revoke execute on function public.loyalty_nfc_json(public.loyalty_nfc_sellos) from public, anon, authenticated;

revoke execute on function public.loyalty_nfc_listar(text) from public, anon;
grant execute on function public.loyalty_nfc_listar(text) to authenticated;
revoke execute on function public.loyalty_nfc_guardar(text, uuid, jsonb) from public, anon;
grant execute on function public.loyalty_nfc_guardar(text, uuid, jsonb) to authenticated;
revoke execute on function public.loyalty_nfc_nuevo_codigo(text, uuid) from public, anon;
grant execute on function public.loyalty_nfc_nuevo_codigo(text, uuid) to authenticated;
revoke execute on function public.loyalty_nfc_borrar(text, uuid) from public, anon;
grant execute on function public.loyalty_nfc_borrar(text, uuid) to authenticated;
revoke execute on function public.loyalty_constancia_guardar(text, jsonb) from public, anon;
grant execute on function public.loyalty_constancia_guardar(text, jsonb) to authenticated;

revoke execute on function public.loyalty_srv_racha(text, uuid) from public, authenticated;
grant execute on function public.loyalty_srv_racha(text, uuid) to anon;
revoke execute on function public.loyalty_srv_nfc_info(text) from public, authenticated;
grant execute on function public.loyalty_srv_nfc_info(text) to anon;
revoke execute on function public.loyalty_srv_nfc_sellar(text, text, text, timestamptz) from public, authenticated;
grant execute on function public.loyalty_srv_nfc_sellar(text, text, text, timestamptz) to anon;
revoke execute on function public.loyalty_nfc_q(text, bigint) from public, anon, authenticated;
revoke execute on function public.loyalty_nfc_qr(text) from public, anon;
grant execute on function public.loyalty_nfc_qr(text) to authenticated;
revoke execute on function public.loyalty_srv_nfc_pase(text, text) from public, authenticated;
grant execute on function public.loyalty_srv_nfc_pase(text, text) to anon;
revoke execute on function public.loyalty_srv_constancia_hoy(timestamptz) from public, authenticated;
grant execute on function public.loyalty_srv_constancia_hoy(timestamptz) to anon;

commit;

notify pgrst, 'reload schema';
