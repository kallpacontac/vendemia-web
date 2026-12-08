-- ═══════════════════════════════════════════════════════════════════════════════
-- 0049 · Recordatorios por la tarjeta y por correo (8-dic-2026, BC Group)
--
-- Alvaro: «mi primera alternativa es la notificación directo a su celular, lo otro el correo si
-- lo tienen registrado y por último WhatsApp, porque cuesta». Ahora cada recordatorio sale por
-- UN solo canal, el primero que el cliente tenga de los que el negocio dejó prendidos:
--
--   1 · tarjeta   su tarjeta de Fideliza: aviso al celular (si aceptó los avisos) y mensaje en su
--                 pase de Google Wallet (si lo guardó). Sin costo. La tarjeta se encuentra por
--                 el celular del cliente (la misma regla que fideliza 0023).
--   2 · correo    el correo del cliente (leads.customer_email) o el de su tarjeta. Sin costo.
--   3 · whatsapp  como hasta ahora: send_message por el bot.
--
--   · recordatorios_ajustes: canal_tarjeta / canal_correo / canal_whatsapp (de serie, los tres).
--   · recordatorios.canal: por dónde salió (null = antes de la 0049, WhatsApp).
--   · El tope diario cuenta SOLO los de WhatsApp: existe para cuidar el número (muchos de golpe
--     pueden hacer que WhatsApp lo bloquee). La tarjeta y el correo no tienen tope.
--   · La tarjeta y el correo van por la cola de Fideliza (loyalty_outbox, tipos nuevos
--     'aviso.directo' y 'correo.directo'); la drena el cron cada 5 minutos (avisos 0001).
--   · Sin choque con «¿Te toca volver?» (Fideliza › Promociones): a quien le sale un recordatorio
--     se le apunta en esa campaña como «ya avisado» (eligible + skipped), así el aviso genérico no
--     le llega encima durante sus días de ciclo.
--   · El mensaje de serie ya no dice «Respóndenos»: por la tarjeta o el correo no se puede
--     responder. Al tocar el aviso o el botón del correo se abre su página de reservas, si la tiene.
--   · Con un toque: recordatorios_de_hoy dice el canal de cada uno, y recordatorio_enviar manda
--     por la tarjeta o el correo desde la base (el WhatsApp lo sigue mandando el panel).
--
-- APLICAR: después de la 0048 y de fideliza 0023 (loyalty_contacts, v2_telefono). Idempotente.
-- Prueba: tests/pruebas_0046_pglite.mjs (cubre 0046–0049).
-- Deshacer: 0049_recordatorios_por_tarjeta_y_correo_deshacer.sql y luego volver a correr la 0048.
-- ═══════════════════════════════════════════════════════════════════════════════

alter table public.recordatorios_ajustes add column if not exists canal_tarjeta  boolean not null default true;
alter table public.recordatorios_ajustes add column if not exists canal_correo   boolean not null default true;
alter table public.recordatorios_ajustes add column if not exists canal_whatsapp boolean not null default true;
alter table public.recordatorios add column if not exists canal text;
do $$ begin
    alter table public.recordatorios add constraint recordatorios_canal_chk check (canal is null or canal in ('tarjeta', 'correo', 'whatsapp'));
exception when duplicate_object then null; end $$;

-- La cola de Fideliza acepta los dos envíos nuevos.
alter table public.loyalty_outbox drop constraint if exists loyalty_outbox_kind_check;
alter table public.loyalty_outbox add constraint loyalty_outbox_kind_check
    check (kind in ('wallet.class.sync', 'wallet.object.sync', 'push.send', 'aviso.directo', 'correo.directo'));

-- Sin «Respóndenos»: vale para los tres canales.
create or replace function public.recordatorio_mensaje_serie()
returns text language sql immutable as $$
    select 'Hola {nombre} 👋 Ya pasaron unas semanas desde tu visita a {negocio} para {servicio}. '
        || '¿Te reservamos tu próxima cita?'
$$;

-- La página de reservas del negocio (Mi página publicada con «Reservar»), o null.
create or replace function public.recordatorio_url_reserva(p_company text)
returns text language plpgsql stable security definer set search_path = public as $$
declare v text;
begin
    select 'https://agenda.vendemias.com/' || t.slug || '/reservar' into v
      from public.tu_pagina t
     where t.company_id = p_company and t.publicada
       and coalesce(t.secciones -> 'reservar', 'false'::jsonb) not in ('false'::jsonb, 'null'::jsonb);
    return v;
exception when others then
    return null;   -- sin Mi página (o sin su tabla): el aviso abre la tarjeta y el correo va sin botón
end $$;
revoke execute on function public.recordatorio_url_reserva(text) from public, anon, authenticated;

-- La tarjeta de un cliente, por su celular: la persona (no una línea), activa.
create or replace function public.recordatorio_tarjeta_de(p_company text, p_lead text)
returns uuid language plpgsql stable security definer set search_path = public as $$
declare
    v_tel text;
    v_m   uuid;
begin
    select public.v2_telefono(l.phone) into v_tel from public.leads l where l.company_id = p_company and l.id = p_lead;
    if coalesce(v_tel, '') !~ '^\d{8,15}$' then return null; end if;
    select coalesce(m.parent_member_id, m.id) into v_m
      from public.loyalty_contacts c
      join public.loyalty_members m on m.id = c.member_id and m.company_id = p_company
     where c.company_id = p_company and c.kind = 'phone' and public.v2_telefono(c.value) = v_tel
       and m.status = 'active'
     order by (m.parent_member_id is null) desc, m.id
     limit 1;
    return v_m;
exception when others then
    return null;   -- sin Fideliza: no hay tarjeta
end $$;
revoke execute on function public.recordatorio_tarjeta_de(text, text) from public, anon, authenticated;

-- ¿La tarjeta le llega? Avisos aceptados con un celular suscrito, o el pase de Wallet guardado.
create or replace function public.recordatorio_tarjeta_llega(p_member uuid)
returns boolean language plpgsql stable security definer set search_path = public as $$
begin
    if p_member is null then return false; end if;
    return (public.loyalty_consents_now(p_member, 'push')
            and exists (select 1 from public.loyalty_push_subscriptions s where s.member_id = p_member and s.revoked_at is null))
        or exists (select 1 from public.loyalty_wallet_passes w where w.member_id = p_member and w.state <> 'inactive');
exception when others then
    return false;
end $$;
revoke execute on function public.recordatorio_tarjeta_llega(uuid) from public, anon, authenticated;

-- Por dónde le sale a un cliente: {canal, member_id?, email?} o null si por ninguno.
create or replace function public.recordatorio_canal(p_company text, p_lead text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
    a       public.recordatorios_ajustes;
    v_m     uuid := public.recordatorio_tarjeta_de(p_company, p_lead);
    v_mail  text;
    v_tel   text;
begin
    select * into a from public.recordatorios_ajustes where company_id = p_company;
    if not found then return null; end if;
    if a.canal_tarjeta and public.recordatorio_tarjeta_llega(v_m) then
        return jsonb_build_object('canal', 'tarjeta', 'member_id', v_m);
    end if;
    if a.canal_correo then
        select nullif(lower(btrim(coalesce(l.customer_email, ''))), '') into v_mail
          from public.leads l where l.company_id = p_company and l.id = p_lead;
        if v_mail is null and v_m is not null then
            begin
                select lower(btrim(c.value)) into v_mail from public.loyalty_contacts c
                 where c.company_id = p_company and c.member_id = v_m and c.kind = 'email' limit 1;
            exception when others then v_mail := null; end;
        end if;
        if v_mail ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
            return jsonb_build_object('canal', 'correo', 'email', v_mail, 'member_id', v_m);
        end if;
    end if;
    if a.canal_whatsapp then
        select btrim(coalesce(l.phone, '')) into v_tel from public.leads l where l.company_id = p_company and l.id = p_lead;
        if v_tel <> '' then return jsonb_build_object('canal', 'whatsapp', 'member_id', v_m); end if;
    end if;
    return null;
end $$;
revoke execute on function public.recordatorio_canal(text, text) from public, anon, authenticated;

-- «¿Te toca volver?» no le llega encima: se le apunta como ya avisado en esa campaña.
create or replace function public.recordatorio_tapar_volver(p_company text, p_member uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_c uuid;
begin
    if p_member is null then return; end if;
    select c.id into v_c from public.loyalty_campaigns c
     where c.company_id = p_company and c.template = 'return_reminder' and c.status = 'active' limit 1;
    if v_c is null then return; end if;
    insert into public.loyalty_campaign_events (company_id, campaign_id, member_id, stage, detail)
    values (p_company, v_c, p_member, 'eligible', 'recordatorio de mantenimiento'),
           (p_company, v_c, p_member, 'skipped',  'recordatorio de mantenimiento');
exception when others then
    null;   -- sin Fideliza o sin la campaña: nada que tapar
end $$;
revoke execute on function public.recordatorio_tapar_volver(text, uuid) from public, anon, authenticated;

-- Encola el envío por la tarjeta o el correo de un recordatorio ya guardado.
create or replace function public.recordatorio_encolar_envio(p_company text, p_id uuid, p_canal jsonb, p_texto text)
returns void language plpgsql security definer set search_path = public as $$
declare
    v_negocio text := coalesce((select co.name from public.companies co where co.id = p_company), '');
    v_url     text := public.recordatorio_url_reserva(p_company);
begin
    if p_canal->>'canal' = 'tarjeta' then
        insert into public.loyalty_outbox (company_id, kind, payload, dedupe_key)
        values (p_company, 'aviso.directo',
                jsonb_build_object('member_id', p_canal->>'member_id', 'titulo', v_negocio, 'cuerpo', p_texto,
                                   'url', v_url, 'recordatorio_id', p_id),
                'recordatorio:' || p_id::text);
    elsif p_canal->>'canal' = 'correo' then
        insert into public.loyalty_outbox (company_id, kind, payload, dedupe_key)
        values (p_company, 'correo.directo',
                jsonb_build_object('email', p_canal->>'email', 'negocio', v_negocio, 'asunto', 'Tu próxima visita a ' || v_negocio,
                                   'texto', p_texto, 'url', v_url, 'recordatorio_id', p_id),
                'recordatorio:' || p_id::text);
    end if;
end $$;
revoke execute on function public.recordatorio_encolar_envio(text, uuid, jsonb, text) from public, anon, authenticated;

-- ── Ajustes: leer con los canales; guardar los canales ───────────────────────────
create or replace function public.recordatorios_ajustes_leer(p_company text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
    v_rol text := public.rol_en(p_company);
    a     public.recordatorios_ajustes;
    v_pend integer := 0;
    v_sem  jsonb;
begin
    if v_rol is null then raise exception 'No tienes acceso a este negocio.'; end if;
    select * into a from public.recordatorios_ajustes where company_id = p_company;
    if v_rol in ('dueno', 'admin') and coalesce(a.modo, 'apagado') <> 'apagado' then
        select count(*) into v_pend from public.recordatorios_pendientes_de(p_company, public.recordatorio_hoy());
    end if;
    v_sem := public.recordatorio_horario_semana(p_company);
    return jsonb_build_object(
        'modo',          coalesce(a.modo, 'apagado'),
        'dias',          coalesce(a.dias, 45),
        'mensaje',       coalesce(a.mensaje, ''),
        'mensaje_serie', public.recordatorio_mensaje_serie(),
        'tope_diario',   coalesce(a.tope_diario, 30),
        'hora',          a.hora,
        'abre',          v_sem->'abre',
        'cierra',        v_sem->'cierra',
        'canales',       jsonb_build_object('tarjeta',  coalesce(a.canal_tarjeta, true),
                                            'correo',   coalesce(a.canal_correo, true),
                                            'whatsapp', coalesce(a.canal_whatsapp, true)),
        'con_reserva',   public.recordatorio_url_reserva(p_company) is not null,
        'puede',         v_rol in ('dueno', 'admin'),
        'pendientes',    v_pend,
        'enviados_hoy',  (select count(*) from public.recordatorios r
                           where r.company_id = p_company and r.estado = 'enviado' and r.dia = public.recordatorio_hoy()),
        'enviados_7d',   (select count(*) from public.recordatorios r
                           where r.company_id = p_company and r.estado = 'enviado' and r.dia > public.recordatorio_hoy() - 7),
        'por_canal_7d',  coalesce((select jsonb_object_agg(k, n) from (
                              select coalesce(r.canal, 'whatsapp') as k, count(*) as n from public.recordatorios r
                               where r.company_id = p_company and r.estado = 'enviado' and r.dia > public.recordatorio_hoy() - 7
                               group by 1) x), '{}'::jsonb)
    );
end $$;

create or replace function public.recordatorios_canales_guardar(p_company text, p_tarjeta boolean, p_correo boolean, p_whatsapp boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
    if coalesce(public.rol_en(p_company), '') not in ('dueno', 'admin') then
        raise exception 'Solo el dueño o el administrador cambian los recordatorios.';
    end if;
    if not (coalesce(p_tarjeta, false) or coalesce(p_correo, false) or coalesce(p_whatsapp, false)) then
        raise exception 'Deja al menos un canal prendido.';
    end if;
    insert into public.recordatorios_ajustes (company_id, canal_tarjeta, canal_correo, canal_whatsapp, updated_at, updated_by)
    values (p_company, coalesce(p_tarjeta, false), coalesce(p_correo, false), coalesce(p_whatsapp, false), now(), auth.uid())
    on conflict (company_id) do update set
        canal_tarjeta = excluded.canal_tarjeta, canal_correo = excluded.canal_correo,
        canal_whatsapp = excluded.canal_whatsapp, updated_at = now(), updated_by = auth.uid();
    return public.recordatorios_ajustes_leer(p_company);
end $$;

-- ── Con un toque: la lista dice el canal; enviar por la tarjeta o el correo ──────
create or replace function public.recordatorios_de_hoy(p_company text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
    if coalesce(public.rol_en(p_company), '') not in ('dueno', 'admin') then
        raise exception 'Solo el dueño o el administrador ven los recordatorios.';
    end if;
    return coalesce((
        select jsonb_agg(jsonb_build_object(
                   'lead_id', p.lead_id, 'nombre', p.nombre, 'telefono', p.telefono,
                   'catalog_id', p.catalog_id, 'servicio', p.servicio, 'appointment_id', p.appointment_id,
                   'visita', p.visita, 'vence', p.vence, 'texto', p.texto,
                   'canal', public.recordatorio_canal(p_company, p.lead_id)->>'canal'))
          from (select * from public.recordatorios_pendientes_de(p_company, public.recordatorio_hoy()) limit 200) p
    ), '[]'::jsonb);
end $$;

-- Devuelve el canal usado. 'whatsapp' = no se hizo nada aquí: lo manda el panel y luego marca.
create or replace function public.recordatorio_enviar(p_company text, p_appointment text, p_catalog text, p_texto text)
returns text language plpgsql security definer set search_path = public as $$
declare
    v_lead  text;
    v_canal jsonb;
    v_id    uuid;
    v_texto text := left(btrim(coalesce(p_texto, '')), 1000);
begin
    if coalesce(public.rol_en(p_company), '') not in ('dueno', 'admin') then
        raise exception 'Solo el dueño o el administrador envían los recordatorios.';
    end if;
    if v_texto = '' then raise exception 'Escribe el mensaje.'; end if;
    select c.lead_id into v_lead from public.appointments c where c.company_id = p_company and c.id = p_appointment;
    if v_lead is null then raise exception 'Esa cita no es de este negocio.'; end if;
    v_canal := public.recordatorio_canal(p_company, v_lead);
    if v_canal is null then raise exception 'Este cliente no tiene ningún canal prendido para recibirlo.'; end if;
    if v_canal->>'canal' = 'whatsapp' then return 'whatsapp'; end if;

    insert into public.recordatorios (company_id, lead_id, catalog_id, appointment_id, vence, estado, modo, texto, hecho_por, dia, canal)
    values (p_company, v_lead, p_catalog, p_appointment, public.recordatorio_hoy(), 'enviado', 'toque', v_texto, auth.uid(),
            public.recordatorio_hoy(), v_canal->>'canal')
    on conflict (company_id, appointment_id, catalog_id) do nothing
    returning id into v_id;
    if v_id is null then return v_canal->>'canal'; end if;   -- ya estaba: no se repite
    perform public.recordatorio_encolar_envio(p_company, v_id, v_canal, v_texto);
    perform public.recordatorio_tapar_volver(p_company, (v_canal->>'member_id')::uuid);
    return v_canal->>'canal';
end $$;

-- Marcar (WhatsApp desde el panel): ahora guarda el canal y tapa «¿Te toca volver?».
create or replace function public.recordatorio_marcar(p_company text, p_appointment text, p_catalog text,
                                                     p_estado text, p_texto text default '')
returns void language plpgsql security definer set search_path = public as $$
declare
    v_lead  text;
    v_dia   date;
    v_id    uuid;
begin
    if coalesce(public.rol_en(p_company), '') not in ('dueno', 'admin') then
        raise exception 'Solo el dueño o el administrador marcan los recordatorios.';
    end if;
    if p_estado not in ('enviado', 'omitido') then raise exception 'Estado no válido.'; end if;
    select c.lead_id, left(c.slot_start, 10)::date into v_lead, v_dia
      from public.appointments c
     where c.company_id = p_company and c.id = p_appointment and c.slot_start ~ '^\d{4}-\d{2}-\d{2}';
    if v_lead is null then raise exception 'Esa cita no es de este negocio.'; end if;

    insert into public.recordatorios (company_id, lead_id, catalog_id, appointment_id, vence, estado, modo, texto, hecho_por, dia, canal)
    values (p_company, v_lead, p_catalog, p_appointment, public.recordatorio_hoy(), p_estado, 'toque',
            left(coalesce(p_texto, ''), 2000), auth.uid(), public.recordatorio_hoy(),
            case when p_estado = 'enviado' then 'whatsapp' end)
    on conflict (company_id, appointment_id, catalog_id) do nothing
    returning id into v_id;
    if v_id is not null and p_estado = 'enviado' then
        perform public.recordatorio_tapar_volver(p_company, public.recordatorio_tarjeta_de(p_company, v_lead));
    end if;
end $$;

-- ── Automático: el canal de cada uno; el tope solo para WhatsApp ──────────────────
create or replace function public.recordatorios_encolar(p_hoy date, p_hora integer)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
    a        record;
    p        record;
    t        jsonb;
    v_canal  jsonb;
    v_id     uuid;
    v_cmd    uuid;
    v_wa     integer;
    v_total  integer := 0;
    v_negocios integer := 0;
    v_por    jsonb := '{}'::jsonb;
begin
    for a in
        select r.* from public.recordatorios_ajustes r
         where r.modo = 'automatico' and r.autor is not null
           and exists (select 1 from public.memberships m
                        where m.company_id = r.company_id and m.auth_user_id = r.autor::text and m.role in ('owner', 'admin'))
    loop
        if a.hora is not null then
            continue when a.hora > p_hora;
        else
            t := public.recordatorio_tramo(a.company_id, p_hoy);
            if t is null then
                continue when p_hora < 9;
            else
                continue when t ? 'cerrado';
                continue when p_hora * 60 < (t->>'abre')::integer
                           or p_hora * 60 >= (t->>'cierra')::integer;
            end if;
        end if;

        v_negocios := v_negocios + 1;
        -- El tope cuida el número de WhatsApp: cuenta solo lo que salió (o sale) por ahí.
        select count(*) into v_wa from public.recordatorios
         where company_id = a.company_id and modo = 'automatico' and dia = p_hoy and coalesce(canal, 'whatsapp') = 'whatsapp';

        for p in select * from public.recordatorios_pendientes_de(a.company_id, p_hoy) limit 500
        loop
            v_canal := public.recordatorio_canal(a.company_id, p.lead_id);
            continue when v_canal is null;
            continue when v_canal->>'canal' = 'whatsapp' and v_wa >= a.tope_diario;

            v_id := null;
            insert into public.recordatorios (company_id, lead_id, catalog_id, appointment_id, vence, estado, modo, texto, hecho_por, dia, canal)
            values (a.company_id, p.lead_id, p.catalog_id, p.appointment_id, p.vence, 'enviado', 'automatico', p.texto, a.autor, p_hoy,
                    v_canal->>'canal')
            on conflict (company_id, appointment_id, catalog_id) do nothing
            returning id into v_id;
            continue when v_id is null;

            if v_canal->>'canal' = 'whatsapp' then
                insert into public.commands (company_id, type, payload, created_by)
                values (a.company_id, 'send_message',
                        jsonb_build_object('lead_id', p.lead_id, 'text', p.texto, 'client_msg_id', 'recordatorio-' || v_id::text),
                        a.autor)
                returning id into v_cmd;
                update public.recordatorios set comando_id = v_cmd where id = v_id;
                v_wa := v_wa + 1;
            else
                perform public.recordatorio_encolar_envio(a.company_id, v_id, v_canal, p.texto);
            end if;
            perform public.recordatorio_tapar_volver(a.company_id, (v_canal->>'member_id')::uuid);
            v_por := jsonb_set(v_por, array[v_canal->>'canal'], to_jsonb(coalesce((v_por->>(v_canal->>'canal'))::integer, 0) + 1));
            v_total := v_total + 1;
        end loop;
    end loop;
    return jsonb_build_object('negocios', v_negocios, 'encolados', v_total, 'por_canal', v_por);
end $$;
revoke execute on function public.recordatorios_encolar(date, integer) from public, anon, authenticated;

revoke execute on function public.recordatorios_canales_guardar(text, boolean, boolean, boolean) from public, anon;
revoke execute on function public.recordatorio_enviar(text, text, text, text)                   from public, anon;
grant  execute on function public.recordatorios_canales_guardar(text, boolean, boolean, boolean) to authenticated;
grant  execute on function public.recordatorio_enviar(text, text, text, text)                   to authenticated;

notify pgrst, 'reload schema';
