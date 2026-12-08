-- ═══════════════════════════════════════════════════════════════════════════════
-- 0047 · Recordatorios: la hora del envío automático la elige el negocio (8-dic-2026)
--
-- La 0046 los mandaba a las 9:00 porque el cron de Vercel corre una vez al día. Ahora:
--   · recordatorios_ajustes.hora (7 a 18, de serie 9): desde esa hora salen, hasta las 19:00.
--   · pg_cron (ya activo por avisos 0001) corre cada hora `recordatorios_encolar_cron()`.
--     El cron de Vercel de las 9:00 sigue llamando a recordatorios_srv_encolar(): si los dos
--     corren, no se manda dos veces (tope del día + una fila por visita y servicio).
--   · recordatorios_ajustes_guardar con p_hora (la de la 0046, sin hora, se queda igual).
--
-- APLICAR: después de la 0046. Idempotente. Prueba: tests/pruebas_0046_pglite.mjs (cubre las dos).
-- Deshacer: 0047_recordatorios_hora_deshacer.sql.
-- ═══════════════════════════════════════════════════════════════════════════════

alter table public.recordatorios_ajustes add column if not exists hora integer not null default 9;
do $$ begin
    alter table public.recordatorios_ajustes add constraint recordatorios_hora_chk check (hora between 7 and 18);
exception when duplicate_object then null; end $$;

create or replace function public.recordatorios_ajustes_leer(p_company text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
    v_rol text := public.rol_en(p_company);
    a     public.recordatorios_ajustes;
    v_pend integer := 0;
begin
    if v_rol is null then raise exception 'No tienes acceso a este negocio.'; end if;
    select * into a from public.recordatorios_ajustes where company_id = p_company;
    if v_rol in ('dueno', 'admin') and coalesce(a.modo, 'apagado') <> 'apagado' then
        select count(*) into v_pend from public.recordatorios_pendientes_de(p_company, public.recordatorio_hoy());
    end if;
    return jsonb_build_object(
        'modo',          coalesce(a.modo, 'apagado'),
        'dias',          coalesce(a.dias, 45),
        'mensaje',       coalesce(a.mensaje, ''),
        'mensaje_serie', public.recordatorio_mensaje_serie(),
        'tope_diario',   coalesce(a.tope_diario, 30),
        'hora',          coalesce(a.hora, 9),
        'puede',         v_rol in ('dueno', 'admin'),
        'pendientes',    v_pend,
        'enviados_hoy',  (select count(*) from public.recordatorios r
                           where r.company_id = p_company and r.estado = 'enviado' and r.dia = public.recordatorio_hoy()),
        'enviados_7d',   (select count(*) from public.recordatorios r
                           where r.company_id = p_company and r.estado = 'enviado' and r.dia > public.recordatorio_hoy() - 7)
    );
end $$;

create or replace function public.recordatorios_ajustes_guardar(p_company text, p_modo text, p_dias integer,
                                                               p_mensaje text, p_tope integer, p_hora integer)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
    if p_hora is null or p_hora < 7 or p_hora > 18 then raise exception 'La hora va de 7:00 a 18:00.'; end if;
    perform public.recordatorios_ajustes_guardar(p_company, p_modo, p_dias, p_mensaje, p_tope);
    update public.recordatorios_ajustes set hora = p_hora where company_id = p_company;
    return public.recordatorios_ajustes_leer(p_company);
end $$;

-- El corazón del automático, sin comprobar quién llama: solo lo usan el cron de pg_cron
-- (recordatorios_encolar_cron) y el de Vercel (recordatorios_srv_encolar, con su clave).
create or replace function public.recordatorios_encolar(p_hoy date, p_hora integer)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
    a        record;
    p        record;
    v_id     uuid;
    v_cmd    uuid;
    v_hechos integer;
    v_total  integer := 0;
    v_negocios integer := 0;
begin
    if p_hora < 7 or p_hora >= 19 then
        return jsonb_build_object('omitido', 'fuera de horario (hasta las 19:00 de Lima)');
    end if;

    for a in
        select r.* from public.recordatorios_ajustes r
         where r.modo = 'automatico' and r.autor is not null
           and coalesce(r.hora, 9) <= p_hora
           -- Quien firma sigue siendo dueño o administrador de ese negocio.
           and exists (select 1 from public.memberships m
                        where m.company_id = r.company_id and m.auth_user_id = r.autor::text and m.role in ('owner', 'admin'))
    loop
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

create or replace function public.recordatorios_encolar_cron()
returns jsonb language sql security definer set search_path = public as $$
    select public.recordatorios_encolar(public.recordatorio_hoy(), public.recordatorio_hora())
$$;
revoke execute on function public.recordatorios_encolar_cron() from public, anon, authenticated;

create or replace function public.recordatorios_srv_encolar()
returns jsonb language plpgsql security definer set search_path = public as $$
begin
    perform public.loyalty_srv_check();
    return public.recordatorios_encolar(public.recordatorio_hoy(), public.recordatorio_hora());
end $$;
revoke execute on function public.recordatorios_srv_encolar() from public, authenticated;
grant  execute on function public.recordatorios_srv_encolar() to anon;

revoke execute on function public.recordatorios_ajustes_guardar(text, text, integer, text, integer, integer) from public, anon;
grant  execute on function public.recordatorios_ajustes_guardar(text, text, integer, text, integer, integer) to authenticated;

-- Cada hora, a los 2 minutos. Sin pg_cron (pruebas locales), se omite.
do $$ begin
    perform cron.unschedule(jobid) from cron.job where jobname = 'vendemia-recordatorios';
    perform cron.schedule('vendemia-recordatorios', '2 * * * *', $c$select public.recordatorios_encolar_cron()$c$);
exception when invalid_schema_name or undefined_table or undefined_function then
    raise notice 'Sin pg_cron: los recordatorios automáticos salen solo con el cron de Vercel (9:00).';
end $$;
