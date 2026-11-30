-- Deshace modules/fideliza/sql/0031 (sello NFC y constancia). Las visitas que ya sumó el sello se
-- QUEDAN (son operaciones normales con source 'nfc'); solo se van los sellos, sus usos, la
-- configuración de la racha y lo que ya se avisó.
begin;
drop function if exists public.loyalty_srv_constancia_hoy(timestamptz);
drop function if exists public.loyalty_srv_nfc_pase(text, text);
drop function if exists public.loyalty_nfc_qr(text);
drop function if exists public.loyalty_nfc_q(text, bigint);
drop function if exists public.loyalty_srv_nfc_sellar(text, text, text, timestamptz);
drop function if exists public.loyalty_srv_nfc_info(text);
drop function if exists public.loyalty_constancia_guardar(text, jsonb);
drop function if exists public.loyalty_nfc_borrar(text, uuid);
drop function if exists public.loyalty_nfc_nuevo_codigo(text, uuid);
drop function if exists public.loyalty_nfc_guardar(text, uuid, jsonb);
drop function if exists public.loyalty_nfc_listar(text);
drop function if exists public.loyalty_nfc_json(public.loyalty_nfc_sellos);
drop function if exists public.loyalty_srv_racha(text, uuid);
drop function if exists public.loyalty_racha(uuid, int, date);
drop function if exists public.loyalty_racha_desde(jsonb, date, int);
drop function if exists public.loyalty_dias_abiertos(date, date, jsonb);
drop function if exists public.loyalty_constancia_cfg(text);
drop table if exists public.loyalty_constancia_envios;
drop table if exists public.loyalty_nfc_usos;
drop table if exists public.loyalty_nfc_pases;
drop table if exists public.loyalty_nfc_sellos;
alter table public.loyalty_settings drop column if exists constancia;
commit;
notify pgrst, 'reload schema';
