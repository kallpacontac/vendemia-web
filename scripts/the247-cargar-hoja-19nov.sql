-- ═══════════════════════════════════════════════════════════════════════════════
-- The 24/7 · cargar la HOJA del 19-nov (los cortes anotados a mano). Se puede repetir.
-- ═══════════════════════════════════════════════════════════════════════════════
--   Cada corte de la hoja = un ticket COBRADO de hoy, a nombre de su barbero y en su sede, con
--   su precio. Así sale en Caja › Cierre del día, en Comisiones («Esta semana») y en Mi agenda /
--   Mi comisión de cada barbero, con su 50 %.
--
--     Huallaga 625: Nicolás 3×20 · Jhonatan 4×20 · Kevin 1×30 + 2×20 · Carlos 2×25
--                   Víctor 2×25 + 1×20 · Rayan 3×20                                 = S/ 390
--     Huallaga 646: Elvis 3×20 · Huamán 4×20 · Chino 4×20 · Brandy 1×10 + 2×20       = S/ 270
--                                                                         32 cortes = S/ 660
--
--   · Método de pago: no se sabe → en el Cierre salen como «Sin método».
--   · Jhonatan, Kevin y Huamán no existían: se crean con 50 % y su sede. Los demás se buscan
--     por su nombre (sin tildes ni mayúsculas; «Brandy» encuentra a «Brandy morales»). Si alguno
--     tenía 0 %, queda en 50 %, como dice la hoja.
--   · Los tickets van con el «cliente de mostrador» (sin nombre ni celular) y a horas seguidas
--     desde las 8:00 por barbero.
--   · Repetirlo no duplica: cada ticket tiene su id fijo (hoja-19nov-…).
--
--   ⚠️ Si vas a correr el «todo a cero» (the247-prueba-cero.sql), córrelo ANTES que esto: si
--   no, también borra lo de la hoja.
--
--   CÓMO SE USA: 1 · tal cual (v_confirmo = 'NO'): enseña qué cargaría. 2 · con 'SI', lo carga.
-- ═══════════════════════════════════════════════════════════════════════════════

begin;

do $$
declare
    v_company  constant text := 'the247barbershop';
    v_confirmo constant text := 'NO';           -- ← 'SI' para cargar
    v_dia      constant text := '2026-11-19';
    -- sede (por su dirección) · barbero · precio · cuántos
    v_hoja constant jsonb := '[
        ["625", "Nicolás",  20, 3],
        ["625", "Jhonatan", 20, 4],
        ["625", "Kevin",    30, 1], ["625", "Kevin", 20, 2],
        ["625", "Carlos",   25, 2],
        ["625", "Víctor",   25, 2], ["625", "Víctor", 20, 1],
        ["625", "Rayan",    20, 3],
        ["646", "Elvis",    20, 3],
        ["646", "Huamán",   20, 4],
        ["646", "Chino",    20, 4],
        ["646", "Brandy",   10, 1], ["646", "Brandy", 20, 2]
    ]';
    f          jsonb;
    v_sede     text;
    v_emp      text;
    v_slug     text;
    v_lead     text;
    v_n        integer;
    v_hora     integer;
    v_id       text;
    v_inicio   text;
    v_fin      text;
    v_total    numeric := 0;
    v_tickets  integer := 0;
    v_nuevos   text[] := '{}';
    v_cuantos  jsonb := '{}';
    norm       text;
begin
    -- El cliente de mostrador (el mismo que usa Cobrar sin cliente).
    select id into v_lead from public.leads where company_id = v_company and coalesce(phone, '') = '' order by created_at limit 1;
    if v_lead is null and v_confirmo = 'SI' then
        insert into public.leads (id, company_id, phone, name, source)
        values ('mostrador-' || gen_random_uuid()::text, v_company, '', '', 'panel') returning id into v_lead;
    end if;

    for f in select * from jsonb_array_elements(v_hoja) loop
        -- La sede por su dirección (625 / 646), con el nombre que tiene hoy.
        select s->>'nombre' into v_sede
          from public.tu_pagina p, jsonb_array_elements(p.secciones #> '{citas,sedes}') s
         where p.company_id = v_company and s->>'direccion' ~ (f->>0) limit 1;
        if v_sede is null then raise exception 'No encuentro la sede %.', f->>0; end if;

        -- El barbero por su nombre (primera palabra, sin tildes ni mayúsculas).
        norm := translate(lower(f->>1), 'áéíóúñ', 'aeioun');
        select e.id into v_emp from public.employees e
         where e.company_id = v_company and coalesce(e.is_active, 1) = 1
           and split_part(translate(lower(btrim(e.name)), 'áéíóúñ', 'aeioun'), ' ', 1) = norm
         order by e.created_at limit 1;
        if v_emp is null then
            v_emp := 't247-e-' || norm;
            if not (f->>1 = any (v_nuevos)) then v_nuevos := v_nuevos || (f->>1); end if;
            if v_confirmo = 'SI' then
                insert into public.employees (id, company_id, name, is_active, comision_pct)
                values (v_emp, v_company, f->>1, 1, 50) on conflict (id) do nothing;
                if to_regclass('public.empleado_fichas') is not null then
                    insert into public.empleado_fichas (company_id, employee_id, sedes)
                    values (v_company, v_emp, array[v_sede]) on conflict (company_id, employee_id) do nothing;
                end if;
            end if;
        elsif v_confirmo = 'SI' then
            update public.employees set comision_pct = 50 where company_id = v_company and id = v_emp and coalesce(comision_pct, 0) = 0;
        end if;

        for v_n in 1 .. (f->>3)::integer loop
            -- Su n-ésimo corte del día: a partir de las 8:00, cada 30 min.
            v_hora := coalesce((v_cuantos->>v_emp)::integer, 0);
            v_cuantos := jsonb_set(v_cuantos, array[v_emp], to_jsonb(v_hora + 1));
            v_inicio := v_dia || ' ' || to_char(time '08:00' + make_interval(mins => 30 * v_hora), 'HH24:MI');
            v_fin    := v_dia || ' ' || to_char(time '08:30' + make_interval(mins => 30 * v_hora), 'HH24:MI');
            v_id := 'hoja-19nov-' || norm || '-' || (v_hora + 1);
            v_total := v_total + (f->>2)::numeric;
            v_tickets := v_tickets + 1;
            if v_confirmo = 'SI' then
                insert into public.appointments (id, company_id, lead_id, service, slot_start, slot_end, slot_minutes,
                                                 employee_id, status, sede, beneficiario)
                values (v_id, v_company, v_lead, 'Corte', v_inicio, v_fin, 30, v_emp, 'confirmed', v_sede, '')
                on conflict (id) do nothing;
                insert into public.appointment_services (id, appointment_id, company_id, catalog_item_id, name, price, duration_minutes, sort_order)
                values (v_id || '-l', v_id, v_company, '', 'Corte', (f->>2)::numeric, 30, 0)
                on conflict (id) do nothing;
                -- Atendido y cobrado (la comisión se congela sola al quedar atendido, datos 0011).
                update public.appointments set status = 'completed', cumplido_por = 'panel', pagado_por = 'panel'
                 where id = v_id and status <> 'completed';
            end if;
        end loop;
        v_emp := null;
        v_sede := null;
    end loop;

    raise notice '% tickets · S/ % · barberos nuevos: %', v_tickets, v_total,
        case when cardinality(v_nuevos) = 0 then 'ninguno' else array_to_string(v_nuevos, ', ') end;
    if v_confirmo <> 'SI' then
        raise notice 'Solo vista previa: no se cargó nada. Para cargarlo: v_confirmo = ''SI''.';
    end if;
end $$;

commit;

-- Comprobación: por sede y barbero, lo de hoy (debe sumar 32 cortes y S/ 660).
select a.sede, e.name as barbero, e.comision_pct as pct, count(*) as cortes, sum(s.price) as total,
       round(sum(s.price) * e.comision_pct::numeric / 100, 2) as su_comision
  from public.appointments a
  join public.appointment_services s on s.appointment_id = a.id
  join public.employees e on e.id = a.employee_id
 where a.company_id = 'the247barbershop' and a.id like 'hoja-19nov-%'
 group by a.sede, e.name, e.comision_pct
 order by a.sede, e.name;
