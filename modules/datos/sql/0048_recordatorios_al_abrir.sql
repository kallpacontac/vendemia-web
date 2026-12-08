-- ═══════════════════════════════════════════════════════════════════════════════
-- 0048 · Recordatorios: por defecto salen al abrir, según el horario de atención (8-dic-2026)
--
-- Alvaro: «por defecto su horario de atención». Ahora:
--   · recordatorios_ajustes.hora = null → «Al abrir» (lo nuevo y lo de serie): cada día salen
--     desde la hora en que abre el negocio (companies.schedule) y solo mientras está abierto;
--     los días que cierra, no sale nada. Sin horario cargado, a las 9:00 como antes.
--   · hora = 0..23 → hora fija que eligió el negocio, sin horario de cierre (como en la 0047).
--   · recordatorios_ajustes_leer devuelve además abre / cierra (minutos, lo más temprano y lo
--     más tarde de la semana) para que el panel avise, sin impedirlo, si la hora fija cae fuera.
--   · Las filas con hora = 9 (el valor de serie de la 0047, corrida hoy) pasan a «Al abrir».
--
-- Mismo criterio de medianoche que lib/panel/medianoche.ts: si un día cierra a la misma hora
-- o antes de abrir, cierra al día siguiente (cierra pasa de 1440).
--
-- APLICAR: después de la 0047. Idempotente. Prueba: tests/pruebas_0046_pglite.mjs (cubre 0046–0048).
-- Deshacer: 0048_recordatorios_al_abrir_deshacer.sql y luego volver a correr la 0047.
-- ═══════════════════════════════════════════════════════════════════════════════

alter table public.recordatorios_ajustes alter column hora drop not null;
alter table public.recordatorios_ajustes alter column hora drop default;
update public.recordatorios_ajustes set hora = null where hora = 9;

-- El tramo de un día del horario del negocio: {abre, cierra} en minutos, {cerrado: true},
-- o null si el negocio no tiene horario cargado (o no se puede leer).
create or replace function public.recordatorio_tramo(p_company text, p_dia date)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
    s jsonb;
    d jsonb;
    v_abre integer;
    v_cierra integer;
begin
    begin
        s := nullif(btrim(coalesce((select co.schedule from public.companies co where co.id = p_company), '')), '')::jsonb;
    exception when others then s := null; end;
    if s is null or jsonb_typeof(s) <> 'object' or s = '{}'::jsonb then return null; end if;

    d := s -> (array['sunday','monday','tuesday','wednesday','thursday','friday','saturday'])[extract(dow from p_dia)::integer + 1];
    if d is null or jsonb_typeof(d) <> 'object' or coalesce((d->>'closed')::boolean, false)
       or coalesce(d->>'open', '') = '' or coalesce(d->>'close', '') = '' then
        return jsonb_build_object('cerrado', true);
    end if;
    v_abre   := split_part(d->>'open', ':', 1)::integer * 60 + coalesce(nullif(split_part(d->>'open', ':', 2), ''), '0')::integer;
    v_cierra := split_part(d->>'close', ':', 1)::integer * 60 + coalesce(nullif(split_part(d->>'close', ':', 2), ''), '0')::integer;
    if v_cierra <= v_abre then v_cierra := v_cierra + 1440; end if;
    return jsonb_build_object('abre', v_abre, 'cierra', v_cierra);
exception when others then
    return null;
end $$;
revoke execute on function public.recordatorio_tramo(text, date) from public, anon, authenticated;

-- Lo más temprano que abre y lo más tarde que cierra en la semana (para el aviso del panel).
create or replace function public.recordatorio_horario_semana(p_company text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
    v_abre integer;
    v_cierra integer;
    t jsonb;
    i integer;
begin
    -- Una semana cualquiera: 2026-12-06 es domingo.
    for i in 0..6 loop
        t := public.recordatorio_tramo(p_company, date '2026-12-06' + i);
        if t is null then return null; end if;
        continue when t ? 'cerrado';
        v_abre   := least(v_abre, (t->>'abre')::integer);
        v_cierra := greatest(v_cierra, (t->>'cierra')::integer);
    end loop;
    if v_abre is null then return null; end if;
    return jsonb_build_object('abre', v_abre, 'cierra', v_cierra);
end $$;
revoke execute on function public.recordatorio_horario_semana(text) from public, anon, authenticated;

create or replace function public.recordatorios_ajustes_leer(p_company text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
    v_rol text := public.rol_en(p_company);
    a     public.recordatorios_ajustes;
    v_pend integer := 0;
    v_sem  jsonb;
begin
    if v_rol is null then raise exception 'No tienes acceso a este negocio.'; end if;
    select * into a from public.recordatorios_ajustes where company_id = p_company;
    if v_rol in ('dueno', 'admin') and coalesce(a.modo, 'apagado') <> 'apagado' then
        select count(*) into v_pend from public.recordatorios_pendientes_de(p_company, public.recordatorio_hoy());
    end if;
    v_sem := public.recordatorio_horario_semana(p_company);
    return jsonb_build_object(
        'modo',          coalesce(a.modo, 'apagado'),
        'dias',          coalesce(a.dias, 45),
        'mensaje',       coalesce(a.mensaje, ''),
        'mensaje_serie', public.recordatorio_mensaje_serie(),
        'tope_diario',   coalesce(a.tope_diario, 30),
        'hora',          a.hora,                    -- null = al abrir
        'abre',          v_sem->'abre',             -- null = sin horario cargado
        'cierra',        v_sem->'cierra',
        'puede',         v_rol in ('dueno', 'admin'),
        'pendientes',    v_pend,
        'enviados_hoy',  (select count(*) from public.recordatorios r
                           where r.company_id = p_company and r.estado = 'enviado' and r.dia = public.recordatorio_hoy()),
        'enviados_7d',   (select count(*) from public.recordatorios r
                           where r.company_id = p_company and r.estado = 'enviado' and r.dia > public.recordatorio_hoy() - 7)
    );
end $$;

-- p_hora null = al abrir; 0..23 = hora fija.
create or replace function public.recordatorios_ajustes_guardar(p_company text, p_modo text, p_dias integer,
                                                               p_mensaje text, p_tope integer, p_hora integer)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
    if p_hora is not null and (p_hora < 0 or p_hora > 23) then raise exception 'La hora va de 0 a 23.'; end if;
    perform public.recordatorios_ajustes_guardar(p_company, p_modo, p_dias, p_mensaje, p_tope);
    update public.recordatorios_ajustes set hora = p_hora where company_id = p_company;
    return public.recordatorios_ajustes_leer(p_company);
end $$;

create or replace function public.recordatorios_encolar(p_hoy date, p_hora integer)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
    a        record;
    p        record;
    t        jsonb;
    v_id     uuid;
    v_cmd    uuid;
    v_hechos integer;
    v_total  integer := 0;
    v_negocios integer := 0;
begin
    for a in
        select r.* from public.recordatorios_ajustes r
         where r.modo = 'automatico' and r.autor is not null
           -- Quien firma sigue siendo dueño o administrador de ese negocio.
           and exists (select 1 from public.memberships m
                        where m.company_id = r.company_id and m.auth_user_id = r.autor::text and m.role in ('owner', 'admin'))
    loop
        if a.hora is not null then
            continue when a.hora > p_hora;                       -- hora fija: desde esa hora
        else
            t := public.recordatorio_tramo(a.company_id, p_hoy);
            if t is null then
                continue when p_hora < 9;                        -- sin horario cargado: desde las 9
            else
                continue when t ? 'cerrado';                     -- hoy no abre: hoy no sale
                continue when p_hora * 60 < (t->>'abre')::integer
                           or p_hora * 60 >= (t->>'cierra')::integer;   -- solo con el negocio abierto
            end if;
        end if;

        v_negocios := v_negocios + 1;
        select count(*) into v_hechos from public.recordatorios
         where company_id = a.company_id and modo = 'automatico' and dia = p_hoy;

        for p in select * from public.recordatorios_pendientes_de(a.company_id, p_hoy)
                 limit greatest(a.tope_diario - v_hechos, 0)
        loop
            v_id := null;
            insert into public.recordatorios (company_id, lead_id, catalog_id, appointment_id, vence, estado, modo, texto, hecho_por, dia)
            values (a.company_id, p.lead_id, p.catalog_id, p.appointment_id, p.vence, 'enviado', 'automatico', p.texto, a.autor, p_hoy)
            on conflict (company_id, appointment_id, catalog_id) do nothing
            returning id into v_id;
            continue when v_id is null;

            insert into public.commands (company_id, type, payload, created_by)
            values (a.company_id, 'send_message',
                    jsonb_build_object('lead_id', p.lead_id, 'text', p.texto, 'client_msg_id', 'recordatorio-' || v_id::text),
                    a.autor)
            returning id into v_cmd;
            update public.recordatorios set comando_id = v_cmd where id = v_id;
            v_total := v_total + 1;
        end loop;
    end loop;
    return jsonb_build_object('negocios', v_negocios, 'encolados', v_total);
end $$;
revoke execute on function public.recordatorios_encolar(date, integer) from public, anon, authenticated;
