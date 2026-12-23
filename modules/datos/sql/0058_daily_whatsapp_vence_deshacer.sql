-- Deshace datos 0058: el WhatsApp de la daily vuelve a no vencer.
begin;
drop trigger if exists tg_mia_daily_wa_vence on public.mia_daily;
drop function if exists public.mia_daily_tg_wa_vence();
commit;
