-- ════════════════════════════════════════════════════════════════════════════
-- DATOS 0062 · Por WhatsApp, Mia no avisa dos veces de lo mismo
-- ════════════════════════════════════════════════════════════════════════════
--
-- Alvaro, 28-dic-2026: «si es de lo mismo, no». Con la 0061, un mismo contacto podía dar dos
-- WhatsApp en el día: «Contestar a Nancy» (en modo pedir) y, si Nancy volvía a escribir antes
-- de que la aprobaras, otro «Contestar a Nancy»; o R1 y R2 del mismo contacto. Ahora, por
-- persona y por día: un solo WhatsApp por contacto, y nunca dos que digan exactamente lo mismo. Lo demás
-- sigue en el push y en la daily. La clave de la cola lleva el contacto: mia:<aviso>:<lead>.
--
-- Copia de mia_tg_push_a_whatsapp de la 0061, con el cambio marcado. Requiere la 0061.
-- Deshacer: 0062_mia_whatsapp_sin_repetir_deshacer.sql (vuelve la de la 0061).
-- Prueba: tests/pruebas_0062_pglite.mjs.

do $$
begin
    if to_regprocedure('public.mia_tg_push_a_whatsapp()') is null then
        raise exception 'Falta la datos 0061 (mia_tg_push_a_whatsapp): aplícala antes.';
    end if;
end $$;

begin;

-- Cada aviso de Mia (push clase «mia») también por WhatsApp, a la persona a quien va.
create or replace function public.mia_tg_push_a_whatsapp() returns trigger
language plpgsql security definer set search_path = public as $$
declare
    j      public.mia_jornada;
    v_n    integer;
    v_tx   text;
    v_lead text;
    v_tit  text := '*' || coalesce(new.datos ->> 'titulo', 'Mia') || '*';
    v_hoy  timestamptz := ((now() at time zone 'America/Lima')::date)::timestamp at time zone 'America/Lima';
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
       and a.creado >= v_hoy;
    if v_n >= 8 then return null; end if;

    v_tx := v_tit || E'\n'
         || coalesce(new.datos ->> 'cuerpo', '')
         || E'\n\nhttps://vendemias.com' || coalesce(nullif(new.datos ->> 'url', ''), '/panel/dia/daily')
         || E'\n— Mia';

    -- datos 0062: nada dos veces de lo mismo en el día. Una propuesta sobre un contacto que ya
    -- te avisé hoy (otra regla, o el cliente volvió a escribir) no sale; tampoco un aviso que dice
    -- exactamente lo mismo (la misma tarea dejada dos veces). Siguen en el push y en la daily.
    if new.ref like 'mia:%' then
        select p.lead_id into v_lead from public.mia_propuestas p where p.id::text = substr(new.ref, 5);
    end if;
    if exists (select 1 from public.wa_avisos a
                where a.company_id = new.company_id and a.destino = j.whatsapp and a.clave like 'mia:%'
                  and a.creado >= v_hoy
                  and ((v_lead is not null and a.clave like 'mia:%:' || v_lead) or a.texto = left(v_tx, 1500))) then
        return null;
    end if;
    -- fin del cambio

    insert into public.wa_avisos (company_id, clave, tipo, rol, destino, texto, no_antes)
    values (new.company_id, 'mia:' || new.id || coalesce(':' || v_lead, ''), 'recordatorio',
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
