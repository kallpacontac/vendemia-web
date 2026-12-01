-- ═══════════════════════════════════════════════════════════════════════════════
-- FOTOCHECKS DE KALLPA · desvío temporal de la placa de Fundexa   (01-dic-2026)
--
-- Los fotochecks de Kallpa se imprimieron con el QR de una placa de FUNDEXA:
--     https://fideliza.vendemias.com/t/wKwUvpi5k4KZeCTVpk3ewiHN?o=qr
-- y abren la página de enlaces de Fundexa. Mientras se reimprimen, esa placa pasa a
-- Kallpa con UN solo enlace, así /t/ salta directo (302) al sello de Kallpa:
--     https://fideliza.vendemias.com/s/DbcBGJRmwh2kLvBtEMfu   («Fotocheck del profe»)
-- Con tarjeta en el celular → suma la asistencia. Sin tarjeta → la crea y queda sellado.
--
-- OJO: la placa ES de Fundexa. Mientras dure el desvío, si Fundexa la tiene pegada en su
-- local (chip o QR), también llevará al sello de Kallpa. El script lo avisa con las
-- aperturas de los últimos 30 días (NOTICE «aperturas»). Si salen muchas, deshazlo.
--
-- NO toca la página de enlaces de Fundexa (ni de nadie): solo cambia a dónde apunta ESTA placa.
-- El perfil que crea en Kallpa se llama «Directo · …», como los destinos directos de placas:
-- Mi página y el editor de enlaces de Kallpa no lo usan como su página.
--
-- Guarda cómo estaba la placa (y el sello) en `loyalty_desvios_placa`. Se puede correr dos veces.
-- Requiere: 0031 y scripts/sello-nfc-kallpa-vendemia.sql (el sello de Kallpa).
-- Para volver atrás: scripts/fotocheck-placa-fundexa-a-kallpa-deshacer.sql
-- ═══════════════════════════════════════════════════════════════════════════════

begin;

create table if not exists public.loyalty_desvios_placa (
    device_id    uuid primary key references public.loyalty_devices(id),
    company_id   text not null,
    profile_id   uuid,
    location_id  uuid,
    label        text not null,
    status       text not null,
    motivo       text not null,
    creado       timestamptz not null default now()
);
alter table public.loyalty_desvios_placa add column if not exists sello_id uuid;
alter table public.loyalty_desvios_placa add column if not exists sello_activo boolean;
alter table public.loyalty_desvios_placa add column if not exists sello_solo_qr boolean;
-- Sin políticas: solo la consola (postgres / service role) la ve.
alter table public.loyalty_desvios_placa enable row level security;

do $$
declare
    c_token  constant text := 'wKwUvpi5k4KZeCTVpk3ewiHN';
    c_sello  constant text := 'DbcBGJRmwh2kLvBtEMfu';
    c_dest   constant text := 'kallpa';
    c_url    constant text := 'https://fideliza.vendemias.com/s/DbcBGJRmwh2kLvBtEMfu';
    c_perfil constant text := 'Directo · Sello de asistencia';
    d public.loyalty_devices;
    s public.loyalty_nfc_sellos;
    v_dueno text;
    v_qr integer;
    v_nfc integer;
    v_prof uuid;
    v_ver uuid;
    v_version integer;
    v_links jsonb;
begin
    select * into d from public.loyalty_devices where public_token = c_token for update;
    if not found then raise exception 'No existe la placa %.', c_token; end if;
    select * into s from public.loyalty_nfc_sellos where codigo = c_sello and company_id = c_dest;
    if not found then
        raise exception 'Falta el sello «Fotocheck del profe» de Kallpa: corre antes scripts/sello-nfc-kallpa-vendemia.sql';
    end if;

    select coalesce(st.slug, d.company_id) into v_dueno
      from (select 1) x left join public.loyalty_settings st on st.company_id = d.company_id;
    select count(*) filter (where source = 'qr'), count(*) filter (where source = 'nfc')
      into v_qr, v_nfc
      from public.loyalty_public_events
     where device_id = d.id and kind = 'device_open' and created_at > now() - interval '30 days';
    raise notice 'Placa «%» de %: aperturas en 30 días → % por QR, % por chip NFC.', d.label, v_dueno, v_qr, v_nfc;

    -- Cómo estaba (solo la primera vez: correrlo otra vez no pisa el respaldo).
    if d.company_id is distinct from c_dest then
        insert into public.loyalty_desvios_placa (device_id, company_id, profile_id, location_id, label, status, motivo,
                                                  sello_id, sello_activo, sello_solo_qr)
        values (d.id, d.company_id, d.profile_id, d.location_id, d.label, d.status,
                'Fotochecks de Kallpa impresos con este QR (01-dic-2026)', s.id, s.activo, s.solo_qr)
        on conflict (device_id) do nothing;
    end if;

    -- El sello tiene que sumar con el enlace fijo (el fotocheck no es el QR que cambia).
    if not s.activo or s.solo_qr then
        update public.loyalty_nfc_sellos set activo = true, solo_qr = false where id = s.id;
        raise notice 'El sello estaba % → ahora prendido y suma con el enlace fijo.',
            case when not s.activo then 'apagado' else 'en «Solo con el QR que cambia»' end;
    end if;

    -- Perfil de Kallpa con un único enlace: el sello. Borrador y publicado iguales, así el panel
    -- de Kallpa lo enseña tal cual y volver a publicarlo desde ahí no lo cambia.
    select id into v_prof from public.loyalty_link_profiles
     where company_id = c_dest and name in (c_perfil, 'Fotocheck → sello') order by name = c_perfil desc limit 1;
    if v_prof is null then
        insert into public.loyalty_link_profiles (company_id, name, title, tagline)
        values (c_dest, c_perfil, 'Asistencia', 'Marca tu asistencia en Kallpa')
        returning id into v_prof;
    else
        update public.loyalty_link_profiles set name = c_perfil where id = v_prof;
    end if;
    delete from public.loyalty_links where profile_id = v_prof;
    insert into public.loyalty_links (company_id, profile_id, label, kind, url, position, is_active, is_primary)
    values (c_dest, v_prof, 'Marcar mi asistencia', 'url', c_url, 0, true, true);
    v_links := jsonb_build_array(jsonb_build_object(
        'label', 'Marcar mi asistencia', 'kind', 'url', 'url', c_url, 'position', 0, 'is_active', true,
        'is_primary', true, 'starts_at', null, 'ends_at', null, 'icon', null, 'subtitle', null, 'placement', 'button'));
    select coalesce(max(version), 0) + 1 into v_version from public.loyalty_published_link_versions where profile_id = v_prof;
    insert into public.loyalty_published_link_versions (company_id, profile_id, version, title, tagline, links, published_by)
    values (c_dest, v_prof, v_version, 'Asistencia', 'Marca tu asistencia en Kallpa', v_links,
            'scripts/fotocheck-placa-fundexa-a-kallpa.sql')
    returning id into v_ver;
    update public.loyalty_link_profiles set published_version_id = v_ver, updated_at = now() where id = v_prof;

    -- La placa, a Kallpa (location_id a null: las sedes son de cada negocio).
    update public.loyalty_devices
       set company_id = c_dest, profile_id = v_prof, location_id = null,
           label = 'Fotochecks (QR de Fundexa)', status = 'active', updated_at = now()
     where id = d.id;
    raise notice 'Listo: % ahora lleva a %', c_token, c_url;
end $$;

commit;

notify pgrst, 'reload schema';

-- Comprobación: debe salir kallpa, active, y el enlace al sello.
select d.public_token, d.company_id, d.status, d.label, v.links -> 0 ->> 'url' as destino
  from public.loyalty_devices d
  join public.loyalty_link_profiles p on p.id = d.profile_id
  join public.loyalty_published_link_versions v on v.id = p.published_version_id
 where d.public_token = 'wKwUvpi5k4KZeCTVpk3ewiHN';
