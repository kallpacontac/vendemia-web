-- Vuelve al registro anterior y conserva tarjetas, vinculaciones y ajustes.
-- Los clientes que ya ingresaron con Google pueden seguir usando «Recuperar con Google».
begin;

create or replace function public.loyalty_brand(p_company text)
returns jsonb language sql stable as $$
    select jsonb_build_object('slug', s.slug, 'display_name', s.display_name, 'tagline', s.tagline,
                              'logo_url', s.logo_url, 'bg_color', s.bg_color, 'support_url', s.support_url,
                              'style', s.page_style)
      from public.loyalty_settings s where s.company_id = p_company;
$$;
drop function if exists public.loyalty_srv_registro_completar(text, text, text);
drop function if exists public.loyalty_srv_registro_perfil(text);
drop function if exists public.loyalty_srv_google_entrar(text, text, text);
drop function if exists public.loyalty_srv_registro_formulario(text, text, text, text);
drop function if exists public.loyalty_registro_guardar(text, jsonb);
drop function if exists public.loyalty_registro_leer(text);

commit;
notify pgrst, 'reload schema';
