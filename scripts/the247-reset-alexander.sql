-- ═══════════════════════════════════════════════════════════════════════════════
-- The 24/7 · ALEXANDER A CERO: sus citas, sus adelantos y sus pagos de comisión (19-nov-2026)
-- ═══════════════════════════════════════════════════════════════════════════════
--   Pedido de Alvaro: «reseteemos a Alexander sus citas, adelantos y cierres; cuando le genero
--   una venta no le suma a su comisión, no sé qué pasa».
--
--   BORRA (solo lo de Alexander):
--     · sus citas y tickets, con todo lo que cuelga de ellas (líneas, pagos, comisión congelada…);
--     · sus adelantos (gastos tipo «adelanto» a su nombre);
--     · sus pagos de comisión (comision_cierres).
--   SE QUEDA: su ficha, su cuenta para entrar, los clientes, y las boletas y notas ya emitidas
--   (son documentos de SUNAT o ya entregados al cliente: no se borran).
--
--   EL DIAGNÓSTICO (en la vista previa): por qué una venta suya no le suma. La comisión es:
--     1. la fija del servicio · 2. el % del servicio · 3. el % del barbero · 4. si no, S/ 0.
--   Si su ficha tiene 0 % y el servicio no tiene comisión propia, le sale S/ 0. La vista previa
--   enseña el % de CADA barbero para compararlo, y si sus ventas caen en otra ficha (dos «Alexander»).
--   Para arreglarlo aquí mismo: pon su % en v_pct (p. ej. 50, como Chino). O en Equipo › su ficha.
--
--   CÓMO SE USA
--     1 · Córrelo tal cual (v_confirmo = 'NO'): NO borra nada; enseña el diagnóstico y cuántas
--         filas se borrarían (en «Messages» / avisos del SQL Editor).
--     2 · Si es lo que quieres: v_confirmo = 'SI' (y v_pct si hace falta) y córrelo otra vez.
-- ═══════════════════════════════════════════════════════════════════════════════

begin;

do $$
declare
    v_company  constant text    := 'the247barbershop';
    -- ▼▼▼ 'SI' para borrar de verdad. Con cualquier otra cosa, solo enseña. ▼▼▼
    v_confirmo constant text    := 'NO';
    -- ▼▼▼ Su % de comisión (p. ej. 50). null = no tocarlo. ▼▼▼
    v_pct      constant numeric := null;
    v_emps   text[];
    v_citas  text[];
    r        record;
    t        record;
    n        bigint;
    v_total  bigint := 0;
    v_tablas text[][] := '{}';
    v_resto  text[][];
    v_vuelta integer := 0;
    v_avance boolean;
    i        integer;
begin
    select coalesce(array_agg(id), '{}') into v_emps
      from public.employees where company_id = v_company and name ilike '%alexander%';
    if cardinality(v_emps) = 0 then raise exception 'No hay ninguna ficha «Alexander» en %.', v_company; end if;

    -- ── DIAGNÓSTICO ──────────────────────────────────────────────────────────────
    raise notice '── El %% de comisión de cada barbero (0 = no tiene; sus servicios salen en S/ 0): ──';
    for r in select e.id, e.name, e.comision_pct,
                    (select count(*) from public.appointments a where a.company_id = v_company and a.employee_id = e.id) citas,
                    (select count(*) from public.appointments a where a.company_id = v_company and a.employee_id = e.id and a.status = 'completed') hechas
               from public.employees e where e.company_id = v_company order by e.name loop
        raise notice '  % % · % %% · % citas (% atendidas)%', rpad(r.name, 20), rpad(r.id, 22), r.comision_pct, r.citas, r.hechas,
            case when r.id = any (v_emps) then '   ← ALEXANDER' else '' end;
    end loop;
    if cardinality(v_emps) > 1 then
        raise notice '  ⚠️ Hay % fichas «Alexander»: la caja pudo anotar sus ventas en la otra. Se resetean todas.', cardinality(v_emps);
    end if;
    select count(*) into n from public.catalog
     where company_id = v_company and coalesce(tipo, '') <> 'producto' and comision_pct is not null and comision_pct = 0;
    if n > 0 then
        raise notice '  ⚠️ % servicios tienen comisión 0 %% PUESTA en el catálogo: esos no pagan a NADIE.', n;
    end if;
    if to_regclass('public.comisiones_congeladas') is not null then
        for r in select k.regla, count(*) n from public.comisiones_congeladas k
                  where k.company_id = v_company and k.employee_id = any (v_emps) group by k.regla loop
            raise notice '  Sus líneas congeladas como «%»: %', r.regla, r.n;
        end loop;
    end if;

    -- ── LO QUE SE BORRA ──────────────────────────────────────────────────────────
    select coalesce(array_agg(id), '{}') into v_citas
      from public.appointments where company_id = v_company and employee_id = any (v_emps);

    -- Todo lo que cuelga de sus citas: las tablas con una columna que apunta a appointments
    -- (por clave foránea o por llamarse appointment_id). Las boletas y notas no: se quedan.
    for t in
        select distinct c.table_name::text tabla, c.column_name::text col
          from information_schema.columns c
         where c.table_schema = 'public' and c.column_name = 'appointment_id'
           and c.table_name not in ('appointments', 'comprobantes_electronicos', 'notas_venta')
        union
        select distinct tc.table_name::text, kcu.column_name::text
          from information_schema.table_constraints tc
          join information_schema.key_column_usage kcu on kcu.constraint_name = tc.constraint_name and kcu.table_schema = tc.table_schema
          join information_schema.constraint_column_usage ccu on ccu.constraint_name = tc.constraint_name and ccu.table_schema = tc.table_schema
         where tc.constraint_type = 'FOREIGN KEY' and tc.table_schema = 'public' and ccu.table_name = 'appointments'
           and tc.table_name not in ('appointments', 'comprobantes_electronicos', 'notas_venta')
    loop
        v_tablas := v_tablas || array[[t.tabla, t.col]];
    end loop;
    v_tablas := v_tablas || array[['appointments', 'id']];

    if v_confirmo <> 'SI' then
        raise notice '── VISTA PREVIA: no se borra nada. Esto es lo de Alexander: ──';
        for i in 1 .. coalesce(array_length(v_tablas, 1), 0) loop
            execute format('select count(*) from public.%I where %I::text = any ($1)', v_tablas[i][1], v_tablas[i][2]) into n using v_citas;
            if n > 0 then raise notice '  % · %', rpad(v_tablas[i][1], 30), n; end if;
        end loop;
        select count(*) into n from public.gastos where company_id = v_company and tipo = 'adelanto' and employee_id = any (v_emps);
        raise notice '  % · %', rpad('adelantos (gastos)', 30), n;
        if to_regclass('public.comision_cierres') is not null then
            select count(*) into n from public.comision_cierres where company_id = v_company and employee_id = any (v_emps);
            raise notice '  % · %', rpad('pagos de comisión (cierres)', 30), n;
        end if;
        raise notice '── Para borrarlo: v_confirmo = ''SI'' (y v_pct si quieres ponerle su %%) y correr otra vez. ──';
        return;
    end if;

    -- 1 · Sus pagos de comisión y sus adelantos (el gasto de cada pago de comisión también).
    if to_regclass('public.comision_cierres') is not null then
        delete from public.gastos g
         where g.company_id = v_company
           and g.id::text in (select c.gasto_id from public.comision_cierres c
                               where c.company_id = v_company and c.employee_id = any (v_emps) and coalesce(c.gasto_id, '') <> '');
        get diagnostics n = row_count; if n > 0 then raise notice '  borrado gastos de sus pagos · %', n; end if;
        delete from public.comision_cierres where company_id = v_company and employee_id = any (v_emps);
        get diagnostics n = row_count; raise notice '  borrado pagos de comisión · %', n;
    end if;
    delete from public.gastos where company_id = v_company and tipo = 'adelanto' and employee_id = any (v_emps);
    get diagnostics n = row_count; raise notice '  borrado adelantos · %', n;

    -- 2 · Sus citas, de lo que cuelga a la cita (si una tabla depende de otra, otra vuelta).
    loop
        v_vuelta := v_vuelta + 1;
        v_avance := false;
        v_resto := '{}';
        for i in 1 .. coalesce(array_length(v_tablas, 1), 0) loop
            begin
                execute format('delete from public.%I where %I::text = any ($1)', v_tablas[i][1], v_tablas[i][2]) using v_citas;
                get diagnostics n = row_count;
                if n > 0 then raise notice '  borrado % · %', rpad(v_tablas[i][1], 30), n; v_total := v_total + n; end if;
                v_avance := true;
            exception when foreign_key_violation then
                v_resto := v_resto || array[[v_tablas[i][1], v_tablas[i][2]]];
            end;
        end loop;
        v_tablas := v_resto;
        exit when coalesce(array_length(v_tablas, 1), 0) = 0 or not v_avance or v_vuelta >= 8;
    end loop;
    if coalesce(array_length(v_tablas, 1), 0) > 0 then
        raise exception 'No se pudo borrar: % (otra tabla las usa). No se borró nada.', v_tablas;
    end if;

    -- 3 · Su %, si se pidió.
    if v_pct is not null then
        update public.employees set comision_pct = v_pct where company_id = v_company and id = any (v_emps);
        raise notice '  su comisión queda en % %%', v_pct;
    end if;
    raise notice '── Listo: Alexander en cero (% filas de citas). ──', v_total;
end $$;

commit;

-- Comprobación: sus fichas, su %, y lo que le queda (todo en 0 después de borrar).
select e.id, e.name, e.comision_pct,
       (select count(*) from public.appointments a where a.company_id = e.company_id and a.employee_id = e.id) as citas,
       (select count(*) from public.gastos g where g.company_id = e.company_id and g.tipo = 'adelanto' and g.employee_id = e.id) as adelantos
  from public.employees e
 where e.company_id = 'the247barbershop' and e.name ilike '%alexander%';
