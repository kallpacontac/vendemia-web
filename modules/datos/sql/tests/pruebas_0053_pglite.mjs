/**
 * Prueba de modules/datos/sql/0053_lo_que_quedo.sql contra PGlite (puede/rol_en/leads simulados).
 *
 *   mkdir <tmp> && cd <tmp> && npm i @electric-sql/pglite@0.2.17
 *   cp <repo>/modules/datos/sql/tests/pruebas_0053_pglite.mjs . && node pruebas_0053_pglite.mjs <repo>
 */
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
const repo = process.argv[2];
const leer = (p) => readFileSync(`${repo}/${p}`, 'utf8').replace(/notify pgrst[^;]*;/g, '');

const db = new PGlite();
const ex = (s) => db.exec(s);
let fallos = 0;
const ok = (n, c, extra = '') => { if (!c) fallos++; console.log(c ? 'ok  ' : 'MAL ', n, c ? '' : extra); };
const espera = async (n, f, patron) => {
  try { await f(); console.log('MAL  (no lanzó)', n); fallos++; }
  catch (e) { const b = patron.test(e.message); if (!b) fallos++; console.log(b ? 'ok  ' : 'MAL ', n, '→', e.message); }
};
const uno = async (s, p) => (await db.query(s, p)).rows[0];
const como = (rol) => ex(`select set_config('t.rol', '${rol}', false)`);
const guardar = (c, l, q, pen, ac, h) => uno(`select crm_quedo_guardar($1, $2, $3, $4, $5::jsonb, $6::timestamptz) as r`, [c, l, q, pen, ac, h]);
const leerQ = async (c, ls) => (await uno(`select crm_quedo_leer($1, $2::text[]) as r`, [c, ls])).r;

await ex(`
create role anon; create role authenticated;
create function public.rol_en(p text) returns text language sql stable as $$ select nullif(current_setting('t.rol', true), '') $$;
create function public.puede(p text, permiso text) returns boolean language sql stable as $$ select public.rol_en(p) is not null $$;
create function public.es_admin_plataforma() returns boolean language sql stable as $$ select false $$;
create table companies (id text primary key);
create table leads (id text primary key, company_id text);
insert into companies values ('a'), ('b');
insert into leads values ('l1', 'a'), ('l2', 'a'), ('lb', 'b');
`);
await ex(leer('modules/datos/sql/0053_lo_que_quedo.sql'));
await ex(leer('modules/datos/sql/0053_lo_que_quedo.sql')); // idempotente

console.log('— guardar y leer —');
await como('dueno');
let r = await guardar('a', 'l1', 'Le ofrecimos demo el 19-dic 10 am y 9 pm; no confirmó.', 'cliente', null, '2026-12-19T14:41:00Z');
ok('1a guarda', r.r === true);
let l = await leerQ('a', ['l1', 'l2']);
ok('1b lee solo los que tienen', l.length === 1 && l[0].lead_id === 'l1' && l[0].pendiente_de === 'cliente' && l[0].acordado === null, JSON.stringify(l));
r = await guardar('a', 'l1', 'Aceptó la demo del 22-dic 6 pm.', 'nadie', '{"que":"demo","fecha":"2026-12-22","hora":"18:00"}', '2026-12-20T15:00:00Z');
l = await leerQ('a', ['l1']);
ok('1c uno más nuevo pisa', r.r === true && l[0].quedo.startsWith('Aceptó') && l[0].acordado.fecha === '2026-12-22', JSON.stringify(l));
r = await guardar('a', 'l1', 'VIEJO', 'nadie', null, '2026-12-19T00:00:00Z');
l = await leerQ('a', ['l1']);
ok('1d uno más viejo NO pisa', r.r === false && l[0].quedo.startsWith('Aceptó'), JSON.stringify([r, l]));
await guardar('a', 'l2', '  x'.padEnd(600, 'y'), 'nosotros', null, '2026-12-20T00:00:00Z');
ok('1e recorta a 400', (await leerQ('a', ['l2']))[0].quedo.length === 400);

console.log('— límites —');
await espera('2a contacto de otro negocio', () => guardar('a', 'lb', 'x', 'nadie', null, '2026-12-20T00:00:00Z'), /no es de este negocio/);
await espera('2b sin hasta', () => guardar('a', 'l1', 'x', 'nadie', null, null), /Falta hasta/);
await espera('2c pendiente_de inventado', () => guardar('a', 'l1', 'x', 'yo', null, '2027-01-01T00:00:00Z'), /check/);
ok('2d otro negocio no ve nada de a', (await leerQ('b', ['l1'])).length === 0);
await como('');
await espera('2e sin rol no lee', () => leerQ('a', ['l1']), /No tienes acceso/);
await espera('2f sin rol no guarda', () => guardar('a', 'l1', 'x', 'nadie', null, '2027-01-01T00:00:00Z'), /No tienes acceso/);
await ex(`set role authenticated`);
await espera('2g la tabla no se toca directa', () => uno(`select * from crm_quedo`), /permission denied/);
await ex(`reset role`);

console.log('— deshacer —');
await ex(leer('modules/datos/sql/0053_lo_que_quedo_deshacer.sql'));
ok('3a se fue', (await uno(`select to_regclass('public.crm_quedo') as t`)).t === null);

console.log(fallos ? `\n${fallos} FALLO(S)` : '\nTODAS LAS PRUEBAS PASARON');
process.exit(fallos ? 1 : 0);
