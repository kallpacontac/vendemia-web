-- Deshace modules/avisos/sql/0007_tareas_del_asistente.sql.
-- ⚠️ Borra TODOS los post-its del asistente. Si hay que conservarlos, copia antes:
--     create table asistente_tareas_copia as select * from public.asistente_tareas;
begin;

select cron.unschedule(jobid) from cron.job where jobname = 'vendemia-asistente-dia';

delete from public.panel_push_events where tipo in ('tarea', 'dia');
alter table public.panel_push_events drop constraint panel_push_events_tipo_chk;
alter table public.panel_push_events add constraint panel_push_events_tipo_chk
    check (tipo in ('pago', 'reserva', 'whatsapp', 'plan', 'persona', 'stock', 'por_aprobar',
                    'mi_agenda', 'recordatorio'));

drop table if exists public.asistente_tareas;
drop function if exists public.asistente_tg_tarea();
drop function if exists public.asistente_tg_tocar();
drop function if exists public.asistente_generar_dia();

-- El despachador, como lo dejó tu-pagina/0015.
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
                        else public.avisos_recibe(s.auth_user_id, s.company_id)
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
-- El despachador entra con la clave anon + x-fideliza-key (loyalty_srv_check la cierra dentro).
grant execute on function public.panel_push_srv_pendientes() to anon;

commit;
