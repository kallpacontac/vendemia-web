-- ═══════════════════════════════════════════════════════════════════════════════
-- The 24/7 · UNA sola ficha de barbero para Alexander (19-nov-2026). Se puede repetir.
-- ═══════════════════════════════════════════════════════════════════════════════
--   En Comisiones salían DOS: «alexander» y «Alexander». Ya unificamos su CUENTA de entrada
--   (the247-unificar-alexander.sql); esto une su FICHA de barbero, que es a nombre de quién se
--   anotan los cortes, las comisiones y los adelantos.
--
--   · Se queda la ficha enlazada a su cuenta (la que usa al entrar). Si ninguna o las dos lo
--     están, la que más citas tiene. Para elegirla a mano: pon su id en v_queda.
--   · TODO lo de la otra pasa a la que se queda: citas, adelantos, pagos de comisión, comisión
--     congelada, horarios, ausencias, su celular/DNI/sedes… (cada tabla con employee_id). Si en
--     una tabla las dos tienen fila (p. ej. su ficha de datos), gana la de la que se queda.
--   · La que se queda toma el % de comisión más alto de las dos y la foto si no tenía.
--   · La otra se borra; si algo aún la usa, queda desactivada y renombrada «(unida)».
--
--   CÓMO SE USA
--     1 · Córrelo tal cual (v_confirmo = 'NO'): solo ENSEÑA las fichas, cuál se queda y qué se
--         movería (en «Messages» del SQL Editor). No cambia nada.
--     2 · Si es lo que quieres: v_confirmo = 'SI' y córrelo otra vez.
-- ═══════════════════════════════════════════════════════════════════════════════

begin;

do $$
declare
    v_company  constant text := 'the247barbershop';
    v_confirmo constant text := 'NO';      -- ← 'SI' para unir
    v_queda    text          := null;      -- ← opcional: el id de la ficha que se queda
    v_nombre   constant text := 'Alexander';  -- cómo se llamará la que se queda
    v_otras    text[];
    t          record;
    r          record;
    n          bigint;
    v_tiene_company boolean;
begin
    -- Las fichas «alexander», con sus citas y si están enlazadas a una cuenta.
    raise notice '── Fichas «Alexander» de %: ──', v_company;
    for r in
        select e.id, e.name, e.comision_pct, e.is_active,
               (select count(*) from public.appointments a where a.company_id = v_company and a.employee_id = e.id) citas,
               exists (select 1 from public.memberships m where m.company_id = v_company and m.employee_id = e.id) con_cuenta
          from public.employees e
         where e.company_id = v_company and e.name ilike '%alexander%'
         order by e.created_at loop
        raise notice '  % · «%» · % %% · % citas · %', rpad(r.id, 24), r.name, r.comision_pct, r.citas,
            case when r.con_cuenta then 'ENLAZADA A SU CUENTA' else 'sin cuenta' end;
    end loop;

    if v_queda is null then
        select e.id into v_queda
          from public.employees e
         where e.company_id = v_company and e.name ilike '%alexander%'
         order by exists (select 1 from public.memberships m where m.company_id = v_company and m.employee_id = e.id) desc,
                  (select count(*) from public.appointments a where a.company_id = v_company and a.employee_id = e.id) desc,
                  e.created_at
         limit 1;
    end if;
    if v_queda is null then raise exception 'No hay ninguna ficha «Alexander» en %.', v_company; end if;

    select coalesce(array_agg(id), '{}') into v_otras
      from public.employees where company_id = v_company and name ilike '%alexander%' and id <> v_queda;
    raise notice '── Se queda: %  ·  se une(n) a ella: %', v_queda, v_otras;
    if cardinality(v_otras) = 0 then raise notice 'Ya hay una sola ficha: nada que unir.'; return; end if;

    -- Qué se movería, tabla por tabla.
    for t in
        select c.table_name::text tabla
          from information_schema.columns c
          join information_schema.tables tb on tb.table_schema = c.table_schema and tb.table_name = c.table_name and tb.table_type = 'BASE TABLE'
         where c.table_schema = 'public' and c.column_name = 'employee_id' and c.table_name <> 'employees'
         order by 1
    loop
        execute format('select count(*) from public.%I where employee_id::text = any ($1)', t.tabla) into n using v_otras;
        if n > 0 then raise notice '  % · % filas', rpad(t.tabla, 30), n; end if;
    end loop;

    if v_confirmo <> 'SI' then
        raise notice 'Solo vista previa: no se cambió nada. Para unir: v_confirmo = ''SI'' (y v_queda si quieres otra).';
        return;
    end if;

    -- 1 · Lo de la otra, a la que se queda.
    for t in
        select c.table_name::text tabla
          from information_schema.columns c
          join information_schema.tables tb on tb.table_schema = c.table_schema and tb.table_name = c.table_name and tb.table_type = 'BASE TABLE'
         where c.table_schema = 'public' and c.column_name = 'employee_id' and c.table_name <> 'employees'
         order by 1
    loop
        begin
            execute format('update public.%I set employee_id = $1 where employee_id::text = any ($2)', t.tabla) using v_queda, v_otras;
            get diagnostics n = row_count;
            if n > 0 then raise notice '  movido % · %', rpad(t.tabla, 30), n; end if;
        exception when unique_violation then
            -- Las dos tienen fila aquí (una por barbero): gana la de la que se queda.
            execute format('delete from public.%I where employee_id::text = any ($1)', t.tabla) using v_otras;
            get diagnostics n = row_count;
            raise notice '  % · ya tenía la suya: % fila(s) de la otra descartadas', rpad(t.tabla, 30), n;
        end;
    end loop;

    -- 2 · La que se queda: su nombre, el % más alto y la foto si no tenía.
    update public.employees e
       set name = v_nombre,
           comision_pct = greatest(e.comision_pct, coalesce((select max(o.comision_pct) from public.employees o
                                                             where o.company_id = v_company and o.id = any (v_otras)), 0)),
           foto_url = coalesce(nullif(e.foto_url, ''), (select o.foto_url from public.employees o
                                                         where o.company_id = v_company and o.id = any (v_otras)
                                                           and coalesce(o.foto_url, '') <> '' limit 1)),
           is_active = 1
     where e.company_id = v_company and e.id = v_queda;

    -- 3 · La otra: fuera (o, si algo la usa todavía, desactivada).
    begin
        delete from public.employees where company_id = v_company and id = any (v_otras);
        raise notice '  ficha(s) sobrante(s) borrada(s)';
    exception when foreign_key_violation then
        update public.employees set is_active = 0, name = name || ' (unida)'
         where company_id = v_company and id = any (v_otras);
        raise notice '  ficha(s) sobrante(s) desactivada(s) y renombrada(s) «(unida)»';
    end;
    raise notice '── Listo: una sola ficha, %. ──', v_queda;
end $$;

commit;

-- Comprobación: debe quedar UNA ficha activa, con todas sus citas y su %.
select e.id, e.name, e.comision_pct, e.is_active,
       (select count(*) from public.appointments a where a.company_id = e.company_id and a.employee_id = e.id) as citas,
       exists (select 1 from public.memberships m where m.company_id = e.company_id and m.employee_id = e.id) as con_cuenta
  from public.employees e
 where e.company_id = 'the247barbershop' and e.name ilike '%alexander%';
