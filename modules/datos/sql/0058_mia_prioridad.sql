-- ════════════════════════════════════════════════════════════════════════════
-- datos 0058 · La cola de seguimientos: provincia y negocios nuevos primero,
--              agregar a alguien y priorizar a mano (23-dic-2026)
-- ════════════════════════════════════════════════════════════════════════════
--
-- Pedido de Alvaro: «en la cola de WhatsApp de recordatorios, darle eso al agente
-- masticado para que pueda filtrar, y poder agregar o priorizar».
--
--   · Prioridad: un contacto es prioritario si es de provincia (fuera de Lima
--     Metropolitana y del Callao) o es un negocio nuevo. Sale de su ficha
--     (leads.custom_data: `lugar` «departamento / provincia / distrito» y
--     `apertura`, que pone la campaña del bot). Misma regla que zonaDe
--     (lib/panel/prospectos.ts) y esProvincia (bot, scripts/campana.ts).
--   · mia_propuestas.prioridad: se pone sola al crear la propuesta (disparador) y
--     se cambia a mano con mia_propuesta_priorizar. La daily y el asistente las
--     ponen primero.
--   · R4 elige primero a los prioritarios: son 5 por pasada y, sin esto, el orden
--     era solo por antigüedad.
--   · mia_seguimiento_agregar: alguien pide un seguimiento para un contacto con su
--     texto (lo redacta el asistente y la persona lo confirma). Queda en la daily
--     como cualquier R4: sale solo cuando alguien toca «Enviar por WhatsApp».
--   · mia_propuestas_leer devuelve también prioridad, lugar y apertura.
--
-- Requiere la 0057 (mia_le_toca). Las funciones que cambian son copias de su
-- versión vigente (0056 y 0057) con el cambio marcado. Idempotente.
-- Prueba: tests/pruebas_0058_prioridad_pglite.mjs. Deshacer: 0058_mia_prioridad_deshacer.sql.
begin;

do $$
begin
    if to_regprocedure('public.mia_le_toca(text, uuid, text)') is null then
        raise exception 'Falta la datos 0057 (mia_le_toca): aplícala antes.';
    end if;
end $$;

-- ── 1 · ¿Es prioritario? ─────────────────────────────────────────────────────
create or replace function public.mia_lead_prioridad(p_company text, p_lead text) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare
    cd   jsonb;
    lug  text;
    dep  text;
    prov text;
begin
    select public.v2_json(l.custom_data) into cd from public.leads l where l.id = p_lead and l.company_id = p_company;
    if cd is null then return false; end if;
    if coalesce(btrim(cd ->> 'apertura'), '') <> '' then return true; end if;
    lug  := lower(coalesce(cd ->> 'lugar', ''));
    dep  := btrim(split_part(lug, '/', 1));
    prov := btrim(split_part(lug, '/', 2));
    -- «Lima / Huaral» es provincia; «Lima» y «Lima / Lima / …» no; el Callao tampoco.
    return dep <> '' and dep <> 'callao' and (dep <> 'lima' or (prov <> '' and prov <> 'lima'));
end $$;
revoke execute on function public.mia_lead_prioridad(text, text) from public, anon, authenticated;

-- ── 2 · La marca en cada propuesta ───────────────────────────────────────────
alter table public.mia_propuestas add column if not exists prioridad boolean not null default false;

create or replace function public.mia_tg_propuesta_prioridad() returns trigger
language plpgsql security definer set search_path = public as $$
begin
    if new.lead_id is not null and not new.prioridad then
        new.prioridad := public.mia_lead_prioridad(new.company_id, new.lead_id);
    end if;
    return new;
end $$;
revoke execute on function public.mia_tg_propuesta_prioridad() from public, anon, authenticated;

drop trigger if exists tg_mia_propuesta_prioridad on public.mia_propuestas;
create trigger tg_mia_propuesta_prioridad before insert on public.mia_propuestas
    for each row execute function public.mia_tg_propuesta_prioridad();

-- Las que ya esperan.
update public.mia_propuestas p set prioridad = true
 where p.estado = 'pendiente' and p.lead_id is not null and not p.prioridad
   and public.mia_lead_prioridad(p.company_id, p.lead_id);

-- ── 3 · R4: los prioritarios primero (copia de la 0057) ──────────────────────
create or replace function public.mia_srv_r4_candidatos(p_limite integer default 5) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
    perform public.loyalty_srv_check();
    return coalesce((
        select jsonb_agg(jsonb_build_object(
                   'company_id', x.company_id, 'lead_id', x.lead_id, 'nombre', x.nombre, 'quedo', x.quedo,
                   'hasta', x.hasta_ts, 'negocio', x.negocio))
          from (
            select q.company_id, q.lead_id, q.quedo, q.hasta_ts, c.name as negocio,
                   coalesce(nullif(btrim(l.name), ''), '+' || l.phone) as nombre
              from public.crm_quedo q
              join public.leads l on l.id = q.lead_id and l.company_id = q.company_id
              join public.companies c on c.id = q.company_id
             where q.pendiente_de = 'cliente'
               and q.hasta_ts between now() - interval '7 days' and now() - interval '48 hours'
               and coalesce(l.status, '') <> 'lost'
               and exists (select 1 from public.mia_jornada j
                            where j.company_id = q.company_id and public.mia_le_toca(q.company_id, j.auth_user_id, q.lead_id))
               -- Lo último es nuestro y no hay nada después del resumen.
               and (select m.role from public.messages m where m.lead_id = q.lead_id order by m.created_ts desc limit 1) <> 'user'
               and not exists (select 1 from public.messages m where m.lead_id = q.lead_id and m.created_ts > q.hasta_ts)
               and not exists (select 1 from public.crm_etapas e where e.company_id = q.company_id and e.lead_id = q.lead_id
                                and e.etapa in ('no_interesa', 'bot', 'cliente'))
               and not exists (select 1 from public.mia_propuestas p
                                where p.company_id = q.company_id and p.regla = 'R4'
                                  and p.clave like 'R4:' || q.lead_id || ':' || extract(epoch from q.hasta_ts)::bigint || '%')
               and (select count(distinct p.clave) from public.mia_propuestas p
                     where p.company_id = q.company_id and p.regla = 'R4' and p.lead_id = q.lead_id
                       and p.creada_at > now() - interval '14 days') < 2
             -- 0058: provincia y negocios nuevos primero; entre iguales, el que más lleva esperando.
             order by public.mia_lead_prioridad(q.company_id, q.lead_id) desc, q.hasta_ts
             limit greatest(least(coalesce(p_limite, 5), 20), 1)
          ) x), '[]'::jsonb);
end $$;
revoke execute on function public.mia_srv_r4_candidatos(integer) from public, anon, authenticated;
grant execute on function public.mia_srv_r4_candidatos(integer) to anon;

-- ── 4 · Leer, con la prioridad y dónde está (copia de la 0056) ───────────────
create or replace function public.mia_propuestas_leer(p_company text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
    if auth.uid() is null or not public.is_member(p_company) then
        raise exception 'sin_permiso' using errcode = '42501';
    end if;
    return coalesce((select jsonb_agg(jsonb_build_object(
            'id', p.id, 'regla', p.regla, 'tipo', p.tipo, 'lead_id', p.lead_id, 'titulo', p.titulo,
            'motivo', p.motivo, 'critica', p.critica, 'estado', p.estado, 'creada_at', p.creada_at,
            'texto', p.payload ->> 'texto',
            -- 0058
            'prioridad', p.prioridad,
            'lugar', coalesce(public.v2_json(l.custom_data) ->> 'lugar', ''),
            'apertura', coalesce(public.v2_json(l.custom_data) ->> 'apertura', ''))
            order by p.estado <> 'pendiente', p.prioridad desc, p.creada_at desc)
          from public.mia_propuestas p
          left join public.leads l on l.id = p.lead_id and l.company_id = p.company_id
         where p.company_id = p_company and p.para = auth.uid()
           and ((p.estado = 'pendiente' and p.vence_at > now())
                or (p.estado in ('hecha', 'aceptada') and p.tipo <> 'mensaje'
                    and coalesce(p.decidida_at, p.creada_at) > now() - interval '36 hours'))),
        '[]'::jsonb);
end $$;
revoke execute on function public.mia_propuestas_leer(text) from public, anon;
grant execute on function public.mia_propuestas_leer(text) to authenticated;

-- ── 5 · Priorizar a mano ─────────────────────────────────────────────────────
-- Solo lo suyo y pendiente. Vale para la misma propuesta de las otras personas del equipo.
create or replace function public.mia_propuesta_priorizar(p_id uuid, p_si boolean) returns boolean
language plpgsql security definer set search_path = public as $$
declare
    p public.mia_propuestas;
begin
    select * into p from public.mia_propuestas where id = p_id;
    if p.id is null or auth.uid() is null or p.para <> auth.uid() or not public.is_member(p.company_id) then
        raise exception 'sin_permiso' using errcode = '42501';
    end if;
    if p.estado <> 'pendiente' then return false; end if;
    update public.mia_propuestas set prioridad = coalesce(p_si, true)
     where company_id = p.company_id and clave = p.clave and estado = 'pendiente';
    return true;
end $$;
revoke execute on function public.mia_propuesta_priorizar(uuid, boolean) from public, anon;
grant execute on function public.mia_propuesta_priorizar(uuid, boolean) to authenticated;

-- ── 6 · Agregar un seguimiento a la cola ─────────────────────────────────────
-- Para quien lo pide, con el texto que confirmó. No se envía: queda en su daily
-- como un R4 y sale cuando toca «Enviar por WhatsApp». Uno pendiente por contacto:
-- si ya hay uno, se cambia su texto (y la prioridad, si la pide).
-- Devuelve 'agregado', 'actualizado', 'descartado' (el contacto está en «No le interesa»
-- o es un bot) o 'sin_contacto'.
create or replace function public.mia_seguimiento_agregar(
    p_company text, p_lead text, p_texto text, p_motivo text default '', p_prioridad boolean default false)
returns text language plpgsql security definer set search_path = public as $$
declare
    v_nombre text;
    v_id     uuid;
    v_texto  text := left(btrim(coalesce(p_texto, '')), 1000);
begin
    if auth.uid() is null or not public.is_member(p_company)
       or not (public.mia_le_toca(p_company, auth.uid(), p_lead) or public.avisos_recibe(auth.uid(), p_company)) then
        raise exception 'sin_permiso' using errcode = '42501';
    end if;
    if v_texto = '' then raise exception 'texto_vacio'; end if;
    select coalesce(nullif(btrim(l.name), ''), '+' || l.phone) into v_nombre
      from public.leads l where l.id = p_lead and l.company_id = p_company;
    if v_nombre is null then return 'sin_contacto'; end if;
    if exists (select 1 from public.crm_etapas e where e.company_id = p_company and e.lead_id = p_lead
                and e.etapa in ('no_interesa', 'bot')) then
        return 'descartado';
    end if;

    select id into v_id from public.mia_propuestas
     where company_id = p_company and para = auth.uid() and lead_id = p_lead
       and tipo = 'mensaje' and estado = 'pendiente' and vence_at > now()
     order by creada_at desc limit 1;
    if v_id is not null then
        update public.mia_propuestas
           set payload = payload || jsonb_build_object('texto', v_texto),
               prioridad = prioridad or coalesce(p_prioridad, false)
         where id = v_id;
        return 'actualizado';
    end if;

    insert into public.mia_propuestas (company_id, para, regla, tipo, clave, lead_id, titulo, motivo, payload, critica, prioridad, vence_at)
    values (p_company, auth.uid(), 'R4', 'mensaje',
            'R4:' || p_lead || ':m' || (extract(epoch from clock_timestamp()) * 1000)::bigint,
            p_lead, left(v_nombre, 200),
            left(coalesce(nullif(btrim(p_motivo), ''), 'Lo agregaste a la cola.'), 300),
            jsonb_build_object('texto', v_texto), true, coalesce(p_prioridad, false), now() + interval '3 days');
    return 'agregado';
end $$;
revoke execute on function public.mia_seguimiento_agregar(text, text, text, text, boolean) from public, anon;
grant execute on function public.mia_seguimiento_agregar(text, text, text, text, boolean) to authenticated;

commit;
notify pgrst, 'reload schema';
