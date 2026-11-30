-- Los negocios existentes conservan el formulario público. El perfil de alta con
-- Google se guarda en la tarjeta nueva y respeta los campos elegidos al crearla.
-- Requiere 0028 (identidad de Google). Deshacer: 0030_registro_configurable_deshacer.sql.
begin;

alter table public.loyalty_settings add column if not exists registro jsonb not null
    default '{"modo":"nombre-celular","nombre":true,"celular":true,"correo":true}'::jsonb;
alter table public.loyalty_members add column if not exists registro_perfil jsonb;

create or replace function public.loyalty_brand(p_company text)
returns jsonb language sql stable as $$
    select jsonb_build_object('slug', s.slug, 'display_name', s.display_name, 'tagline', s.tagline,
                              'logo_url', s.logo_url, 'bg_color', s.bg_color, 'support_url', s.support_url,
                              'style', s.page_style, 'registro', s.registro)
      from public.loyalty_settings s where s.company_id = p_company;
$$;

create or replace function public.loyalty_registro_leer(p_company text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
    perform public.loyalty_require(p_company, 'program.read');
    return (select registro from public.loyalty_settings where company_id = p_company);
end $$;

create or replace function public.loyalty_registro_guardar(p_company text, p_registro jsonb)
returns void language plpgsql security definer set search_path = public as $$
begin
    perform public.loyalty_require(p_company, 'program.edit');
    if jsonb_typeof(p_registro) is distinct from 'object'
       or coalesce(p_registro ->> 'modo', '') not in ('nombre-celular', 'google-perfil', 'solo-google')
       or jsonb_typeof(p_registro -> 'nombre') is distinct from 'boolean'
       or jsonb_typeof(p_registro -> 'celular') is distinct from 'boolean'
       or jsonb_typeof(p_registro -> 'correo') is distinct from 'boolean'
       or p_registro - array['modo', 'nombre', 'celular', 'correo'] <> '{}'::jsonb then
        perform public.loyalty_err('invalid_settings', 'registro');
    end if;
    update public.loyalty_settings set registro = p_registro, updated_at = now() where company_id = p_company;
    if not found then perform public.loyalty_err('settings_missing'); end if;
    perform public.loyalty_audit(p_company, 'settings.registro', 'loyalty_settings', p_company, p_registro);
end $$;

create or replace function public.loyalty_srv_registro_formulario(p_slug text, p_alias text, p_device_token text, p_creation_key text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
    v_modo text;
begin
    perform public.loyalty_srv_check();
    select registro ->> 'modo' into v_modo from public.loyalty_settings where slug = lower(p_slug) for share;
    if not found then perform public.loyalty_err('not_found'); end if;
    if v_modo is distinct from 'nombre-celular' then perform public.loyalty_err('modo_registro'); end if;
    return public.loyalty_srv_join(p_slug, p_alias, p_device_token, p_creation_key);
end $$;

create or replace function public.loyalty_srv_google_entrar(p_slug text, p_huella text, p_device_token text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
    s public.loyalty_settings;
    m public.loyalty_members;
    r jsonb;
    v_id uuid;
begin
    perform public.loyalty_srv_check();
    if coalesce(p_huella, '') !~ '^[0-9a-f]{64}$' then perform public.loyalty_err('invalid_input'); end if;
    select * into s from public.loyalty_settings where slug = lower(p_slug) for share;
    if not found then return jsonb_build_object('status', 'not_found'); end if;
    if coalesce(s.registro ->> 'modo', '') not in ('google-perfil', 'solo-google') then
        return jsonb_build_object('status', 'modo_registro');
    end if;

    -- Una cuenta de Google por club. La tarjeta y su vinculación se crean juntas.
    perform pg_advisory_xact_lock(hashtextextended('loyalty:google:' || s.company_id || ':' || p_huella, 0));
    select x.* into m from public.loyalty_member_google g
      join public.loyalty_members x on x.company_id = g.company_id and x.id = g.member_id
     where g.company_id = s.company_id and g.huella = p_huella for update of g, x;
    if found then
        if m.status <> 'active' then return jsonb_build_object('status', 'member_inactive'); end if;
        return public.loyalty_srv_google_recuperar(p_slug, p_huella) || jsonb_build_object('creada', false);
    end if;

    r := public.loyalty_srv_join(p_slug, null, p_device_token, null);
    select id into strict v_id from public.loyalty_members
     where company_id = s.company_id and card_token_hash = public.loyalty_hash(r ->> 'card_token');
    insert into public.loyalty_member_google (member_id, company_id, huella) values (v_id, s.company_id, p_huella);
    if s.registro ->> 'modo' = 'google-perfil' then
        update public.loyalty_members set registro_perfil = jsonb_build_object(
            'nombre', s.registro -> 'nombre', 'celular', s.registro -> 'celular')
         where id = v_id;
    end if;
    perform public.loyalty_audit(s.company_id, 'member.google', 'loyalty_members', v_id::text, null, 'public');
    return r || jsonb_build_object('status', 'ok', 'creada', true);
end $$;

create or replace function public.loyalty_srv_registro_perfil(p_card_token text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
    m public.loyalty_members;
begin
    perform public.loyalty_srv_check();
    select * into m from public.loyalty_members where card_token_hash = public.loyalty_hash(p_card_token) and status = 'active';
    if not found or m.registro_perfil is null then return null; end if;
    return jsonb_build_object(
        'nombre', m.registro_perfil -> 'nombre' = 'true'::jsonb and m.alias is null,
        'celular', m.registro_perfil -> 'celular' = 'true'::jsonb and not exists (
            select 1 from public.loyalty_contacts where member_id = m.id and kind = 'phone'));
end $$;

create or replace function public.loyalty_srv_registro_completar(p_card_token text, p_nombre text, p_celular text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
    m public.loyalty_members;
    v_nombre text := nullif(btrim(p_nombre), '');
    v_celular text := nullif(btrim(p_celular), '');
begin
    perform public.loyalty_srv_check();
    select * into m from public.loyalty_members where card_token_hash = public.loyalty_hash(p_card_token) and status = 'active' for update;
    if not found or m.registro_perfil is null then perform public.loyalty_err('invalid_action'); end if;
    if v_nombre is not null and (char_length(v_nombre) not between 2 and 40 or v_nombre ~ '[<>[:cntrl:]]') then
        perform public.loyalty_err('invalid_input');
    end if;
    if v_celular is not null and (char_length(v_celular) > 20
       or regexp_replace(v_celular, '[^0-9]', '', 'g') !~ '^(9[0-9]{8}|[0-9]{10,15})$') then
        perform public.loyalty_err('invalid_phone');
    end if;
    if v_nombre is not null then
        if (m.registro_perfil -> 'nombre') is distinct from 'true'::jsonb or m.alias is not null then
            perform public.loyalty_err('invalid_action');
        end if;
        update public.loyalty_members set alias = v_nombre, updated_at = now() where id = m.id;
        perform public.loyalty_enqueue_wallet(m.id);
    end if;
    if v_celular is not null then
        if (m.registro_perfil -> 'celular') is distinct from 'true'::jsonb or exists (
            select 1 from public.loyalty_contacts where member_id = m.id and kind = 'phone') then
            perform public.loyalty_err('invalid_action');
        end if;
        perform public.loyalty_set_contact(m.company_id, m.id, 'phone', public.loyalty_norm_phone(v_celular), false, null);
    end if;
    return public.loyalty_srv_registro_perfil(p_card_token);
end $$;

revoke execute on function public.loyalty_registro_leer(text), public.loyalty_registro_guardar(text, jsonb) from public, anon;
grant execute on function public.loyalty_registro_leer(text), public.loyalty_registro_guardar(text, jsonb) to authenticated;
revoke execute on function public.loyalty_srv_registro_formulario(text, text, text, text),
    public.loyalty_srv_google_entrar(text, text, text), public.loyalty_srv_registro_perfil(text),
    public.loyalty_srv_registro_completar(text, text, text) from public, authenticated;
grant execute on function public.loyalty_srv_registro_formulario(text, text, text, text),
    public.loyalty_srv_google_entrar(text, text, text), public.loyalty_srv_registro_perfil(text),
    public.loyalty_srv_registro_completar(text, text, text) to anon;

commit;
notify pgrst, 'reload schema';
