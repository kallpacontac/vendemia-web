/**
 * Prueba de modules/datos/sql/0038_control_de_correcciones.sql (PGlite), encima de la 0037 real.
 *   mkdir <tmp> && cd <tmp> && npm i @electric-sql/pglite@0.2.17
 *   cp <repo>/modules/datos/sql/tests/pruebas_0038_pglite.mjs . && node pruebas_0038_pglite.mjs <repo>
 */
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
const repo = process.argv[2];
const leer = (n) => readFileSync(`${repo}/modules/datos/sql/${n}`, 'utf8').replace(/notify pgrst[^;]*;/g, '').replace(/-- Comprobación[\s\S]*$/, '');
const db = new PGlite();
let fallos = 0;
const ok = (n, c, x = '') => { if (!c) fallos++; console.log(c ? 'ok  ' : 'MAL ', n, x); };
const err = async (f) => { try { await f(); return null; } catch (e) { return e.message; } };

await db.exec(`create role anon; create role authenticated; create schema auth;
create table auth.users (id uuid primary key, email text);
insert into auth.users values ('00000000-0000-0000-0000-0000000000aa', 'admin@x.pe');
create function auth.uid() returns uuid language sql stable as $$ select '00000000-0000-0000-0000-0000000000aa'::uuid $$;
create function auth.role() returns text language sql stable as $$ select 'authenticated' $$;
create function public.rol_en(p text) returns text language sql stable as $$
  select case when p = 'c1' then nullif(current_setting('t.rol', true), '') end $$;
create function public.v2_autorizar_agenda(p_company text, p_empleado_vale boolean default false) returns text language plpgsql as $$
declare v text := public.rol_en(p_company);
begin
  if v is null then raise exception 'No tienes acceso a este negocio.'; end if;
  if v = 'empleado' and not p_empleado_vale then raise exception 'Eso lo hace el dueño o el administrador del negocio.'; end if;
  return v;
end $$;
create table memberships (company_id text, auth_user_id text, employee_id text, role text);
create table employees (id text, company_id text, name text);
insert into memberships values ('c1', '00000000-0000-0000-0000-0000000000aa', 'e9', 'admin');
insert into employees values ('e9', 'c1', 'Rosa'), ('e1', 'c1', 'Carlos');
create table leads (id text, company_id text, name text, phone text);
insert into leads values ('l1', 'c1', 'Pepe', '51911111111');
create table cobro_ajustes (company_id text primary key, foto_pago text default 'apagada');
create table comision_cierres (id uuid default gen_random_uuid(), company_id text, employee_id text, citas text[], pagado_at timestamptz default now());
create table panel_push_events (company_id text, tipo text, ref text, datos jsonb);
create function public.avisos_apuntar(p_company text, p_tipo text, p_ref text, p_datos jsonb,
  p_fila_creada timestamptz default now(), p_retraso interval default interval '0') returns void language sql as $$
  insert into panel_push_events values (p_company, p_tipo, p_ref, p_datos) $$;
create table appointments (id text primary key, company_id text, lead_id text, status text, slot_start text, service text,
  metodo_pago text, pagado_por text default '', created_at bigint default 0);
create table appointment_services (appointment_id text, price numeric);
create table pending_payments (id text primary key, company_id text, lead_id text, amount numeric, operation_id text default '',
  image_hash text default '', voucher_path text default '', verified int default 1, order_id text default '', appointment_id text default '',
  created_at bigint default extract(epoch from now())::bigint);
create table comprobantes_cobro (id uuid primary key default gen_random_uuid(), company_id text, ref_tipo text, ref_id text,
  pago_id text default '', via text, url text default 'u', image_hash text, operacion text default '', metodo text default '', monto numeric);
create table comprobantes_web (id uuid primary key default gen_random_uuid(), company_id text, appointment_id text, image_hash text,
  estado text, operacion text default '', revisado_por text default '', revisado_at timestamptz);
create function public.lector_desasignar(p_company text, p_aviso bigint) returns jsonb language sql as $$ select '{}'::jsonb $$;`);
await db.exec(leer('0037_corregir_cobro.sql'));
await db.exec(leer('0038_control_de_correcciones.sql'));
await db.exec(leer('0038_control_de_correcciones.sql'));
ok('se aplica dos veces', true);

const como = (rol) => db.exec(`select set_config('t.rol', '${rol}', false)`);
const corregir = async (cita, accion, extra = {}) =>
  (await db.query(`select public.caja_corregir_cobro('c1', $1, $2, $3, $4, $5) r`,
    [cita, accion, extra.metodo ?? null, extra.pago ?? null, extra.motivo ?? ''])).rows[0].r;
const nueva = (id, precio, pagado_por = 'panel', metodo = 'cash') => db.exec(`
  insert into appointments values ('${id}', 'c1', 'l1', 'completed', '2026-12-01 10:00', 'Corte', '${metodo}', '${pagado_por}');
  insert into appointment_services values ('${id}', ${precio});`);

await nueva('a1', 35);
await como('admin');
ok('sin motivo, no', (await err(() => corregir('a1', 'quitar_cobrada')))?.includes('por qué') === true);
ok('motivo de 2 letras, no', (await err(() => corregir('a1', 'quitar_cobrada', { motivo: 'ok' })))?.includes('por qué') === true);
ok('el admin puede de serie', (await corregir('a1', 'metodo', { metodo: 'yape', motivo: 'Fue Yape, no efectivo' })).cambio === true);

ok('el admin no cambia el permiso', (await err(() => db.query(`select public.admin_permisos_guardar('c1', false)`)))?.includes('dueño') === true);
await como('dueno');
await db.query(`select public.admin_permisos_guardar('c1', false)`);
ok('el dueño lo apaga', (await db.query(`select public.admin_permisos('c1') r`)).rows[0].r.corregir_cobros === false);
await como('admin');
ok('apagado: el admin ya no corrige', (await err(() => corregir('a1', 'quitar_cobrada', { motivo: 'ticket equivocado' })))?.includes('no habilitó') === true);
ok('…pero lee el permiso', (await db.query(`select public.admin_permisos('c1') r`)).rows[0].r.corregir_cobros === false);
await como('dueno');
let r = await corregir('a1', 'quitar_cobrada', { motivo: 'ticket equivocado' });
ok('el dueño siempre puede', r.descobrada === true, JSON.stringify(r));
ok('la base no se llama desde fuera', (await db.query(`select has_function_privilege('authenticated', 'public.v2_corregir_cobro_base(text, text, text, text, text, text)', 'execute') p`)).rows[0].p === false);

// Comisión ya pagada
await nueva('a2', 40);
await db.exec(`insert into comision_cierres (company_id, employee_id, citas) values ('c1', 'e1', array['a2'])`);
r = await corregir('a2', 'quitar_cobrada', { motivo: 'No pagó, se fue' });
ok('avisa que su comisión ya se pagó a Carlos', r.cierre?.empleado === 'Carlos', JSON.stringify(r));

// Avisos y el Cierre
const avisos = (await db.query(`select datos from panel_push_events where tipo = 'pago' order by ref`)).rows;
ok('cada corrección avisa (3)', avisos.length === 3, JSON.stringify(avisos.map((a) => a.datos.accion)));
ok('el aviso dice quién y por qué', avisos.some((a) => a.datos.quien === 'Rosa' && a.datos.motivo === 'Fue Yape, no efectivo'));
const dia = (await db.query(`select to_char(now() at time zone 'America/Lima', 'YYYY-MM-DD') d`)).rows[0].d;
const lista = (await db.query(`select public.caja_correcciones_del_dia('c1', $1) r`, [dia])).rows[0].r;
ok('el Cierre ve las 3, con cliente y quién', lista.length === 3 && lista.every((x) => x.cliente === 'Pepe' && x.quien === 'Rosa'), JSON.stringify(lista[0]));
await como('empleado');
ok('el barbero no ve las correcciones', (await err(() => db.query(`select public.caja_correcciones_del_dia('c1', $1)`, [dia])))?.includes('dueño') === true);

// Sin avisos instalados, la corrección sigue
await como('dueno');
await db.exec(`drop function public.avisos_apuntar(text, text, text, jsonb, timestamptz, interval)`);
await nueva('a3', 20);
r = await corregir('a3', 'quitar_cobrada', { motivo: 'prueba sin avisos' });
ok('sin avisos, corrige igual', r.descobrada === true);

await db.exec(leer('0038_control_de_correcciones_deshacer.sql'));
ok('deshacer deja la de la 0037', (await db.query(`select to_regprocedure('public.caja_corregir_cobro(text, text, text, text, text, text)') is not null a,
  to_regprocedure('public.v2_corregir_cobro_base(text, text, text, text, text, text)') is null b`)).rows.every((x) => x.a && x.b));

console.log(fallos ? `\n${fallos} FALLO(S)` : '\nTODAS LAS PRUEBAS PASARON');
process.exit(fallos ? 1 : 0);
