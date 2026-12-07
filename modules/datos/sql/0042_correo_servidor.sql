-- ═══════════════════════════════════════════════════════════════════════════════
-- DATOS · 0042: el correo, escrito por el SERVIDOR con su clave (arregla la 0041)
-- ═══════════════════════════════════════════════════════════════════════════════
--
-- 7-dic-2026: al conectar el correo salía «No se pudo conectar». Gmail sí dejaba entrar; lo que
-- fallaba era guardar. La web NO tiene la service_role: su cliente de servidor es la clave anon +
-- la cabecera x-fideliza-key, que solo abre funciones que la comprueban (loyalty_srv_check).
-- La 0041 dejaba las tablas cerradas a todos, y el servidor las tocaba directo: «sin permiso».
--
-- Aquí, lo que hace el servidor con el correo, en funciones correo_srv_* (mismo patrón que
-- factura_srv_* y loyalty_srv_*):
--   correo_srv_guardar_cuenta(negocio, datos)    al conectar (la contraseña ya llega cifrada)
--   correo_srv_borrar_cuenta(negocio)            al desconectar (los correos se quedan)
--   correo_srv_cuentas(negocio | null)           una cuenta, o todas para el cron
--   correo_srv_marcar(negocio, datos)            hasta qué UID se leyó, y si hubo error
--   correo_srv_guardar(negocio, filas)           los correos nuevos (repetidos no entran)
--   correo_srv_ultima(negocio, contacto)         asunto e id del último que llegó, para responder
--   correo_srv_negocio(negocio)                  el nombre del negocio, para el «De:»
--
-- Necesita: datos 0041 y fideliza 0002 (loyalty_srv_check). Idempotente.
-- Prueba: tests/pruebas_0042_pglite.mjs. Deshacer: 0042_correo_servidor_deshacer.sql
-- ═══════════════════════════════════════════════════════════════════════════════

begin;

create or replace function public.correo_srv_guardar_cuenta(p_company text, p jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
    perform public.loyalty_srv_check();
    if btrim(coalesce(p->>'email', '')) !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'Correo no válido.' using errcode = '22023'; end if;
    if coalesce(p->>'clave_cifrada', '') !~ '^v1\.' then raise exception 'La contraseña tiene que llegar cifrada.' using errcode = '22023'; end if;
    insert into public.correo_cuentas (company_id, email, proveedor, imap_host, imap_port, smtp_host, smtp_port,
                                       usuario, clave_cifrada, uidvalidity, ultimo_uid, estado, error, revisado_at, creado_por)
    values (p_company, lower(btrim(p->>'email')), coalesce(nullif(p->>'proveedor', ''), 'otro'),
            btrim(p->>'imap_host'), coalesce((p->>'imap_port')::int, 993), btrim(p->>'smtp_host'), coalesce((p->>'smtp_port')::int, 465),
            btrim(p->>'usuario'), p->>'clave_cifrada', null, 0, 'ok', '', null, nullif(p->>'creado_por', '')::uuid)
    on conflict (company_id) do update set
        email = excluded.email, proveedor = excluded.proveedor, imap_host = excluded.imap_host, imap_port = excluded.imap_port,
        smtp_host = excluded.smtp_host, smtp_port = excluded.smtp_port, usuario = excluded.usuario,
        clave_cifrada = excluded.clave_cifrada, uidvalidity = null, ultimo_uid = 0, estado = 'ok', error = '',
        revisado_at = null, creado_por = excluded.creado_por;
end $$;

create or replace function public.correo_srv_borrar_cuenta(p_company text) returns void
language plpgsql security definer set search_path = public as $$
begin
    perform public.loyalty_srv_check();
    delete from public.correo_cuentas where company_id = p_company;
end $$;

-- Con negocio: esa cuenta. Con null: todas, la que lleva más sin revisarse primero (el cron).
create or replace function public.correo_srv_cuentas(p_company text) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
    perform public.loyalty_srv_check();
    return coalesce((
        select jsonb_agg(to_jsonb(c) order by c.revisado_at nulls first)
          from public.correo_cuentas c
         where p_company is null or c.company_id = p_company), '[]'::jsonb);
end $$;

create or replace function public.correo_srv_marcar(p_company text, p jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
    perform public.loyalty_srv_check();
    update public.correo_cuentas set
        ultimo_uid  = coalesce((p->>'ultimo_uid')::bigint, ultimo_uid),
        uidvalidity = case when p ? 'uidvalidity' then (p->>'uidvalidity')::bigint else uidvalidity end,
        estado      = case when p->>'estado' in ('ok', 'error') then p->>'estado' else estado end,
        error       = left(coalesce(p->>'error', error), 300),
        revisado_at = now()
     where company_id = p_company;
end $$;

-- Las filas de correos de una vez. Devuelve cuántas entraron (las repetidas no cuentan).
create or replace function public.correo_srv_guardar(p_company text, p_filas jsonb) returns integer
language plpgsql security definer set search_path = public as $$
declare n integer;
begin
    perform public.loyalty_srv_check();
    insert into public.correos (company_id, direccion, contacto, contacto_nombre, asunto, texto, message_id, en_respuesta_a, fecha, enviado_por)
    select p_company,
           case when f->>'direccion' = 'salida' then 'salida' else 'entrada' end,
           lower(btrim(f->>'contacto')),
           left(coalesce(f->>'contacto_nombre', ''), 120),
           left(coalesce(f->>'asunto', ''), 300),
           left(coalesce(f->>'texto', ''), 20000),
           left(f->>'message_id', 500),
           left(coalesce(f->>'en_respuesta_a', ''), 500),
           coalesce((f->>'fecha')::timestamptz, now()),
           nullif(f->>'enviado_por', '')::uuid
      from jsonb_array_elements(coalesce(p_filas, '[]'::jsonb)) f
     where coalesce(f->>'contacto', '') <> '' and coalesce(f->>'message_id', '') <> ''
    on conflict (company_id, message_id) do nothing;
    get diagnostics n = row_count;
    return n;
end $$;

create or replace function public.correo_srv_ultima(p_company text, p_contacto text) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
    perform public.loyalty_srv_check();
    return (select jsonb_build_object('asunto', c.asunto, 'message_id', c.message_id)
              from public.correos c
             where c.company_id = p_company and c.contacto = lower(btrim(p_contacto)) and c.direccion = 'entrada'
             order by c.fecha desc limit 1);
end $$;

create or replace function public.correo_srv_negocio(p_company text) returns text
language plpgsql security definer set search_path = public as $$
begin
    perform public.loyalty_srv_check();
    return (select name from public.companies where id = p_company);
end $$;

do $$
declare f text;
begin
    foreach f in array array[
        'correo_srv_guardar_cuenta(text, jsonb)', 'correo_srv_borrar_cuenta(text)', 'correo_srv_cuentas(text)',
        'correo_srv_marcar(text, jsonb)', 'correo_srv_guardar(text, jsonb)', 'correo_srv_ultima(text, text)',
        'correo_srv_negocio(text)'
    ] loop
        execute format('revoke execute on function public.%s from public, anon, authenticated', f);
        execute format('grant execute on function public.%s to anon', f);
    end loop;
end $$;

commit;

notify pgrst, 'reload schema';
