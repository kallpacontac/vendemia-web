-- ═══════════════════════════════════════════════════════════════════════════════
-- DATOS · 0043: la bandeja ORDENADA · promociones aparte, etiquetas y «hecho», por contacto
-- ═══════════════════════════════════════════════════════════════════════════════
--
-- 7-dic-2026, Alvaro: «necesitamos un filtro de promociones, tenemos un montón… cómo clasificamos
-- de forma ordenada la atención por correo, cómo las etiquetamos… debe ser orientado a omnicanal».
--
-- Como lo hacen otros: Gmail separa Principal / Promociones / Notificaciones; Front y Help Scout
-- trabajan con «abierto / hecho» y etiquetas; HighLevel filtra por etiqueta y por canal. Aquí:
--
--   · correos.tipo: 'persona' | 'promocion' | 'aviso'. Lo pone la web al leer (categorías de Gmail
--     y cabeceras de boletín). Lo de antes se clasifica aquí por el texto, y las cuentas vuelven a
--     leer sus últimos 14 días para clasificarlos con Gmail (no se duplica nada).
--   · bandeja_contactos: lo que el dueño decide de un CONTACTO, en cualquier canal. La clave es
--     'lead:<id>' (el contacto de WhatsApp; si su correo está en la ficha, el correo usa la misma)
--     o 'correo:<dirección>' (quien solo escribió por correo). Guarda:
--        etiquetas   las mismas en WhatsApp, en el correo y en el CRM (omnicanal)
--        hecho_at    «Hecho»: sale de la lista hasta que vuelva a escribir
--        tipo        en 'correo:…', «esto es promoción» / «es una persona», para siempre con ese
--                    remitente (como el «hacer esto con los próximos» de Gmail)
--   · correo_hilos devuelve además clave, tipo, etiquetas y hecho.
--   · bandeja_marcar / bandeja_contacto / bandeja_contactos_leer / correo_tipo_poner.
--
-- Quién: lo de un 'lead:' cualquiera del negocio (el empleado también atiende WhatsApp); lo de un
-- 'correo:', el dueño y el administrador (como el correo).
--
-- Necesita: datos 0041 y 0042. Idempotente.
-- Prueba: tests/pruebas_0043_pglite.mjs. Deshacer: 0043_bandeja_ordenada_deshacer.sql
-- ═══════════════════════════════════════════════════════════════════════════════

begin;

alter table public.correos add column if not exists tipo text not null default 'persona';
do $$ begin
    alter table public.correos add constraint correos_tipo check (tipo in ('persona', 'promocion', 'aviso'));
exception when duplicate_object then null; end $$;

-- Lo que ya estaba: por el remitente y por el texto (el «darte de baja» de todo boletín).
update public.correos set tipo = 'aviso'
 where direccion = 'entrada' and tipo = 'persona'
   and split_part(contacto, '@', 1) ~* '(^|[._-])(no-?reply|noreply|do-?not-?reply|mailer-daemon|postmaster|notifications?|notificaciones|alertas?|bounce)';
update public.correos set tipo = 'promocion'
 where direccion = 'entrada' and tipo = 'persona'
   and (texto ~* '(unsubscribe|darte de baja|darse de baja|date de baja|desuscrib|cancelar (tu |la )?suscripci|anular (tu |la )?suscripci|dejar de recibir|no deseas recibir|preferencias de (correo|email)|email preferences|ver (este correo )?en (el |tu )?navegador|view (it |this email )?in (your )?browser)'
        or split_part(contacto, '@', 1) ~* '(^|[._-])(newsletters?|marketing|promo(ciones)?|ofertas|boletin(es)?|mailing)($|[._-])');
create index if not exists correos_tipo on public.correos (company_id, contacto, direccion, fecha desc);

create table if not exists public.bandeja_contactos (
    company_id     text not null,
    clave          text not null check (clave ~ '^(lead:.+|correo:[^@\s]+@[^@\s]+)$'),
    etiquetas      text[] not null default '{}',
    hecho_at       timestamptz,
    tipo           text check (tipo in ('persona', 'promocion', 'aviso')),
    actualizado_at timestamptz not null default now(),
    primary key (company_id, clave)
);
alter table public.bandeja_contactos enable row level security;
revoke all on table public.bandeja_contactos from public, anon, authenticated;

-- 'lead:…' → cualquiera del negocio, y el lead tiene que ser de ese negocio. 'correo:…' → dueño/admin.
create or replace function public.bandeja_autorizar(p_company text, p_clave text) returns void
language plpgsql stable security definer set search_path = public as $$
begin
    if coalesce(p_clave, '') !~ '^(lead:.+|correo:[^@\s]+@[^@\s]+)$' then
        raise exception 'Contacto no válido.' using errcode = '22023';
    end if;
    if p_clave like 'correo:%' then
        perform public.correo_autorizar(p_company);
        return;
    end if;
    if coalesce(public.rol_en(p_company), '') = '' then
        raise exception 'No eres de este negocio.' using errcode = '42501';
    end if;
    if not exists (select 1 from public.leads where company_id = p_company and id::text = substr(p_clave, 6)) then
        raise exception 'Ese contacto no es de este negocio.' using errcode = '42501';
    end if;
end $$;

-- Etiquetas limpias: sin espacios de más, hasta 30 letras, sin repetir (sin mirar mayúsculas), 8 como mucho.
create or replace function public.bandeja_limpiar_etiquetas(p jsonb) returns text[]
language sql immutable set search_path = public as $$
    select coalesce(array_agg(e order by n), '{}') from (
        select e, n from (
            select distinct on (lower(e)) e, n from (
                select left(regexp_replace(btrim(x), '\s+', ' ', 'g'), 30) as e, n
                  from jsonb_array_elements_text(case when jsonb_typeof(p) = 'array' then p else '[]'::jsonb end) with ordinality as t(x, n)
            ) a where e <> '' order by lower(e), n
        ) d order by n limit 8
    ) b
$$;

-- p: { etiquetas?: [..], hecho?: true|false }. Lo que no venga se queda como estaba.
create or replace function public.bandeja_marcar(p_company text, p_clave text, p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r public.bandeja_contactos;
begin
    perform public.bandeja_autorizar(p_company, p_clave);
    insert into public.bandeja_contactos as b (company_id, clave, etiquetas, hecho_at)
    values (p_company, p_clave,
            public.bandeja_limpiar_etiquetas(p->'etiquetas'),
            case when coalesce((p->>'hecho')::boolean, false) then now() end)
    on conflict (company_id, clave) do update set
        etiquetas      = case when p ? 'etiquetas' then excluded.etiquetas else b.etiquetas end,
        hecho_at       = case when p ? 'hecho' then excluded.hecho_at else b.hecho_at end,
        actualizado_at = now()
    returning * into r;
    return jsonb_build_object('etiquetas', to_jsonb(r.etiquetas), 'hecho_at', r.hecho_at);
end $$;

-- Lo de un contacto, y las etiquetas que ya usa el negocio (para ofrecerlas al lado de las comunes).
create or replace function public.bandeja_contacto(p_company text, p_clave text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare r public.bandeja_contactos;
begin
    perform public.bandeja_autorizar(p_company, p_clave);
    select * into r from public.bandeja_contactos where company_id = p_company and clave = p_clave;
    return jsonb_build_object(
        'etiquetas', to_jsonb(coalesce(r.etiquetas, '{}')),
        'hecho_at', r.hecho_at,
        'usadas', coalesce((
            select jsonb_agg(e order by veces desc, e) from (
                select min(e) as e, count(*) as veces
                  from public.bandeja_contactos b, unnest(b.etiquetas) e
                 where b.company_id = p_company
                 group by lower(e) order by count(*) desc limit 20) u), '[]'::jsonb));
end $$;

-- Para el CRM: las etiquetas de todos. Las de 'correo:…', solo al dueño y al administrador.
create or replace function public.bandeja_contactos_leer(p_company text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_rol text := coalesce(public.rol_en(p_company), '');
begin
    if v_rol = '' then raise exception 'No eres de este negocio.' using errcode = '42501'; end if;
    return coalesce((
        select jsonb_agg(jsonb_build_object('clave', b.clave, 'etiquetas', to_jsonb(b.etiquetas), 'hecho_at', b.hecho_at))
          from public.bandeja_contactos b
         where b.company_id = p_company
           and (cardinality(b.etiquetas) > 0 or b.hecho_at is not null)
           and (b.clave like 'lead:%' or v_rol in ('dueno', 'admin'))), '[]'::jsonb);
end $$;

-- «Esto es promoción» / «Es una persona» para un remitente: vale para lo de antes y lo que venga.
-- null = que lo decida la clasificación.
create or replace function public.correo_tipo_poner(p_company text, p_contacto text, p_tipo text) returns void
language plpgsql security definer set search_path = public as $$
declare v_clave text := 'correo:' || lower(btrim(coalesce(p_contacto, '')));
begin
    perform public.bandeja_autorizar(p_company, v_clave);
    if p_tipo is not null and p_tipo not in ('persona', 'promocion', 'aviso') then
        raise exception 'Tipo no válido.' using errcode = '22023';
    end if;
    insert into public.bandeja_contactos as b (company_id, clave, tipo) values (p_company, v_clave, p_tipo)
    on conflict (company_id, clave) do update set tipo = excluded.tipo, actualizado_at = now();
end $$;

-- Una fila por persona: el último correo, si espera respuesta, de qué tipo es, sus etiquetas y si
-- está hecho (hecho_at después del último que entró en la base: si vuelve a escribir, se reabre).
create or replace function public.correo_hilos(p_company text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
    perform public.correo_autorizar(p_company);
    return coalesce((
        select jsonb_agg(h order by h.fecha desc)
          from (
            select u.contacto,
                   coalesce(nullif(l.name, ''), nullif((select x.contacto_nombre from public.correos x
                       where x.company_id = p_company and x.contacto = u.contacto and x.contacto_nombre <> ''
                       order by x.fecha desc limit 1), ''), u.contacto) as nombre,
                   l.id as lead_id,
                   k.clave,
                   u.asunto,
                   left(regexp_replace(u.texto, '\s+', ' ', 'g'), 160) as resumen,
                   u.direccion = 'entrada' as espera,
                   u.fecha,
                   coalesce(o.tipo,
                       case when exists (select 1 from public.correos s where s.company_id = p_company
                                            and s.contacto = u.contacto and s.direccion = 'salida') then 'persona'
                            else (select e.tipo from public.correos e where e.company_id = p_company
                                     and e.contacto = u.contacto and e.direccion = 'entrada'
                                   order by e.fecha desc limit 1) end, 'persona') as tipo,
                   to_jsonb(coalesce(b.etiquetas, '{}')) as etiquetas,
                   (b.hecho_at is not null and b.hecho_at >= (select max(z.creado_at) from public.correos z
                       where z.company_id = p_company and z.contacto = u.contacto)) as hecho
              from (select distinct on (c.contacto) c.*
                      from public.correos c
                     where c.company_id = p_company
                     order by c.contacto, c.fecha desc) u
              left join lateral (
                  select id, name from public.leads
                   where company_id = p_company and lower(btrim(coalesce(customer_email, ''))) = u.contacto
                   limit 1) l on true
              cross join lateral (select case when l.id is not null then 'lead:' || l.id::text else 'correo:' || u.contacto end as clave) k
              left join public.bandeja_contactos o on o.company_id = p_company and o.clave = 'correo:' || u.contacto
              left join public.bandeja_contactos b on b.company_id = p_company and b.clave = k.clave
             order by u.fecha desc
             limit 600
          ) h), '[]'::jsonb);
end $$;

-- Guardar trae ahora el tipo. Si el correo ya estaba (al releer), se le corrige el tipo; solo
-- cuentan los nuevos.
create or replace function public.correo_srv_guardar(p_company text, p_filas jsonb) returns integer
language plpgsql security definer set search_path = public as $$
declare n integer;
begin
    perform public.loyalty_srv_check();
    with ins as (
        insert into public.correos as c (company_id, direccion, contacto, contacto_nombre, asunto, texto, message_id, en_respuesta_a, fecha, enviado_por, tipo)
        select p_company,
               case when f->>'direccion' = 'salida' then 'salida' else 'entrada' end,
               lower(btrim(f->>'contacto')),
               left(coalesce(f->>'contacto_nombre', ''), 120),
               left(coalesce(f->>'asunto', ''), 300),
               left(coalesce(f->>'texto', ''), 20000),
               left(f->>'message_id', 500),
               left(coalesce(f->>'en_respuesta_a', ''), 500),
               coalesce((f->>'fecha')::timestamptz, now()),
               nullif(f->>'enviado_por', '')::uuid,
               case when f->>'direccion' = 'salida' then 'persona'
                    when f->>'tipo' in ('persona', 'promocion', 'aviso') then f->>'tipo' else 'persona' end
          from jsonb_array_elements(coalesce(p_filas, '[]'::jsonb)) f
         where coalesce(f->>'contacto', '') <> '' and coalesce(f->>'message_id', '') <> ''
        on conflict (company_id, message_id) do update set
            tipo  = excluded.tipo,
            texto = case when c.texto = '' then excluded.texto else c.texto end
         where c.direccion = 'entrada' and (c.tipo is distinct from excluded.tipo or (c.texto = '' and excluded.texto <> ''))
        returning (xmax = 0) as nuevo)
    select count(*) filter (where nuevo) into n from ins;
    return n;
end $$;

revoke all on function public.bandeja_autorizar(text, text) from public, anon, authenticated;
revoke all on function public.bandeja_limpiar_etiquetas(jsonb) from public, anon, authenticated;
do $$
declare f text;
begin
    foreach f in array array[
        'bandeja_marcar(text, text, jsonb)', 'bandeja_contacto(text, text)', 'bandeja_contactos_leer(text)',
        'correo_tipo_poner(text, text, text)', 'correo_hilos(text)'
    ] loop
        execute format('revoke execute on function public.%s from public, anon', f);
        execute format('grant execute on function public.%s to authenticated', f);
    end loop;
end $$;
revoke execute on function public.correo_srv_guardar(text, jsonb) from public, anon, authenticated;
grant execute on function public.correo_srv_guardar(text, jsonb) to anon;

-- Que las cuentas vuelvan a leer sus últimos 14 días, ya con las categorías de Gmail.
update public.correo_cuentas set ultimo_uid = 0, uidvalidity = null;

commit;

notify pgrst, 'reload schema';
