-- ═══════════════════════════════════════════════════════════════════════════════
-- ARQUITECTURA v2 · 0037: corregir un cobro (cambiar el método o quitar lo que se apuntó)
-- ═══════════════════════════════════════════════════════════════════════════════
--
-- 1-dic-2026, Alvaro (The 24/7): un cobro apuntado no tenía vuelta atrás. Si el cajero tocaba
-- «Cobrada» en el ticket equivocado, ponía efectivo cuando fue Yape, aprobaba un pago web por
-- error o apuntaba mal un pago a cuenta, la caja quedaba descuadrada para siempre.
--
-- Ahora, en la Caja › Cierre del día, cada cobro tiene «Corregir» (solo dueño o administrador):
--
--   · metodo         Cambia con qué se cobró (efectivo / Yape / Plin / transferencia). El método
--                    vive en la cita (appointments.metodo_pago): es el que lee la caja para TODOS
--                    sus pagos, igual que hasta hoy.
--   · quitar_pago    Quita UN pago con importe (pending_payments) de la cita:
--                      - del celular de cobros (lector:<aviso>) → lo hace lector_desasignar, que ya
--                        devuelve la cita a como estaba y no vuelve a proponer ese Yape;
--                      - de la página (comprobantes_web aprobado) → el comprobante vuelve a
--                        «por validar», para aprobarlo bien o rechazarlo;
--                      - el resto (Registrar pago, cobro del barbero, Mia) → se borra, con su foto,
--                        que queda libre para usarse en el cobro correcto.
--   · quitar_cobrada Quita el «Cobrada» sin importe (lo que faltaba): la cita vuelve a «Por cobrar».
--
-- Si tras quitar algo la cita ya no está pagada entera, deja de constar cobrada (pagado_por = '')
-- y vuelve a la lista de «Por cobrar en caja». El estado de la cita (confirmada, atendida) NO se
-- toca: una cita confirmada por un pago web que era falso sigue confirmada, y el dueño decide si
-- la cancela. La respuesta dice si dejó de estar cobrada (`descobrada`) para que el panel quite el
-- sello de Fideliza de esa cita, y si tiene una boleta o factura viva (`boleta`) que anular.
--
-- Cada corrección queda en `cobros_corregidos` (qué, cuánto, antes, quién y cuándo).
-- La comisión SÍ cambia: desde el 24-nov cuenta con la cita atendida Y cobrada (lib/panel/comisiones.ts,
-- DESDE_COBRO), así que al quitar el cobro vuelve a «esperando caja». Si ya se pagó, ver la 0038.
--
-- Necesita: datos 0004/0010, tu-pagina 0017/0021, lector 0002/0003 (lector_desasignar).
-- Idempotente. Prueba: tests/pruebas_0037_pglite.mjs. Deshacer: 0037_corregir_cobro_deshacer.sql
-- ═══════════════════════════════════════════════════════════════════════════════

begin;

create table if not exists public.cobros_corregidos (
    id             uuid primary key default gen_random_uuid(),
    company_id     text not null,
    appointment_id text not null,
    accion         text not null check (accion in ('metodo', 'quitar_pago', 'quitar_cobrada')),
    monto          numeric(12,2),
    antes          jsonb not null default '{}'::jsonb,
    motivo         text not null default '' check (char_length(motivo) <= 200),
    hecho_por      uuid,
    hecho_at       timestamptz not null default now()
);
create index if not exists cobros_corregidos_cita on public.cobros_corregidos (company_id, appointment_id, hecho_at desc);
alter table public.cobros_corregidos enable row level security;
revoke all on public.cobros_corregidos from anon, authenticated;

-- ¿De dónde salió un pago? Para decirlo en pantalla y para saber cómo quitarlo.
create or replace function public.v2_origen_pago(p public.pending_payments)
returns text language sql stable security definer set search_path = public as $$
    select case
        when coalesce(p.operation_id, '') like 'lector:%' then 'celular'
        when exists (select 1 from public.comprobantes_web w
                      where w.company_id = p.company_id and w.appointment_id = p.appointment_id and w.estado = 'aprobado'
                        and ((coalesce(p.image_hash, '') <> '' and w.image_hash = p.image_hash)
                             or (coalesce(p.operation_id, '') <> '' and w.operacion = p.operation_id))) then 'web'
        when coalesce(p.operation_id, '') like 'empleado:%'
             or exists (select 1 from public.comprobantes_cobro c
                         where c.company_id = p.company_id and c.pago_id = p.id and c.via = 'empleado') then 'barbero'
        when coalesce(p.operation_id, '') like 'panel:%'
             or exists (select 1 from public.comprobantes_cobro c where c.company_id = p.company_id and c.pago_id = p.id) then 'caja'
        else 'mia'
    end;
$$;
revoke execute on function public.v2_origen_pago(public.pending_payments) from public, anon, authenticated;

-- La boleta o factura viva de la cita (no anulada ni rechazada), o null. Sin facturación, null.
create or replace function public.v2_boleta_de_cita(p_company text, p_cita text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
    v jsonb;
begin
    if to_regclass('public.comprobantes_electronicos') is null then return null; end if;
    execute $q$
        select jsonb_build_object('tipo', e.tipo, 'serie', e.serie, 'numero', e.numero, 'estado', e.estado)
          from public.comprobantes_electronicos e
         where e.company_id = $1 and e.ref_tipo = 'cita' and e.ref_id = $2
           and e.estado not in ('anulado', 'anulando', 'rechazado')
         order by e.numero desc limit 1 $q$
      into v using p_company, p_cita;
    return v;
end $$;
revoke execute on function public.v2_boleta_de_cita(text, text) from public, anon, authenticated;

-- Lo que se cobró de UNA cita, en piezas, para la ventana «Corregir». Dueño o administrador.
create or replace function public.caja_cobro_detalle(p_company text, p_cita text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
    v_cita   public.appointments;
    v_total  numeric;
    v_pagado numeric;
begin
    perform public.v2_autorizar_agenda(p_company);
    select * into v_cita from public.appointments where company_id = p_company and id = p_cita;
    if not found then raise exception 'Esa cita no es de este negocio.'; end if;
    select coalesce(sum(s.price), 0) into v_total from public.appointment_services s where s.appointment_id = v_cita.id;
    select coalesce(sum(p.amount), 0) into v_pagado from public.pending_payments p
     where p.company_id = p_company and p.appointment_id = v_cita.id;
    return jsonb_build_object(
        'id', v_cita.id,
        'status', v_cita.status,
        'servicio', coalesce(v_cita.service, ''),
        'slot', coalesce(v_cita.slot_start, ''),
        'metodo', coalesce(v_cita.metodo_pago, ''),
        'cobrada', coalesce(v_cita.pagado_por, '') <> '',
        'total', v_total,
        'pagado', v_pagado,
        -- «Cobrada» sin importe cubrió lo que faltaba: es una pieza más que se puede quitar.
        'cobrada_resto', case when coalesce(v_cita.pagado_por, '') <> '' and v_pagado < v_total then v_total - v_pagado else 0 end,
        'pagos', coalesce((
            select jsonb_agg(jsonb_build_object('id', p.id, 'monto', p.amount, 'cuando', p.created_at,
                                                'origen', public.v2_origen_pago(p)) order by p.created_at)
              from public.pending_payments p
             where p.company_id = p_company and p.appointment_id = v_cita.id), '[]'::jsonb),
        'boleta', public.v2_boleta_de_cita(p_company, v_cita.id),
        'corregido', coalesce((
            select jsonb_agg(jsonb_build_object('accion', c.accion, 'monto', c.monto, 'antes', c.antes, 'hecho_at', c.hecho_at)
                             order by c.hecho_at desc)
              from (select * from public.cobros_corregidos
                     where company_id = p_company and appointment_id = v_cita.id
                     order by hecho_at desc limit 5) c), '[]'::jsonb));
end $$;

create or replace function public.caja_corregir_cobro(p_company text, p_cita text, p_accion text,
                                                      p_metodo text default null, p_pago text default null,
                                                      p_motivo text default '')
returns jsonb language plpgsql security definer set search_path = public as $$
declare
    v_cita     public.appointments;
    v_pago     public.pending_payments;
    v_metodo   text := btrim(coalesce(p_metodo, ''));
    v_motivo   text := left(btrim(coalesce(p_motivo, '')), 200);
    v_total    numeric;
    v_pagado   numeric;
    v_antes    boolean;
    v_ahora    boolean;
    v_origen   text;
    v_monto    numeric;
begin
    perform public.v2_autorizar_agenda(p_company);
    if p_accion not in ('metodo', 'quitar_pago', 'quitar_cobrada') then raise exception 'Acción no válida.'; end if;
    perform pg_advisory_xact_lock(hashtext('tu_pagina:' || p_company));

    select * into v_cita from public.appointments where company_id = p_company and id = p_cita for update;
    if not found then raise exception 'Esa cita no es de este negocio.'; end if;
    v_antes := coalesce(v_cita.pagado_por, '') <> '';
    select coalesce(sum(s.price), 0) into v_total from public.appointment_services s where s.appointment_id = v_cita.id;
    select coalesce(sum(p.amount), 0) into v_pagado from public.pending_payments p
     where p.company_id = p_company and p.appointment_id = v_cita.id;

    -- ── Cambiar el método ─────────────────────────────────────────────────────
    if p_accion = 'metodo' then
        if v_metodo not in ('cash', 'yape', 'plin', 'bank_transfer') then
            raise exception 'Elige cómo se cobró: efectivo, Yape, Plin o transferencia.';
        end if;
        if not v_antes and v_pagado <= 0 then raise exception 'Esa cita no tiene ningún cobro apuntado.'; end if;
        if coalesce(v_cita.metodo_pago, '') = v_metodo then
            return jsonb_build_object('accion', 'metodo', 'cambio', false, 'metodo', v_metodo, 'descobrada', false);
        end if;
        update public.appointments set metodo_pago = v_metodo where id = v_cita.id;
        update public.comprobantes_cobro set metodo = v_metodo
         where company_id = p_company and ref_tipo = 'appointment' and ref_id = v_cita.id;
        insert into public.cobros_corregidos (company_id, appointment_id, accion, antes, motivo, hecho_por)
        values (p_company, v_cita.id, 'metodo', jsonb_build_object('metodo', coalesce(v_cita.metodo_pago, ''), 'nuevo', v_metodo),
                v_motivo, (select auth.uid()));
        return jsonb_build_object('accion', 'metodo', 'cambio', true, 'metodo', v_metodo, 'descobrada', false);
    end if;

    -- ── Quitar un pago con importe ────────────────────────────────────────────
    if p_accion = 'quitar_pago' then
        select * into v_pago from public.pending_payments
         where company_id = p_company and id = coalesce(p_pago, '') and appointment_id = v_cita.id for update;
        if not found then raise exception 'Ese pago ya no está en esta cita.'; end if;
        v_origen := public.v2_origen_pago(v_pago);
        v_monto := v_pago.amount;

        if v_origen = 'celular' then
            -- Lo del celular de cobros lo deshace el lector: devuelve la cita a como estaba,
            -- libera el aviso y no lo vuelve a proponer para esta cita.
            perform public.lector_desasignar(p_company, substr(v_pago.operation_id, 8)::bigint);
        else
            if v_origen = 'web' then
                update public.comprobantes_web
                   set estado = 'revisar', revisado_por = '', revisado_at = null
                 where company_id = p_company and appointment_id = v_cita.id and estado = 'aprobado'
                   and ((coalesce(v_pago.image_hash, '') <> '' and image_hash = v_pago.image_hash)
                        or (coalesce(v_pago.operation_id, '') <> '' and operacion = v_pago.operation_id));
            end if;
            delete from public.comprobantes_cobro where company_id = p_company and pago_id = v_pago.id;
            delete from public.pending_payments where id = v_pago.id;
        end if;

        select coalesce(sum(p.amount), 0) into v_pagado from public.pending_payments p
         where p.company_id = p_company and p.appointment_id = v_cita.id;
        -- Ya no cubre el total: deja de constar cobrada y vuelve a «Por cobrar».
        update public.appointments set pagado_por = ''
         where id = v_cita.id and coalesce(pagado_por, '') <> '' and (v_total <= 0 or v_pagado < v_total);
        select coalesce(pagado_por, '') <> '' into v_ahora from public.appointments where id = v_cita.id;

        insert into public.cobros_corregidos (company_id, appointment_id, accion, monto, antes, motivo, hecho_por)
        values (p_company, v_cita.id, 'quitar_pago', v_monto,
                jsonb_build_object('pago', v_pago.id, 'origen', v_origen, 'operacion', coalesce(v_pago.operation_id, ''),
                                   'creado', v_pago.created_at, 'pagado_por', coalesce(v_cita.pagado_por, ''),
                                   'metodo', coalesce(v_cita.metodo_pago, '')),
                v_motivo, (select auth.uid()));
        return jsonb_build_object('accion', 'quitar_pago', 'monto', v_monto, 'origen', v_origen,
                                  'descobrada', v_antes and not v_ahora, 'falta', greatest(v_total - v_pagado, 0),
                                  'boleta', case when v_antes and not v_ahora then public.v2_boleta_de_cita(p_company, v_cita.id) end);
    end if;

    -- ── Quitar «Cobrada» (lo que faltaba, sin importe) ────────────────────────
    if not v_antes then raise exception 'Esa cita ya no consta cobrada.'; end if;
    if v_total > 0 and v_pagado >= v_total then
        raise exception 'Esta cita se cobró con pagos: quita el pago que está mal.';
    end if;
    update public.appointments set pagado_por = '' where id = v_cita.id;
    delete from public.comprobantes_cobro
     where company_id = p_company and ref_tipo = 'appointment' and ref_id = v_cita.id and via = 'cobrada';
    insert into public.cobros_corregidos (company_id, appointment_id, accion, monto, antes, motivo, hecho_por)
    values (p_company, v_cita.id, 'quitar_cobrada', greatest(v_total - v_pagado, 0),
            jsonb_build_object('pagado_por', v_cita.pagado_por, 'metodo', coalesce(v_cita.metodo_pago, '')),
            v_motivo, (select auth.uid()));
    return jsonb_build_object('accion', 'quitar_cobrada', 'monto', greatest(v_total - v_pagado, 0), 'descobrada', true,
                              'falta', greatest(v_total - v_pagado, 0),
                              'boleta', public.v2_boleta_de_cita(p_company, v_cita.id));
end $$;

revoke execute on function public.caja_cobro_detalle(text, text) from public, anon;
grant  execute on function public.caja_cobro_detalle(text, text) to authenticated;
revoke execute on function public.caja_corregir_cobro(text, text, text, text, text, text) from public, anon;
grant  execute on function public.caja_corregir_cobro(text, text, text, text, text, text) to authenticated;

commit;

notify pgrst, 'reload schema';

-- Comprobación: debe decir true, true.
select to_regprocedure('public.caja_corregir_cobro(text, text, text, text, text, text)') is not null as corregir,
       to_regclass('public.cobros_corregidos') is not null as historial;
