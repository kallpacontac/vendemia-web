-- Deshace datos 0058: vuelve a las versiones de la 0057 (R4) y la 0056 (leer), quita el
-- disparador, las funciones nuevas y la columna prioridad. Los seguimientos agregados a mano
-- siguen en la cola como cualquier R4.
begin;

drop trigger if exists tg_mia_propuesta_prioridad on public.mia_propuestas;
drop function if exists public.mia_tg_propuesta_prioridad();
drop function if exists public.mia_seguimiento_agregar(text, text, text, text, boolean);
drop function if exists public.mia_propuesta_priorizar(uuid, boolean);

-- Copia de la 0057.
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

-- Copia de la 0056.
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

drop function if exists public.mia_lead_prioridad(text, text);
alter table public.mia_propuestas drop column if exists prioridad;

commit;
notify pgrst, 'reload schema';
