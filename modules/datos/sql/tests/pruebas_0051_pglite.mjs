/**
 * Prueba de modules/datos/sql/0051 (el sello al cobrar desde Mi agenda) contra PGlite. Montaje: el de la 0039 (Fideliza hasta la 0033).
 * Reales: todo Fideliza 0001–0033 (menos 0023, 0024, 0031 y 0032), el congelado de comisiones (0011),
 * v2_lead y compañía (0004) y caja_ticket. Simulados: rol_en, mi_empleado, la hora y quién cobra.
 *
 *   mkdir <tmp> && cd <tmp> && npm i @electric-sql/pglite@0.5.8
 *   cp <repo>/modules/datos/sql/tests/pruebas_0051_pglite.mjs . && node pruebas_0051_pglite.mjs <repo>
 */
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
const repo = process.argv[2];
const leer = (p) => readFileSync(`${repo}/${p}`, 'utf8').replace(/\r\n/g, '\n').replace(/notify pgrst[^;]*;/g, '');
const fn = (texto, nombre) => texto.match(new RegExp(`create or replace function public\\.${nombre}\\b[\\s\\S]*?\\$\\$;`))[0];
const db = new PGlite();
const ex = (s) => db.exec(s);
const q = async (s, p) => (await db.query(s, p)).rows;
const v1 = async (s, p) => Object.values((await q(s, p))[0] ?? { x: null })[0];
const err = async (f) => { try { await f(); return ''; } catch (e) { return e.message; } };
let fallos = 0;
const ok = (n, c, extra = '') => { if (!c) fallos++; console.log(c ? 'ok  ' : 'MAL ', n, c ? '' : extra); };
const D = '11111111-1111-1111-1111-111111111111', E = '33333333-3333-3333-3333-333333333333';

await ex(`create role anon; create role authenticated; create role service_role; create schema auth; create schema extensions;
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('t.uid', true), '')::uuid $$;
create function auth.role() returns text language sql stable as $$ select 'authenticated' $$;
create function auth.jwt() returns jsonb language sql stable as $$ select '{}'::jsonb $$;
create table public.companies (id text primary key, name text, owner_phone text, slot_minutes integer);
create table public.platform_admins (auth_user_id text primary key);
create table public.memberships (id text primary key, auth_user_id text, company_id text, role text, employee_id text);`);
const dir = 'modules/fideliza/sql/';
for (const f of readdirSync(`${repo}/${dir}`).filter((f) => /^\d{4}_[a-z0-9_]+\.sql$/.test(f) && !/deshacer/.test(f) && !/^(0023|0024|0031|0032|0034|0035)/.test(f)).sort()) await ex(leer(dir + f));
await ex(`create or replace function public.loyalty_srv_check() returns void language sql as $$ select $$;
create function public.rol_en(p text) returns text language sql stable as $$ select nullif(current_setting('t.rol', true), '') $$;
create function public.mi_empleado(p text) returns text language sql stable as $$ select nullif(current_setting('t.ficha', true), '') $$;
create function public.v2_autorizar_agenda(p text, p_empleado_vale boolean default false) returns text language plpgsql as $$
begin
  if public.rol_en(p) is null then raise exception 'No tienes acceso a este negocio.'; end if;
  if public.rol_en(p) = 'empleado' and not p_empleado_vale then raise exception 'Eso lo hace el dueño o el administrador del negocio.'; end if;
  return public.rol_en(p);
end $$;
create function public.v2_empleado_puede_cobrar(p text) returns text language plpgsql as $$
begin
  if coalesce(current_setting('t.cobra', true), '') <> 'si' then raise exception 'En este negocio los empleados no cobran: el cobro lo apunta la caja.'; end if;
  return coalesce(public.mi_empleado(p), '');
end $$;
create function public.v2_ahora() returns text language sql as $$ select to_char(now() at time zone 'America/Lima', 'YYYY-MM-DD HH24:MI') $$;
create function public.v2_es_cancha(p text, i text) returns boolean language sql as $$ select false $$;
create table tu_pagina (company_id text, secciones jsonb);
create table employees (id text primary key, company_id text, name text, is_active integer, comision_pct numeric);
create table catalog (id text primary key, company_id text, name text, price numeric, duration_minutes integer, is_active integer,
  sort_order integer, tipo text default '', schedule_slots text default '', stock integer, comision_pct numeric, comision_monto numeric);
create table catalogo_costos (catalog_id text, company_id text, costo numeric);
create table leads (id text primary key, company_id text, phone text, name text, source text, created_at timestamptz default clock_timestamp());
create table appointments (id text primary key, company_id text, lead_id text, service text, slot_start text, slot_end text, slot_minutes integer,
  employee_id text default '', status text, sede text default '', beneficiario text default '', cumplido_por text default '', pagado_por text default '');
create table appointment_services (id text primary key, appointment_id text, company_id text, catalog_item_id text, name text, price numeric, duration_minutes integer, sort_order integer);
create table pending_payments (id text primary key, company_id text, appointment_id text, amount numeric);
create table orders (id text primary key, company_id text, items text);
insert into companies values ('c1', 'Barbería Norte', '', 30);
insert into memberships values ('m1', '${D}', 'c1', 'owner', null), ('m2', '${E}', 'c1', 'employee', 'e1');
insert into employees values ('e1', 'c1', 'Jhon', 1, 40), ('e2', 'c1', 'Alex', 1, 50);
insert into catalog (id, company_id, name, price, duration_minutes, is_active, sort_order, tipo, stock, comision_monto) values
  ('corte', 'c1', 'Corte clásico', 20, 30, 1, 1, '', null, null), ('barba', 'c1', 'Barba', 10, 20, 1, 2, '', null, 4), ('cera', 'c1', 'Cera', 30, 0, 1, 3, 'producto', 9, null);`);
const s4 = leer('modules/datos/sql/0004_agenda_en_nube.sql');
for (const n of ['v2_json', 'v2_franjas', 'v2_telefono', 'v2_lead']) await ex(fn(s4, n));
await ex(fn(leer('modules/tu-pagina/sql/0025_aforo_por_sede.sql'), 'v2_sede_cfg'));
await ex(leer('modules/datos/sql/0011_venta_congelada.sql').replace(/-- ── 4 ·[\s\S]*$/, '').replace(/^\s*(begin|commit);\s*$/gm, ''));
await ex(leer('modules/tu-pagina/sql/0031_cobrar_ticket_en_caja.sql').replace(/-- Comprobación:[\s\S]*$/, ''));
await ex(leer('modules/datos/sql/0039_premio_al_cobrar.sql'));
await ex(leer('modules/datos/sql/0039_premio_al_cobrar.sql'));
ok('la 0039 se puede correr dos veces', true);

const como = (rol, uid = D, ficha = '', cobra = '') => ex(`select set_config('t.rol','${rol}',false), set_config('t.uid','${uid}',false), set_config('t.ficha','${ficha}',false), set_config('t.cobra','${cobra}',false)`);
await como('dueno');
await q(`select loyalty_settings_save('c1', '{"slug":"barberia-norte","display_name":"Barbería Norte"}')`);
const prog = await v1(`select loyalty_program_save('c1', null, 'Club', 'x', 'repeat', $1::jsonb)`, [JSON.stringify({ rule_type: 'stamps', stamps_per_purchase: 1, reward_threshold: 2, reward_description: 'Corte gratis' })]);
await q(`select loyalty_program_publish('c1', $1)`, [prog]);
await q(`select loyalty_amigos_guardar('c1', $1::jsonb)`, [JSON.stringify({ activo: true, cada: 1, premio: '50 % de descuento', catalogo_id: null, regalo: false, regalo_tipo: 'monto', regalo_valor: 10, regalo_texto: '', regalo_dias: 30, sello_amigo: false, vale_color: 'marca' })]);
await ex(leer('modules/datos/sql/0051_sello_desde_mi_agenda.sql'));
await ex(leer('modules/datos/sql/0051_sello_desde_mi_agenda.sql'));
ok('la 0051 se puede correr dos veces', true);

let k = 0;
const crear = (n, t) => v1(`select loyalty_member_create('c1', $1, $2, null, false, $3, 'panel')`, [n, t, 'clave-' + ++k + '-larga']);
const diego = await crear('Diego', '+51911111111'), luis = await crear('Luis', '+51922222222');
await q(`select loyalty_amigo_anotar_panel('c1', $1, $2)`, [luis.member_id, diego.member_id]);
const ticket = (d) => v1(`select caja_ticket('c1', $1::jsonb)`, [JSON.stringify({ items: ['corte'], employee_id: 'e1', telefono: '922222222', nombre: 'Luis', ...d })]);
const tarjeta = (cita) => v1(`select mi_tarjeta_de_cita('c1', $1)`, [cita]);
// Lo que hace caja.registrar (selloDeCita.ts): loyalty_record con la cita de clave.
const registrar = (m, cita) => v1(`select loyalty_record('c1', $1, 'purchase', 2000, null, null, $2, 'caja')`, [m, 'cita-' + cita]);
const cobrar = (cita) => q(`update appointments set pagado_por = 'empleado' where id = $1`, [cita]);

// 1 · Antes de cobrar, nada
let r = await ticket({});
ok('sin cobrar: no suma', (await tarjeta(r.id)).status === 'sin_cobrar', JSON.stringify(await tarjeta(r.id)));

// 2 · El barbero cobra SU cita (como en Mi agenda)
await cobrar(r.id);
await como('empleado', E, 'e1', 'si');
let t = await tarjeta(r.id);
ok('cobrada: dice de quién es la tarjeta, sin el celular', t.status === 'ok' && t.miembros.length === 1 && t.miembros[0].id === luis.member_id && !JSON.stringify(t).includes('922'), JSON.stringify(t));
ok('con su regla (sellos) y lo cobrado', t.miembros[0].rule_type === 'stamps' && Number(t.total) === 20 && t.gratis === false, JSON.stringify(t));
let s = await registrar(luis.member_id, r.id);
ok('el barbero (cajero en Fideliza) puede poner el sello', s.status === 'created' && s.units === 1, JSON.stringify(s));
ok('y así Luis cuenta como amigo de Diego', (await v1(`select estado from loyalty_amigos where invitado_id = $1`, [luis.member_id])) === 'contado');
ok('Diego gana su premio por traerlo', (await v1(`select rewards_available from loyalty_members where id = $1`, [diego.member_id])) === 1);
await como('dueno');
s = await registrar(luis.member_id, r.id);
ok('si la caja también la toca, no suma dos veces', s.status === 'replayed', JSON.stringify(s));

// 3 · Lo que no es suyo
await como('empleado', E, 'e2', 'si');
ok('la cita de otro barbero: nada', (await tarjeta(r.id)).status === 'no_encontrada');
await como('', E);
ok('sin acceso al negocio: error', /No tienes acceso/.test(await err(() => tarjeta(r.id))));

// 4 · Sin celular, sin tarjeta, gratis con su premio
await como('dueno');
r = await ticket({ telefono: '', nombre: 'Sin número' });
await cobrar(r.id);
ok('sin celular: no hay a quién', ['sin_celular', 'no_encontrada'].includes((await tarjeta(r.id)).status), JSON.stringify(await tarjeta(r.id)));
r = await ticket({ telefono: '933333333', nombre: 'Nueva' });
await cobrar(r.id);
ok('celular sin tarjeta: nada', (await tarjeta(r.id)).status === 'sin_tarjeta');
const premio = (await v1(`select caja_premios('c1', '{}', '911111111')`)).tel[0];
r = await ticket({ telefono: '911111111', nombre: 'Diego', premio: { reward_id: premio.id, monto: 10 } });
await cobrar(r.id);
t = await tarjeta(r.id);
ok('con premio y algo que pagar, suma', t.status === 'ok' && Number(t.total) === 10 && t.gratis === false, JSON.stringify(t));
await q(`update loyalty_rewards set status = 'available' where id = $1`, [premio.id]);
await q(`update appointment_services set price = 0 where appointment_id = $1`, [r.id]);
ok('salió gratis con su premio: no suma', (await tarjeta(r.id)).gratis === true, JSON.stringify(await tarjeta(r.id)));

console.log(fallos ? `\n${fallos} FALLOS` : '\nTODAS LAS PRUEBAS PASARON');
process.exit(fallos ? 1 : 0);
