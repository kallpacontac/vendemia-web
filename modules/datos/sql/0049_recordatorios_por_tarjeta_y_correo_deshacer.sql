-- Deshace la 0049: los recordatorios vuelven a salir solo por WhatsApp. Después vuelve a correr
-- la 0048 (repone recordatorios_ajustes_leer, recordatorios_encolar y el mensaje de serie de antes)
-- y la 0046 para recordatorios_de_hoy y recordatorio_marcar (o corre 0046, 0047 y 0048 en orden).
-- Los envíos por la tarjeta o el correo que estén en cola se borran (la cola de antes no los conoce).
delete from public.loyalty_outbox where kind in ('aviso.directo', 'correo.directo');
alter table public.loyalty_outbox drop constraint if exists loyalty_outbox_kind_check;
alter table public.loyalty_outbox add constraint loyalty_outbox_kind_check
    check (kind in ('wallet.class.sync', 'wallet.object.sync', 'push.send'));

drop function if exists public.recordatorio_enviar(text, text, text, text);
drop function if exists public.recordatorios_canales_guardar(text, boolean, boolean, boolean);
drop function if exists public.recordatorio_encolar_envio(text, uuid, jsonb, text);
drop function if exists public.recordatorio_tapar_volver(text, uuid);
drop function if exists public.recordatorio_canal(text, text);
drop function if exists public.recordatorio_tarjeta_llega(uuid);
drop function if exists public.recordatorio_tarjeta_de(text, text);
drop function if exists public.recordatorio_url_reserva(text);

alter table public.recordatorios drop constraint if exists recordatorios_canal_chk;
alter table public.recordatorios drop column if exists canal;
alter table public.recordatorios_ajustes drop column if exists canal_tarjeta;
alter table public.recordatorios_ajustes drop column if exists canal_correo;
alter table public.recordatorios_ajustes drop column if exists canal_whatsapp;
