-- ═══════════════════════════════════════════════════════════════════════════════
-- LECTOR · completar la 0002 en la base real (12-dic-2026)
--
-- La 0002 se corrió ANTES de su cambio del 26-nov (f15fbbf): falta public.lector_mismo_codigo
-- (comprobado por REST: no existe). La 0003 y la 0004 ya están corridas y la usan al confirmar un pago
-- con foto (lector_cobrar_con → lector_comprobar_foto): sin ella, esa confirmación falla.
--
-- Esto es COPIA EXACTA de esas dos funciones de modules/lector/sql/0002_emparejar.sql: lector_mismo_codigo y
-- lector_candidatos (que ahora la usa). Ninguna de la 0003–0006 las redefine, así que NO hace falta volver
-- a correr la 0002 entera ni las siguientes. Se puede correr dos veces.
-- ═══════════════════════════════════════════════════════════════════════════════

-- El único dato que sale IGUAL en la captura del que paga y en el aviso del que recibe: el «código
-- de seguridad» de Yape (3 dígitos). Los nombres no sirven para cruzar: la captura dice A QUIÉN se
-- yapeó (el negocio) y el aviso DE QUIÉN llegó (el cliente). Si falta en cualquiera de los dos
-- (Plin, Sip, banco o la IA no lo leyó) no decide; si están los dos y no coinciden, no es ese pago.
create or replace function public.lector_mismo_codigo(p_captura text, p_aviso text)
returns boolean language sql immutable set search_path = public as $$
    select coalesce(nullif(p_captura, ''), '') = '' or coalesce(nullif(p_aviso, ''), '') = '' or p_captura = p_aviso
$$;
revoke execute on function public.lector_mismo_codigo(text, text) from public, anon, authenticated;

-- ── 3 · Candidatos de un aviso ──────────────────────────────────────────────
-- Una fila por cita posible. `exacto`: el monto cuadra; `nombre`: 0..1 (1 si es un familiar aprendido).
create or replace function public.lector_candidatos(p_aviso public.lector_avisos)
returns table (cita_id text, como text, exacto boolean, nombre numeric, cerca numeric, falta numeric,
               comprobante uuid, espera uuid, cliente text, servicio text, slot text)
language plpgsql stable security definer set search_path = public as $$
declare
    v_monto numeric := p_aviso.centimos / 100.0;
    v_dia   text := to_char(p_aviso.cuando at time zone 'America/Lima', 'YYYY-MM-DD');
    v_clave text := public.lector_clave_pagador(p_aviso.nombre);
begin
    return query
    with base as (
        select a.*, l.name as lead_nombre,
               (select coalesce(sum(s.price), 0)::numeric from public.appointment_services s where s.appointment_id = a.id) as total,
               (select coalesce(sum(p.amount), 0)::numeric from public.pending_payments p where p.company_id = a.company_id and p.appointment_id = a.id) as pagado
          from public.appointments a
          left join public.leads l on l.id = a.lead_id and l.company_id = a.company_id
         where a.company_id = p_aviso.company_id
           and a.status in ('pending_payment', 'confirmed', 'completed')
           and a.slot_start not like 'sched:%'
           and not (a.id = any (p_aviso.descartes))
    ),
    pos as (
        -- ESPERA: tocó «Ya yapeé».
        select b.id, 'espera'::text as como, b.total - b.pagado as falta,
               greatest(public.v2_adelanto_minimo(b.company_id, b.total) - b.pagado, 0) as falta_adelanto,
               null::numeric as monto_comprobante, null::uuid as comprobante, e.id as espera, 1.0::numeric as cerca, b.lead_id,
               b.lead_nombre, coalesce(b.beneficiario, '') as beneficiario, b.service, b.slot_start
          from public.lector_esperas e join base b on b.id = e.appointment_id
         where e.company_id = p_aviso.company_id and e.aviso_id is null
           and p_aviso.cuando between e.desde and e.hasta and coalesce(b.pagado_por, '') = ''
        union all
        -- COTEJO: comprobante validado por la IA sin cotejar. El pago ya está: el Yape solo lo confirma.
        select b.id, 'cotejo', c.monto, null, c.monto, c.id, null, 1.0, b.lead_id, b.lead_nombre, coalesce(b.beneficiario, ''), b.service, b.slot_start
          from public.comprobantes_web c join base b on b.id = c.appointment_id
         where c.company_id = p_aviso.company_id and c.estado = 'aprobado' and c.revisado_por = 'automatico' and c.cotejo = ''
           and c.monto is not null
           and public.lector_mismo_codigo(c.codigo_seguridad, p_aviso.codigo)
           and case when public.lector_hora_captura(c.fecha_pago) is not null
                    then p_aviso.cuando between public.lector_hora_captura(c.fecha_pago) - interval '3 minutes'
                                            and public.lector_hora_captura(c.fecha_pago) + interval '3 minutes'
                    else p_aviso.cuando between c.creado_at - interval '3 hours' and c.creado_at + interval '30 minutes' end
        union all
        -- REVISAR: comprobante esperando a una persona.
        select b.id, 'revisar', b.total - b.pagado, greatest(public.v2_adelanto_minimo(b.company_id, b.total) - b.pagado, 0),
               c.monto, c.id, null, 1.0, b.lead_id, b.lead_nombre, coalesce(b.beneficiario, ''), b.service, b.slot_start
          from public.comprobantes_web c join base b on b.id = c.appointment_id
         where c.company_id = p_aviso.company_id and c.estado = 'revisar'
           and public.lector_mismo_codigo(c.codigo_seguridad, p_aviso.codigo)
           and case when public.lector_hora_captura(c.fecha_pago) is not null
                    then p_aviso.cuando between public.lector_hora_captura(c.fecha_pago) - interval '3 minutes'
                                            and public.lector_hora_captura(c.fecha_pago) + interval '3 minutes'
                    else p_aviso.cuando between c.creado_at - interval '3 hours' and c.creado_at + interval '30 minutes' end
        union all
        -- APARTADA: reserva online esperando el adelanto, sin espera ni captura.
        select b.id, 'apartada', b.total - b.pagado, greatest(public.v2_adelanto_minimo(b.company_id, b.total) - b.pagado, 0),
               null, null, null, 0.5, b.lead_id, b.lead_nombre, coalesce(b.beneficiario, ''), b.service, b.slot_start
          from base b
         where b.status = 'pending_payment'
           and b.slot_start >= to_char((p_aviso.cuando - interval '2 hours') at time zone 'America/Lima', 'YYYY-MM-DD HH24:MI')
           and not exists (select 1 from public.comprobantes_web c where c.appointment_id = b.id and c.company_id = b.company_id and c.estado in ('revisar', 'aprobado'))
           and not exists (select 1 from public.lector_esperas e where e.appointment_id = b.id and e.company_id = b.company_id and e.aviso_id is null)
        union all
        -- BARBERO: cita o ticket sin cobrar. Con la foto del comprobante («ticket»: evidencia, va primero
        -- y solo con un Yape de 30 min antes a 10 min después de la foto); sin foto («barbero»: solo como
        -- opción para el dueño, en el rango de la cita).
        select b.id, case when ft.foto is not null then 'ticket' else 'barbero' end, b.total - b.pagado, null, null, null, null,
               case when ft.foto is not null then 1.0
                    when p_aviso.cuando between f.fin - interval '30 minutes' and f.fin + interval '90 minutes' then 1.0 else 0.6 end,
               b.lead_id, b.lead_nombre, coalesce(b.beneficiario, ''), b.service, b.slot_start
          from base b
         cross join lateral (select (to_timestamp(b.slot_start, 'YYYY-MM-DD HH24:MI')::timestamp at time zone 'America/Lima') as ini,
                                    (to_timestamp(coalesce(nullif(b.slot_end, ''), b.slot_start), 'YYYY-MM-DD HH24:MI')::timestamp at time zone 'America/Lima') as fin) f
         cross join lateral (select public.lector_foto_ticket(b.id) as foto) ft
         where b.status in ('confirmed', 'completed') and coalesce(b.pagado_por, '') = '' and b.total > b.pagado
           and (ft.foto is null or p_aviso.cuando between ft.foto - interval '30 minutes' and ft.foto + interval '10 minutes')
           -- Ayer u hoy: una cita de las 11:30 pm se paga pasada la medianoche. Lo que decide es el rango
           -- de abajo (1 h antes de su hora hasta 4 h después de terminar), no el día del calendario.
           and left(b.slot_start, 10) between to_char((p_aviso.cuando - interval '1 day') at time zone 'America/Lima', 'YYYY-MM-DD') and v_dia
           and p_aviso.cuando between f.ini - interval '1 hour' and f.fin + interval '4 hours'
           and not exists (select 1 from public.lector_esperas e where e.appointment_id = b.id and e.company_id = b.company_id and e.aviso_id is null)
           and not exists (select 1 from public.comprobantes_web c where c.appointment_id = b.id and c.company_id = b.company_id
                            and (c.estado = 'revisar' or (c.estado = 'aprobado' and c.cotejo = '')))
    )
    select distinct on (p.id)
           p.id, p.como,
           (v_monto = p.monto_comprobante or v_monto = p.falta or (p.falta_adelanto > 0 and v_monto = p.falta_adelanto)),
           case when exists (select 1 from public.lector_alias al where al.company_id = p_aviso.company_id
                              and al.pagador = v_clave and al.lead_id = p.lead_id) then 1.0
                else coalesce(greatest(public.lector_parecido(p_aviso.nombre, p.lead_nombre),
                                       public.lector_parecido(p_aviso.nombre, p.beneficiario)), 0) end,
           p.cerca, p.falta, p.comprobante, p.espera,
           coalesce(nullif(p.beneficiario, ''), p.lead_nombre, ''), p.service, p.slot_start
      from pos p
     where p.falta > 0 or p.como = 'cotejo'
     -- Si una cita sale por varias vías, gana la más concreta.
     order by p.id, array_position(array['cotejo', 'revisar', 'ticket', 'espera', 'apartada', 'barbero'], p.como);
end $$;
revoke execute on function public.lector_candidatos(public.lector_avisos) from public, anon, authenticated;

notify pgrst, 'reload schema';

-- Comprobación: debe salir una fila con «true».
select to_regprocedure('public.lector_mismo_codigo(text, text)') is not null as ya_esta;
