-- ════════════════════════════════════════════════════════════════════════════
-- datos 0056 · Mia trabaja sola: «Lo que quedó» en el servidor y R4 (22-dic-2026)
-- ════════════════════════════════════════════════════════════════════════════
--
-- Fase 3 de docs/mia-proactiva-daily-y-disparadores.md.
--
--   · «Lo que quedó» (0053) hasta hoy se generaba al abrir el chat: R1 y R2 (0055)
--     solo saltaban en chats que alguien había mirado. Ahora, cada 15 min, la base
--     llama a /api/mia/servidor (pg_net + el secreto de Vault, como los avisos) y
--     la web resume los chats con mensajes nuevos de los negocios que activaron
--     su jornada (mia_jornada). Lee y guarda con estas funciones *_srv_* (la clave
--     del servidor, loyalty_srv_check): nunca con la service_role.
--   · R4 · Esperamos al cliente hace 48 h y no contestó → Mia redacta un
--     seguimiento corto (IA) y lo deja para aprobar. Es un mensaje a un cliente:
--     CRÍTICA, siempre espera tu OK, también en automático. Si la IA ve que no
--     conviene insistir («te aviso en enero»), lo anota y no vuelve a intentarlo
--     con esa misma conversación. Como mucho 2 por contacto en 14 días; luego R5
--     propone descartarlo.
--   · Aceptar un mensaje: la pantalla lo envía (useEnviarMensaje, la cola del
--     bot) y después marca la propuesta como aceptada. Un mensaje no se deshace.
--
-- Requiere la 0055. Idempotente. Deshacer: 0056_mia_servidor_deshacer.sql.
begin;

do $$
begin
    if to_regclass('public.mia_propuestas') is null then
        raise exception 'Falta la datos 0055 (mia_propuestas): aplícala antes.';
    end if;
end $$;

-- ── 1 · R4 y los mensajes en las propuestas ──────────────────────────────────
alter table public.mia_propuestas drop constraint if exists mia_propuestas_regla_check;
alter table public.mia_propuestas add constraint mia_propuestas_regla_check
    check (regla in ('R1', 'R2', 'R3', 'R4', 'R5', 'R6'));
alter table public.mia_propuestas drop constraint if exists mia_propuestas_tipo_check;
alter table public.mia_propuestas add constraint mia_propuestas_tipo_check
    check (tipo in ('postit', 'mover', 'etapa', 'mensaje'));

-- ── 2 · «Lo que quedó» desde el servidor ─────────────────────────────────────
-- Los chats con algo nuevo desde su último resumen (o sin resumen), de los
-- últimos 3 días, de negocios con alguien que activó su jornada.
create or replace function public.mia_srv_quedo_por_hacer(p_limite integer default 15) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
    perform public.loyalty_srv_check();
    return coalesce((
        select jsonb_agg(jsonb_build_object('company_id', x.company_id, 'lead_id', x.lead_id, 'nombre', x.nombre) order by x.ultimo desc)
          from (
            select l.company_id, l.id as lead_id, coalesce(nullif(btrim(l.name), ''), '+' || l.phone) as nombre, max(m.created_ts) as ultimo
              from public.messages m
              join public.leads l on l.id = m.lead_id
             where m.created_ts > now() - interval '3 days'
               and l.company_id in (select distinct company_id from public.mia_jornada)
               and not exists (select 1 from public.crm_etapas e where e.company_id = l.company_id and e.lead_id = l.id and e.etapa = 'bot')
             group by l.company_id, l.id, l.name, l.phone
            having max(m.created_ts) > coalesce((select q.hasta_ts from public.crm_quedo q
                                                  where q.company_id = l.company_id and q.lead_id = l.id), '-infinity')
             order by max(m.created_ts) desc
             limit greatest(least(coalesce(p_limite, 15), 40), 1)
          ) x), '[]'::jsonb);
end $$;
revoke execute on function public.mia_srv_quedo_por_hacer(integer) from public, anon, authenticated;
grant execute on function public.mia_srv_quedo_por_hacer(integer) to anon;

-- Lo último de un chat, del más viejo al más nuevo.
create or replace function public.mia_srv_mensajes(p_company text, p_lead text, p_limite integer default 40) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
    perform public.loyalty_srv_check();
    if not exists (select 1 from public.leads l where l.id = p_lead and l.company_id = p_company) then
        return '[]'::jsonb;
    end if;
    return coalesce((
        select jsonb_agg(jsonb_build_object('role', x.role, 'content', x.content, 'created_ts', x.created_ts, 'media_type', nullif(x.media_type, ''))
                         order by x.created_ts)
          from (select m.role, m.content, m.created_ts, m.media_type from public.messages m
                 where m.lead_id = p_lead order by m.created_ts desc limit greatest(least(coalesce(p_limite, 40), 60), 1)) x), '[]'::jsonb);
end $$;
revoke execute on function public.mia_srv_mensajes(text, text, integer) from public, anon, authenticated;
grant execute on function public.mia_srv_mensajes(text, text, integer) to anon;

-- Igual que crm_quedo_guardar (0053), con la clave del servidor.
create or replace function public.mia_srv_quedo_guardar(
    p_company text, p_lead text, p_quedo text, p_pendiente_de text, p_acordado jsonb, p_hasta timestamptz)
returns boolean language plpgsql security definer set search_path = public as $$
begin
    perform public.loyalty_srv_check();
    if p_hasta is null or not exists (select 1 from public.leads l where l.id = p_lead and l.company_id = p_company) then
        return false;
    end if;
    insert into public.crm_quedo (company_id, lead_id, quedo, pendiente_de, acordado, hasta_ts, actualizado_at)
    values (p_company, p_lead, left(btrim(p_quedo), 400), coalesce(p_pendiente_de, 'nadie'), p_acordado, p_hasta, now())
    on conflict (company_id, lead_id) do update
       set quedo = excluded.quedo, pendiente_de = excluded.pendiente_de, acordado = excluded.acordado,
           hasta_ts = excluded.hasta_ts, actualizado_at = now()
     where public.crm_quedo.hasta_ts <= excluded.hasta_ts;
    return found;
end $$;
revoke execute on function public.mia_srv_quedo_guardar(text, text, text, text, jsonb, timestamptz) from public, anon, authenticated;
grant execute on function public.mia_srv_quedo_guardar(text, text, text, text, jsonb, timestamptz) to anon;

-- ── 3 · R4 · seguimientos para redactar ──────────────────────────────────────
-- Esperamos al cliente hace 48 h (y menos de 7 días), lo último lo dijimos
-- nosotros, nadie lo descartó y no hay ya una R4 para esa misma conversación.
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
                            where j.company_id = q.company_id and public.avisos_recibe(j.auth_user_id, j.company_id))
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
             order by q.hasta_ts
             limit greatest(least(coalesce(p_limite, 5), 20), 1)
          ) x), '[]'::jsonb);
end $$;
revoke execute on function public.mia_srv_r4_candidatos(integer) from public, anon, authenticated;
grant execute on function public.mia_srv_r4_candidatos(integer) to anon;

-- Deja el seguimiento redactado a cada persona con jornada del negocio. Sin texto
-- (la IA vio que no conviene insistir), lo anota como vencido para no volver a probar.
create or replace function public.mia_srv_r4_proponer(
    p_company text, p_lead text, p_hasta timestamptz, p_texto text, p_motivo text)
returns integer language plpgsql security definer set search_path = public as $$
declare
    j public.mia_jornada;
    v_clave text := 'R4:' || p_lead || ':' || extract(epoch from p_hasta)::bigint;
    v_nombre text;
    n integer := 0;
begin
    perform public.loyalty_srv_check();
    select coalesce(nullif(btrim(l.name), ''), '+' || l.phone) into v_nombre
      from public.leads l where l.id = p_lead and l.company_id = p_company;
    if v_nombre is null then return 0; end if;

    for j in select * from public.mia_jornada where company_id = p_company loop
        continue when not public.avisos_recibe(j.auth_user_id, j.company_id);
        if coalesce(btrim(p_texto), '') = '' then
            insert into public.mia_propuestas (company_id, para, regla, tipo, clave, lead_id, titulo, motivo, critica, estado, vence_at)
            values (p_company, j.auth_user_id, 'R4', 'mensaje', v_clave, p_lead, v_nombre,
                    left(coalesce(p_motivo, 'No conviene insistir todavía.'), 300), true, 'vencida', now())
            on conflict (company_id, para, clave) do nothing;
        elsif public.mia_prop_crear(j, 'R4', 'mensaje', v_clave, p_lead, v_nombre,
                  left(coalesce(p_motivo, ''), 300),
                  jsonb_build_object('texto', left(btrim(p_texto), 1000)),
                  true, now() + interval '2 days', now(), false) then
            n := n + 1;
        end if;
    end loop;
    return n;
end $$;
revoke execute on function public.mia_srv_r4_proponer(text, text, timestamptz, text, text) from public, anon, authenticated;
grant execute on function public.mia_srv_r4_proponer(text, text, timestamptz, text, text) to anon;

-- ── 4 · Leer y decidir, ahora con mensajes ───────────────────────────────────
create or replace function public.mia_propuestas_leer(p_company text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
    if auth.uid() is null or not public.is_member(p_company) then
        raise exception 'sin_permiso' using errcode = '42501';
    end if;
    return coalesce((select jsonb_agg(jsonb_build_object(
            'id', p.id, 'regla', p.regla, 'tipo', p.tipo, 'lead_id', p.lead_id, 'titulo', p.titulo,
            'motivo', p.motivo, 'critica', p.critica, 'estado', p.estado, 'creada_at', p.creada_at,
            'texto', p.payload ->> 'texto')
            order by p.estado <> 'pendiente', p.creada_at desc)
          from public.mia_propuestas p
         where p.company_id = p_company and p.para = auth.uid()
           and ((p.estado = 'pendiente' and p.vence_at > now())
                or (p.estado in ('hecha', 'aceptada') and p.tipo <> 'mensaje'
                    and coalesce(p.decidida_at, p.creada_at) > now() - interval '36 hours'))),
        '[]'::jsonb);
end $$;
revoke execute on function public.mia_propuestas_leer(text) from public, anon;
grant execute on function public.mia_propuestas_leer(text) to authenticated;

create or replace function public.mia_propuesta_decidir(p_id uuid, p_accion text) returns text
language plpgsql security definer set search_path = public as $$
declare
    p public.mia_propuestas;
    v_res jsonb;
begin
    select * into p from public.mia_propuestas where id = p_id for update;
    if p.id is null or auth.uid() is null or p.para <> auth.uid() or not public.is_member(p.company_id) then
        raise exception 'sin_permiso' using errcode = '42501';
    end if;

    if p_accion = 'descartar' then
        if p.estado <> 'pendiente' then return p.estado; end if;
        update public.mia_propuestas set estado = 'descartada', decidida_at = now() where id = p_id;
        -- Un seguimiento: los demás de ese contacto (de otras personas del equipo) tampoco salen.
        if p.tipo = 'mensaje' then
            update public.mia_propuestas set estado = 'descartada', decidida_at = now()
             where company_id = p.company_id and clave = p.clave and estado = 'pendiente';
        end if;
        return 'descartada';
    elsif p_accion = 'aceptar' then
        if p.estado <> 'pendiente' then return p.estado; end if;
        if p.vence_at <= now() then
            update public.mia_propuestas set estado = 'vencida' where id = p_id;
            return 'vencida';
        end if;
        if p.tipo = 'etapa' then
            perform public.crm_etapa_poner(p.company_id, p.lead_id, p.payload ->> 'etapa');
            v_res := jsonb_build_object('etapa', p.payload ->> 'etapa');
        elsif p.tipo = 'mensaje' then
            -- Ya lo envió la pantalla. Que no lo mande otra persona del equipo.
            v_res := jsonb_build_object('enviado', true);
            update public.mia_propuestas set estado = 'descartada', decidida_at = now()
             where company_id = p.company_id and clave = p.clave and estado = 'pendiente' and id <> p_id;
        else
            v_res := public.mia_prop_ejecutar(p_id);
        end if;
        update public.mia_propuestas set estado = 'aceptada', decidida_at = now(), resultado = v_res where id = p_id;
        return 'aceptada';
    elsif p_accion = 'deshacer' then
        if p.estado not in ('hecha', 'aceptada') or p.tipo = 'mensaje' then return p.estado; end if;
        if p.tipo = 'postit' and p.resultado ? 'tarea_id' then
            delete from public.asistente_tareas
             where id = (p.resultado ->> 'tarea_id')::uuid and auth_user_id = p.para and hecho_at is null;
        elsif p.tipo = 'mover' and p.resultado ? 'cuando_antes' then
            update public.asistente_tareas set cuando = (p.resultado ->> 'cuando_antes')::timestamptz
             where id = (p.resultado ->> 'tarea_id')::uuid and auth_user_id = p.para and hecho_at is null;
        elsif p.tipo = 'etapa' then
            if exists (select 1 from public.crm_etapas e where e.company_id = p.company_id and e.lead_id = p.lead_id
                        and e.etapa = p.payload ->> 'etapa') then
                perform public.crm_etapa_poner(p.company_id, p.lead_id, null);
            end if;
        end if;
        update public.mia_propuestas set estado = 'deshecha', decidida_at = now() where id = p_id;
        return 'deshecha';
    end if;
    raise exception 'accion_invalida';
end $$;
revoke execute on function public.mia_propuesta_decidir(uuid, text) from public, anon;
grant execute on function public.mia_propuesta_decidir(uuid, text) to authenticated;

-- ── 5 · El reloj: cada 15 min, solo si hay alguien con jornada ───────────────
create or replace function public.mia_servidor_disparar() returns void
language plpgsql security definer set search_path = public as $$
declare
    v_secreto text;
begin
    if not exists (select 1 from public.mia_jornada) then
        return;
    end if;
    select decrypted_secret into v_secreto from vault.decrypted_secrets where name = 'vendemia_cron_secret' limit 1;
    if v_secreto is null then
        raise warning 'mia_servidor_disparar: falta el secreto vendemia_cron_secret en Vault';
        return;
    end if;
    perform net.http_post(
        url := public.avisos_base_url() || '/api/mia/servidor',
        headers := jsonb_build_object('Authorization', 'Bearer ' || v_secreto, 'Content-Type', 'application/json'),
        body := '{}'::jsonb,
        timeout_milliseconds := 55000
    );
end $$;
revoke execute on function public.mia_servidor_disparar() from public, anon, authenticated;

do $$
begin
    if to_regprocedure('cron.schedule(text,text,text)') is not null then
        perform cron.unschedule(jobid) from cron.job where jobname = 'vendemia-mia-servidor';
        -- Cada 15 min, a los 3, 18, 33 y 48: no choca con las reglas (cada 10).
        perform cron.schedule('vendemia-mia-servidor', '3,18,33,48 * * * *', 'select public.mia_servidor_disparar()');
    end if;
end $$;

commit;

notify pgrst, 'reload schema';

-- Comprobar (debe dar 1 y 5):
--   select count(*) from cron.job where jobname = 'vendemia-mia-servidor';
--   select count(*) from pg_proc where proname like 'mia_srv_%';
