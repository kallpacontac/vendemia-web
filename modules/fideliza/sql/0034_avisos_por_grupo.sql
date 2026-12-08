-- ═══════════════════════════════════════════════════════════════════════════════
-- FIDELIZA · 0034: «Mandar un aviso ahora» por grupos, y «¿Te toca volver?» sin repetir
-- ═══════════════════════════════════════════════════════════════════════════════
--
-- 8-dic-2026, Alvaro: «los avisos podemos seleccionar a los clientes, enviar o seleccionar
-- grupos de estos». A «todos / hace tiempo no vienen / les falta poco» (0014) se suman:
--   · servicio   (p_extra = id del catálogo): se hizo ese servicio alguna vez.
--   · sede       (p_extra = nombre de la sede): vino a esa sede (cita o sello en esa sucursal).
--   · barbero    (p_extra = id del trabajador): lo atendió esa persona.
--   · cumple     (p_valor = 1): cumple este mes (lo que dio en la Caja o en su ficha).
--   · frecuentes (p_valor = 2..1000): con esa cantidad de visitas o más en su tarjeta.
--   · elegidos   (p_extra = ids de tarjeta separados por coma, hasta 200): elegidos a mano.
-- Mismas reglas de siempre al enviar: solo a quien aceptó avisos, de 09:00 a 20:00 y con tope.
--
-- La tarjeta y sus citas se unen por el celular (loyalty_contacts ↔ leads, como la 0023) y por
-- el sello que puso la Caja al cobrar una cita (clave `cita-<id>`, como la 0024).
--
-- Y la otra mitad del pedido («centralizar» los recordatorios en Fideliza): si el negocio tiene
-- prendidos los recordatorios de mantenimiento por WhatsApp (datos 0046), «¿Te toca volver?»
-- ya no le llega a quien viene por la agenda: a esos les escribe el WhatsApp, que va por
-- servicio. A los demás (sellos sin cita) les sigue llegando.
--
-- Funciones: loyalty_aviso_validar/miembros/audiencia/enviar con p_extra (las de 0014/0017 se
-- quitan: con la misma lista de argumentos más uno, PostgREST no sabría cuál llamar);
-- loyalty_aviso_opciones (los servicios, sedes y trabajadores para elegir); loyalty_aviso_visitas
-- (interna); loyalty_campaign_members (de 0017, con lo de WhatsApp); loyalty_aviso_guardado_guardar
-- (de 0022, con `extra`).
--
-- Necesita 0014, 0017, 0019, 0022 y las tablas de la agenda (datos 0004). Idempotente.
-- Prueba: tests/pruebas_0034_pglite.mjs. Deshacer: 0034_avisos_por_grupo_deshacer.sql.
-- ═══════════════════════════════════════════════════════════════════════════════

begin;

-- ── Las visitas de cada tarjeta: (tarjeta principal, la cita en jsonb) ─────────
create or replace function public.loyalty_aviso_visitas(p_company text)
returns table (member_id uuid, cita jsonb) language sql stable set search_path = public as $$
    with citas as (
        select a.id, a.lead_id, to_jsonb(a) as j
          from public.appointments a
         where a.company_id = p_company
           and (a.status = 'completed'
                or (a.status = 'confirmed' and a.slot_start < to_char(now() at time zone 'America/Lima', 'YYYY-MM-DD HH24:MI')))
    )
    select c.member_id, ci.j
      from public.loyalty_contacts c
      join public.leads l on l.company_id = p_company and public.v2_telefono(l.phone) = public.v2_telefono(c.value)
      join citas ci on ci.lead_id = l.id
     where c.company_id = p_company and c.kind = 'phone' and public.v2_telefono(c.value) ~ '^\d{8,15}$'
    union
    select coalesce(m.parent_member_id, m.id), ci.j
      from public.loyalty_transactions t
      join public.loyalty_members m on m.id = t.member_id
      join citas ci on t.idempotency_key = 'cita-' || ci.id
     where t.company_id = p_company and t.idempotency_key like 'cita-%';
$$;

-- ── Reglas ─────────────────────────────────────────────────────────────────────
drop function if exists public.loyalty_aviso_audiencia(text, text, integer);
drop function if exists public.loyalty_aviso_enviar(text, text, integer, text, text);
drop function if exists public.loyalty_aviso_miembros(text, text, integer);
drop function if exists public.loyalty_aviso_validar(text, integer);

create or replace function public.loyalty_aviso_validar(p_audience text, p_valor integer, p_extra text default '')
returns void language plpgsql immutable as $$
declare
    x text := btrim(coalesce(p_extra, ''));
begin
    if p_audience = 'todos'
       or (p_audience = 'inactivos' and p_valor between 7 and 365)
       or (p_audience = 'cerca' and p_valor between 1 and 1000000)
       or (p_audience in ('servicio', 'sede', 'barbero') and char_length(x) between 1 and 120)
       or (p_audience = 'cumple' and p_valor = 1)
       or (p_audience = 'frecuentes' and p_valor between 2 and 1000)
       or (p_audience = 'elegidos'
           and x ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(,[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})*$'
           and cardinality(string_to_array(x, ',')) <= 200) then
        return;
    end if;
    perform public.loyalty_err('invalid_audience');
end $$;

create or replace function public.loyalty_aviso_miembros(p_company text, p_audience text, p_valor integer, p_extra text default '')
returns setof uuid language sql stable set search_path = public as $$
    select m.id from public.loyalty_members m
     where m.company_id = p_company and m.status = 'active' and m.parent_member_id is null
       and case p_audience
           when 'todos' then true
           -- Quien se apuntó y nunca compró también «hace tiempo que no viene».
           when 'inactivos' then coalesce(m.last_op_at, m.created_at) < now() - make_interval(days => p_valor)
           when 'cerca' then exists (
               select 1 from public.loyalty_programs p
                 join public.loyalty_program_versions v on v.id = p.current_version_id
                where p.id = m.program_id and v.reward_threshold - m.balance between 1 and p_valor)
           when 'servicio' then m.id in (
               select v.member_id from public.loyalty_aviso_visitas(p_company) v
                where exists (select 1 from public.appointment_services s
                               where s.appointment_id = v.cita ->> 'id' and s.catalog_item_id = btrim(p_extra))
                   or lower(btrim(coalesce(v.cita ->> 'service', ''))) =
                      (select lower(btrim(c.name)) from public.catalog c where c.company_id = p_company and c.id = btrim(p_extra)))
           when 'sede' then m.id in (
               select v.member_id from public.loyalty_aviso_visitas(p_company) v
                where lower(btrim(coalesce(v.cita ->> 'sede', ''))) = lower(btrim(p_extra))
               union
               select coalesce(mm.parent_member_id, mm.id)
                 from public.loyalty_transactions t
                 join public.loyalty_locations lo on lo.id = t.location_id and lower(btrim(lo.name)) = lower(btrim(p_extra))
                 join public.loyalty_members mm on mm.id = t.member_id
                where t.company_id = p_company)
           when 'barbero' then m.id in (
               select v.member_id from public.loyalty_aviso_visitas(p_company) v
                where v.cita ->> 'employee_id' = btrim(p_extra))
           when 'cumple' then m.id in (
               select b.member_id from public.loyalty_birthdays b
                where b.company_id = p_company
                  and left(b.mes_dia, 2) = to_char(now() at time zone 'America/Lima', 'MM'))
           when 'frecuentes' then coalesce(m.ops_count, 0) >= p_valor
           when 'elegidos' then m.id = any (string_to_array(btrim(p_extra), ',')::uuid[])
           else false end;
$$;

create or replace function public.loyalty_aviso_audiencia(p_company text, p_audience text, p_valor integer, p_extra text default '')
returns jsonb language plpgsql security definer set search_path = public as $$
declare
    v_total int;
    v_reach int;
    v_rule text;
begin
    perform public.loyalty_require(p_company, 'campaigns.manage');
    perform public.loyalty_aviso_validar(p_audience, p_valor, p_extra);
    select count(*), count(*) filter (where public.loyalty_aviso_alcanzable(x.id))
      into v_total, v_reach
      from public.loyalty_aviso_miembros(p_company, p_audience, p_valor, p_extra) as x(id);
    select v.rule_type into v_rule
      from public.loyalty_programs p
      join public.loyalty_program_versions v on v.id = p.current_version_id
     where p.company_id = p_company and p.status in ('active', 'paused') and p.parent_program_id is null;
    return jsonb_build_object('matching', v_total, 'reachable', v_reach,
                              'ejemplo', public.loyalty_faltan_texto(greatest(p_valor, 1), v_rule));
end $$;

create or replace function public.loyalty_aviso_enviar(
    p_company text, p_audience text, p_valor integer, p_title text, p_body text, p_extra text default '')
returns jsonb language plpgsql security definer set search_path = public as $$
declare
    v_campaign uuid;
    v_title text := btrim(coalesce(p_title, ''));
    v_body text := btrim(coalesce(p_body, ''));
    v_extra text := btrim(coalesce(p_extra, ''));
    v_slot timestamptz := public.loyalty_next_send_slot();
    v_clave text;
    n integer;
begin
    perform public.loyalty_require(p_company, 'campaigns.manage');
    perform public.loyalty_aviso_validar(p_audience, p_valor, v_extra);
    if p_audience <> 'cerca' and position('{faltan}' in v_title || v_body) > 0 then
        perform public.loyalty_err('faltan_sin_audiencia');
    end if;
    begin
        -- La fila agrupa las métricas; el texto de cada envío viaja en la cola.
        insert into public.loyalty_campaigns (company_id, template, status, title, body, config)
        values (p_company, 'manual', 'active', v_title, v_body,
                public.loyalty_campaign_config('manual', '{"max_per_30d":4}'::jsonb))
        on conflict (company_id, template) do update
           set status = 'active', title = excluded.title, body = excluded.body,
               config = excluded.config, updated_at = now()
        returning id into v_campaign;
    exception when check_violation or not_null_violation then perform public.loyalty_err('invalid_campaign', sqlerrm);
    end;

    -- Si la conexión falla y lo reenvía, el mismo aviso no sale dos veces.
    v_clave := 'push:manual:' || md5(concat_ws('|', p_audience, p_valor, v_extra, v_title, v_body)) || ':';
    with nuevos as (
        insert into public.loyalty_outbox (company_id, kind, payload, dedupe_key, next_attempt_at)
        select p_company, 'push.send',
               jsonb_build_object('member_id', x.id, 'campaign_id', v_campaign, 'template', 'manual',
                                  'audience', p_audience, 'eligible_at', now(),
                                  'title', v_title, 'body', v_body),
               v_clave || x.id, v_slot
          from public.loyalty_aviso_miembros(p_company, p_audience, p_valor, v_extra) as x(id)
         where public.loyalty_aviso_alcanzable(x.id)
           and not exists (select 1 from public.loyalty_outbox o
                            where o.company_id = p_company and o.kind = 'push.send'
                              and o.dedupe_key = v_clave || x.id
                              and o.created_at > now() - interval '2 minutes')
        on conflict (dedupe_key) where status in ('pending', 'retry') do nothing
        returning (payload ->> 'member_id')::uuid as member_id
    ), eventos as (
        insert into public.loyalty_campaign_events (company_id, campaign_id, member_id, stage)
        select p_company, v_campaign, member_id, 'eligible' from nuevos
        returning 1
    )
    select count(*) into n from nuevos;

    perform public.loyalty_audit(p_company, 'campaign.send', 'loyalty_campaigns', v_campaign::text,
                                 jsonb_build_object('audience', p_audience, 'value', p_valor,
                                                    'extra', case when p_audience = 'elegidos'
                                                                  then cardinality(string_to_array(v_extra, ','))::text || ' elegidos'
                                                                  else v_extra end,
                                                    'queued', n));
    return jsonb_build_object('queued', n, 'scheduled_at', v_slot, 'immediate', v_slot <= now());
end $$;

-- ── Lo que se puede elegir: servicios, sedes y trabajadores con visitas ────────
create or replace function public.loyalty_aviso_opciones(p_company text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
    v_serv jsonb;
    v_sedes jsonb;
    v_equipo jsonb;
begin
    perform public.loyalty_require(p_company, 'campaigns.manage');

    -- Servicios (no productos) que alguien se hizo alguna vez.
    select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'nombre', c.name) order by lower(c.name)), '[]'::jsonb)
      into v_serv
      from public.catalog c
     where c.company_id = p_company and btrim(coalesce(c.name, '')) <> ''
       and coalesce(to_jsonb(c) ->> 'tipo', '') <> 'producto'
       and (exists (select 1 from public.appointment_services s where s.company_id = p_company and s.catalog_item_id = c.id)
            or exists (select 1 from public.appointments a
                        where a.company_id = p_company and lower(btrim(coalesce(a.service, ''))) = lower(btrim(c.name))));

    -- Sedes: las sucursales de Fideliza y las de las citas.
    select coalesce(jsonb_agg(s.nombre order by lower(s.nombre)), '[]'::jsonb) into v_sedes
      from (select distinct on (lower(x.nombre)) x.nombre
              from (select btrim(lo.name) as nombre from public.loyalty_locations lo
                     where lo.company_id = p_company and lo.is_active
                    union all
                    select btrim(to_jsonb(a) ->> 'sede') from public.appointments a
                     where a.company_id = p_company) x
             where coalesce(x.nombre, '') <> ''
             order by lower(x.nombre), x.nombre) s;

    -- Trabajadores activos que atendieron alguna cita.
    select coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'nombre', e.name) order by lower(e.name)), '[]'::jsonb)
      into v_equipo
      from public.employees e
     where e.company_id = p_company and btrim(coalesce(e.name, '')) <> ''
       and coalesce(to_jsonb(e) ->> 'is_active', '1') not in ('0', 'false')
       and exists (select 1 from public.appointments a
                    where a.company_id = p_company and to_jsonb(a) ->> 'employee_id' = e.id);

    return jsonb_build_object('servicios', v_serv, 'sedes', v_sedes, 'barberos', v_equipo);
end $$;

-- ── «¿Te toca volver?» no repite lo que ya hace el WhatsApp (de 0017) ──────────
create or replace function public.loyalty_campaign_members(p_company text, p_template text, p_config jsonb)
returns setof uuid language plpgsql stable set search_path = public as $$
declare
    v_whatsapp boolean := false;
begin
    if p_template = 'return_reminder' and to_regclass('public.recordatorios_ajustes') is not null then
        execute 'select exists (select 1 from public.recordatorios_ajustes r where r.company_id = $1 and r.modo <> ''apagado'')'
           into v_whatsapp using p_company;
    end if;
    return query
    select m.id from public.loyalty_members m
     where m.company_id = p_company and m.status = 'active' and m.parent_member_id is null
       and case p_template
           when 'reward_available' then m.rewards_available > 0
           when 'welcome' then m.created_at > now() - interval '7 days'
           when 'return_reminder' then m.last_op_at between now() - make_interval(days => (p_config ->> 'cycle_days')::int + 7)
                                                     and now() - make_interval(days => (p_config ->> 'cycle_days')::int)
           when 'winback' then m.last_op_at < now() - make_interval(days => (p_config ->> 'inactive_days')::int)
           else false end
       -- Con los recordatorios por WhatsApp prendidos, a quien viene por la agenda le escribe el WhatsApp.
       and not (v_whatsapp and m.id in (select v.member_id from public.loyalty_aviso_visitas(p_company) v));
end $$;

-- ── Mis avisos (0022) guardan también el grupo ─────────────────────────────────
alter table public.loyalty_avisos_guardados drop constraint if exists loyalty_avisos_guardados_audiencia_check;
alter table public.loyalty_avisos_guardados add constraint loyalty_avisos_guardados_audiencia_check
    check (audiencia in ('todos', 'inactivos', 'cerca', 'servicio', 'sede', 'barbero', 'cumple', 'frecuentes', 'elegidos'));
alter table public.loyalty_avisos_guardados add column if not exists extra text not null default '';
alter table public.loyalty_avisos_guardados drop constraint if exists loyalty_avisos_guardados_extra_check;
alter table public.loyalty_avisos_guardados add constraint loyalty_avisos_guardados_extra_check check (char_length(extra) <= 7500);

create or replace function public.loyalty_aviso_guardado_guardar(p_company text, p_datos jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
    d        jsonb := coalesce(p_datos, '{}'::jsonb);
    v_id     uuid := nullif(d->>'id', '')::uuid;
    v_aud    text := coalesce(d->>'audiencia', 'todos');
    v_valor  integer := coalesce(nullif(d->>'valor', '')::integer, 1);
    v_extra  text := btrim(coalesce(d->>'extra', ''));
    v_titulo text := btrim(coalesce(d->>'titulo', ''));
    v_texto  text := btrim(coalesce(d->>'texto', ''));
    v_nombre text := left(coalesce(nullif(btrim(d->>'nombre'), ''), btrim(coalesce(d->>'titulo', ''))), 60);
    v_fila   public.loyalty_avisos_guardados;
begin
    perform public.loyalty_require(p_company, 'campaigns.manage');
    -- Las mismas reglas que al enviar.
    perform public.loyalty_aviso_validar(v_aud, v_valor, v_extra);
    if v_titulo = '' or v_texto = '' then
        raise exception 'Escribe el título y el texto del aviso.' using errcode = '22023';
    end if;
    if char_length(v_titulo) > 60 or char_length(v_texto) > 160 then
        raise exception 'El título va hasta 60 letras y el texto hasta 160.' using errcode = '22023';
    end if;
    if v_aud <> 'cerca' and position('{faltan}' in v_titulo || v_texto) > 0 then
        raise exception '{faltan} solo sirve en «Les falta poco».' using errcode = '22023';
    end if;
    if v_id is null then
        if (select count(*) from public.loyalty_avisos_guardados where company_id = p_company) >= 20 then
            raise exception 'Ya tienes 20 avisos guardados: borra alguno para crear otro.' using errcode = '22023';
        end if;
        insert into public.loyalty_avisos_guardados (company_id, nombre, audiencia, valor, extra, titulo, texto, creado_por)
        values (p_company, v_nombre, v_aud, v_valor, v_extra, v_titulo, v_texto, auth.uid())
        returning * into v_fila;
    else
        update public.loyalty_avisos_guardados
           set nombre = v_nombre, audiencia = v_aud, valor = v_valor, extra = v_extra,
               titulo = v_titulo, texto = v_texto, actualizado_at = now()
         where id = v_id and company_id = p_company
        returning * into v_fila;
        if not found then raise exception 'Ese aviso ya no existe.' using errcode = '22023'; end if;
    end if;
    return to_jsonb(v_fila) - 'company_id' - 'creado_por';
end $$;

-- ── Permisos ──────────────────────────────────────────────────────────────────
revoke execute on function
    public.loyalty_aviso_visitas(text),
    public.loyalty_aviso_validar(text, integer, text),
    public.loyalty_aviso_miembros(text, text, integer, text),
    public.loyalty_aviso_audiencia(text, text, integer, text),
    public.loyalty_aviso_enviar(text, text, integer, text, text, text),
    public.loyalty_aviso_opciones(text),
    public.loyalty_campaign_members(text, text, jsonb)
from public, anon, authenticated;
grant execute on function
    public.loyalty_aviso_audiencia(text, text, integer, text),
    public.loyalty_aviso_enviar(text, text, integer, text, text, text),
    public.loyalty_aviso_opciones(text)
to authenticated;

commit;

notify pgrst, 'reload schema';
