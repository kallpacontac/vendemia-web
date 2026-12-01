/**
 * Prueba de modules/datos/sql/0037_corregir_cobro.sql (PGlite, tablas simuladas).
 *   mkdir <tmp> && cd <tmp> && npm i @electric-sql/pglite@0.2.17
 *   cp <repo>/modules/datos/sql/tests/pruebas_0037_pglite.mjs . && node pruebas_0037_pglite.mjs <repo>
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
create table comprobantes_electronicos (company_id text, tipo text, serie text, numero int, estado text, ref_tipo text, ref_id text);
create table lector_llamadas (aviso bigint);
create function public.lector_desasignar(p_company text, p_aviso bigint) returns jsonb language plpgsql as $$
begin
  insert into lector_llamadas values (p_aviso);
  delete from pending_payments where company_id = p_company and operation_id = 'lector:' || p_aviso;
  return '{"ok": true}';
end $$;`);
await db.exec(leer('0037_corregir_cobro.sql'));
await db.exec(leer('0037_corregir_cobro.sql'));
ok('se aplica dos veces', true);

const como = (rol) => db.exec(`select set_config('t.rol', '${rol}', false)`);
const corregir = async (cita, accion, extra = {}) =>
  (await db.query(`select public.caja_corregir_cobro('c1', $1, $2, $3, $4, $5) r`,
    [cita, accion, extra.metodo ?? null, extra.pago ?? null, extra.motivo ?? ''])).rows[0].r;
const detalle = async (cita) => (await db.query(`select public.caja_cobro_detalle('c1', $1) r`, [cita])).rows[0].r;
const cita = async (id) => (await db.query(`select * from appointments where id = $1`, [id])).rows[0];
const nueva = (id, precio, pagado_por = '', metodo = 'cash') => db.exec(`
  insert into appointments values ('${id}', 'c1', 'l1', 'completed', '2026-12-01 10:00', 'Corte', '${metodo}', '${pagado_por}');
  insert into appointment_services values ('${id}', ${precio});`);

// ── Permisos ──
await nueva('a1', 35, 'panel', 'cash');
await como('empleado');
ok('el barbero no corrige cobros', (await err(() => corregir('a1', 'quitar_cobrada')))?.includes('dueño') === true);
await como('');
ok('alguien de fuera tampoco', (await err(() => detalle('a1')))?.includes('acceso') === true);
await como('admin');

// ── Cambiar el método ──
let r = await corregir('a1', 'metodo', { metodo: 'yape' });
ok('cambia efectivo → Yape', r.cambio === true && (await cita('a1')).metodo_pago === 'yape');
r = await corregir('a1', 'metodo', { metodo: 'yape' });
ok('el mismo método no cambia nada', r.cambio === false);
ok('método raro, error', (await err(() => corregir('a1', 'metodo', { metodo: 'tarjeta' })))?.includes('Elige') === true);
await nueva('a0', 35, '', 'cash');
ok('sin cobro no se cambia el método', (await err(() => corregir('a0', 'metodo', { metodo: 'yape' })))?.includes('ningún cobro') === true);

// ── Quitar «Cobrada» ──
await db.exec(`insert into comprobantes_cobro (company_id, ref_tipo, ref_id, via, image_hash) values ('c1', 'appointment', 'a1', 'cobrada', 'h1')`);
let d = await detalle('a1');
ok('el detalle ve «Cobrada» por S/ 35', d.cobrada === true && Number(d.cobrada_resto) === 35 && d.pagos.length === 0, JSON.stringify(d));
r = await corregir('a1', 'quitar_cobrada', { motivo: 'ticket equivocado' });
ok('quitar «Cobrada»: vuelve a por cobrar', r.descobrada === true && (await cita('a1')).pagado_por === '', JSON.stringify(r));
ok('…su foto queda libre', (await db.query(`select count(*)::int n from comprobantes_cobro where ref_id = 'a1'`)).rows[0].n === 0);
ok('…y queda en el historial', (await db.query(`select count(*)::int n from cobros_corregidos where appointment_id = 'a1'`)).rows[0].n === 2);
ok('quitar «Cobrada» otra vez: error', (await err(() => corregir('a1', 'quitar_cobrada')))?.includes('ya no consta') === true);

// ── Pago a cuenta + «Cobrada» del resto ──
await nueva('a2', 35, 'panel', 'cash');
await db.exec(`insert into pending_payments (id, company_id, lead_id, amount, operation_id, appointment_id) values ('p2', 'c1', 'l1', 10, 'panel:x', 'a2');
  insert into comprobantes_cobro (company_id, ref_tipo, ref_id, pago_id, via, image_hash) values ('c1', 'appointment', 'a2', 'p2', 'registrar_pago', 'h2');`);
d = await detalle('a2');
ok('detalle: un pago de la caja y el resto de S/ 25', d.pagos.length === 1 && d.pagos[0].origen === 'caja' && Number(d.cobrada_resto) === 25, JSON.stringify(d));
r = await corregir('a2', 'quitar_pago', { pago: 'p2' });
ok('quitar el pago a cuenta: ya no cubre, vuelve a por cobrar', r.descobrada === true && Number(r.falta) === 35 && (await cita('a2')).pagado_por === '', JSON.stringify(r));
ok('…el pago y su foto se borran', (await db.query(`select (select count(*)::int from pending_payments where id = 'p2') + (select count(*)::int from comprobantes_cobro where pago_id = 'p2') n`)).rows[0].n === 0);
ok('un pago que no es de esa cita: error', (await err(() => corregir('a1', 'quitar_pago', { pago: 'p2' })))?.includes('ya no está') === true);

// ── Pago a cuenta que NO cubría: la cita sigue por cobrar ──
await nueva('a3', 50, '', 'yape');
await db.exec(`insert into pending_payments (id, company_id, lead_id, amount, operation_id, appointment_id) values ('p3', 'c1', 'l1', 20, 'panel:y', 'a3')`);
r = await corregir('a3', 'quitar_pago', { pago: 'p3' });
ok('pago a cuenta mal apuntado: se quita y no «descobra» nada', r.descobrada === false && Number(r.falta) === 50, JSON.stringify(r));

// ── Pago web aprobado por error ──
await nueva('a4', 40, 'panel', 'yape');
await db.exec(`insert into pending_payments (id, company_id, lead_id, amount, operation_id, image_hash, appointment_id) values ('p4', 'c1', 'l1', 40, '123456', 'hw', 'a4');
  insert into comprobantes_web (company_id, appointment_id, image_hash, estado, operacion, revisado_por, revisado_at) values ('c1', 'a4', 'hw', 'aprobado', '123456', 'panel', now());
  insert into comprobantes_electronicos values ('c1', 'boleta', 'B001', 7, 'aceptado', 'cita', 'a4');`);
d = await detalle('a4');
ok('detalle: el pago es de la web y hay boleta', d.pagos[0].origen === 'web' && d.boleta?.numero === 7 && Number(d.cobrada_resto) === 0, JSON.stringify(d));
ok('pagada con pagos: «Cobrada» no se quita, se quita el pago', (await err(() => corregir('a4', 'quitar_cobrada')))?.includes('quita el pago') === true);
r = await corregir('a4', 'quitar_pago', { pago: 'p4' });
ok('quitar el pago web: vuelve a por cobrar y avisa la boleta', r.descobrada === true && r.boleta?.serie === 'B001', JSON.stringify(r));
ok('…el comprobante vuelve a «por validar»', (await db.query(`select estado, revisado_por from comprobantes_web where appointment_id = 'a4'`)).rows[0].estado === 'revisar');

// ── Del celular de cobros: lo hace el lector ──
await nueva('a5', 30, 'lector', 'yape');
await db.exec(`insert into pending_payments (id, company_id, lead_id, amount, operation_id, appointment_id) values ('p5', 'c1', 'l1', 30, 'lector:77', 'a5')`);
d = await detalle('a5');
ok('detalle: el pago es del celular', d.pagos[0].origen === 'celular');
r = await corregir('a5', 'quitar_pago', { pago: 'p5' });
ok('quitar un pago del celular llama a lector_desasignar(77)', (await db.query(`select aviso from lector_llamadas`)).rows[0]?.aviso == 77 && r.origen === 'celular', JSON.stringify(r));
ok('…y la cita deja de constar cobrada', (await cita('a5')).pagado_por === '' && r.descobrada === true);

// ── Una anulada no cuenta como boleta viva ──
await nueva('a6', 20, 'panel', 'cash');
await db.exec(`insert into comprobantes_electronicos values ('c1', 'boleta', 'B001', 9, 'anulado', 'cita', 'a6')`);
r = await corregir('a6', 'quitar_cobrada');
ok('boleta anulada: no avisa', r.boleta === null || r.boleta === undefined, JSON.stringify(r));

// ── Deshacer ──
await db.exec(leer('0037_corregir_cobro_deshacer.sql'));
ok('deshacer quita todo', (await db.query(`select to_regprocedure('public.caja_corregir_cobro(text, text, text, text, text, text)') f, to_regclass('public.cobros_corregidos') t`)).rows.every((x) => x.f === null && x.t === null));

console.log(fallos ? `\n${fallos} FALLO(S)` : '\nTODAS LAS PRUEBAS PASARON');
process.exit(fallos ? 1 : 0);
