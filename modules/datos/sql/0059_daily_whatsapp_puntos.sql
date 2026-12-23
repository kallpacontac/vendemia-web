-- ════════════════════════════════════════════════════════════════════════════
-- datos 0059 · El WhatsApp de la daily, en puntos: el estado del día (23-dic-2026)
-- ════════════════════════════════════════════════════════════════════════════
--
-- «Dale, aplica el formato en puntos» (Alvaro, 23-dic). El primer aviso de la daily por
-- WhatsApp trae el estado del día en hasta 4 puntos, solo los que tienen algo:
--
--   Inicio  · lo de la agenda (la primera, a qué hora y con quién)
--           · pendientes para hoy y atrasados
--           · lo que alguien del equipo te dejó (datos 0057)
--           · a quién te toca contestar (lo tuyo, según el responsable del contacto)
--           · lo que Mia te agendó sola, o cuántas cosas esperan tu OK
--   Cierre  · cuántas hiciste de las que tenías
--           · las que quedan, por nombre
--           · mensajes enviados y atendidos en la agenda (dueño y admin)
--           · tu equipo: quién ya cerró y quién todavía no (dueño y admin)
--
-- El recordatorio sigue siendo una frase. El push al celular no cambia (ahí no entra más).
-- También: la hora del plazo sale «11 a. m.» (no «11:00 a. m..») y «Te espero en la daily».
--
-- mia_daily_texto y mia_daily_enviar son copias de su versión vigente (0054 y 0057) con el
-- cambio marcado. Requiere la 0057. Idempotente. Deshacer: 0059_daily_whatsapp_puntos_deshacer.sql.
-- Prueba: tests/pruebas_0059_pglite.mjs.
begin;

do $$
begin
    if to_regprocedure('public.mia_le_toca(text, uuid, text)') is null then
        raise exception 'Falta la datos 0057 (mia_le_toca): aplícala antes.';
    end if;
end $$;

-- «10 a. m.», «6:30 p. m.».
create or replace function public.mia_hora_texto(p time) returns text
language sql immutable as $$
    select case when p is null then '' else
        (case when extract(hour from p)::int % 12 = 0 then 12 else extract(hour from p)::int % 12 end)::text
        || case when extract(minute from p)::int = 0 then '' else ':' || to_char(p, 'MI') end
        || case when extract(hour from p) < 12 then ' a. m.' else ' p. m.' end end
$$;

-- «Rosa y Bea», «Rosa, Bea y 3 más».
create or replace function public.mia_daily_varios(p text[], p_max integer default 2) returns text
language sql immutable as $$
    select case when coalesce(cardinality(p), 0) <= p_max then public.mia_daily_juntar(p)
                else array_to_string(p[1:p_max], ', ') || ' y ' || (cardinality(p) - p_max) || ' más' end
$$;

-- El estado del día de una persona, en puntos (máximo 4, solo lo que tiene algo).
create or replace function public.mia_daily_puntos(p_company text, p_user uuid, p_momento text, p_ahora timestamptz)
returns text[] language plpgsql stable security definer set search_path = public as $$
declare
    v_hoy  date := (p_ahora at time zone 'America/Lima')::date;
    v_ini  timestamptz := v_hoy::timestamp at time zone 'America/Lima';
    v_fin  timestamptz := (v_hoy + 1)::timestamp at time zone 'America/Lima';
    v_jefe boolean := public.avisos_recibe(p_user, p_company);
    v_emp  text := public.mia_empleado_de(p_company, p_user);
    o      text[] := '{}';
    c      integer;
    p      integer;
    a      integer;
    h      integer;
    x      text;
    v_l    text[];
    v_pri  record;
begin
    if p_momento = 'inicio' then
        -- Lo de la agenda (la del negocio para el dueño y el admin; la suya para el resto).
        select count(*) into c from public.appointments ap
         where ap.company_id = p_company and ap.slot_start like to_char(v_hoy, 'YYYY-MM-DD') || ' %'
           and coalesce(ap.status, '') not in ('cancelled', 'no_show')
           and (v_jefe or ap.employee_id::text = v_emp);
        if c > 0 then
            select substr(ap.slot_start, 12, 5) as hora, nullif(btrim(l.name), '') as nombre into v_pri
              from public.appointments ap left join public.leads l on l.id = ap.lead_id
             where ap.company_id = p_company and ap.slot_start like to_char(v_hoy, 'YYYY-MM-DD') || ' %'
               and coalesce(ap.status, '') not in ('cancelled', 'no_show')
               and (v_jefe or ap.employee_id::text = v_emp)
             order by ap.slot_start limit 1;
            x := case when v_pri.hora ~ '^([01]\d|2[0-3]):[0-5]\d$' then public.mia_hora_texto(v_pri.hora::time) end;
            o := o || (case when c = 1 then '1 en la agenda' || coalesce(': ' || x, '')
                            else c || ' en la agenda' || coalesce(', la primera a las ' || x, '') end
                       || coalesce(' con ' || v_pri.nombre, ''));
        end if;

        -- Pendientes de hoy y atrasados.
        select count(*) filter (where t.cuando >= v_ini and t.cuando < v_fin), count(*) filter (where t.cuando < v_ini)
          into p, a
          from public.asistente_tareas t
         where t.company_id = p_company and t.auth_user_id = p_user and t.hecho_at is null;
        if p > 0 or a > 0 then
            o := o || case
                when p > 0 and a > 0 then p || ' para hoy y ' || a || case when a = 1 then ' atrasado' else ' atrasados' end
                when p > 0 then p || case when p = 1 then ' pendiente para hoy' else ' pendientes para hoy' end
                else a || case when a = 1 then ' atrasado' else ' atrasados' end end;
        end if;

        -- Lo que alguien del equipo te dejó desde ayer.
        select public.mia_daily_nombre(t.asignada_por) as quien,
               array_agg('«' || left(t.titulo, 40) || '»' order by t.created_at) as tits
          into v_pri
          from public.asistente_tareas t
         where t.company_id = p_company and t.auth_user_id = p_user and t.asignada_por is not null
           and t.hecho_at is null and t.created_at > p_ahora - interval '1 day'
         group by t.asignada_por
         order by min(t.created_at) limit 1;
        if v_pri.tits is not null then
            o := o || (coalesce(v_pri.quien, 'Tu equipo') || ' te dejó ' || public.mia_daily_varios(v_pri.tits, 1));
        end if;

        -- A quién te toca contestar (lo tuyo).
        select array_agg(q.nombre order by q.actualizado_at desc) into v_l
          from (select coalesce(nullif(btrim(l.name), ''), '+' || l.phone) as nombre, cq.actualizado_at
                  from public.crm_quedo cq join public.leads l on l.id = cq.lead_id
                 where cq.company_id = p_company and cq.pendiente_de = 'nosotros'
                   and cq.actualizado_at > p_ahora - interval '7 days'
                   and public.mia_le_toca(p_company, p_user, cq.lead_id)
                 order by cq.actualizado_at desc limit 20) q;
        if v_l is not null then
            o := o || ('Te toca contestar a ' || public.mia_daily_varios(v_l, 2));
        end if;

        -- Lo que Mia te agendó sola desde anoche, o lo que espera tu OK.
        select mp.titulo into x from public.mia_propuestas mp
         where mp.company_id = p_company and mp.para = p_user and mp.regla = 'R1'
           and mp.estado in ('hecha', 'aceptada') and mp.decidida_at > p_ahora - interval '18 hours'
         order by mp.decidida_at desc limit 1;
        if x is not null then
            o := o || ('Te agendé: ' || x);
        else
            select count(*) into c from public.mia_propuestas mp
             where mp.company_id = p_company and mp.para = p_user and mp.estado = 'pendiente';
            if c > 0 then
                o := o || (c || case when c = 1 then ' cosa espera tu OK' else ' cosas esperan tu OK' end);
            end if;
        end if;
    else
        -- Cuántas hiciste de las que tenías, y cuáles quedan.
        select count(*) filter (where t.hecho_at >= v_ini and t.hecho_at < v_fin),
               count(*) filter (where t.hecho_at is null and t.cuando >= v_ini and t.cuando < v_fin)
          into h, p
          from public.asistente_tareas t
         where t.company_id = p_company and t.auth_user_id = p_user;
        if h + p > 0 then
            o := o || case
                when p = 0 then 'Hiciste ' || case when h = 1 then 'la única que tenías' else 'las ' || h || ' que tenías' end
                when h = 0 then case when p = 1 then 'Todavía no marcas la de hoy' else 'Todavía no marcas ninguna de las ' || p end
                else 'Hiciste ' || h || ' de ' || (h + p) end;
        end if;
        if p > 0 then
            select array_agg('«' || left(t.titulo, 40) || '»' order by t.cuando) into v_l
              from public.asistente_tareas t
             where t.company_id = p_company and t.auth_user_id = p_user and t.hecho_at is null
               and t.cuando >= v_ini and t.cuando < v_fin;
            o := o || (case when p = 1 then 'Queda 1: ' else 'Quedan ' || p || ': ' end || public.mia_daily_varios(v_l, 2));
        end if;

        if v_jefe then
            select count(*) into c from public.messages me join public.leads l on l.id = me.lead_id
             where l.company_id = p_company and me.role = 'owner' and me.created_ts >= v_ini and me.created_ts < v_fin;
            select count(*) into a from public.appointments ap
             where ap.company_id = p_company and ap.slot_start like to_char(v_hoy, 'YYYY-MM-DD') || ' %' and ap.status = 'completed';
            v_l := '{}';
            if c > 0 then v_l := v_l || (c || case when c = 1 then ' mensaje enviado' else ' mensajes enviados' end); end if;
            if a > 0 then v_l := v_l || (a || case when a = 1 then ' atendido en la agenda' else ' atendidos en la agenda' end); end if;
            if cardinality(v_l) > 0 then
                x := public.mia_daily_juntar(v_l);
                o := o || (upper(left(x, 1)) || substr(x, 2));
            end if;

            -- Tu equipo: quién ya cerró y quién todavía no (solo quien usa la daily).
            select array_agg(e.frase order by e.cerro desc, e.nombre) into v_l
              from (select coalesce(public.mia_daily_nombre(j.auth_user_id), 'Alguien') as nombre,
                           coalesce(d.estado = 'hecha', false) as cerro,
                           coalesce(public.mia_daily_nombre(j.auth_user_id), 'Alguien')
                               || case when d.estado = 'hecha' then ' ya cerró' else ' todavía no' end as frase
                      from public.mia_jornada j
                      join public.memberships m on m.company_id = j.company_id and m.auth_user_id = j.auth_user_id::text
                      left join public.mia_daily d on d.company_id = j.company_id and d.auth_user_id = j.auth_user_id
                                                  and d.fecha = v_hoy and d.momento = 'cierre'
                     where j.company_id = p_company and j.activa and j.auth_user_id <> p_user
                       and j.momentos in ('dos', 'cierre')
                     limit 20) e;
            if v_l is not null then
                o := o || ('Tu equipo: ' || array_to_string(v_l[1:3], ', ')
                           || case when cardinality(v_l) > 3 then ' y ' || (cardinality(v_l) - 3) || ' más' else '' end);
            end if;
        end if;
    end if;
    return o[1:4];
exception when others then
    -- Sin puntos, el aviso sale con su frase de siempre.
    raise warning 'mia_daily_puntos: %', sqlerrm;
    return '{}';
end $$;
revoke execute on function public.mia_daily_puntos(text, uuid, text, timestamptz) from public, anon, authenticated;

create or replace function public.mia_daily_texto(
    p_momento text, p_vez integer, p_nombre text, p_variante integer, p_resumen text, p_vence timestamptz)
returns jsonb language plpgsql immutable set search_path = public as $$
declare
    n  text := case when coalesce(btrim(p_nombre), '') = '' then '' else ', ' || btrim(p_nombre) end;
    r  text := coalesce(nullif(btrim(p_resumen), ''), '');
    rm text := upper(left(r, 1)) || substr(r, 2);
    lv timestamp := p_vence at time zone 'America/Lima';
    v  text := public.mia_hora_texto(lv::time);
    k  integer := abs(coalesce(p_variante, 0)) % 4;
    t  text;
    c  text;
begin
    if p_vez >= 2 then
        if p_momento = 'inicio' then
            t := 'Sigo por aquí' || n;
            c := 'Cuando tengas 3 minutos vemos el plan. Si hoy no se puede, lo dejo pasar a las ' || v;
        else
            t := '¿Lo vemos antes de terminar' || n || '?';
            c := 'Si hoy no da, no pasa nada: lo dejo a las ' || v || ' y mañana seguimos.';
        end if;
    elsif p_momento = 'inicio' then
        case k
            when 0 then t := '¿Tienes 5 minutos' || n || '?';                c := 'Armemos el día: ' || r || '. Te espero en la daily.';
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

create or replace function public.mia_daily_enviar(
    j public.mia_jornada, p_momento text, p_fecha date, p_vez integer, p_vence timestamptz, p_ahora timestamptz, p_push boolean, p_wa boolean)
returns void language plpgsql security definer set search_path = public as $$
declare
    v_txt jsonb;
    v_ref text := 'daily:' || j.auth_user_id::text || ':' || p_fecha || ':' || p_momento || ':' || p_vez;
    v_url text := '/panel/dia/daily?m=' || p_momento;
    v_pts text[];
    v_wa  text;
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
        -- datos 0059: el primer aviso lleva el estado del día en puntos; el recordatorio, solo la frase.
        if p_vez = 1 then
            v_pts := public.mia_daily_puntos(j.company_id, j.auth_user_id, p_momento, p_ahora);
        end if;
        v_wa := '*' || (v_txt ->> 'titulo') || E'*\n'
             || case when coalesce(cardinality(v_pts), 0) > 0
                     then case when p_momento = 'inicio' then 'Esto trae hoy:' else 'Así va hoy:' end
                          || E'\n• ' || array_to_string(v_pts, E'\n• ')
                     else v_txt ->> 'cuerpo' end
             || E'\n\n'
             || case when p_vez > 1 then ''
                     when p_momento = 'inicio' then 'Lo vemos aquí: '
                     else 'Cuéntame si algo te trabó; lo que quede lo paso a mañana: ' end
             || 'https://vendemias.com' || v_url || E'\n— Mia';
        execute 'insert into public.wa_avisos (company_id, clave, tipo, rol, destino, texto, no_antes)
                 values ($1, $2, ''recordatorio'', $6, $3, $4, $5) on conflict (clave) do nothing'
          using j.company_id, v_ref, j.whatsapp, v_wa,
                p_ahora,
                case when public.avisos_recibe(j.auth_user_id, j.company_id) then 'dueno' else 'barbero' end;
    end if;
exception when others then
    -- Un aviso que falla no tumba el reloj de los demás.
    raise warning 'mia_daily_enviar: %', sqlerrm;
end $$;
revoke execute on function public.mia_daily_enviar(public.mia_jornada, text, date, integer, timestamptz, timestamptz, boolean, boolean) from public, anon, authenticated;

commit;

notify pgrst, 'reload schema';
