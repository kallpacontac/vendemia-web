-- ════════════════════════════════════════════════════════════════════════════
-- datos 0057 · Mia con equipo: la daily de cada uno, el responsable y las tareas (22-dic-2026)
-- ════════════════════════════════════════════════════════════════════════════
--
-- Fase 4 de docs/mia-proactiva-daily-y-disparadores.md: «el cierre de cada persona
-- llega resumido al dueño: quién hizo qué, qué quedó y qué los traba. Se asigna un
-- post-it a otra persona y le aparece en su Mi día».
--
--   · La daily ya no es solo del dueño y el admin: cualquiera del equipo la activa
--     desde su cuenta. Su aviso, sus post-its y su WhatsApp le llegan a él (el
--     despachador deja pasar 'dia' y 'tarea' con destinatario a cualquier miembro).
--     En su daily ve sus citas (las de su ficha de empleado) y sus contactos.
--   · Responsable del contacto (bandeja_contactos.responsable, datos 0044): lo de un
--     contacto (R1 agendar, R2 contestar, R3 preparar, R4 seguimiento) le toca a su
--     responsable si tiene jornada. Sin responsable, o si el responsable no usa la
--     daily, va al dueño y al admin, como hasta ahora. R5 (descartar) lo decide
--     siempre el dueño o el admin.
--   · Tu equipo: en la daily del dueño y del admin, cómo le fue a cada uno (lo que
--     planeó, lo que hizo, lo que le quedó, lo que lo trabó, o si no se conectó).
--     Si alguien cuenta que algo lo trabó, les llega un aviso: «Saray necesita una mano».
--   · Dejarle una tarea a alguien: mia_tarea_asignar crea el post-it en el día de esa
--     persona (con «Te la dejó Alvaro.») y le avisa; cuando la marca hecha, te avisa a ti.
--
-- Las funciones que cambian son copias de su versión vigente (tu-pagina 0015,
-- datos 0054, 0055 y 0056) con el cambio marcado. El deshacer vuelve a esas copias.
--
-- Requiere datos 0044 (bandeja_contactos), 0054, 0055 y 0056. Idempotente.
-- Prueba: tests/pruebas_0057_pglite.mjs. Deshacer: 0057_mia_equipo_deshacer.sql.
begin;

do $$
begin
    if to_regprocedure('public.mia_srv_r4_proponer(text, text, timestamptz, text, text)') is null then
        raise exception 'Falta la datos 0056 (mia_srv_r4_proponer): aplícala antes.';
    end if;
    if to_regclass('public.bandeja_contactos') is null or to_regprocedure('public.bandeja_nombre_de(text, text)') is null then
        raise exception 'Falta la datos 0044 (bandeja_contactos, bandeja_nombre_de): aplícala antes.';
    end if;
end $$;

-- ── 1 · Quién es del equipo y a quién le toca un contacto ────────────────────
create or replace function public.mia_es_del_equipo(p_user uuid, p_company text) returns boolean
language sql stable security definer set search_path = public as $$
    select exists (select 1 from public.memberships m where m.auth_user_id = p_user::text and m.company_id = p_company);
$$;
revoke execute on function public.mia_es_del_equipo(uuid, text) from public, anon, authenticated;

-- La ficha de empleado de la persona (para sus citas). null si no tiene.
create or replace function public.mia_empleado_de(p_company text, p_user uuid) returns text
language sql stable security definer set search_path = public as $$
    select nullif(m.employee_id::text, '') from public.memberships m
     where m.company_id = p_company and m.auth_user_id = p_user::text limit 1;
$$;
revoke execute on function public.mia_empleado_de(text, uuid) from public, anon, authenticated;

-- ¿Lo de este contacto le toca a esta persona?
--   · el responsable del contacto, si es ella → sí;
--   · si tiene otro responsable que usa la daily (tiene jornada) → no: es de él;
--   · sin responsable, o con uno que no usa la daily → al dueño y al admin.
-- Sin contacto (un post-it suelto) → a quien sea del equipo.
create or replace function public.mia_le_toca(p_company text, p_user uuid, p_lead text) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare
    v_resp text;
begin
    if not public.mia_es_del_equipo(p_user, p_company) then return false; end if;
    if p_lead is null then return true; end if;
    select nullif(btrim(b.responsable), '') into v_resp
      from public.bandeja_contactos b where b.company_id = p_company and b.clave = 'lead:' || p_lead;
    if v_resp = p_user::text then return true; end if;
    if v_resp is not null and exists (
        select 1 from public.mia_jornada j
          join public.memberships m on m.company_id = j.company_id and m.auth_user_id = j.auth_user_id::text
         where j.company_id = p_company and j.auth_user_id::text = v_resp) then
        return false;
    end if;
    return public.avisos_recibe(p_user, p_company);
end $$;
revoke execute on function public.mia_le_toca(text, uuid, text) from public, anon, authenticated;

-- ── 2 · Dejarle una tarea a alguien del equipo ───────────────────────────────
alter table public.asistente_tareas add column if not exists asignada_por uuid;
create index if not exists ix_asistente_tareas_asignadas on public.asistente_tareas (company_id, asignada_por)
    where asignada_por is not null;

-- La deja el dueño o el admin; aparece en el día de esa persona y le avisa.
create or replace function public.mia_tarea_asignar(
    p_company text, p_para uuid, p_titulo text, p_cuando timestamptz default null, p_detalle text default '')
returns uuid language plpgsql security definer set search_path = public as $$
declare
    v_uid uuid := auth.uid();
    v_tit text := btrim(coalesce(p_titulo, ''));
    v_det text := btrim(coalesce(p_detalle, ''));
    v_nom text;
    v_id  uuid;
begin
    if v_uid is null or not public.is_member(p_company) or not public.avisos_recibe(v_uid, p_company) then
        raise exception 'Solo el dueño o un administrador le deja tareas al equipo.' using errcode = '42501';
    end if;
    if p_para is null or p_para = v_uid or not public.mia_es_del_equipo(p_para, p_company) then
        raise exception 'Esa persona no es de tu equipo.' using errcode = '22023';
    end if;
    if char_length(v_tit) not between 1 and 120 then
        raise exception 'Escribe la tarea (hasta 120 letras).' using errcode = '22023';
    end if;
    v_nom := coalesce(public.mia_daily_nombre(v_uid), public.bandeja_nombre_de(p_company, v_uid::text));

    insert into public.asistente_tareas (company_id, auth_user_id, titulo, detalle, color, cuando, aviso_min, asignada_por)
    values (p_company, p_para, v_tit,
            left('Te la dejó ' || v_nom || '.' || case when v_det <> '' then E'\n' || v_det else '' end, 1500),
            'morado', p_cuando, case when p_cuando is null then null else 30 end, v_uid)
    returning id into v_id;

    insert into public.panel_push_events (company_id, tipo, ref, datos, not_before, estado)
    values (p_company, 'dia', 'asignada:' || v_id,
            jsonb_build_object('para', p_para::text, 'clase', 'mia',
                               'titulo', left(v_nom || ' te dejó una tarea', 120),
                               'cuerpo', left(v_tit || case when p_cuando is null then ''
                                   else ' · ' || public.mia_cuando_texto((p_cuando at time zone 'America/Lima')::date,
                                                                         (p_cuando at time zone 'America/Lima')::time) end
                                   || '. La tienes en tu día.', 300),
                               'url', '/panel/dia'),
            now(), 'pendiente')
    on conflict (company_id, tipo, ref) do nothing;
    return v_id;
end $$;
revoke execute on function public.mia_tarea_asignar(text, uuid, text, timestamptz, text) from public, anon;
grant execute on function public.mia_tarea_asignar(text, uuid, text, timestamptz, text) to authenticated;

-- Quitar una que dejaste y todavía no hizo.
create or replace function public.mia_tarea_asignada_quitar(p_id uuid) returns boolean
language plpgsql security definer set search_path = public as $$
begin
    delete from public.asistente_tareas
     where id = p_id and asignada_por = auth.uid() and hecho_at is null and public.is_member(company_id);
    return found;
end $$;
revoke execute on function public.mia_tarea_asignada_quitar(uuid) from public, anon;
grant execute on function public.mia_tarea_asignada_quitar(uuid) to authenticated;

-- Cuando la marca hecha, le avisa a quien se la dejó (una vez).
create or replace function public.mia_tg_asignada_hecha() returns trigger
language plpgsql security definer set search_path = public as $$
declare
    v_nom text;
begin
    if new.asignada_por is not null and old.hecho_at is null and new.hecho_at is not null then
        v_nom := coalesce(public.mia_daily_nombre(new.auth_user_id), public.bandeja_nombre_de(new.company_id, new.auth_user_id::text));
        insert into public.panel_push_events (company_id, tipo, ref, datos, not_before, estado)
        values (new.company_id, 'dia', 'asignada_hecha:' || new.id,
                jsonb_build_object('para', new.asignada_por::text, 'clase', 'mia',
                                   'titulo', left(v_nom || ' ya hizo: ' || new.titulo, 120),
                                   'cuerpo', 'Lo que le dejaste. Lo ves en tu daily.',
                                   'url', '/panel/dia/daily?m=cierre'),
                now(), 'pendiente')
        on conflict (company_id, tipo, ref) do nothing;
    end if;
    return null;
exception when others then
    raise warning 'mia_tg_asignada_hecha: %', sqlerrm;
    return null;
end $$;
revoke execute on function public.mia_tg_asignada_hecha() from public, anon, authenticated;

drop trigger if exists tg_mia_asignada_hecha on public.asistente_tareas;
create trigger tg_mia_asignada_hecha after update of hecho_at on public.asistente_tareas
    for each row execute function public.mia_tg_asignada_hecha();

-- ── 3 · El despachador de avisos (copia de tu-pagina 0015 + la daily y los post-its al equipo) ──

create or replace function public.panel_push_srv_pendientes()
returns jsonb language plpgsql security definer set search_path = public as $$
declare
    v_eventos jsonb;
    v_resumenes jsonb;
begin
    perform public.loyalty_srv_check();

    with vencidos as (
        update public.panel_push_events e set estado = 'enviado', enviado_at = now()
         where e.id in (select id from public.panel_push_events
                         where estado = 'pendiente' and not_before <= now()
                         order by id limit 300 for update skip locked)
        returning e.*
    )
    select coalesce(jsonb_agg(jsonb_build_object(
        'id', v.id, 'company_id', v.company_id, 'tipo', v.tipo, 'datos', v.datos, 'creado', v.creado,
        'negocio', c.name, 'modo', c.business_mode,
        -- Al equipo, el nombre y nunca el teléfono.
        'cliente', case when v.tipo in ('mi_agenda', 'recordatorio') then nullif(l.name, '')
                        else coalesce(nullif(l.name, ''), l.phone) end,
        'destinos', coalesce((
            select jsonb_agg(jsonb_build_object('id', s.id, 'endpoint', s.endpoint, 'p256dh', s.p256dh, 'auth', s.auth))
              from public.panel_push_subscriptions s
             where s.company_id = v.company_id and s.revoked_at is null
               and case when v.tipo in ('mi_agenda', 'recordatorio')
                        then public.avisos_para_equipo(s.auth_user_id, s.company_id, v.tipo, v.datos)
                        -- datos 0057: la daily y los post-its de cada uno, también al equipo.
                        else (public.avisos_recibe(s.auth_user_id, s.company_id)
                              or (v.tipo in ('dia', 'tarea') and s.auth_user_id::text = v.datos ->> 'para'
                                  and public.mia_es_del_equipo(s.auth_user_id, s.company_id)))
                             and (v.datos ->> 'para' is null or s.auth_user_id::text = v.datos ->> 'para')
                   end
               and coalesce((s.prefs ->> v.tipo)::boolean, v.tipo <> 'persona')
               -- Una mesa esperando no respeta el silencio: es el horario de la cena.
               and (v.datos ->> 'clase' = 'web_mesa' or not public.avisos_en_silencio(s.silencio_desde, s.silencio_hasta))
        ), '[]'::jsonb)
    ) order by v.id), '[]'::jsonb)
      into v_eventos
      from vencidos v
      join public.companies c on c.id = v.company_id
      left join public.leads l on l.id = v.datos ->> 'lead_id';

    with listas as (
        select s.*,
               ((now() at time zone 'America/Lima')::date + s.silencio_hasta) at time zone 'America/Lima' as fin
          from public.panel_push_subscriptions s
         where s.revoked_at is null and s.silencio_desde is not null and s.silencio_hasta is not null
           and s.silencio_desde <> s.silencio_hasta
           and (s.ultimo_resumen is null or s.ultimo_resumen < (now() at time zone 'America/Lima')::date)
           and public.avisos_recibe(s.auth_user_id, s.company_id)
    ), tocan as (
        select l.*,
               (case when l.silencio_desde > l.silencio_hasta
                     then ((now() at time zone 'America/Lima')::date - 1 + l.silencio_desde)
                     else ((now() at time zone 'America/Lima')::date + l.silencio_desde) end) at time zone 'America/Lima' as inicio
          from listas l
         where now() >= l.fin and now() < l.fin + interval '15 minutes'
    ), marcadas as (
        update public.panel_push_subscriptions s set ultimo_resumen = (now() at time zone 'America/Lima')::date
          from tocan t where s.id = t.id
        returning s.id
    )
    select coalesce(jsonb_agg(jsonb_build_object(
        'id', t.id, 'endpoint', t.endpoint, 'p256dh', t.p256dh, 'auth', t.auth,
        'negocio', c.name, 'modo', c.business_mode,
        'conteos', (select coalesce(jsonb_object_agg(x.tipo, x.n), '{}'::jsonb) from (
            select e.tipo, count(*) as n from public.panel_push_events e
             where e.company_id = t.company_id and e.estado in ('enviado', 'pendiente')
               and e.creado >= t.inicio and e.creado < t.fin
               and e.tipo not in ('mi_agenda', 'recordatorio')
               and coalesce(e.datos ->> 'clase', '') <> 'web_mesa'
               and (e.datos ->> 'para' is null or t.auth_user_id::text = e.datos ->> 'para')
               and coalesce((t.prefs ->> e.tipo)::boolean, e.tipo <> 'persona')
             group by e.tipo) x)
    )), '[]'::jsonb)
      into v_resumenes
      from tocan t join public.companies c on c.id = t.company_id
     where t.id in (select id from marcadas);

    return jsonb_build_object('eventos', v_eventos, 'resumenes', v_resumenes);
end $$;
revoke execute on function public.panel_push_srv_pendientes() from public, anon, authenticated;

-- ── 4 · La daily del equipo (copias de la 0054 con los cambios marcados) ──

create or replace function public.mia_daily_resumen(p_company text, p_user uuid, p_momento text, p_ahora timestamptz)
returns text language plpgsql stable security definer set search_path = public as $$
declare
    v_hoy date := (p_ahora at time zone 'America/Lima')::date;
    v_ini timestamptz := v_hoy::timestamp at time zone 'America/Lima';
    v_fin timestamptz := (v_hoy + 1)::timestamp at time zone 'America/Lima';
    c integer; p integer; a integer; q integer; h integer;
    partes text[] := '{}';
begin
    select count(*) filter (where t.hecho_at is null and t.cuando >= v_ini and t.cuando < v_fin),
           count(*) filter (where t.hecho_at is null and t.cuando < v_ini),
           count(*) filter (where t.hecho_at >= v_ini and t.hecho_at < v_fin)
      into p, a, h
      from public.asistente_tareas t
     where t.company_id = p_company and t.auth_user_id = p_user;

    if p_momento = 'cierre' then
        if h > 0 and p > 0 then
            return 'Marcaste ' || h || ' como ' || case when h = 1 then 'hecha' else 'hechas' end
                || ' y ' || case when p = 1 then 'queda 1' else 'quedan ' || p end || '.';
        elsif h > 0 then
            return 'Marcaste ' || h || ' como ' || case when h = 1 then 'hecha' else 'hechas' end || ' y no quedó nada de hoy.';
        elsif p > 0 then
            return case when p = 1 then 'Queda 1 pendiente de hoy.' else 'Quedan ' || p || ' pendientes de hoy.' end;
        end if;
        return 'Hoy no quedó nada pendiente.';
    end if;

    select count(*) into c from public.appointments ap
     where ap.company_id = p_company and ap.slot_start like to_char(v_hoy, 'YYYY-MM-DD') || ' %'
       and coalesce(ap.status, '') not in ('cancelled', 'no_show')
       and (public.avisos_recibe(p_user, p_company) or ap.employee_id::text = public.mia_empleado_de(p_company, p_user));
    select count(*) into q from public.crm_quedo cq
     where cq.company_id = p_company and cq.pendiente_de = 'nosotros'
       and cq.actualizado_at > p_ahora - interval '7 days'
       and public.mia_le_toca(p_company, p_user, cq.lead_id);

    if c > 0 then partes := partes || (c || ' en la agenda'); end if;
    if p > 0 then partes := partes || (p || case when p = 1 then ' pendiente' else ' pendientes' end); end if;
    if a > 0 then partes := partes || (a || case when a = 1 then ' atrasado' else ' atrasados' end); end if;
    if q > 0 then partes := partes || (q || case when q = 1 then ' chat por contestar' else ' chats por contestar' end); end if;
    return coalesce(nullif(public.mia_daily_juntar(partes), ''), 'la agenda está libre');
end $$;
revoke execute on function public.mia_daily_resumen(text, uuid, text, timestamptz) from public, anon, authenticated;

create or replace function public.mia_daily_enviar(
    j public.mia_jornada, p_momento text, p_fecha date, p_vez integer, p_vence timestamptz, p_ahora timestamptz, p_push boolean, p_wa boolean)
returns void language plpgsql security definer set search_path = public as $$
declare
    v_txt jsonb;
    v_ref text := 'daily:' || j.auth_user_id::text || ':' || p_fecha || ':' || p_momento || ':' || p_vez;
    v_url text := '/panel/dia/daily?m=' || p_momento;
begin
    v_txt := public.mia_daily_texto(p_momento, p_vez, public.mia_daily_nombre(j.auth_user_id),
                                    extract(doy from p_fecha)::int + case when p_momento = 'cierre' then 2 else 0 end,
                                    public.mia_daily_resumen(j.company_id, j.auth_user_id, p_momento, p_ahora), p_vence);
    if p_push then
        insert into public.panel_push_events (company_id, tipo, ref, datos, not_before, estado)
        values (j.company_id, 'dia', v_ref,
                jsonb_build_object('para', j.auth_user_id::text, 'clase', 'daily', 'momento', p_momento, 'vez', p_vez,
                                   'titulo', v_txt ->> 'titulo', 'cuerpo', v_txt ->> 'cuerpo', 'url', v_url),
                p_ahora, 'pendiente')
        on conflict (company_id, tipo, ref) do nothing;
    end if;
    -- Por el número de avisos de Vendemia (la cola del bot). Sin la tabla, solo push.
    if p_wa and j.whatsapp is not null and to_regclass('public.wa_avisos') is not null then
        execute 'insert into public.wa_avisos (company_id, clave, tipo, rol, destino, texto, no_antes)
                 values ($1, $2, ''recordatorio'', $6, $3, $4, $5) on conflict (clave) do nothing'
          using j.company_id, v_ref, j.whatsapp,
                '*' || (v_txt ->> 'titulo') || E'*\n' || (v_txt ->> 'cuerpo') || E'\n\nhttps://vendemias.com' || v_url || E'\n— Mia',
                p_ahora,
                case when public.avisos_recibe(j.auth_user_id, j.company_id) then 'dueno' else 'barbero' end;
    end if;
exception when others then
    -- Un aviso que falla no tumba el reloj de los demás.
    raise warning 'mia_daily_enviar: %', sqlerrm;
end $$;
revoke execute on function public.mia_daily_enviar(public.mia_jornada, text, date, integer, timestamptz, timestamptz, boolean, boolean) from public, anon, authenticated;

create or replace function public.mia_daily_tic(p_ahora timestamptz default null) returns integer
language plpgsql security definer set search_path = public as $$
declare
    v_now  timestamptz := coalesce(p_ahora, now());
    v_hoy  date := (v_now at time zone 'America/Lima')::date;
    v_dow  integer := extract(isodow from v_hoy)::int;
    j      public.mia_jornada;
    m      text;
    v_hora timestamptz;
    v_ult  text[];
    d      record;
    n      integer := 0;
begin
    -- 1 · Lo que no se abrió a tiempo, se deja pasar.
    update public.mia_daily set estado = 'saltada'
     where estado in ('avisada', 'recordada') and vence_at <= v_now;

    -- 2 · Avisar a quien le toca.
    for j in select * from public.mia_jornada where activa and v_dow = any(dias) loop
        if not public.mia_es_del_equipo(j.auth_user_id, j.company_id) then continue; end if;

        -- Con daily de inicio, el resumen de las 8:00 no sale: sería lo mismo dos veces.
        if j.momentos in ('dos', 'inicio') and not ('inicio' = any(j.pausadas))
           and (v_now at time zone 'America/Lima')::time < time '08:00' then
            insert into public.panel_push_events (company_id, tipo, ref, datos, not_before, estado)
            values (j.company_id, 'dia', 'dia:' || j.auth_user_id::text || ':' || v_hoy,
                    jsonb_build_object('para', j.auth_user_id::text, 'clase', 'daily_reemplaza'), v_now, 'cancelado')
            on conflict (company_id, tipo, ref) do nothing;
        end if;

        foreach m in array array['inicio', 'cierre'] loop
            continue when j.momentos not in ('dos', m);
            continue when m = any(j.pausadas);
            v_hora := (v_hoy + case when m = 'inicio' then j.hora_inicio else j.hora_cierre end) at time zone 'America/Lima';
            continue when v_now < v_hora or v_now >= v_hora + make_interval(mins => j.espera_min);
            -- Si cambió su jornada después de la hora, hoy no: no es para recibirlo al guardar.
            continue when j.actualizado_at > v_hora;
            continue when exists (select 1 from public.mia_daily x
                                   where x.company_id = j.company_id and x.auth_user_id = j.auth_user_id
                                     and x.fecha = v_hoy and x.momento = m);

            -- Tres saltadas seguidas: se pausa y no se vuelve a preguntar hasta que la retome.
            select array_agg(x.estado) into v_ult from (
                select estado from public.mia_daily
                 where company_id = j.company_id and auth_user_id = j.auth_user_id and momento = m and fecha < v_hoy
                 order by fecha desc limit 3) x;
            if coalesce(cardinality(v_ult), 0) = 3 and v_ult <@ array['saltada'] then
                update public.mia_jornada set pausadas = array_append(pausadas, m)
                 where company_id = j.company_id and auth_user_id = j.auth_user_id and not (m = any(pausadas));
                continue;
            end if;

            insert into public.mia_daily (company_id, auth_user_id, fecha, momento, estado, avisada_at, vence_at)
            values (j.company_id, j.auth_user_id, v_hoy, m, 'avisada', v_now, v_hora + make_interval(mins => j.espera_min))
            on conflict (company_id, auth_user_id, fecha, momento) do nothing;
            continue when not found;

            perform public.mia_daily_enviar(j, m, v_hoy, 1, v_hora + make_interval(mins => j.espera_min), v_now, j.push, true);
            n := n + 1;
        end loop;
    end loop;

    -- 3 · Un solo recordatorio. Por WhatsApp solo si no tiene push: no insistir por los dos.
    for d in
        select x.id, x.momento, x.fecha, x.vence_at, jj as jor
          from public.mia_daily x
          join public.mia_jornada jj on jj.company_id = x.company_id and jj.auth_user_id = x.auth_user_id
         where x.estado = 'avisada' and jj.recordar_min is not null
           and v_now >= x.avisada_at + make_interval(mins => jj.recordar_min)
           and v_now < x.vence_at - interval '10 minutes'
    loop
        update public.mia_daily set estado = 'recordada', recordada_at = v_now where id = d.id and estado = 'avisada';
        continue when not found;
        perform public.mia_daily_enviar(d.jor, d.momento, d.fecha, 2, d.vence_at, v_now, (d.jor).push, not (d.jor).push);
        n := n + 1;
    end loop;

    return n;
end $$;
revoke execute on function public.mia_daily_tic(timestamptz) from public, anon, authenticated;

-- ── 5 · Las reglas: lo de un contacto, a su responsable (copia de la 0055) ──

create or replace function public.mia_reglas_tic(p_ahora timestamptz default null) returns integer
language plpgsql security definer set search_path = public as $$
declare
    v_now   timestamptz := coalesce(p_ahora, now());
    v_local timestamp := v_now at time zone 'America/Lima';
    v_hoy   date := v_local::date;
    v_hora  time := v_local::time;
    -- «Ahora» para un post-it: dentro de la jornada, ahora; de noche, a las 9 del día siguiente hábil.
    v_ya    timestamptz;
    j       public.mia_jornada;
    r       record;
    v_c     timestamptz;
    n       integer := 0;
begin
    update public.mia_propuestas set estado = 'vencida' where estado = 'pendiente' and vence_at <= v_now;

    v_ya := case when v_hora between time '08:00' and time '20:00' then v_now
                 when v_hora < time '08:00' then (v_hoy + time '09:00') at time zone 'America/Lima'
                 else (v_hoy + 1 + time '09:00') at time zone 'America/Lima' end;

    for j in select * from public.mia_jornada loop
        if not public.mia_es_del_equipo(j.auth_user_id, j.company_id) then continue; end if;

        -- R1 · Acordado con fecha y sin cita ese día (ni post-it de ese contacto ese día).
        for r in
            select q.lead_id, coalesce(nullif(l.name, ''), l.phone) as nombre,
                   coalesce(nullif(btrim(q.acordado ->> 'que'), ''), 'cita') as que,
                   (q.acordado ->> 'fecha')::date as fecha,
                   case when coalesce(q.acordado ->> 'hora', '') ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then (q.acordado ->> 'hora')::time end as hora
              from public.crm_quedo q
              join public.leads l on l.id = q.lead_id
             where q.company_id = j.company_id and q.acordado is not null
               and public.mia_le_toca(j.company_id, j.auth_user_id, q.lead_id)
               and coalesce(q.acordado ->> 'fecha', '') ~ '^\d{4}-\d{2}-\d{2}$'
               and q.acordado ->> 'fecha' >= to_char(v_hoy, 'YYYY-MM-DD')
               and not exists (select 1 from public.appointments a
                                where a.lead_id = q.lead_id and a.slot_start like (q.acordado ->> 'fecha') || '%'
                                  and coalesce(a.status, '') not in ('cancelled', 'no_show'))
               and not exists (select 1 from public.asistente_tareas t
                                where t.company_id = j.company_id and t.auth_user_id = j.auth_user_id and t.lead_id = q.lead_id
                                  and (t.cuando at time zone 'America/Lima')::date = (q.acordado ->> 'fecha')::date)
        loop
            v_c := (r.fecha + coalesce(r.hora, time '09:00')) at time zone 'America/Lima';
            continue when v_c < v_now;
            if public.mia_prop_crear(j, 'R1', 'postit', 'R1:' || r.lead_id || ':' || r.fecha, r.lead_id,
                   upper(left(r.que, 1)) || substr(r.que, 2) || ' con ' || r.nombre || ' · ' || public.mia_cuando_texto(r.fecha, r.hora),
                   'Lo acordaron en el chat y no estaba en la agenda.',
                   jsonb_build_object('titulo', left(upper(left(r.que, 1)) || substr(r.que, 2) || ' con ' || r.nombre, 120),
                                      'detalle', 'Quedó acordado en el chat. Si va con cita, créala también en la agenda.',
                                      'color', 'azul', 'cuando', v_c, 'aviso_min', case when r.hora is null then null else 60 end),
                   false, v_c, v_now, true) then n := n + 1; end if;
        end loop;

        -- R2 · Te toca contestar hace más de 2 h y nadie respondió (ni hay post-it vivo de ese contacto).
        for r in
            select q.lead_id, coalesce(nullif(l.name, ''), l.phone) as nombre, q.quedo, q.hasta_ts
              from public.crm_quedo q
              join public.leads l on l.id = q.lead_id
             where q.company_id = j.company_id and q.pendiente_de = 'nosotros'
               and public.mia_le_toca(j.company_id, j.auth_user_id, q.lead_id)
               and q.hasta_ts between v_now - interval '3 days' and v_now - interval '2 hours'
               and not exists (select 1 from public.messages m
                                where m.lead_id = q.lead_id and m.role <> 'user' and m.created_ts > q.hasta_ts)
               and not exists (select 1 from public.asistente_tareas t
                                where t.company_id = j.company_id and t.auth_user_id = j.auth_user_id
                                  and t.lead_id = q.lead_id and t.hecho_at is null)
             order by q.hasta_ts
             limit 5
        loop
            if public.mia_prop_crear(j, 'R2', 'postit', 'R2:' || r.lead_id || ':' || extract(epoch from r.hasta_ts)::bigint, r.lead_id,
                   'Contestar a ' || r.nombre,
                   'Te toca a ti desde ' || public.mia_cuando_texto((r.hasta_ts at time zone 'America/Lima')::date, (r.hasta_ts at time zone 'America/Lima')::time) || ': ' || r.quedo,
                   jsonb_build_object('titulo', left('Contestar a ' || r.nombre, 120), 'detalle', r.quedo,
                                      'color', 'rojo', 'cuando', v_ya, 'aviso_min', 0),
                   false, v_now + interval '1 day', v_now, j.modo_aprobacion = 'pedir') then n := n + 1; end if;
        end loop;

        -- R3 · Mañana hay algo que se prepara (demo, reunión, visita, llamada, cotización, asesoría).
        if v_hora between time '06:00' and time '20:00' then
            for r in
                select a.id, a.lead_id, a.service, coalesce(nullif(l.name, ''), l.phone) as nombre,
                       substr(a.slot_start, 12, 5) as hora
                  from public.appointments a
                  join public.leads l on l.id = a.lead_id
                 where a.company_id = j.company_id
                   and public.mia_le_toca(j.company_id, j.auth_user_id, a.lead_id)
                   and a.slot_start like to_char(v_hoy + 1, 'YYYY-MM-DD') || ' %'
                   and coalesce(a.status, '') not in ('cancelled', 'no_show')
                   and a.service ~* '(demo|reuni|visita|llamada|cotiza|asesor|presenta)'
                   and not exists (select 1 from public.asistente_tareas t
                                    where t.company_id = j.company_id and t.auth_user_id = j.auth_user_id
                                      and t.lead_id = a.lead_id and t.hecho_at is null)
            loop
                if public.mia_prop_crear(j, 'R3', 'postit', 'R3:' || r.id, r.lead_id,
                       'Preparar: ' || r.service || ' con ' || r.nombre || ' · mañana, ' || split_part(public.mia_cuando_texto(v_hoy + 1, r.hora::time), ', ', 2),
                       'Mañana tienes ' || lower(r.service) || ' con ' || r.nombre || '.',
                       jsonb_build_object('titulo', left('Preparar: ' || r.service || ' con ' || r.nombre, 120),
                                          'detalle', 'Es mañana a las ' || r.hora || '. Repasa lo que quedó en el chat y lo que vas a mostrar.',
                                          'color', 'azul', 'cuando', greatest(v_ya, (v_hoy + time '09:00') at time zone 'America/Lima'),
                                          'aviso_min', null),
                       false, (v_hoy + 1)::timestamp at time zone 'America/Lima', v_now, false) then n := n + 1; end if;
            end loop;
        end if;

        -- Una vez al día, desde las 6:00: R5 y R6.
        continue when v_hora < time '06:00';
        insert into public.mia_reglas_dia (company_id, auth_user_id, fecha) values (j.company_id, j.auth_user_id, v_hoy)
        on conflict do nothing;
        continue when not found;

        -- R5 · Le escribimos 3 días distintos desde su último mensaje y no contesta (máx. 3 al día).
        for r in
            with cand as (
                select l.id as lead_id, coalesce(nullif(l.name, ''), l.phone) as nombre,
                       (select max(m.created_ts) from public.messages m where m.lead_id = l.id and m.role = 'user') as ult_cli
                  from public.leads l
                 where l.company_id = j.company_id and coalesce(l.status, '') <> 'lost'
                   and public.avisos_recibe(j.auth_user_id, j.company_id)
                   and exists (select 1 from public.messages m where m.lead_id = l.id and m.created_ts > v_now - interval '45 days')
                   and not exists (select 1 from public.crm_etapas e where e.company_id = l.company_id and e.lead_id = l.id
                                    and e.etapa in ('no_interesa', 'cliente', 'demo', 'bot'))
                   and not exists (select 1 from public.appointments a where a.lead_id = l.id
                                    and coalesce(a.status, '') not in ('cancelled', 'no_show'))
            ), seg as (
                select c.*,
                       (select count(distinct (m.created_ts at time zone 'America/Lima')::date) from public.messages m
                         where m.lead_id = c.lead_id and m.role <> 'user' and (c.ult_cli is null or m.created_ts > c.ult_cli)) as dias,
                       (select min(m.created_ts) from public.messages m
                         where m.lead_id = c.lead_id and m.role <> 'user' and (c.ult_cli is null or m.created_ts > c.ult_cli)) as desde,
                       (select max(m.created_ts) from public.messages m where m.lead_id = c.lead_id and m.role <> 'user') as ult_nos
                  from cand c
            )
            select * from seg
             where dias >= 3 and ult_nos < v_now - interval '2 days'
             order by ult_nos
             limit 3
        loop
            if public.mia_prop_crear(j, 'R5', 'etapa', 'R5:' || r.lead_id || ':' || extract(epoch from r.ult_nos)::bigint, r.lead_id,
                   r.nombre,
                   'Le escribimos ' || r.dias || ' días distintos desde el '
                       || public.mia_cuando_texto((r.desde at time zone 'America/Lima')::date)
                       || case when r.ult_cli is null then ' y nunca contestó.' else ' y no contesta.' end,
                   jsonb_build_object('etapa', 'no_interesa'),
                   true, v_now + interval '5 days', v_now, false) then n := n + 1; end if;
        end loop;

        -- R6 · Post-its de ayer sin hacer, si no cerraste el día (si lo cerraste, ya decidiste).
        if not exists (select 1 from public.mia_daily d where d.company_id = j.company_id and d.auth_user_id = j.auth_user_id
                        and d.fecha = v_hoy - 1 and d.momento = 'cierre' and d.estado = 'hecha') then
            for r in
                select t.id, t.titulo, t.cuando from public.asistente_tareas t
                 where t.company_id = j.company_id and t.auth_user_id = j.auth_user_id and t.hecho_at is null
                   and (t.cuando at time zone 'America/Lima')::date = v_hoy - 1
                 order by t.cuando limit 10
            loop
                if public.mia_prop_crear(j, 'R6', 'mover', 'R6:' || r.id || ':' || v_hoy, null,
                       r.titulo,
                       'Quedó de ayer sin hacer.',
                       jsonb_build_object('tarea_id', r.id, 'cuando', r.cuando + interval '1 day'),
                       false, (v_hoy + 1)::timestamp at time zone 'America/Lima', v_now, false) then n := n + 1; end if;
            end loop;
        end if;
    end loop;
    return n;
end $$;
revoke execute on function public.mia_reglas_tic(timestamptz) from public, anon, authenticated;

-- ── 6 · R4, también al responsable (copias de la 0056) ──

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
             order by q.hasta_ts
             limit greatest(least(coalesce(p_limite, 5), 20), 1)
          ) x), '[]'::jsonb);
end $$;
revoke execute on function public.mia_srv_r4_candidatos(integer) from public, anon, authenticated;
grant execute on function public.mia_srv_r4_candidatos(integer) to anon;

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
        continue when not public.mia_le_toca(p_company, j.auth_user_id, p_lead);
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

-- ── 7 · Abrir y terminar (copias de la 0054) ──

create or replace function public.mia_daily_abrir(p_company text, p_momento text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
    v_uid uuid := auth.uid();
    v_hoy date := (now() at time zone 'America/Lima')::date;
    v_ini timestamptz := v_hoy::timestamp at time zone 'America/Lima';
    v_cli boolean;
    v_ses public.mia_daily;
    v_jefe boolean;
    v_emp text;
begin
    if v_uid is null or not public.is_member(p_company) then
        raise exception 'sin_permiso' using errcode = '42501';
    end if;
    if p_momento not in ('inicio', 'cierre') then
        raise exception 'momento_invalido';
    end if;
    v_cli := coalesce(public.puede(p_company, 'clientes.ver'), false);
    v_jefe := public.avisos_recibe(v_uid, p_company);
    v_emp := public.mia_empleado_de(p_company, v_uid);

    insert into public.mia_daily (company_id, auth_user_id, fecha, momento, estado, abierta_at)
    values (p_company, v_uid, v_hoy, p_momento, 'abierta', now())
    on conflict (company_id, auth_user_id, fecha, momento) do update
       set estado = case when mia_daily.estado = 'hecha' then 'hecha' else 'abierta' end,
           abierta_at = coalesce(mia_daily.abierta_at, now())
    returning * into v_ses;

    -- Abrirla la retoma si estaba en pausa.
    update public.mia_jornada set pausadas = array_remove(pausadas, p_momento)
     where company_id = p_company and auth_user_id = v_uid and p_momento = any(pausadas);

    return jsonb_build_object(
        'hoy', v_hoy,
        'sesion', jsonb_build_object('momento', v_ses.momento, 'estado', v_ses.estado, 'parte', v_ses.parte),
        'jornada', (select to_jsonb(j) - 'company_id' - 'auth_user_id' from public.mia_jornada j
                     where j.company_id = p_company and j.auth_user_id = v_uid),
        'nombre', public.mia_daily_nombre(v_uid),
        -- El último cierre hecho: «ayer te trabó…».
        'ayer', (select jsonb_build_object('fecha', x.fecha, 'parte', x.parte) from public.mia_daily x
                  where x.company_id = p_company and x.auth_user_id = v_uid and x.momento = 'cierre'
                    and x.estado = 'hecha' and x.fecha < v_hoy
                  order by x.fecha desc limit 1),
        -- Lo que planeó esta mañana, para el cierre.
        'plan', (select x.parte from public.mia_daily x
                  where x.company_id = p_company and x.auth_user_id = v_uid and x.momento = 'inicio'
                    and x.fecha = v_hoy and x.estado = 'hecha'),
        'citas', case when v_cli or v_emp is not null then coalesce((select jsonb_agg(jsonb_build_object(
                    'hora', substr(a.slot_start, 12, 5), 'cliente', coalesce(nullif(l.name, ''), l.phone),
                    'lead_id', a.lead_id, 'servicio', a.service, 'estado', a.status) order by a.slot_start)
                  from (select * from public.appointments
                         where company_id = p_company and slot_start like to_char(v_hoy, 'YYYY-MM-DD') || ' %'
                           and coalesce(status, '') not in ('cancelled', 'no_show')
                           and (v_cli or employee_id::text = v_emp)
                         order by slot_start limit 20) a
                  left join public.leads l on l.id = a.lead_id), '[]'::jsonb) else '[]'::jsonb end,
        -- «Te toca a ti», de lo que quedó en cada chat (0053).
        'contestar', case when v_cli or not v_jefe then coalesce((select jsonb_agg(jsonb_build_object(
                    'lead_id', q.lead_id, 'nombre', coalesce(nullif(l.name, ''), l.phone), 'quedo', q.quedo)
                    order by q.actualizado_at desc)
                  from (select * from public.crm_quedo
                         where company_id = p_company and pendiente_de = 'nosotros'
                           and public.mia_le_toca(p_company, v_uid, lead_id)
                           and actualizado_at > now() - interval '7 days'
                         order by actualizado_at desc limit 8) q
                  join public.leads l on l.id = q.lead_id), '[]'::jsonb) else '[]'::jsonb end,
        -- Acordado en el chat con fecha, y sin cita ese día.
        'sin_agendar', case when v_cli or not v_jefe then coalesce((select jsonb_agg(jsonb_build_object(
                    'lead_id', q.lead_id, 'nombre', coalesce(nullif(l.name, ''), l.phone),
                    'que', q.acordado ->> 'que', 'fecha', q.acordado ->> 'fecha', 'hora', q.acordado ->> 'hora'))
                  from (select * from public.crm_quedo cq
                         where cq.company_id = p_company and cq.acordado is not null
                           and public.mia_le_toca(p_company, v_uid, cq.lead_id)
                           and coalesce(cq.acordado ->> 'fecha', '') ~ '^\d{4}-\d{2}-\d{2}$'
                           and cq.acordado ->> 'fecha' >= to_char(v_hoy, 'YYYY-MM-DD')
                           and not exists (select 1 from public.appointments a
                                            where a.lead_id = cq.lead_id
                                              and a.slot_start like (cq.acordado ->> 'fecha') || '%'
                                              and coalesce(a.status, '') not in ('cancelled', 'no_show'))
                         order by cq.acordado ->> 'fecha' limit 6) q
                  join public.leads l on l.id = q.lead_id), '[]'::jsonb) else '[]'::jsonb end,
        -- Para «lo que hiciste»: cifras del día, sin escribir nada.
        'cifras', case when v_cli then jsonb_build_object(
                    'enviados', (select count(*) from public.messages me join public.leads l on l.id = me.lead_id
                                  where l.company_id = p_company and me.role = 'owner' and me.created_ts >= v_ini),
                    'nuevos', (select count(*) from public.leads l where l.company_id = p_company and l.created_ts >= v_ini),
                    'atendidas', (select count(*) from public.appointments a
                                   where a.company_id = p_company and a.slot_start like to_char(v_hoy, 'YYYY-MM-DD') || ' %'
                                     and a.status = 'completed'))
                  else '{}'::jsonb end,
        -- datos 0057 · Tu equipo (solo dueño y admin): cómo le fue a cada uno y lo que le dejaste.
        'equipo', case when v_jefe then coalesce((
            select jsonb_agg(e order by e ->> 'nombre')
              from (select jsonb_build_object(
                        'id', m.auth_user_id,
                        'nombre', coalesce(public.mia_daily_nombre(m.auth_user_id::uuid), public.bandeja_nombre_de(p_company, m.auth_user_id)),
                        'con_daily', exists (select 1 from public.mia_jornada j
                                              where j.company_id = p_company and j.auth_user_id::text = m.auth_user_id and j.activa),
                        'inicio', (select jsonb_build_object('estado', x.estado, 'parte', x.parte) from public.mia_daily x
                                    where x.company_id = p_company and x.auth_user_id::text = m.auth_user_id
                                      and x.fecha = v_hoy and x.momento = 'inicio'),
                        'cierre', (select jsonb_build_object('estado', x.estado, 'parte', x.parte) from public.mia_daily x
                                    where x.company_id = p_company and x.auth_user_id::text = m.auth_user_id
                                      and x.fecha = v_hoy and x.momento = 'cierre'),
                        'ayer', (select jsonb_build_object('fecha', x.fecha, 'estado', x.estado, 'parte', x.parte) from public.mia_daily x
                                  where x.company_id = p_company and x.auth_user_id::text = m.auth_user_id
                                    and x.momento = 'cierre' and x.fecha < v_hoy
                                  order by x.fecha desc limit 1),
                        'asignadas', coalesce((
                            select jsonb_agg(jsonb_build_object('id', t.id, 'titulo', t.titulo, 'cuando', t.cuando, 'hecho', t.hecho_at is not null)
                                             order by t.hecho_at is not null, t.cuando nulls last)
                              from (select * from public.asistente_tareas t2
                                     where t2.company_id = p_company and t2.auth_user_id::text = m.auth_user_id and t2.asignada_por = v_uid
                                       and (t2.hecho_at is null or t2.hecho_at > now() - interval '2 days')
                                     order by t2.created_at desc limit 10) t), '[]'::jsonb)) as e
                      from public.memberships m
                     where m.company_id = p_company and m.auth_user_id <> v_uid::text
                       and m.auth_user_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                     limit 30) s), '[]'::jsonb) else '[]'::jsonb end
    );
end $$;
revoke execute on function public.mia_daily_abrir(text, text) from public, anon;
grant execute on function public.mia_daily_abrir(text, text) to authenticated;

create or replace function public.mia_daily_terminar(p_company text, p_momento text, p_parte jsonb) returns boolean
language plpgsql security definer set search_path = public as $$
declare
    v_uid uuid := auth.uid();
    v_hoy date := (now() at time zone 'America/Lima')::date;
    v_traba text;
    v_nom text;
    r record;
begin
    if v_uid is null or not public.is_member(p_company) then
        raise exception 'sin_permiso' using errcode = '42501';
    end if;
    if p_momento not in ('inicio', 'cierre') then
        raise exception 'momento_invalido';
    end if;
    if p_parte is null or jsonb_typeof(p_parte) <> 'object' or pg_column_size(p_parte) > 16000 then
        raise exception 'parte_invalido';
    end if;
    insert into public.mia_daily (company_id, auth_user_id, fecha, momento, estado, abierta_at, hecha_at, parte)
    values (p_company, v_uid, v_hoy, p_momento, 'hecha', now(), now(), p_parte)
    on conflict (company_id, auth_user_id, fecha, momento) do update
       set estado = 'hecha', hecha_at = now(), parte = excluded.parte;

    -- datos 0057: «me trabó…» le llega al dueño y al admin (una vez al día por persona).
    v_traba := left(btrim(coalesce(p_parte ->> 'trabas', '')), 200);
    if p_momento = 'cierre' and v_traba <> '' then
        v_nom := coalesce(public.mia_daily_nombre(v_uid), public.bandeja_nombre_de(p_company, v_uid::text));
        for r in select m.auth_user_id from public.memberships m
                  where m.company_id = p_company and m.role in ('owner', 'admin') and m.auth_user_id <> v_uid::text loop
            insert into public.panel_push_events (company_id, tipo, ref, datos, not_before, estado)
            values (p_company, 'dia', 'traba:' || v_uid || ':' || v_hoy || ':' || r.auth_user_id,
                    jsonb_build_object('para', r.auth_user_id, 'clase', 'mia',
                                       'titulo', left(v_nom || ' necesita una mano', 120),
                                       'cuerpo', left('Le trabó: ' || v_traba || ' Lo ves en tu daily.', 300),
                                       'url', '/panel/dia/daily?m=cierre'),
                    now(), 'pendiente')
            on conflict (company_id, tipo, ref) do nothing;
        end loop;
    end if;
    return true;
end $$;
revoke execute on function public.mia_daily_terminar(text, text, jsonb) from public, anon;
grant execute on function public.mia_daily_terminar(text, text, jsonb) to authenticated;

commit;

notify pgrst, 'reload schema';
