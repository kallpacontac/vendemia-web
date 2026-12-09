-- Deshacer 0050 · recordatorios sucesivos. Después, volver a correr la 0049 (sus funciones con la
-- fila única de antes). Se pierden los 2.º y 3.º recordatorios ya guardados; los primeros quedan.
delete from public.recordatorios where intento > 1;
drop index if exists public.recordatorios_visita_intento_uq;
do $$ begin
    alter table public.recordatorios add constraint recordatorios_company_id_appointment_id_catalog_id_key
        unique (company_id, appointment_id, catalog_id);
exception when duplicate_object or duplicate_table then null; end $$;
alter table public.recordatorios drop column if exists intento;
alter table public.recordatorios_ajustes drop constraint if exists recordatorios_repetir_chk;
alter table public.recordatorios_ajustes drop constraint if exists recordatorios_cada_dias_chk;
alter table public.recordatorios_ajustes drop constraint if exists recordatorios_mensaje_otra_chk;
alter table public.recordatorios_ajustes drop column if exists repetir;
alter table public.recordatorios_ajustes drop column if exists cada_dias;
alter table public.recordatorios_ajustes drop column if exists mensaje_otra;
drop function if exists public.recordatorios_sucesivos_guardar(text, integer, integer, text);
drop function if exists public.recordatorio_intento_de_hoy(text, text, text);
drop function if exists public.recordatorio_max_sin_tope();
drop function if exists public.recordatorio_mensaje_otra_serie();

-- La de la 0046, sin el intento.
drop function if exists public.recordatorios_pendientes_de(text, date);
create or replace function public.recordatorios_pendientes_de(p_company text, p_hoy date)
returns table (lead_id text, nombre text, telefono text, catalog_id text, servicio text,
               appointment_id text, visita date, vence date, texto text)
language sql stable security definer set search_path = public as $$
    with aj as (
        select a.dias, coalesce(nullif(btrim(a.mensaje), ''), public.recordatorio_mensaje_serie()) as plantilla
          from public.recordatorios_ajustes a
         where a.company_id = p_company and a.modo <> 'apagado'
    ),
    citas as (
        select c.id, c.lead_id, c.service, c.slot_start, left(c.slot_start, 10)::date as dia
          from public.appointments c
         where c.company_id = p_company
           and c.status in ('completed', 'confirmed')
           and c.slot_start ~ '^\d{4}-\d{2}-\d{2}'
           and left(c.slot_start, 10)::date < p_hoy
    ),
    visitas as (
        -- El servicio de la cita, por sus líneas (appointment_services)…
        select c.id as appointment_id, c.lead_id, s.catalog_item_id as catalog_id, s.name as servicio, c.slot_start, c.dia
          from citas c
          join public.appointment_services s on s.appointment_id = c.id and s.company_id = p_company
         where coalesce(s.catalog_item_id, '') <> ''
        union all
        -- …o, si la cita no tiene líneas, por el nombre del servicio.
        select c.id, c.lead_id, k.id, k.name, c.slot_start, c.dia
          from citas c
          join public.catalog k on k.company_id = p_company and lower(btrim(k.name)) = lower(btrim(c.service))
         where coalesce(btrim(c.service), '') <> ''
           and not exists (select 1 from public.appointment_services s where s.appointment_id = c.id and s.company_id = p_company)
    ),
    ultima as (
        select distinct on (v.lead_id, v.catalog_id) v.*
          from visitas v
         order by v.lead_id, v.catalog_id, v.slot_start desc
    ),
    con_plazo as (
        select u.*, coalesce(rs.dias, aj.dias) as dias, coalesce(rs.apagado, false) as apagado, aj.plantilla
          from ultima u
         cross join aj
          left join public.recordatorios_servicio rs on rs.company_id = p_company and rs.catalog_id = u.catalog_id
    )
    select p.lead_id,
           coalesce(nullif(btrim(l.name), ''), '') as nombre,
           l.phone as telefono,
           p.catalog_id,
           p.servicio,
           p.appointment_id,
           p.dia as visita,
           p.dia + p.dias as vence,
           replace(replace(replace(p.plantilla,
               '{nombre}', coalesce(split_part(nullif(btrim(l.name), ''), ' ', 1), '')),
               '{servicio}', lower(p.servicio)),
               '{negocio}', coalesce((select co.name from public.companies co where co.id = p_company), '')) as texto
      from con_plazo p
      join public.leads l on l.id = p.lead_id and l.company_id = p_company
     where not p.apagado
       and p.dia + p.dias <= p_hoy
       and p.dia + p.dias > p_hoy - 30
       and coalesce(btrim(l.phone), '') <> ''
       and not exists (select 1 from public.recordatorios r
                        where r.company_id = p_company and r.appointment_id = p.appointment_id and r.catalog_id = p.catalog_id)
       and not exists (select 1 from public.appointments b
                        where b.company_id = p_company and b.lead_id = p.lead_id and b.id <> p.appointment_id
                          and coalesce(b.status, '') not in ('cancelled', 'no_show')
                          and b.slot_start ~ '^\d{4}-\d{2}-\d{2}'
                          and b.slot_start > p.slot_start)
     order by p.dia + p.dias, p.lead_id, p.catalog_id
$$;
revoke execute on function public.recordatorios_pendientes_de(text, date) from public, anon, authenticated;
