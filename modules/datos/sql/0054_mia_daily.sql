-- ════════════════════════════════════════════════════════════════════════════
-- datos 0054 · La daily de Mia: inicio y cierre de la jornada (21-dic-2026)
-- ════════════════════════════════════════════════════════════════════════════
--
-- «Sesiones de status según la jornada, una al inicio y otra al término… lo que
-- se hizo, lo pendiente y lo que trabó» y «el aviso por celular y WhatsApp, que se
-- sienta como un miembro del equipo, no genérico… con un deadline para no estar
-- preguntando a cada rato» (Alvaro, 21-dic). Ver docs/mia-proactiva-daily-y-disparadores.md.
--
--   · mia_jornada   la jornada de cada persona en cada negocio: qué momentos (los dos,
--                   solo inicio, solo cierre), a qué hora, qué días, por dónde avisa
--                   (push, WhatsApp a su número), si recuerda una vez, cuánto espera
--                   antes de dejarlo pasar, y cómo actúa Mia (automático = solo lo
--                   crítico pide permiso; o pedir permiso siempre). La escribe la
--                   persona (RLS: solo la suya).
--   · mia_daily     una fila por persona, día y momento: avisada → recordada →
--                   abierta → hecha, o saltada si venció. Guarda el parte (plan,
--                   hecho, lo que quedó, lo que trabó). Se lee con RLS, se escribe
--                   por mia_daily_abrir / mia_daily_terminar.
--   · mia_daily_tic()  cada 5 min (pg_cron): avisa a quien le toca (push por la cola
--                   de avisos, tipo 'dia' con clase 'daily'; WhatsApp por la cola del
--                   número de avisos, wa_avisos), recuerda UNA vez, vence lo que no
--                   se abrió, y tras 3 saltadas seguidas pausa ese momento (no vuelve
--                   a preguntar hasta que la persona lo retome).
--   · Con daily de inicio, el resumen de las 8:00 (avisos 0007) no sale ese día:
--     sería preguntar lo mismo dos veces.
--
-- Requiere avisos 0001–0007 (panel_push_events, avisos_recibe, asistente_tareas),
-- datos 0041 (puede) y 0053 (crm_quedo). WhatsApp: la 0048 del bot (wa_avisos); sin
-- ella, solo push. Idempotente. Deshacer: 0054_mia_daily_deshacer.sql.
begin;

do $$
begin
    if to_regclass('public.panel_push_events') is null or to_regclass('public.asistente_tareas') is null then
        raise exception 'Faltan los avisos 0001–0007 (panel_push_events, asistente_tareas): aplícalos antes.';
    end if;
    if to_regclass('public.crm_quedo') is null then
        raise exception 'Falta la datos 0053 (crm_quedo): aplícala antes.';
    end if;
end $$;

-- ── 1 · La jornada de cada persona ───────────────────────────────────────────
create table if not exists public.mia_jornada (
    company_id      text not null references public.companies(id) on delete cascade,
    auth_user_id    uuid not null default auth.uid(),
    activa          boolean not null default true,
    momentos        text not null default 'dos' check (momentos in ('dos', 'inicio', 'cierre')),
    hora_inicio     time not null default '09:00',
    hora_cierre     time not null default '18:30',
    dias            smallint[] not null default '{1,2,3,4,5,6}'
                    check (dias <@ '{1,2,3,4,5,6,7}'::smallint[] and cardinality(dias) between 1 and 7),
    push            boolean not null default true,
    -- Su número, con código de país. null = sin WhatsApp.
    whatsapp        text check (whatsapp is null or whatsapp ~ '^\d{8,15}$'),
    -- Un solo recordatorio, a los X min del aviso. null = no recordar.
    recordar_min    integer default 30 check (recordar_min is null or recordar_min between 10 and 240),
    -- El deadline: si no la abre en X min, se deja pasar y no se vuelve a preguntar ese día.
    espera_min      integer not null default 120 check (espera_min between 30 and 720),
    -- auto = Mia hace lo de rutina sola y solo lo crítico (mensajes a clientes, descartar,
    -- mover citas) pide permiso. pedir = todo pide permiso. Lo usan las reglas (fase 2).
    modo_aprobacion text not null default 'auto' check (modo_aprobacion in ('auto', 'pedir')),
    -- Momentos en pausa tras 3 saltadas seguidas. Abrir la daily los retoma.
    pausadas        text[] not null default '{}' check (pausadas <@ '{inicio,cierre}'::text[]),
    actualizado_at  timestamptz not null default now(),
    primary key (company_id, auth_user_id),
    check (hora_inicio < hora_cierre),
    check (recordar_min is null or recordar_min < espera_min)
);

alter table public.mia_jornada enable row level security;
grant select, insert, update, delete on public.mia_jornada to authenticated;
drop policy if exists p_mia_jornada_own on public.mia_jornada;
create policy p_mia_jornada_own on public.mia_jornada
    for all to authenticated
    using (auth_user_id = auth.uid() and public.is_member(company_id))
    with check (auth_user_id = auth.uid() and public.is_member(company_id));

create or replace function public.mia_jornada_tg_tocar() returns trigger language plpgsql as $$
begin
    -- Si no se puso a mano (las pruebas), es ahora.
    if new.actualizado_at is not distinct from old.actualizado_at then new.actualizado_at := now(); end if;
    return new;
end $$;
drop trigger if exists tg_mia_jornada_tocar on public.mia_jornada;
create trigger tg_mia_jornada_tocar before update on public.mia_jornada
    for each row execute function public.mia_jornada_tg_tocar();

-- ── 2 · Cada daily ───────────────────────────────────────────────────────────
create table if not exists public.mia_daily (
    id            uuid primary key default gen_random_uuid(),
    company_id    text not null references public.companies(id) on delete cascade,
    auth_user_id  uuid not null,
    fecha         date not null,
    momento       text not null check (momento in ('inicio', 'cierre')),
    estado        text not null default 'abierta' check (estado in ('avisada', 'recordada', 'abierta', 'hecha', 'saltada')),
    avisada_at    timestamptz,
    recordada_at  timestamptz,
    vence_at      timestamptz,
    abierta_at    timestamptz,
    hecha_at      timestamptz,
    parte         jsonb not null default '{}'::jsonb
                  check (jsonb_typeof(parte) = 'object' and pg_column_size(parte) <= 16000),
    unique (company_id, auth_user_id, fecha, momento)
);
create index if not exists ix_mia_daily_vivas on public.mia_daily (vence_at) where estado in ('avisada', 'recordada');

alter table public.mia_daily enable row level security;
revoke all on public.mia_daily from anon, authenticated;
grant select on public.mia_daily to authenticated;
drop policy if exists p_mia_daily_own on public.mia_daily;
create policy p_mia_daily_own on public.mia_daily
    for select to authenticated
    using (auth_user_id = auth.uid() and public.is_member(company_id));

-- ── 3 · Lo que dice el aviso: como alguien del equipo, y no siempre igual ────
-- p_vez 1 = el aviso, 2 = el recordatorio. p_resumen ya viene armado.
create or replace function public.mia_daily_texto(
    p_momento text, p_vez integer, p_nombre text, p_variante integer, p_resumen text, p_vence timestamptz)
returns jsonb language plpgsql immutable set search_path = public as $$
declare
    n  text := case when coalesce(btrim(p_nombre), '') = '' then '' else ', ' || btrim(p_nombre) end;
    r  text := coalesce(nullif(btrim(p_resumen), ''), '');
    rm text := upper(left(r, 1)) || substr(r, 2);
    lv timestamp := p_vence at time zone 'America/Lima';
    v  text := to_char(lv, 'FMHH12:MI') || case when extract(hour from lv) < 12 then ' a. m.' else ' p. m.' end;
    k  integer := abs(coalesce(p_variante, 0)) % 4;
    t  text;
    c  text;
begin
    if p_vez >= 2 then
        if p_momento = 'inicio' then
            t := 'Sigo por aquí' || n;
            c := 'Cuando tengas 3 minutos vemos el plan. Si hoy no se puede, lo dejo a las ' || v || '.';
        else
            t := '¿Lo vemos antes de terminar' || n || '?';
            c := 'Si hoy no da, no pasa nada: lo dejo a las ' || v || ' y mañana seguimos.';
        end if;
    elsif p_momento = 'inicio' then
        case k
            when 0 then t := '¿Tienes 5 minutos' || n || '?';                c := 'Armemos el día: ' || r || '. Te espero en Mi día.';
            when 1 then t := 'Buenos días' || n || '. ¿Vemos el plan?';      c := rm || '. Elegimos lo de hoy y arrancas.';
            when 2 then t := 'Antes de arrancar, ¿lo revisamos juntos?';     c := 'Ya ordené lo de hoy: ' || r || '.';
            else        t := 'Juntémonos un toque para ordenar el día';      c := rm || '. Son 3 minutos.';
        end case;
    else
        case k
            when 0 then t := '¿Tienes unos minutos? Hay que revisar cómo quedaron las tareas'; c := rm || ' Cuéntame si algo te trabó.';
            when 1 then t := '¿Cerramos el día' || n || '?';                  c := rm || ' Lo que quede lo paso a mañana con un toque.';
            when 2 then t := 'Antes de irte' || n || ', ¿cómo te fue hoy?';       c := rm || ' Son 3 minutos.';
            else        t := 'Hagamos el corte del día';                       c := 'Qué salió, qué falta y si algo te trabó. ' || rm;
        end case;
    end if;
    return jsonb_build_object('titulo', left(t, 120), 'cuerpo', left(btrim(c), 300));
end $$;
revoke execute on function public.mia_daily_texto(text, integer, text, integer, text, timestamptz) from public, anon, authenticated;

-- «3, 2 y 1»: las partes con comas y una «y» al final.
create or replace function public.mia_daily_juntar(p text[]) returns text
language sql immutable as $$
    select case coalesce(cardinality(p), 0)
        when 0 then ''
        when 1 then p[1]
        else array_to_string(p[1:cardinality(p) - 1], ', ') || ' y ' || p[cardinality(p)] end
$$;
revoke execute on function public.mia_daily_juntar(text[]) from public, anon, authenticated;

-- El resumen del aviso, con lo que hay en la base (sin IA).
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
       and coalesce(ap.status, '') not in ('cancelled', 'no_show');
    select count(*) into q from public.crm_quedo cq
     where cq.company_id = p_company and cq.pendiente_de = 'nosotros'
       and cq.actualizado_at > p_ahora - interval '7 days';

    if c > 0 then partes := partes || (c || ' en la agenda'); end if;
    if p > 0 then partes := partes || (p || case when p = 1 then ' pendiente' else ' pendientes' end); end if;
    if a > 0 then partes := partes || (a || case when a = 1 then ' atrasado' else ' atrasados' end); end if;
    if q > 0 then partes := partes || (q || case when q = 1 then ' chat por contestar' else ' chats por contestar' end); end if;
    return coalesce(nullif(public.mia_daily_juntar(partes), ''), 'la agenda está libre');
end $$;
revoke execute on function public.mia_daily_resumen(text, uuid, text, timestamptz) from public, anon, authenticated;

-- El nombre de pila, para hablarle por su nombre. null si no hay.
create or replace function public.mia_daily_nombre(p_user uuid) returns text
language plpgsql stable security definer set search_path = public as $$
declare
    v text;
begin
    select nullif(split_part(btrim(coalesce(u.raw_user_meta_data ->> 'full_name', u.raw_user_meta_data ->> 'name', '')), ' ', 1), '')
      into v from auth.users u where u.id = p_user;
    return left(v, 30);
exception when others then
    return null;
end $$;
revoke execute on function public.mia_daily_nombre(uuid) from public, anon, authenticated;

-- Manda un aviso de la daily por los canales de la persona.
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
                 values ($1, $2, ''recordatorio'', ''dueno'', $3, $4, $5) on conflict (clave) do nothing'
          using j.company_id, v_ref, j.whatsapp,
                '*' || (v_txt ->> 'titulo') || E'*\n' || (v_txt ->> 'cuerpo') || E'\n\nhttps://vendemias.com' || v_url || E'\n— Mia',
                p_ahora;
    end if;
exception when others then
    -- Un aviso que falla no tumba el reloj de los demás.
    raise warning 'mia_daily_enviar: %', sqlerrm;
end $$;
revoke execute on function public.mia_daily_enviar(public.mia_jornada, text, date, integer, timestamptz, timestamptz, boolean, boolean) from public, anon, authenticated;

-- ── 4 · El reloj ─────────────────────────────────────────────────────────────
-- p_ahora solo para las pruebas.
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
        if not public.avisos_recibe(j.auth_user_id, j.company_id) then continue; end if;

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

-- ── 5 · Abrir y terminar, desde el panel ─────────────────────────────────────
-- Abre (o retoma) la daily de hoy y trae lo que necesita la pantalla, ya armado.
create or replace function public.mia_daily_abrir(p_company text, p_momento text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
    v_uid uuid := auth.uid();
    v_hoy date := (now() at time zone 'America/Lima')::date;
    v_ini timestamptz := v_hoy::timestamp at time zone 'America/Lima';
    v_cli boolean;
    v_ses public.mia_daily;
begin
    if v_uid is null or not public.is_member(p_company) then
        raise exception 'sin_permiso' using errcode = '42501';
    end if;
    if p_momento not in ('inicio', 'cierre') then
        raise exception 'momento_invalido';
    end if;
    v_cli := coalesce(public.puede(p_company, 'clientes.ver'), false);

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
        'citas', case when v_cli then coalesce((select jsonb_agg(jsonb_build_object(
                    'hora', substr(a.slot_start, 12, 5), 'cliente', coalesce(nullif(l.name, ''), l.phone),
                    'lead_id', a.lead_id, 'servicio', a.service, 'estado', a.status) order by a.slot_start)
                  from (select * from public.appointments
                         where company_id = p_company and slot_start like to_char(v_hoy, 'YYYY-MM-DD') || ' %'
                           and coalesce(status, '') not in ('cancelled', 'no_show')
                         order by slot_start limit 20) a
                  left join public.leads l on l.id = a.lead_id), '[]'::jsonb) else '[]'::jsonb end,
        -- «Te toca a ti», de lo que quedó en cada chat (0053).
        'contestar', case when v_cli then coalesce((select jsonb_agg(jsonb_build_object(
                    'lead_id', q.lead_id, 'nombre', coalesce(nullif(l.name, ''), l.phone), 'quedo', q.quedo)
                    order by q.actualizado_at desc)
                  from (select * from public.crm_quedo
                         where company_id = p_company and pendiente_de = 'nosotros'
                           and actualizado_at > now() - interval '7 days'
                         order by actualizado_at desc limit 8) q
                  join public.leads l on l.id = q.lead_id), '[]'::jsonb) else '[]'::jsonb end,
        -- Acordado en el chat con fecha, y sin cita ese día.
        'sin_agendar', case when v_cli then coalesce((select jsonb_agg(jsonb_build_object(
                    'lead_id', q.lead_id, 'nombre', coalesce(nullif(l.name, ''), l.phone),
                    'que', q.acordado ->> 'que', 'fecha', q.acordado ->> 'fecha', 'hora', q.acordado ->> 'hora'))
                  from (select * from public.crm_quedo cq
                         where cq.company_id = p_company and cq.acordado is not null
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
                  else '{}'::jsonb end
    );
end $$;
revoke execute on function public.mia_daily_abrir(text, text) from public, anon;
grant execute on function public.mia_daily_abrir(text, text) to authenticated;

-- Guarda el parte y la da por hecha.
create or replace function public.mia_daily_terminar(p_company text, p_momento text, p_parte jsonb) returns boolean
language plpgsql security definer set search_path = public as $$
declare
    v_uid uuid := auth.uid();
    v_hoy date := (now() at time zone 'America/Lima')::date;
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
    return true;
end $$;
revoke execute on function public.mia_daily_terminar(text, text, jsonb) from public, anon;
grant execute on function public.mia_daily_terminar(text, text, jsonb) to authenticated;

-- ── 6 · Cada 5 minutos ───────────────────────────────────────────────────────
do $$
begin
    if to_regprocedure('cron.schedule(text,text,text)') is not null then
        perform cron.unschedule(jobid) from cron.job where jobname = 'vendemia-mia-daily';
        perform cron.schedule('vendemia-mia-daily', '*/5 * * * *', 'select public.mia_daily_tic()');
    end if;
end $$;

commit;

notify pgrst, 'reload schema';

-- Comprobar (debe dar 2, 1 y 1):
--   select count(*) from information_schema.tables where table_name in ('mia_jornada', 'mia_daily');
--   select count(*) from cron.job where jobname = 'vendemia-mia-daily';
--   select count(*) from pg_proc where proname = 'mia_daily_abrir';
