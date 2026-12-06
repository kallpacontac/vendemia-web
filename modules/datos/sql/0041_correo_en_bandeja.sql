-- ═══════════════════════════════════════════════════════════════════════════════
-- DATOS · 0041: el CORREO en la misma bandeja que WhatsApp
-- ═══════════════════════════════════════════════════════════════════════════════
--
-- 5-dic-2026, Alvaro: «podemos englobar correo y wsp… en un solo canal», como Kommo o HighLevel.
-- Se conecta el correo del negocio por IMAP (leer) y SMTP (responder) con una «contraseña de
-- aplicación». Así sirve Gmail, Outlook o el correo de un dominio propio, y la respuesta sale
-- desde la dirección del negocio. Lo hace la web (lib/correo/*); el bot no se entera.
--
--   · correo_cuentas: una por negocio. La contraseña va CIFRADA por la web (AES-256-GCM) y esta
--     tabla no la puede leer nadie desde el navegador: sin políticas y sin GRANT. Solo la clave
--     de servidor de la web.
--   · correos: cada correo, de entrada o de salida, con la dirección del otro (`contacto`). Se lee
--     por RPC, no por la tabla.
--   · correo_estado(negocio), correo_hilos(negocio), correo_hilo(negocio, contacto): lo que pinta
--     el panel. Solo el dueño y el administrador: el correo del negocio no es del empleado.
--   · Cada 2 minutos la base llama a /api/correo/revisar (pg_cron + pg_net, como los avisos), y
--     solo si hay alguna cuenta conectada.
--
-- Un correo se pega a un contacto de WhatsApp si su dirección es el `customer_email` de un lead
-- del negocio (se mira al leer, así que vale también si el correo se añade después a la ficha).
--
-- Necesita: rol_en (bot), pg_cron, pg_net y el secreto vendemia_cron_secret en Vault (avisos 0001).
-- Idempotente. Prueba: tests/pruebas_0041_pglite.mjs. Deshacer: 0041_correo_en_bandeja_deshacer.sql
-- ═══════════════════════════════════════════════════════════════════════════════

begin;

create table if not exists public.correo_cuentas (
    company_id     text primary key,
    email          text not null check (char_length(email) between 5 and 200),
    proveedor      text not null default 'otro',            -- gmail | outlook | otro
    imap_host      text not null,
    imap_port      integer not null default 993,
    smtp_host      text not null,
    smtp_port      integer not null default 465,
    usuario        text not null,
    clave_cifrada  text not null,
    uidvalidity    bigint,
    ultimo_uid     bigint not null default 0,
    estado         text not null default 'ok' check (estado in ('ok', 'error')),
    error          text not null default '',
    revisado_at    timestamptz,
    creado_por     uuid,
    creado_at      timestamptz not null default now()
);
alter table public.correo_cuentas enable row level security;
revoke all on table public.correo_cuentas from public, anon, authenticated;

create table if not exists public.correos (
    id              uuid primary key default gen_random_uuid(),
    company_id      text not null,
    direccion       text not null check (direccion in ('entrada', 'salida')),
    contacto        text not null,                  -- la dirección del otro, en minúsculas
    contacto_nombre text not null default '',
    asunto          text not null default '',
    texto           text not null default '',
    message_id      text not null,
    en_respuesta_a  text not null default '',
    fecha           timestamptz not null,
    enviado_por     uuid,                           -- en las de salida, quién respondió desde el panel
    creado_at       timestamptz not null default now(),
    unique (company_id, message_id)
);
create index if not exists correos_hilo on public.correos (company_id, contacto, fecha desc);
alter table public.correos enable row level security;
revoke all on table public.correos from public, anon, authenticated;

-- Solo el dueño y el administrador.
create or replace function public.correo_autorizar(p_company text) returns void
language plpgsql stable security definer set search_path = public as $$
begin
    if coalesce(public.rol_en(p_company), '') not in ('dueno', 'admin') then
        raise exception 'El correo del negocio lo ven el dueño y el administrador.' using errcode = '42501';
    end if;
end $$;

create or replace function public.correo_estado(p_company text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare c public.correo_cuentas;
begin
    perform public.correo_autorizar(p_company);
    select * into c from public.correo_cuentas where company_id = p_company;
    if not found then return jsonb_build_object('conectado', false); end if;
    return jsonb_build_object('conectado', true, 'email', c.email, 'proveedor', c.proveedor,
        'estado', c.estado, 'error', c.error, 'revisado_at', c.revisado_at);
end $$;

-- Una fila por persona con la que hay correos: el último, y si espera respuesta (el último es suyo).
create or replace function public.correo_hilos(p_company text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
    perform public.correo_autorizar(p_company);
    return coalesce((
        select jsonb_agg(h order by h.fecha desc)
          from (
            select distinct on (c.contacto)
                   c.contacto,
                   coalesce(nullif(l.name, ''), nullif((select x.contacto_nombre from public.correos x
                       where x.company_id = p_company and x.contacto = c.contacto and x.contacto_nombre <> ''
                       order by x.fecha desc limit 1), ''), c.contacto) as nombre,
                   l.id as lead_id,
                   c.asunto,
                   left(regexp_replace(c.texto, '\s+', ' ', 'g'), 160) as resumen,
                   c.direccion = 'entrada' as espera,
                   c.fecha
              from public.correos c
              left join lateral (
                  select id, name from public.leads
                   where company_id = p_company and lower(btrim(coalesce(customer_email, ''))) = c.contacto
                   limit 1) l on true
             where c.company_id = p_company
             order by c.contacto, c.fecha desc
             limit 300
          ) h), '[]'::jsonb);
end $$;

create or replace function public.correo_hilo(p_company text, p_contacto text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
    perform public.correo_autorizar(p_company);
    return coalesce((
        select jsonb_agg(jsonb_build_object('id', m.id, 'direccion', m.direccion, 'asunto', m.asunto,
                   'texto', m.texto, 'fecha', m.fecha, 'message_id', m.message_id) order by m.fecha)
          from (select * from public.correos
                 where company_id = p_company and contacto = lower(btrim(p_contacto))
                 order by fecha desc limit 100) m), '[]'::jsonb);
end $$;

revoke all on function public.correo_autorizar(text) from public, anon, authenticated;
revoke all on function public.correo_estado(text) from public, anon;
revoke all on function public.correo_hilos(text) from public, anon;
revoke all on function public.correo_hilo(text, text) from public, anon;
grant execute on function public.correo_estado(text) to authenticated;
grant execute on function public.correo_hilos(text) to authenticated;
grant execute on function public.correo_hilo(text, text) to authenticated;

-- Cada 2 minutos, si hay alguna cuenta conectada, la web revisa las bandejas.
create or replace function public.correo_disparar() returns void
language plpgsql security definer set search_path = public as $$
declare v_secreto text;
begin
    if not exists (select 1 from public.correo_cuentas) then return; end if;
    select decrypted_secret into v_secreto from vault.decrypted_secrets where name = 'vendemia_cron_secret' limit 1;
    if v_secreto is null then
        raise warning 'correo_disparar: falta el secreto vendemia_cron_secret en Vault';
        return;
    end if;
    perform net.http_post(
        url := public.avisos_base_url() || '/api/correo/revisar',
        headers := jsonb_build_object('Authorization', 'Bearer ' || v_secreto, 'Content-Type', 'application/json'),
        body := '{}'::jsonb,
        timeout_milliseconds := 55000
    );
end $$;
revoke execute on function public.correo_disparar() from public, anon, authenticated;

commit;

select cron.unschedule(jobid) from cron.job where jobname = 'vendemia-correo';
select cron.schedule('vendemia-correo', '*/2 * * * *', $$select public.correo_disparar()$$);

notify pgrst, 'reload schema';
