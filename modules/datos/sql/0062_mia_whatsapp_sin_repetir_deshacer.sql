-- Deshace la datos 0062: vuelve el WhatsApp de Mia de la 0061 (con tope, sin mirar si se repite).

begin;

-- Cada aviso de Mia (push clase «mia») también por WhatsApp, a la persona a quien va.
create or replace function public.mia_tg_push_a_whatsapp() returns trigger
language plpgsql security definer set search_path = public as $$
declare
    j    public.mia_jornada;
    v_n  integer;
    v_tx text;
begin
    if new.tipo <> 'dia' or coalesce(new.datos ->> 'clase', '') <> 'mia' then return null; end if;
    if not exists (select 1 from public.mia_whatsapp w where w.company_id = new.company_id and w.activo) then
        return null;
    end if;
    select * into j from public.mia_jornada
     where company_id = new.company_id and auth_user_id::text = new.datos ->> 'para';
    if not found or not j.activa or j.whatsapp is null then return null; end if;

    -- Tope: 8 al día por persona. Lo demás queda en el push y en la daily.
    select count(*) into v_n from public.wa_avisos a
     where a.company_id = new.company_id and a.destino = j.whatsapp and a.clave like 'mia:%'
       and a.creado >= ((now() at time zone 'America/Lima')::date)::timestamp at time zone 'America/Lima';
    if v_n >= 8 then return null; end if;

    v_tx := '*' || coalesce(new.datos ->> 'titulo', 'Mia') || E'*\n'
         || coalesce(new.datos ->> 'cuerpo', '')
         || E'\n\nhttps://vendemias.com' || coalesce(nullif(new.datos ->> 'url', ''), '/panel/dia/daily')
         || E'\n— Mia';
    insert into public.wa_avisos (company_id, clave, tipo, rol, destino, texto, no_antes)
    values (new.company_id, 'mia:' || new.id, 'recordatorio',
            case when public.avisos_recibe(j.auth_user_id, j.company_id) then 'dueno' else 'barbero' end,
            j.whatsapp, left(v_tx, 1500), greatest(now(), coalesce(new.not_before, now())))
    on conflict (clave) do nothing;
    return null;
exception when others then
    -- Un WhatsApp que no se pudo encolar no tumba el aviso: el push sale igual.
    raise warning 'mia_tg_push_a_whatsapp: %', sqlerrm;
    return null;
end $$;
drop trigger if exists tg_mia_push_a_whatsapp on public.panel_push_events;
create trigger tg_mia_push_a_whatsapp after insert on public.panel_push_events
    for each row execute function public.mia_tg_push_a_whatsapp();

commit;

notify pgrst, 'reload schema';
