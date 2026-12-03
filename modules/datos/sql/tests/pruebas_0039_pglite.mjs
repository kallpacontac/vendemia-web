/**
 * Prueba de modules/datos/sql/0039 (el premio de Fideliza dentro del cobro) contra PGlite.
 * Reales: todo Fideliza 0001–0033 (menos 0023, 0024, 0031 y 0032), el congelado de comisiones (0011),
 * v2_lead y compañía (0004) y caja_ticket. Simulados: rol_en, mi_empleado, la hora y quién cobra.
 *
 *   mkdir <tmp> && cd <tmp> && npm i @electric-sql/pglite@0.5.8
 *   cp <repo>/modules/datos/sql/tests/pruebas_0039_pglite.mjs . && node pruebas_0039_pglite.mjs <repo>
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
for (const f of readdirSync(`${repo}/${dir}`).filter((f) => /^\d{4}_[a-z0-9_]+\.sql$/.test(f) && !/deshacer/.test(f) && !/^(0023|0024|0031|0032)/.test(f)).sort()) await ex(leer(dir + f));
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
let k = 0;
const crear = (n, t) => v1(`select loyalty_member_create('c1', $1, $2, null, false, $3, 'panel')`, [n, t, 'clave-' + ++k + '-larga']);
const sello = (id) => q(`select loyalty_record('c1', $1, 'purchase', 3000, null, null, $2, 'caja')`, [id, 'sello-' + ++k + '-clave']);
const diego = await crear('Diego', '+51911111111'), luis = await crear('Luis', '+51922222222');
await q(`select loyalty_amigo_anotar_panel('c1', $1, $2)`, [luis.member_id, diego.member_id]);
const ticket = (d) => v1(`select caja_ticket('c1', $1::jsonb)`, [JSON.stringify({ items: ['corte'], employee_id: 'e1', telefono: '922222222', nombre: 'Luis', ...d })]);
const premios = async (tel) => (await v1(`select caja_premios('c1', '{}', $1)`, [tel])).tel;
const usar = (cita, p) => v1(`select caja_premio_usar('c1', $1, $2::jsonb)`, [cita, JSON.stringify(p)]);
const quitar = (cita) => v1(`select caja_premio_quitar('c1', $1)`, [cita]);
const total = (cita) => v1(`select sum(price)::float from appointment_services where appointment_id = $1`, [cita]);
const com = async (cita) => (await q(`select regla, valor::float from comisiones_congeladas c join appointment_services s on s.id = c.linea_id where c.appointment_id = $1 order by s.sort_order`, [cita]));
const citas = () => v1(`select count(*)::int from appointments`);
const disp = (id) => v1(`select rewards_available from loyalty_members where id = $1`, [id]);

// 1 · El regalo del amigo, en «Cobrar»
let p = await premios('922 222 222');
ok('el celular enseña su regalo', p.length === 1 && p[0].descripcion === 'S/ 10 de descuento · regalo de Diego' && p[0].quien === 'Luis', JSON.stringify(p));
ok('otro celular no tiene nada', (await premios('999999999')).length === 0);
ok('un celular a medias, tampoco', (await premios('22')).length === 0);
const regalo = p[0].id;
let antes = await citas();
let e = await err(() => ticket({ premio: { reward_id: regalo, monto: 15 } }));
ok('no descuenta más de lo que dice el premio', /como mucho S\/ 10\.00/.test(e), e);
e = await err(() => ticket({ telefono: '955555555', nombre: 'Otro', premio: { reward_id: regalo, monto: 10 } }));
ok('con el celular de otro: no', /es de otra persona/.test(e), e);
e = await err(() => ticket({ telefono: '', nombre: '', premio: { reward_id: regalo, monto: 10 } }));
ok('sin celular: no', /es de otra persona/.test(e), e);
ok('y cuando falla no queda ningún ticket a medias', (await citas()) === antes);
let r = await ticket({ items: ['corte', 'cera'], premio: { reward_id: regalo, monto: 10 } });
ok('el total baja solo', Number(r.total) === 40 && (await total(r.id)) === 40, JSON.stringify(r));
ok('y devuelve las líneas para la boleta', r.lineas.length === 2 && Number(r.lineas[0].precio) === 10 && Number(r.lineas[1].precio) === 30, JSON.stringify(r.lineas));
ok('el barbero gana lo mismo que sin regalo (40 % de 20)', JSON.stringify((await com(r.id))[0]) === '{"regla":"fija","valor":8}', JSON.stringify(await com(r.id)));
ok('el premio queda canjeado', (await premios('922222222')).length === 0 && (await disp(luis.member_id)) === 0);
e = await err(() => ticket({ premio: { reward_id: regalo, monto: 10 } }));
ok('y no se usa dos veces', /ya se usó o venció/.test(e), e);

// 2 · Quitarlo: todo vuelve
await quitar(r.id);
ok('quitarlo devuelve el precio', (await total(r.id)) === 50);
ok('la comisión vuelve a su regla', JSON.stringify((await com(r.id))[0]) === '{"regla":"profesional","valor":40}', JSON.stringify(await com(r.id)));
ok('y el premio vuelve a su tarjeta', (await premios('922222222')).length === 1 && (await disp(luis.member_id)) === 1);

// 3 · En una cita que ya está en «Por cobrar en caja»
let vista = (await v1(`select caja_premios('c1', $1, null)`, [[r.id]])).citas[r.id];
ok('la cola enseña el premio de su cliente', vista.premios.length === 1 && vista.usado === null && vista.lineas.length === 2 && vista.lineas[1].producto === true, JSON.stringify(vista));
let u = await usar(r.id, { reward_id: regalo, monto: 10 });
ok('usarlo baja el saldo', Number(u.saldo) === 40 && Number(u.total) === 40, JSON.stringify(u));
vista = (await v1(`select caja_premios('c1', $1, null)`, [[r.id]])).citas[r.id];
ok('y queda dicho en la cola', vista.usado.descuento === 10 && vista.premios.length === 0, JSON.stringify(vista));
e = await err(() => usar(r.id, { reward_id: regalo, monto: 10 }));
ok('uno por ticket', /ya lleva un premio/.test(e), e);
await q(`update appointments set pagado_por = 'panel' where id = $1`, [r.id]);
e = await err(() => quitar(r.id));
ok('cobrada, ya no se quita', /Ya está cobrada/.test(e), e);

// 4 · El de completar la tarjeta: «Corte gratis», una línea entera
await sello(luis.member_id); await sello(luis.member_id);
p = await premios('922222222');
ok('completó su tarjeta', p.length === 1 && p[0].descripcion === 'Corte gratis', JSON.stringify(p));
r = await ticket({ items: ['barba', 'corte'] });
e = await err(() => usar(r.id, { reward_id: p[0].id, monto: 30, linea: 'corte' }));
ok('gratis es la línea elegida, no todo el ticket', /como mucho S\/ 20\.00/.test(e), e);
u = await usar(r.id, { reward_id: p[0].id, monto: 20, linea: 'corte' });
ok('el corte sale a 0 y la barba se cobra', Number(u.saldo) === 10 && (await total(r.id)) === 10, JSON.stringify(u));
ok('y el barbero cobra su corte entero (8) y su barba fija (4)', JSON.stringify(await com(r.id)) === '[{"regla":"fija","valor":4},{"regla":"fija","valor":8}]', JSON.stringify(await com(r.id)));
await q(`update appointments set employee_id = 'e2' where id = $1`, [r.id]);
ok('si lo atendió otro, su % sobre el precio completo', (await com(r.id))[1].valor === 10, JSON.stringify(await com(r.id)));

// 5 · El de quien trajo al amigo: Diego ganó con la primera visita de Luis
p = await premios('911111111');
ok('Diego ganó el suyo cuando Luis vino', p.length === 1 && p[0].descripcion.startsWith('50 %'), JSON.stringify(p));
r = await ticket({ telefono: '911111111', nombre: 'Diego', items: ['corte', 'barba', 'cera'] });
e = await err(() => usar(r.id, { reward_id: p[0].id, monto: 30 }));
ok('el % es de los servicios, no de los productos', /como mucho S\/ 15\.00/.test(e), e);
await q(`insert into pending_payments values ('p1', 'c1', $1, 50)`, [r.id]);
e = await err(() => usar(r.id, { reward_id: p[0].id, monto: 15 }));
ok('con una seña, nunca más de lo que falta', /como mucho S\/ 10\.00/.test(e), e);
await q(`delete from pending_payments`);

// 6 · El barbero
await como('empleado', E, 'e1', '');
let c = await v1(`select caja_premios('c1', $1, '911111111')`, [[r.id]]);
ok('el barbero ve el premio de SU cita', c.citas[r.id]?.premios.length === 1);
ok('pero no busca premios por celular', c.tel.length === 0);
e = await err(() => usar(r.id, { reward_id: p[0].id, monto: 15 }));
ok('si los empleados no cobran, no lo usa', /los empleados no cobran/.test(e), e);
await como('empleado', E, 'e2', 'si');
ok('no ve los de la cita de otro', Object.keys((await v1(`select caja_premios('c1', $1, null)`, [[r.id]])).citas).length === 0);
e = await err(() => usar(r.id, { reward_id: p[0].id, monto: 15 }));
ok('ni los usa', /no es tuya/.test(e), e);
await como('empleado', E, 'e1', 'si');
u = await usar(r.id, { reward_id: p[0].id, monto: 15 });
ok('el que cobra, en su cita, sí', Number(u.saldo) === 45, JSON.stringify(u));
await como('', E);
ok('sin acceso al negocio, nada', /No tienes acceso/.test(await err(() => v1(`select caja_premios('c1', '{}', '911111111')`))));

// 7 · Vencido, y entregado aparte
await como('dueno');
await quitar(r.id);
await q(`update loyalty_rewards set expires_at = now() - interval '1 minute' where id = $1`, [p[0].id]);
ok('vencido: ni sale ni se usa', (await premios('911111111')).length === 0 && /venció/.test(await err(() => usar(r.id, { reward_id: p[0].id, monto: 5 }))));
await q(`update loyalty_rewards set expires_at = null, description = 'Bebida gratis' where id = $1`, [p[0].id]);
u = await usar(r.id, { reward_id: p[0].id, monto: 0 });
ok('una bebida: se canjea sin tocar el precio', Number(u.total) === 60 && (await disp(diego.member_id)) === 0, JSON.stringify(u));
await quitar(r.id);
ok('y quitarla también funciona', (await disp(diego.member_id)) === 1);

// 8 · El administrador borra tarjetas (fideliza 0033)
ok('el encargado (administrador) puede borrar; el cajero no', (await v1(`select loyalty_role_can('manager','members.delete') and not loyalty_role_can('cashier','members.delete')`)) === true);

console.log(fallos ? `\n${fallos} FALLOS` : '\nTODAS LAS PRUEBAS PASARON');
process.exit(fallos ? 1 : 0);
