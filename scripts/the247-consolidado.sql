-- ═══════════════════════════════════════════════════════════════════════════════
-- PENDIENTE DE HOY · The 24/7, en UN solo script (19-nov-2026)
-- ═══════════════════════════════════════════════════════════════════════════════
--   Solo lo nuevo que falta correr. Pegar entero en Supabase › SQL Editor y correr. Se puede
--   repetir sin perder nada. Necesita la 0018 y la 0020 de datos y la 0004 (ya corridas).
--
--   Al final sale UNA tabla: cada pieza con «✓» o «FALTA».
--
--   Contiene, en este orden:
--      1 · Acceso y contraseñas del equipo desde el panel                 modules/datos/sql/0021_acceso_del_equipo.sql
--      2 · Fideliza oculto al equipo (The 24/7 apagado)                   modules/datos/sql/0022_fideliza_para_el_equipo.sql
--      3 · Ingresos del día en el Cierre (solo el dueño)                  modules/datos/sql/0023_ingresos_de_caja.sql
--      4 · La tarjeta de Fideliza ya es cliente (Caja y Clientes)         modules/fideliza/sql/0023_tarjeta_es_cliente.sql
--
--   Aparte (lleva su celular y correo): the247-unificar-alexander.sql.
-- ═══════════════════════════════════════════════════════════════════════════════


-- ┏━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
-- ┃ 1/4 · Acceso y contraseñas del equipo desde el panel
-- ┃ modules/datos/sql/0021_acceso_del_equipo.sql
-- ┗━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

-- ═══════════════════════════════════════════════════════════════════════════════
-- DATOS · 0021: el dueño o el administrador dan y gestionan el ACCESO de su equipo
-- ═══════════════════════════════════════════════════════════════════════════════
--
-- 19-nov-2026 (The 24/7): «que el admin o el dueño le mande y gestione sus usuarios y su
-- contraseña, en el panel». Hasta hoy las cuentas de los barberos se creaban con un script.
--
-- Usuario = su celular (por dentro, 9XXXXXXXX@equipo.vendemias.com, ya confirmado: el login
-- convierte el celular en ese correo, lib/panel/cuentaCelular.ts). Acceso de EMPLEADO
-- (memberships.role = 'member') enlazado a su ficha: entra a Mi agenda y Mi comisión.
--
--   · equipo_accesos_leer(company)                 { employee_id: { usuario } }
--   · equipo_acceso_dar(company, employee, celular) crea la cuenta (o reusa la de ese celular) y
--                                                   devuelve { usuario, clave } para pasársela.
--   · equipo_acceso_clave(company, employee)       una contraseña nueva: { usuario, clave }.
--   · equipo_acceso_quitar(company, employee)      deja de entrar a ESTE negocio (la cuenta queda).
--
-- Solo el dueño o el administrador. La contraseña nueva se genera aquí (nombre + 4 cifras) y se
-- devuelve UNA vez; en la base solo queda cifrada (bcrypt), como cualquier contraseña.
--
-- ⚠️ Una cuenta que también es de OTRO negocio, o que es dueño o administrador en alguno, NO se
-- toca la contraseña desde aquí: si no, el dueño de un negocio podría entrar a la cuenta que esa
-- persona usa en otro. En ese caso se le da acceso y la contraseña la cambia él en su menú.
--
-- Necesita v2_autorizar_agenda y rol_en; usa empleado_fichas (0018) si está. Idempotente.
-- ═══════════════════════════════════════════════════════════════════════════════

begin;

-- Quién puede: el dueño o el administrador de ese negocio. Solo para las funciones de abajo.
create or replace function public.equipo_acceso_autorizar(p_company text)
returns void language plpgsql stable security definer set search_path = public as $$
begin
    perform public.v2_autorizar_agenda(p_company);
    if coalesce(public.rol_en(p_company), '') not in ('dueno', 'admin') then
        raise exception 'El acceso del equipo lo gestiona el dueño o el administrador.' using errcode = '42501';
    end if;
end $$;

-- Una contraseña fácil de dictar: su nombre (sin tildes) + 4 cifras al azar. Mínimo 6.
create or replace function public.equipo_clave_nueva(p_nombre text)
returns text language sql volatile set search_path = public as $$
    select left(coalesce(nullif(regexp_replace(translate(lower(split_part(btrim(coalesce(p_nombre, '')), ' ', 1)),
                                                       'áéíóúüñ', 'aeiouun'), '[^a-z]', '', 'g'), ''), 'barbero'), 12)
           || lpad((floor(random() * 10000))::int::text, 4, '0');
$$;

-- ¿Se le puede cambiar la contraseña a esta cuenta desde este negocio? Solo si no es de otro
-- negocio y no es dueño ni administrador en ninguno.
create or replace function public.equipo_cuenta_es_solo_de(p_user uuid, p_company text)
returns boolean language sql stable security definer set search_path = public as $$
    select not exists (select 1 from public.memberships m
                        where m.auth_user_id = p_user::text
                          and (m.company_id <> p_company or m.role in ('owner', 'admin')));
$$;

create or replace function public.equipo_accesos_leer(p_company text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
    perform public.equipo_acceso_autorizar(p_company);
    return coalesce((
        select jsonb_object_agg(m.employee_id, jsonb_build_object(
                   'usuario', case when u.email like '%@equipo.vendemias.com' then split_part(u.email, '@', 1) else u.email end))
          from public.memberships m
          join auth.users u on u.id::text = m.auth_user_id
         where m.company_id = p_company and coalesce(m.employee_id, '') <> '' and m.role in ('member', 'agent')), '{}'::jsonb);
end $$;

create or replace function public.equipo_acceso_dar(p_company text, p_employee text, p_celular text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
    v_cel    text := right(regexp_replace(coalesce(p_celular, ''), '\D', '', 'g'), 9);
    v_email  text;
    v_nombre text;
    v_user   uuid;
    v_clave  text;
    v_nueva  boolean := false;
begin
    perform public.equipo_acceso_autorizar(p_company);
    select name into v_nombre from public.employees where id = p_employee and company_id = p_company;
    if not found then raise exception 'Ese empleado no es de este negocio.' using errcode = '22023'; end if;
    if v_cel !~ '^9\d{8}$' then
        raise exception 'El celular tiene 9 dígitos y empieza en 9.' using errcode = '22023';
    end if;
    if exists (select 1 from public.memberships where company_id = p_company and employee_id = p_employee and role in ('member', 'agent')) then
        raise exception '% ya tiene acceso: usa «Nueva contraseña».', v_nombre using errcode = '22023';
    end if;
    v_email := v_cel || '@equipo.vendemias.com';
    v_clave := public.equipo_clave_nueva(v_nombre);

    select id into v_user from auth.users where lower(email) = v_email;
    if v_user is null then
        v_user := gen_random_uuid();
        v_nueva := true;
        insert into auth.users (
            instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
            raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
            -- Vacíos y no null: con null, GoTrue falla al iniciar sesión.
            confirmation_token, recovery_token, email_change_token_new, email_change,
            email_change_token_current, phone_change, phone_change_token, reauthentication_token)
        values (
            '00000000-0000-0000-0000-000000000000', v_user, 'authenticated', 'authenticated', v_email,
            extensions.crypt(v_clave, extensions.gen_salt('bf')), now(),
            '{"provider":"email","providers":["email"]}'::jsonb, jsonb_build_object('name', v_nombre), now(), now(),
            '', '', '', '', '', '', '', '');
        insert into auth.identities (id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
        values (gen_random_uuid(), v_user, v_user::text,
                jsonb_build_object('sub', v_user::text, 'email', v_email, 'email_verified', true),
                'email', now(), now(), now());
    elsif public.equipo_cuenta_es_solo_de(v_user, p_company) then
        update auth.users set encrypted_password = extensions.crypt(v_clave, extensions.gen_salt('bf')), updated_at = now()
         where id = v_user;
    else
        v_clave := null;   -- cuenta de otro negocio: su contraseña no se toca
    end if;

    if exists (select 1 from public.memberships where auth_user_id = v_user::text and company_id = p_company) then
        update public.memberships set employee_id = p_employee
         where auth_user_id = v_user::text and company_id = p_company and role in ('member', 'agent');
    else
        insert into public.memberships (id, auth_user_id, company_id, role, employee_id)
        values ('m-' || gen_random_uuid(), v_user::text, p_company, 'member', p_employee);
    end if;

    -- Su celular, también en la ficha (0018), si está.
    if to_regclass('public.empleado_fichas') is not null then
        execute 'insert into public.empleado_fichas (company_id, employee_id, telefono) values ($1, $2, $3)
                 on conflict (company_id, employee_id) do update set telefono = excluded.telefono, actualizado_at = now()'
          using p_company, p_employee, v_cel;
    end if;
    return jsonb_build_object('usuario', v_cel, 'clave', v_clave, 'nueva', v_nueva);
end $$;

create or replace function public.equipo_acceso_clave(p_company text, p_employee text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
    v_user   uuid;
    v_email  text;
    v_nombre text;
    v_clave  text;
begin
    perform public.equipo_acceso_autorizar(p_company);
    select m.auth_user_id::uuid, u.email, e.name into v_user, v_email, v_nombre
      from public.memberships m
      join auth.users u on u.id::text = m.auth_user_id
      join public.employees e on e.id = m.employee_id and e.company_id = p_company
     where m.company_id = p_company and m.employee_id = p_employee and m.role in ('member', 'agent')
     limit 1;
    if v_user is null then
        raise exception 'Este empleado no tiene acceso: usa «Dar acceso».' using errcode = '22023';
    end if;
    if not public.equipo_cuenta_es_solo_de(v_user, p_company) then
        raise exception 'Esta cuenta también se usa en otro negocio: la contraseña la cambia la persona en su menú › Cambiar contraseña.' using errcode = '42501';
    end if;
    v_clave := public.equipo_clave_nueva(v_nombre);
    update auth.users set encrypted_password = extensions.crypt(v_clave, extensions.gen_salt('bf')), updated_at = now()
     where id = v_user;
    return jsonb_build_object('usuario', case when v_email like '%@equipo.vendemias.com' then split_part(v_email, '@', 1) else v_email end,
                              'clave', v_clave);
end $$;

create or replace function public.equipo_acceso_quitar(p_company text, p_employee text)
returns integer language plpgsql security definer set search_path = public as $$
declare
    n integer;
begin
    perform public.equipo_acceso_autorizar(p_company);
    delete from public.memberships
     where company_id = p_company and employee_id = p_employee and role in ('member', 'agent');
    get diagnostics n = row_count;
    return n;
end $$;

revoke execute on function public.equipo_acceso_autorizar(text) from public, anon, authenticated;
revoke execute on function public.equipo_clave_nueva(text) from public, anon, authenticated;
revoke execute on function public.equipo_cuenta_es_solo_de(uuid, text) from public, anon, authenticated;
revoke execute on function
    public.equipo_accesos_leer(text),
    public.equipo_acceso_dar(text, text, text),
    public.equipo_acceso_clave(text, text),
    public.equipo_acceso_quitar(text, text)
from public, anon;
grant execute on function
    public.equipo_accesos_leer(text),
    public.equipo_acceso_dar(text, text, text),
    public.equipo_acceso_clave(text, text),
    public.equipo_acceso_quitar(text, text)
to authenticated;

commit;

notify pgrst, 'reload schema';

-- Comprobación: «sí» y quién tiene acceso hoy en The 24/7.
select to_regprocedure('public.equipo_acceso_dar(text,text,text)') is not null as acceso_del_equipo;
select e.name as empleado, split_part(u.email, '@', 1) as usuario
  from public.memberships m
  join auth.users u on u.id::text = m.auth_user_id
  join public.employees e on e.id = m.employee_id
 where m.company_id = 'the247barbershop' and m.role in ('member', 'agent')
 order by e.name;


-- ┏━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
-- ┃ 2/4 · Fideliza oculto al equipo (The 24/7 apagado)
-- ┃ modules/datos/sql/0022_fideliza_para_el_equipo.sql
-- ┗━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

-- ═══════════════════════════════════════════════════════════════════════════════
-- DATOS · 0022: ¿el equipo ve Fideliza? Lo decide cada negocio
-- ═══════════════════════════════════════════════════════════════════════════════
--
-- 19-nov-2026 (The 24/7): «Fideliza no deberían verlo los empleados (debe ser configurable)».
-- En Kallpa, en cambio, el equipo SÍ lo usa: escanea las tarjetas en el mostrador.
--
--   · menu_ajustes.equipo_fideliza: null = como siempre (lo ve); false = el empleado no lo ve
--     (ni en el menú ni entrando por la dirección); true = lo ve.
--   · menu_orden(company) lo devuelve junto al orden del menú: el panel ya lo lee al entrar.
--   · menu_equipo_fideliza_guardar(company, ve): dueño, administrador o equipo de Vendemia.
--   · menu_orden_guardar: «Volver al de siempre» ya no borra la fila si guarda este ajuste.
--
-- Esto ESCONDE la pantalla. Lo que el empleado puede hacer en Fideliza lo siguen imponiendo
-- sus propios roles en la base (modules/fideliza).
--
-- Deja a The 24/7 con Fideliza oculto para el equipo. Necesita la 0020. Idempotente.
-- Deshacer: alter table public.menu_ajustes drop column equipo_fideliza; (y volver a correr la 0020).
-- ═══════════════════════════════════════════════════════════════════════════════

begin;

alter table public.menu_ajustes add column if not exists equipo_fideliza boolean;

create or replace function public.menu_orden(p_company text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
    m public.menu_ajustes;
begin
    if public.rol_en(p_company) is null and not public.es_admin_plataforma() then
        raise exception 'No tienes acceso a este negocio.' using errcode = '42501';
    end if;
    select * into m from public.menu_ajustes where company_id = p_company;
    if not found then
        return jsonb_build_object('orden', '[]'::jsonb, 'en_mas', '[]'::jsonb, 'equipo_fideliza', null);
    end if;
    return jsonb_build_object('orden', to_jsonb(m.orden), 'en_mas', to_jsonb(m.en_mas),
                              'equipo_fideliza', to_jsonb(m.equipo_fideliza));
end $$;

create or replace function public.menu_orden_guardar(p_company text, p_orden text[], p_en_mas text[] default '{}')
returns jsonb language plpgsql security definer set search_path = public as $$
declare
    v_orden  text[];
    v_en_mas text[];
begin
    if coalesce(public.rol_en(p_company), '') not in ('dueno', 'admin') and not public.es_admin_plataforma() then
        raise exception 'El orden del menú lo cambia el dueño o el administrador.' using errcode = '42501';
    end if;
    select coalesce(array_agg(x order by i), '{}') into v_orden
      from (select distinct on (x) x, i from unnest(coalesce(p_orden, '{}')) with ordinality u(x, i)
             where x like '/panel%' and length(x) <= 80 order by x, i) d;
    select coalesce(array_agg(distinct x), '{}') into v_en_mas
      from unnest(coalesce(p_en_mas, '{}')) x where x like '/panel/%' and length(x) <= 80;
    if cardinality(v_orden) > 40 or cardinality(v_en_mas) > 40 then
        raise exception 'Demasiadas entradas en el menú.';
    end if;

    insert into public.menu_ajustes (company_id, orden, en_mas, updated_by, updated_at)
    values (p_company, v_orden, v_en_mas, (select auth.uid()), now())
    on conflict (company_id) do update
       set orden = excluded.orden, en_mas = excluded.en_mas,
           updated_by = excluded.updated_by, updated_at = excluded.updated_at;
    -- Sin orden y sin el ajuste de Fideliza, no queda nada que guardar: el de siempre.
    delete from public.menu_ajustes
     where company_id = p_company and cardinality(orden) = 0 and cardinality(en_mas) = 0 and equipo_fideliza is null;
    return jsonb_build_object('orden', to_jsonb(v_orden), 'en_mas', to_jsonb(v_en_mas));
end $$;

create or replace function public.menu_equipo_fideliza_guardar(p_company text, p_ve boolean)
returns boolean language plpgsql security definer set search_path = public as $$
begin
    if coalesce(public.rol_en(p_company), '') not in ('dueno', 'admin') and not public.es_admin_plataforma() then
        raise exception 'Esto lo cambia el dueño o el administrador.' using errcode = '42501';
    end if;
    insert into public.menu_ajustes (company_id, equipo_fideliza, updated_by, updated_at)
    values (p_company, p_ve, (select auth.uid()), now())
    on conflict (company_id) do update
       set equipo_fideliza = excluded.equipo_fideliza, updated_by = excluded.updated_by, updated_at = excluded.updated_at;
    delete from public.menu_ajustes
     where company_id = p_company and cardinality(orden) = 0 and cardinality(en_mas) = 0 and equipo_fideliza is null;
    return p_ve;
end $$;

revoke all on function public.menu_equipo_fideliza_guardar(text, boolean) from public, anon;
grant execute on function public.menu_equipo_fideliza_guardar(text, boolean) to authenticated;

-- The 24/7: los barberos no ven Fideliza (lo lleva la caja).
insert into public.menu_ajustes (company_id, equipo_fideliza)
select 'the247barbershop', false
 where exists (select 1 from public.companies where id = 'the247barbershop')
on conflict (company_id) do update set equipo_fideliza = false;

commit;

notify pgrst, 'reload schema';

-- Comprobación: «false» para The 24/7.
select company_id, equipo_fideliza from public.menu_ajustes where company_id = 'the247barbershop';


-- ┏━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
-- ┃ 3/4 · Ingresos del día en el Cierre (solo el dueño)
-- ┃ modules/datos/sql/0023_ingresos_de_caja.sql
-- ┗━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

-- ═══════════════════════════════════════════════════════════════════════════════
-- DATOS · 0023: ingresos sueltos del día en el Cierre de caja (solo el dueño los apunta)
-- ═══════════════════════════════════════════════════════════════════════════════
--
-- 19-nov-2026 (The 24/7): «en el cierre de caja, solo para la cuenta del dueño, que pueda
-- ingresar los ingresos del día y los gastos/adelantos».
--
-- Un ingreso suelto es dinero que entró a la caja sin un ticket: un corte que no se anotó, una
-- venta por fuera, un fondo que se puso. Suma a «Entró, por método» y al neto del día.
--
--   · caja_ingresos_leer(company, dia)        dueño o administrador (el cierre tiene que cuadrar).
--   · caja_ingreso_guardar(company, datos)    SOLO el dueño. datos: {dia, concepto, importe, metodo}.
--   · caja_ingreso_borrar(company, id)        SOLO el dueño.
--
-- La tabla no se lee ni se escribe directo: solo por estas funciones. Idempotente.
-- Deshacer: drop table public.caja_ingresos cascade;
-- ═══════════════════════════════════════════════════════════════════════════════

begin;

create table if not exists public.caja_ingresos (
    id         uuid primary key default gen_random_uuid(),
    company_id text not null,
    dia        date not null,
    concepto   text not null check (char_length(concepto) between 1 and 120),
    importe    numeric(12,2) not null check (importe > 0 and importe < 1000000),
    metodo     text not null check (metodo in ('cash', 'yape', 'plin', 'bank_transfer')),
    creado_por uuid,
    creado_at  timestamptz not null default now()
);
create index if not exists caja_ingresos_por_dia on public.caja_ingresos (company_id, dia);
alter table public.caja_ingresos enable row level security;
revoke all on public.caja_ingresos from anon, authenticated;

create or replace function public.caja_ingresos_leer(p_company text, p_dia date)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
    if coalesce(public.rol_en(p_company), '') not in ('dueno', 'admin') then
        raise exception 'El cierre de caja es del dueño o del administrador.' using errcode = '42501';
    end if;
    return coalesce((
        select jsonb_agg(jsonb_build_object('id', i.id, 'dia', i.dia, 'concepto', i.concepto,
                                            'importe', i.importe, 'metodo', i.metodo, 'creado_at', i.creado_at)
                         order by i.creado_at)
          from public.caja_ingresos i
         where i.company_id = p_company and i.dia = p_dia), '[]'::jsonb);
end $$;

create or replace function public.caja_ingreso_guardar(p_company text, p_datos jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
    v_fila public.caja_ingresos;
    v_dia  date;
    v_imp  numeric;
begin
    if coalesce(public.rol_en(p_company), '') <> 'dueno' then
        raise exception 'Los ingresos del día solo los apunta el dueño.' using errcode = '42501';
    end if;
    begin
        v_dia := (p_datos->>'dia')::date;
        v_imp := round((p_datos->>'importe')::numeric, 2);
    exception when others then
        raise exception 'Revisa el día y el importe.' using errcode = '22023';
    end;
    if v_dia is null or v_dia > current_date + 1 then raise exception 'Ese día no vale.' using errcode = '22023'; end if;
    if v_imp is null or v_imp <= 0 then raise exception '¿Cuánto entró?' using errcode = '22023'; end if;
    if btrim(coalesce(p_datos->>'concepto', '')) = '' then raise exception '¿De qué es el ingreso?' using errcode = '22023'; end if;

    insert into public.caja_ingresos (company_id, dia, concepto, importe, metodo, creado_por)
    values (p_company, v_dia, left(btrim(p_datos->>'concepto'), 120), v_imp,
            coalesce(nullif(p_datos->>'metodo', ''), 'cash'), (select auth.uid()))
    returning * into v_fila;
    return to_jsonb(v_fila) - 'company_id' - 'creado_por';
end $$;

create or replace function public.caja_ingreso_borrar(p_company text, p_id uuid)
returns integer language plpgsql security definer set search_path = public as $$
declare
    n integer;
begin
    if coalesce(public.rol_en(p_company), '') <> 'dueno' then
        raise exception 'Los ingresos del día solo los borra el dueño.' using errcode = '42501';
    end if;
    delete from public.caja_ingresos where company_id = p_company and id = p_id;
    get diagnostics n = row_count;
    return n;
end $$;

revoke execute on function public.caja_ingresos_leer(text, date) from public, anon;
revoke execute on function public.caja_ingreso_guardar(text, jsonb) from public, anon;
revoke execute on function public.caja_ingreso_borrar(text, uuid) from public, anon;
grant execute on function public.caja_ingresos_leer(text, date) to authenticated;
grant execute on function public.caja_ingreso_guardar(text, jsonb) to authenticated;
grant execute on function public.caja_ingreso_borrar(text, uuid) to authenticated;

commit;

notify pgrst, 'reload schema';

select to_regprocedure('public.caja_ingreso_guardar(text,jsonb)') is not null as ingresos_de_caja;


-- ┏━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
-- ┃ 4/4 · La tarjeta de Fideliza ya es cliente (Caja y Clientes)
-- ┃ modules/fideliza/sql/0023_tarjeta_es_cliente.sql
-- ┗━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

-- ═══════════════════════════════════════════════════════════════════════════════
-- FIDELIZA · 0023: quien saca su tarjeta ya es CLIENTE del negocio
-- ═══════════════════════════════════════════════════════════════════════════════
--
-- 19-nov-2026 (The 24/7): «Alex creó su tarjeta y no lo veo en Caja al buscar su nombre ni en
-- el módulo de Clientes». La tarjeta guarda a la persona en loyalty_members (alias) y su celular
-- en loyalty_contacts; Caja y Clientes buscan en public.leads. No se tocaban.
--
--   · Al guardar el celular de una tarjeta (alta pública, panel o caja), se crea su cliente en
--     leads con ese celular y su nombre, o se enlaza al que ya existe (v2_lead, la misma regla
--     que la Nueva cita y el Cobrar de Caja). Un cliente que ya existía sin nombre lo recibe.
--   · Si cambia el nombre de la tarjeta y el cliente no tenía nombre, también.
--   · Nunca bloquea la tarjeta: si algo falla al crear el cliente, la tarjeta se guarda igual.
--   · Y las tarjetas que ya existen: se crean sus clientes ahora (al correr esto).
--
-- Necesita datos 0004 (v2_lead, v2_telefono). Idempotente.
-- Deshacer: drop trigger tr_loyalty_contacto_cliente on public.loyalty_contacts;
--           drop trigger tr_loyalty_alias_cliente on public.loyalty_members;
-- ═══════════════════════════════════════════════════════════════════════════════

begin;

-- El cliente de una tarjeta: su celular + su nombre. null si no tiene celular.
create or replace function public.loyalty_cliente_de(p_company text, p_member uuid)
returns text language plpgsql security definer set search_path = public as $$
declare
    v_tel    text;
    v_nombre text;
    v_lead   text;
begin
    select c.value into v_tel from public.loyalty_contacts c
     where c.company_id = p_company and c.member_id = p_member and c.kind = 'phone';
    if v_tel is null or public.v2_telefono(v_tel) !~ '^\d{8,15}$' then return null; end if;
    select nullif(btrim(coalesce(m.alias, '')), '') into v_nombre
      from public.loyalty_members m where m.company_id = p_company and m.id = p_member;
    select l.lead_id into v_lead
      from public.v2_lead(p_company, v_tel, coalesce(v_nombre, 'Cliente del club'), 'fideliza') l;
    return v_lead;
exception when others then
    return null;   -- la tarjeta manda: si el cliente no se pudo crear, no se pierde la tarjeta
end $$;
revoke execute on function public.loyalty_cliente_de(text, uuid) from public, anon, authenticated;

create or replace function public.loyalty_tg_contacto_cliente()
returns trigger language plpgsql security definer set search_path = public as $$
begin
    if new.kind = 'phone' then
        perform public.loyalty_cliente_de(new.company_id, new.member_id);
    end if;
    return null;
end $$;

drop trigger if exists tr_loyalty_contacto_cliente on public.loyalty_contacts;
create trigger tr_loyalty_contacto_cliente
    after insert or update of value on public.loyalty_contacts
    for each row execute function public.loyalty_tg_contacto_cliente();

create or replace function public.loyalty_tg_alias_cliente()
returns trigger language plpgsql security definer set search_path = public as $$
begin
    if new.alias is distinct from old.alias and nullif(btrim(coalesce(new.alias, '')), '') is not null then
        perform public.loyalty_cliente_de(new.company_id, new.id);
    end if;
    return null;
end $$;

drop trigger if exists tr_loyalty_alias_cliente on public.loyalty_members;
create trigger tr_loyalty_alias_cliente
    after update of alias on public.loyalty_members
    for each row execute function public.loyalty_tg_alias_cliente();

-- Las tarjetas que ya existen: sus clientes, ahora.
select count(public.loyalty_cliente_de(c.company_id, c.member_id)) as clientes_enlazados
  from public.loyalty_contacts c
  join public.loyalty_members m on m.company_id = c.company_id and m.id = c.member_id and m.status <> 'deleted'
 where c.kind = 'phone';

commit;

notify pgrst, 'reload schema';

-- Comprobación: las tarjetas de The 24/7 con celular y su cliente (debe salir «sí» en todas).
select m.alias as nombre, c.value as celular,
       case when exists (select 1 from public.leads l
                          where l.company_id = c.company_id and l.phone = public.v2_telefono(c.value)) then 'sí' else 'NO' end as en_clientes
  from public.loyalty_contacts c
  join public.loyalty_members m on m.company_id = c.company_id and m.id = c.member_id
 where c.company_id = 'the247barbershop' and c.kind = 'phone' and m.status <> 'deleted'
 order by m.created_at desc;


-- ══ COMPROBACIÓN FINAL: cada pieza, ✓ o FALTA ══════════════════════════════════════
select pieza, case when esta then '✓' else 'FALTA' end as estado
  from (values
    (1, '0021 acceso del equipo', to_regprocedure('public.equipo_acceso_dar(text,text,text)') is not null),
    (2, '0022 Fideliza oculto al equipo', to_regprocedure('public.menu_equipo_fideliza_guardar(text,boolean)') is not null),
    (3, '0023 ingresos del día', to_regprocedure('public.caja_ingreso_guardar(text,jsonb)') is not null),
    (4, 'fideliza 0023 tarjeta = cliente', to_regprocedure('public.loyalty_cliente_de(text,uuid)') is not null)
  ) t(n, pieza, esta)
 order by n;
