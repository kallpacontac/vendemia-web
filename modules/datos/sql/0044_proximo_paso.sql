-- ═══════════════════════════════════════════════════════════════════════════════
-- DATOS · 0044: próximo paso, responsable, notas internas y «nuevos por revisar»
-- ═══════════════════════════════════════════════════════════════════════════════
--
-- 7-dic-2026, Alvaro: «dale con todas» (lo que tienen HighLevel y Kommo y nos faltaba).
--
--   · Próximo paso (Kommo): cada contacto lleva QUÉ toca y CUÁNDO («Enviar cotización · jueves»).
--     bandeja_contactos.paso + paso_vence. Vencido = rojo en el CRM.
--   · Responsable (HighLevel/Kommo): quién del equipo lo atiende. bandeja_contactos.responsable
--     (auth_user_id de memberships). bandeja_equipo lista a quién se puede poner.
--   · Notas internas (los dos): lo que el cliente no ve. bandeja_notas.
--   · Nuevos por revisar (Kommo, «Incoming leads»): quien escribe por primera vez por correo llega
--     con Agregar · Es el mismo que… · Descartar.
--        Agregar     bandeja_marcar {revisado: true}: queda en el CRM como contacto de correo.
--        Vincular    correo_vincular: su correo pasa a la ficha del contacto de WhatsApp; desde ahí
--                    es la misma tarjeta (correo_hilos ya une por leads.customer_email). Lo que
--                    tenía como correo suelto (etiquetas, paso, notas) se pasa al contacto.
--        Descartar   correo_tipo_poner(…, 'aviso') (0043): sale de Personas y del CRM.
--     Cualquier cosa que se haga con el contacto (etiqueta, paso, nota, «Hecho», responderle)
--     cuenta como revisado.
--   · correo_hilos devuelve además revisado, paso, paso_vence, responsable y primero (su primer
--     correo, para el «Nuevo» del CRM).
--
-- Quién: igual que la 0043 (bandeja_autorizar): lo de un 'lead:' cualquiera del negocio; lo de
-- un 'correo:', dueño y administrador. Vincular: dueño y administrador.
--
-- Necesita: datos 0043. Idempotente.
-- Prueba: tests/pruebas_0044_pglite.mjs. Deshacer: 0044_proximo_paso_deshacer.sql
-- ═══════════════════════════════════════════════════════════════════════════════

begin;

alter table public.bandeja_contactos add column if not exists paso        text;
alter table public.bandeja_contactos add column if not exists paso_vence  timestamptz;
alter table public.bandeja_contactos add column if not exists responsable text;
alter table public.bandeja_contactos add column if not exists revisado_at timestamptz;
do $$ begin
    alter table public.bandeja_contactos add constraint bandeja_paso check (paso is null or char_length(paso) between 1 and 60);
exception when duplicate_object then null; end $$;

create table if not exists public.bandeja_notas (
    id         bigint generated always as identity primary key,
    company_id text not null,
    clave      text not null check (clave ~ '^(lead:.+|correo:[^@\s]+@[^@\s]+)$'),
    autor      text,
    texto      text not null check (char_length(texto) between 1 and 2000),
    creado_at  timestamptz not null default now()
);
create index if not exists bandeja_notas_clave on public.bandeja_notas (company_id, clave, creado_at desc);
alter table public.bandeja_notas enable row level security;
revoke all on table public.bandeja_notas from public, anon, authenticated;

-- Quién del equipo: su nombre de ficha, si no lo de antes de la @ de su correo.
create or replace function public.bandeja_nombre_de(p_company text, p_user text) returns text
language sql stable security definer set search_path = public as $$
    select coalesce(nullif(btrim(e.name), ''), nullif(split_part(u.email, '@', 1), ''), 'Alguien del equipo')
      from (select 1) x
      left join public.memberships m on m.company_id = p_company and m.auth_user_id = p_user
      left join public.employees e on e.id::text = m.employee_id::text
      left join auth.users u on u.id::text = p_user
$$;

-- p: { etiquetas?, hecho?, paso?: {texto, vence} | null, responsable?: uuid | null, revisado?: true }.
-- Lo que no venga se queda como estaba. Hacer algo con el contacto lo da por revisado.
create or replace function public.bandeja_marcar(p_company text, p_clave text, p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
    r          public.bandeja_contactos;
    v_paso     text;
    v_vence    timestamptz;
    v_resp     text;
begin
    perform public.bandeja_autorizar(p_company, p_clave);
    if p ? 'paso' and jsonb_typeof(p->'paso') = 'object' then
        v_paso  := left(regexp_replace(btrim(coalesce(p->'paso'->>'texto', '')), '\s+', ' ', 'g'), 60);
        v_vence := nullif(p->'paso'->>'vence', '')::timestamptz;
        if v_paso = '' then raise exception 'Escribe qué toca hacer.' using errcode = '22023'; end if;
        if v_vence is null then raise exception 'Elige para cuándo.' using errcode = '22023'; end if;
    end if;
    if p ? 'responsable' and jsonb_typeof(p->'responsable') = 'string' then
        v_resp := p->>'responsable';
        if not exists (select 1 from public.memberships where company_id = p_company and auth_user_id = v_resp) then
            raise exception 'Esa persona no es de tu equipo.' using errcode = '22023';
        end if;
    end if;

    insert into public.bandeja_contactos as b (company_id, clave, etiquetas, hecho_at, paso, paso_vence, responsable, revisado_at)
    values (p_company, p_clave,
            public.bandeja_limpiar_etiquetas(p->'etiquetas'),
            case when coalesce((p->>'hecho')::boolean, false) then now() end,
            v_paso, v_vence, v_resp, now())
    on conflict (company_id, clave) do update set
        etiquetas      = case when p ? 'etiquetas' then excluded.etiquetas else b.etiquetas end,
        hecho_at       = case when p ? 'hecho' then excluded.hecho_at else b.hecho_at end,
        paso           = case when p ? 'paso' then excluded.paso else b.paso end,
        paso_vence     = case when p ? 'paso' then excluded.paso_vence else b.paso_vence end,
        responsable    = case when p ? 'responsable' then excluded.responsable else b.responsable end,
        revisado_at    = coalesce(b.revisado_at, now()),
        actualizado_at = now()
    returning * into r;
    return jsonb_build_object('etiquetas', to_jsonb(r.etiquetas), 'hecho_at', r.hecho_at, 'paso', r.paso,
                              'paso_vence', r.paso_vence, 'responsable', r.responsable);
end $$;

-- Lo de un contacto, las etiquetas que ya usa el negocio y cuántas notas tiene.
create or replace function public.bandeja_contacto(p_company text, p_clave text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare r public.bandeja_contactos;
begin
    perform public.bandeja_autorizar(p_company, p_clave);
    select * into r from public.bandeja_contactos where company_id = p_company and clave = p_clave;
    return jsonb_build_object(
        'etiquetas', to_jsonb(coalesce(r.etiquetas, '{}')),
        'hecho_at', r.hecho_at,
        'paso', r.paso,
        'paso_vence', r.paso_vence,
        'responsable', r.responsable,
        'notas', (select count(*) from public.bandeja_notas n where n.company_id = p_company and n.clave = p_clave),
        'usadas', coalesce((
            select jsonb_agg(e order by veces desc, e) from (
                select min(e) as e, count(*) as veces
                  from public.bandeja_contactos b, unnest(b.etiquetas) e
                 where b.company_id = p_company
                 group by lower(e) order by count(*) desc limit 20) u), '[]'::jsonb));
end $$;

-- Para el CRM: lo de todos. Lo de 'correo:…', solo al dueño y al administrador.
create or replace function public.bandeja_contactos_leer(p_company text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_rol text := coalesce(public.rol_en(p_company), '');
begin
    if v_rol = '' then raise exception 'No eres de este negocio.' using errcode = '42501'; end if;
    return coalesce((
        select jsonb_agg(jsonb_build_object('clave', b.clave, 'etiquetas', to_jsonb(b.etiquetas), 'hecho_at', b.hecho_at,
                                            'paso', b.paso, 'paso_vence', b.paso_vence, 'responsable', b.responsable,
                                            'notas', (select count(*) from public.bandeja_notas n
                                                       where n.company_id = p_company and n.clave = b.clave)))
          from public.bandeja_contactos b
         where b.company_id = p_company
           and (cardinality(b.etiquetas) > 0 or b.hecho_at is not null or b.paso is not null or b.responsable is not null
                or exists (select 1 from public.bandeja_notas n where n.company_id = p_company and n.clave = b.clave))
           and (b.clave like 'lead:%' or v_rol in ('dueno', 'admin'))), '[]'::jsonb);
end $$;

-- A quién se puede poner de responsable: todo el equipo, con su nombre (no su correo entero).
create or replace function public.bandeja_equipo(p_company text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
    if coalesce(public.rol_en(p_company), '') = '' then
        raise exception 'No eres de este negocio.' using errcode = '42501';
    end if;
    return coalesce((
        select jsonb_agg(jsonb_build_object('id', m.auth_user_id, 'nombre', public.bandeja_nombre_de(p_company, m.auth_user_id),
                                            'yo', m.auth_user_id = (select auth.uid())::text)
                         order by m.role <> 'owner', public.bandeja_nombre_de(p_company, m.auth_user_id))
          from public.memberships m where m.company_id = p_company), '[]'::jsonb);
end $$;

-- Notas internas: el cliente no las ve.
create or replace function public.bandeja_nota_poner(p_company text, p_clave text, p_texto text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
    v_texto text := btrim(coalesce(p_texto, ''));
    n public.bandeja_notas;
begin
    perform public.bandeja_autorizar(p_company, p_clave);
    if v_texto = '' then raise exception 'La nota está vacía.' using errcode = '22023'; end if;
    insert into public.bandeja_notas (company_id, clave, autor, texto)
    values (p_company, p_clave, (select auth.uid())::text, left(v_texto, 2000))
    returning * into n;
    insert into public.bandeja_contactos as b (company_id, clave, revisado_at) values (p_company, p_clave, now())
    on conflict (company_id, clave) do update set revisado_at = coalesce(b.revisado_at, now());
    return jsonb_build_object('id', n.id, 'texto', n.texto, 'creado_at', n.creado_at,
                              'autor', public.bandeja_nombre_de(p_company, n.autor), 'mia', true);
end $$;

create or replace function public.bandeja_notas_leer(p_company text, p_clave text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
    perform public.bandeja_autorizar(p_company, p_clave);
    return coalesce((
        select jsonb_agg(jsonb_build_object('id', n.id, 'texto', n.texto, 'creado_at', n.creado_at,
                                            'autor', public.bandeja_nombre_de(p_company, n.autor),
                                            'mia', n.autor = (select auth.uid())::text)
                         order by n.creado_at desc)
          from public.bandeja_notas n where n.company_id = p_company and n.clave = p_clave), '[]'::jsonb);
end $$;

-- Borra la suya; el dueño y el administrador, cualquiera.
create or replace function public.bandeja_nota_borrar(p_company text, p_id bigint) returns void
language plpgsql security definer set search_path = public as $$
declare n public.bandeja_notas;
begin
    select * into n from public.bandeja_notas where company_id = p_company and id = p_id;
    if not found then raise exception 'Esa nota ya no está.' using errcode = '22023'; end if;
    perform public.bandeja_autorizar(p_company, n.clave);
    if coalesce(n.autor, '') <> coalesce((select auth.uid())::text, '-')
       and coalesce(public.rol_en(p_company), '') not in ('dueno', 'admin') then
        raise exception 'Solo quien la escribió, el dueño o el administrador la borran.' using errcode = '42501';
    end if;
    delete from public.bandeja_notas where id = p_id;
end $$;

-- «Es el mismo que…»: el correo pasa a la ficha del contacto de WhatsApp. Lo suyo se muda con él.
create or replace function public.correo_vincular(p_company text, p_contacto text, p_lead text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
    v_correo text := lower(btrim(coalesce(p_contacto, '')));
    v_lead   public.leads;
    v_otro   text;
    o        public.bandeja_contactos;
    k        text;
begin
    perform public.correo_autorizar(p_company);
    if v_correo !~ '^[^@\s]+@[^@\s]+$' then raise exception 'Correo no válido.' using errcode = '22023'; end if;
    select * into v_lead from public.leads where company_id = p_company and id::text = p_lead;
    if not found then raise exception 'Ese contacto no es de este negocio.' using errcode = '42501'; end if;
    if lower(btrim(coalesce(v_lead.customer_email, ''))) not in ('', v_correo) then
        raise exception 'Ese contacto ya tiene otro correo (%). Cámbialo en su ficha si es este.', v_lead.customer_email using errcode = '22023';
    end if;
    select coalesce(nullif(name, ''), phone::text) into v_otro from public.leads
     where company_id = p_company and id::text <> p_lead and lower(btrim(coalesce(customer_email, ''))) = v_correo limit 1;
    if v_otro is not null then
        raise exception 'Ese correo ya está en la ficha de %.', v_otro using errcode = '22023';
    end if;

    update public.leads set customer_email = v_correo where id = v_lead.id;
    k := 'lead:' || v_lead.id::text;

    select * into o from public.bandeja_contactos where company_id = p_company and clave = 'correo:' || v_correo;
    if found then
        insert into public.bandeja_contactos as b (company_id, clave, etiquetas, hecho_at, paso, paso_vence, responsable, revisado_at)
        values (p_company, k, o.etiquetas, o.hecho_at, o.paso, o.paso_vence, o.responsable, now())
        on conflict (company_id, clave) do update set
            etiquetas      = public.bandeja_limpiar_etiquetas(to_jsonb(b.etiquetas || excluded.etiquetas)),
            hecho_at       = coalesce(b.hecho_at, excluded.hecho_at),
            paso           = coalesce(b.paso, excluded.paso),
            paso_vence     = case when b.paso is null then excluded.paso_vence else b.paso_vence end,
            responsable    = coalesce(b.responsable, excluded.responsable),
            revisado_at    = coalesce(b.revisado_at, now()),
            actualizado_at = now();
        -- La fila del correo se queda solo con el tipo (lo puesto a mano sigue valiendo para ese remitente).
        update public.bandeja_contactos set etiquetas = '{}', hecho_at = null, paso = null, paso_vence = null,
               responsable = null, actualizado_at = now()
         where company_id = p_company and clave = 'correo:' || v_correo;
    end if;
    update public.bandeja_notas set clave = k where company_id = p_company and clave = 'correo:' || v_correo;
    return jsonb_build_object('clave', k, 'lead_id', v_lead.id::text);
end $$;

-- Los hilos, con lo nuevo: revisado, paso, responsable y su primer correo.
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
                   (select min(p.fecha) from public.correos p where p.company_id = p_company and p.contacto = u.contacto) as primero,
                   coalesce(o.tipo,
                       case when s.respondido then 'persona'
                            else (select e.tipo from public.correos e where e.company_id = p_company
                                     and e.contacto = u.contacto and e.direccion = 'entrada'
                                   order by e.fecha desc limit 1) end, 'persona') as tipo,
                   to_jsonb(coalesce(b.etiquetas, '{}')) as etiquetas,
                   (b.hecho_at is not null and b.hecho_at >= (select max(z.creado_at) from public.correos z
                       where z.company_id = p_company and z.contacto = u.contacto)) as hecho,
                   (l.id is not null or s.respondido or b.revisado_at is not null or o.revisado_at is not null) as revisado,
                   b.paso,
                   b.paso_vence,
                   b.responsable
              from (select distinct on (c.contacto) c.*
                      from public.correos c
                     where c.company_id = p_company
                     order by c.contacto, c.fecha desc) u
              left join lateral (
                  select id, name from public.leads
                   where company_id = p_company and lower(btrim(coalesce(customer_email, ''))) = u.contacto
                   limit 1) l on true
              cross join lateral (select case when l.id is not null then 'lead:' || l.id::text else 'correo:' || u.contacto end as clave) k
              cross join lateral (select exists (select 1 from public.correos s where s.company_id = p_company
                                                    and s.contacto = u.contacto and s.direccion = 'salida') as respondido) s
              left join public.bandeja_contactos o on o.company_id = p_company and o.clave = 'correo:' || u.contacto
              left join public.bandeja_contactos b on b.company_id = p_company and b.clave = k.clave
             order by u.fecha desc
             limit 600
          ) h), '[]'::jsonb);
end $$;

revoke all on function public.bandeja_nombre_de(text, text) from public, anon, authenticated;
do $$
declare f text;
begin
    foreach f in array array[
        'bandeja_marcar(text, text, jsonb)', 'bandeja_contacto(text, text)', 'bandeja_contactos_leer(text)',
        'bandeja_equipo(text)', 'bandeja_nota_poner(text, text, text)', 'bandeja_notas_leer(text, text)',
        'bandeja_nota_borrar(text, bigint)', 'correo_vincular(text, text, text)', 'correo_hilos(text)'
    ] loop
        execute format('revoke execute on function public.%s from public, anon', f);
        execute format('grant execute on function public.%s to authenticated', f);
    end loop;
end $$;

commit;

notify pgrst, 'reload schema';
