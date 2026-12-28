-- Deshace la datos 0061: sin candado (vuelve el interruptor de la 0060) y sin WhatsApp por
-- negocio. Lo que ya esté en la cola wa_avisos se queda (el bot lo manda o lo omite).
-- Las daily apagadas siguen apagadas: solo se quita la marca.

begin;

drop trigger if exists tg_mia_push_a_whatsapp on public.panel_push_events;
drop function if exists public.mia_tg_push_a_whatsapp();
drop trigger if exists tg_mia_wa_solo_encendidos on public.wa_avisos;
drop function if exists public.mia_tg_wa_solo_encendidos();
drop function if exists public.mia_whatsapp_activo(text);
drop table if exists public.mia_whatsapp;

drop trigger if exists tg_mia_jornada_candado on public.mia_jornada;
drop function if exists public.mia_jornada_tg_candado();

-- El de la 0060, tal cual.
create or replace function public.mia_jornada_poner_activa(p_company text, p_user uuid, p_activa boolean) returns boolean
language plpgsql security definer set search_path = public as $$
declare
    v_uid uuid := auth.uid();
begin
    if v_uid is null or not public.is_member(p_company)
       or not (p_user = v_uid or public.avisos_recibe(v_uid, p_company)) then
        raise exception 'sin_permiso' using errcode = '42501';
    end if;
    if p_user is null or not public.mia_es_del_equipo(p_user, p_company) then
        raise exception 'Esa persona no es de tu equipo.' using errcode = '22023';
    end if;
    insert into public.mia_jornada (company_id, auth_user_id, activa)
    values (p_company, p_user, coalesce(p_activa, true))
    on conflict (company_id, auth_user_id) do update set activa = excluded.activa;
    return coalesce(p_activa, true);
end $$;
revoke execute on function public.mia_jornada_poner_activa(text, uuid, boolean) from public, anon;
grant execute on function public.mia_jornada_poner_activa(text, uuid, boolean) to authenticated;

alter table public.mia_jornada drop column if exists bloqueada;

commit;

notify pgrst, 'reload schema';
