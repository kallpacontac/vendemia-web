-- ════════════════════════════════════════════════════════════════════════════
-- datos 0058 · El WhatsApp de la daily vence con la daily (23-dic-2026)
-- ════════════════════════════════════════════════════════════════════════════
--
-- La daily deja su aviso de WhatsApp en la cola del número de avisos (wa_avisos, la
-- 0048 del bot). Esa cola no sabe de vencimientos: si la instancia de avisos está
-- apagada a las 9:00 y se prende a las 3 p. m., mandaría el «¿armamos el día?» de la
-- mañana. «Si agrega el vencimiento» (Alvaro, 23-dic).
--
-- Cuando la daily de esa persona, ese día y ese momento:
--   · vence sin abrirse (saltada) → su WhatsApp pendiente queda omitido, motivo 'vencida';
--   · se abre o se termina         → omitido, motivo 'ya_la_abrio' (el recordatorio sobra).
-- Solo toca filas 'pendiente' de la daily (clave 'daily:<persona>:<fecha>:<momento>:…');
-- lo enviado y los demás avisos no se tocan. Sin la tabla wa_avisos, no hace nada.
--
-- Requiere la 0054 (mia_daily). Idempotente. Deshacer: 0058_daily_whatsapp_vence_deshacer.sql.
-- Prueba: tests/pruebas_0058_pglite.mjs.
begin;

do $$
begin
    if to_regclass('public.mia_daily') is null then
        raise exception 'Falta la datos 0054 (mia_daily): aplícala antes.';
    end if;
end $$;

create or replace function public.mia_daily_tg_wa_vence() returns trigger
language plpgsql security definer set search_path = public as $$
begin
    if to_regclass('public.wa_avisos') is null then return null; end if;
    execute 'update public.wa_avisos set estado = ''omitido'', motivo = $1
              where estado = ''pendiente'' and company_id = $2 and clave like $3'
      using case when new.estado = 'saltada' then 'vencida' else 'ya_la_abrio' end,
            new.company_id,
            'daily:' || new.auth_user_id::text || ':' || new.fecha || ':' || new.momento || ':%';
    return null;
exception when others then
    -- Nunca tumba la daily por la cola de WhatsApp.
    raise warning 'mia_daily_tg_wa_vence: %', sqlerrm;
    return null;
end $$;
revoke execute on function public.mia_daily_tg_wa_vence() from public, anon, authenticated;

drop trigger if exists tg_mia_daily_wa_vence on public.mia_daily;
create trigger tg_mia_daily_wa_vence after update of estado on public.mia_daily
    for each row
    when (new.estado in ('saltada', 'abierta', 'hecha') and old.estado is distinct from new.estado)
    execute function public.mia_daily_tg_wa_vence();

commit;

-- Comprobar (debe dar 1):
--   select count(*) from pg_trigger where tgname = 'tg_mia_daily_wa_vence';
