-- ═══════════════════════════════════════════════════════════════════════════════
-- CANALES DE META · 0001 · WhatsApp oficial (coexistencia), Instagram y Messenger
--
-- Contrato con BC Group (10-dic-2026): el asesor atiende por la API oficial de
-- WhatsApp sin que el negocio deje la app WhatsApp Business (coexistencia), y
-- por Instagram y Messenger en la misma bandeja.
--
-- El bot vive en una máquina sin IP pública: Meta no le puede llamar. Por eso:
--
--   Meta ──webhook──▶ Vercel (/api/meta/webhook) ──▶ meta_eventos ──▶ bot
--                                                     (realtime o barrido)
--   bot ──────────────────────────────────────────▶ graph.facebook.com (envía)
--
--   · canales_meta: una fila por canal conectado. El token va CIFRADO con
--     META_CLAVE_TOKENS (AES-256-GCM, formato v1.iv.tag.datos en base64url),
--     la misma variable en Vercel y en el .env del bot. Aquí nunca está en claro.
--   · meta_eventos: lo que manda Meta, tal cual, una fila por «change» o por
--     «messaging». La web solo inserta; el bot (service_role) lee, procesa y
--     marca procesado_at. Lo procesado se borra a los 7 días (son mensajes de
--     clientes: no se guardan más de lo necesario).
--   · El panel (dueño o admin) ve qué canales hay y su estado. Nunca el token.
--
-- Idempotente: se puede correr dos veces.
-- ═══════════════════════════════════════════════════════════════════════════════
begin;

create table if not exists public.canales_meta (
    id             bigint generated always as identity primary key,
    company_id     text not null references public.companies(id) on delete cascade,
    canal          text not null check (canal in ('whatsapp', 'instagram', 'messenger')),
    -- El id con el que Meta nombra la cuenta en el webhook:
    --   whatsapp → phone_number_id · messenger → page_id · instagram → ig user id
    cuenta_id      text not null check (char_length(cuenta_id) <= 64),
    waba_id        text check (waba_id is null or char_length(waba_id) <= 64),
    page_id        text check (page_id is null or char_length(page_id) <= 64),
    nombre         text check (nombre is null or char_length(nombre) <= 200),   -- número visible, nombre de la página o @usuario
    coexistencia   boolean not null default false,
    token_cifrado  text not null check (char_length(token_cifrado) <= 4000),
    pin_cifrado    text check (pin_cifrado is null or char_length(pin_cifrado) <= 500), -- verificación en dos pasos (solo número nuevo)
    estado         text not null default 'conectado' check (estado in ('conectado', 'error', 'desconectado')),
    detalle        jsonb not null default '{}'::jsonb,  -- calidad, nombre verificado, sincronización, plantillas…
    error          text check (error is null or char_length(error) <= 300),
    error_at       timestamptz,
    conectado_por  uuid,
    conectado_at   timestamptz not null default now(),
    unique (canal, cuenta_id)
);
create index if not exists canales_meta_company on public.canales_meta (company_id);

create table if not exists public.meta_eventos (
    id            bigint generated always as identity primary key,
    recibido_at   timestamptz not null default now(),
    objeto        text not null check (objeto in ('whatsapp_business_account', 'page', 'instagram')),
    canal         text not null check (canal in ('whatsapp', 'instagram', 'messenger')),
    cuenta_id     text not null check (char_length(cuenta_id) <= 64),
    company_id    text references public.companies(id) on delete cascade,  -- null: cuenta que no es de nadie (se guarda para diagnosticar)
    campo         text check (campo is null or char_length(campo) <= 60),  -- messages, smb_message_echoes, history, message_template_status_update…
    clave         text not null check (char_length(clave) <= 100),         -- sha256 del trozo: Meta reintenta y no se procesa dos veces
    payload       jsonb not null,
    procesado_at  timestamptz,
    error         text check (error is null or char_length(error) <= 500),
    intentos      int not null default 0,
    unique (clave)
);
create index if not exists meta_eventos_pendientes on public.meta_eventos (recibido_at) where procesado_at is null;
create index if not exists meta_eventos_company on public.meta_eventos (company_id, recibido_at desc);

-- Solo se tocan por las funciones de abajo (y el bot, con la service_role).
alter table public.canales_meta enable row level security;
alter table public.meta_eventos enable row level security;
revoke all on table public.canales_meta from public, anon, authenticated;
revoke all on table public.meta_eventos from public, anon, authenticated;

-- Para que el bot escuche los inserts por realtime en vez de barrer.
do $$
begin
    if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
       and not exists (select 1 from pg_publication_tables
                        where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'meta_eventos') then
        execute 'alter publication supabase_realtime add table public.meta_eventos';
    end if;
end $$;

-- ── Panel ────────────────────────────────────────────────────────────────────

create or replace function public.meta_panel(p_company text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
    perform public.tu_pagina_autorizar(p_company);
    return jsonb_build_object(
        'canales', coalesce((
            select jsonb_agg(jsonb_build_object(
                       'canal', c.canal, 'nombre', c.nombre, 'coexistencia', c.coexistencia,
                       'estado', c.estado, 'error', c.error, 'error_at', c.error_at,
                       'conectado_at', c.conectado_at, 'detalle', c.detalle,
                       -- El último mensaje de un cliente (no estados ni plantillas): prueba de que llega.
                       'ultimo_evento', (select max(e.recibido_at) from public.meta_eventos e
                                          where e.company_id = c.company_id and e.canal = c.canal
                                            and e.campo in ('messages', 'message')))
                   order by c.canal)
              from public.canales_meta c
             where c.company_id = p_company and c.estado <> 'desconectado'), '[]'::jsonb));
end $$;

-- ── Servidor web ─────────────────────────────────────────────────────────────

-- Guarda (o reemplaza) un canal. Una cuenta de Meta pertenece a UN negocio: si ya
-- estaba en otro, se rechaza en vez de robársela.
create or replace function public.meta_srv_guardar(
    p_company text, p_usuario uuid, p_canal text, p_cuenta text, p_waba text, p_page text,
    p_nombre text, p_coexistencia boolean, p_token text, p_pin text, p_detalle jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
    v_otro text;
begin
    perform public.loyalty_srv_check();
    if not exists (select 1 from public.companies where id = p_company) then
        return jsonb_build_object('status', 'not_found');
    end if;
    select company_id into v_otro from public.canales_meta
     where canal = p_canal and cuenta_id = p_cuenta and estado <> 'desconectado';
    if v_otro is not null and v_otro <> p_company then
        return jsonb_build_object('status', 'de_otro');
    end if;
    -- Un canal de cada tipo por negocio: conectar otro número reemplaza al anterior.
    update public.canales_meta set estado = 'desconectado'
     where company_id = p_company and canal = p_canal and cuenta_id <> p_cuenta and estado <> 'desconectado';
    insert into public.canales_meta (company_id, canal, cuenta_id, waba_id, page_id, nombre, coexistencia,
                                     token_cifrado, pin_cifrado, detalle, conectado_por)
    values (p_company, p_canal, p_cuenta, p_waba, p_page, left(p_nombre, 200), coalesce(p_coexistencia, false),
            p_token, p_pin, coalesce(p_detalle, '{}'::jsonb), p_usuario)
    on conflict (canal, cuenta_id) do update
       set company_id = excluded.company_id, waba_id = excluded.waba_id, page_id = excluded.page_id,
           nombre = excluded.nombre, coexistencia = excluded.coexistencia,
           token_cifrado = excluded.token_cifrado, pin_cifrado = coalesce(excluded.pin_cifrado, canales_meta.pin_cifrado),
           detalle = canales_meta.detalle || excluded.detalle, conectado_por = excluded.conectado_por,
           estado = 'conectado', conectado_at = now(), error = null, error_at = null;
    return jsonb_build_object('status', 'ok');
end $$;

-- Lo que el servidor necesita para hablar con Meta en nombre del negocio
-- (desconectar, plantillas). Devuelve el token cifrado.
create or replace function public.meta_srv_canal(p_company text, p_canal text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
    c public.canales_meta;
begin
    perform public.loyalty_srv_check();
    select * into c from public.canales_meta
     where company_id = p_company and canal = p_canal and estado <> 'desconectado'
     order by conectado_at desc limit 1;
    if not found then return jsonb_build_object('status', 'no'); end if;
    return jsonb_build_object('status', 'ok', 'cuenta_id', c.cuenta_id, 'waba_id', c.waba_id,
                              'page_id', c.page_id, 'token', c.token_cifrado, 'detalle', c.detalle);
end $$;

create or replace function public.meta_srv_detalle(p_company text, p_canal text, p_detalle jsonb, p_error text)
returns void language plpgsql security definer set search_path = public as $$
begin
    perform public.loyalty_srv_check();
    update public.canales_meta
       set detalle = detalle || coalesce(p_detalle, '{}'::jsonb),
           error = left(p_error, 300), error_at = case when p_error is null then null else now() end,
           estado = case when p_error is null then 'conectado' else 'error' end
     where company_id = p_company and canal = p_canal and estado <> 'desconectado';
end $$;

create or replace function public.meta_srv_desconectar(p_company text, p_canal text)
returns void language plpgsql security definer set search_path = public as $$
begin
    perform public.loyalty_srv_check();
    -- Se borra el token (sin él no se puede hablar en nombre del negocio) y queda el rastro.
    update public.canales_meta
       set estado = 'desconectado', token_cifrado = 'borrado', pin_cifrado = null
     where company_id = p_company and canal = p_canal and estado <> 'desconectado';
end $$;

-- Lo que llega por el webhook. p_trozos: [{canal, cuenta_id, campo, clave, payload}].
-- Repetidos (Meta reintenta) se ignoran por la clave.
create or replace function public.meta_srv_eventos(p_objeto text, p_trozos jsonb)
returns int language plpgsql security definer set search_path = public as $$
declare
    t jsonb;
    n int := 0;
    v_company text;
begin
    perform public.loyalty_srv_check();
    if jsonb_typeof(p_trozos) <> 'array' or jsonb_array_length(p_trozos) > 200 then
        raise exception 'meta:trozos' using errcode = '22023';
    end if;
    for t in select * from jsonb_array_elements(p_trozos) loop
        -- WhatsApp: los mensajes traen el phone_number_id; el estado de las plantillas, solo el waba_id.
        select company_id into v_company from public.canales_meta
         where canal = t->>'canal' and estado <> 'desconectado'
           and (cuenta_id = t->>'cuenta_id' or (canal = 'whatsapp' and waba_id = t->>'cuenta_id'))
         limit 1;
        insert into public.meta_eventos (objeto, canal, cuenta_id, company_id, campo, clave, payload)
        values (p_objeto, t->>'canal', left(t->>'cuenta_id', 64), v_company, left(t->>'campo', 60),
                left(t->>'clave', 100), t->'payload')
        on conflict (clave) do nothing;
        if found then n := n + 1; end if;
    end loop;
    -- Limpieza barata: lo procesado hace más de 7 días, y lo huérfano de más de 30.
    delete from public.meta_eventos
     where id in (select id from public.meta_eventos
                   where (procesado_at < now() - interval '7 days')
                      or (company_id is null and recibido_at < now() - interval '30 days')
                   limit 500);
    return n;
end $$;

revoke execute on function public.meta_panel(text) from public, anon;
grant execute on function public.meta_panel(text) to authenticated;

revoke execute on function public.meta_srv_guardar(text, uuid, text, text, text, text, text, boolean, text, text, jsonb) from public, authenticated;
revoke execute on function public.meta_srv_canal(text, text) from public, authenticated;
revoke execute on function public.meta_srv_detalle(text, text, jsonb, text) from public, authenticated;
revoke execute on function public.meta_srv_desconectar(text, text) from public, authenticated;
revoke execute on function public.meta_srv_eventos(text, jsonb) from public, authenticated;
grant execute on function public.meta_srv_guardar(text, uuid, text, text, text, text, text, boolean, text, text, jsonb) to anon;
grant execute on function public.meta_srv_canal(text, text) to anon;
grant execute on function public.meta_srv_detalle(text, text, jsonb, text) to anon;
grant execute on function public.meta_srv_desconectar(text, text) to anon;
grant execute on function public.meta_srv_eventos(text, jsonb) to anon;

commit;
