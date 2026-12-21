/**
 * Prueba de modules/datos/sql/0052_crm_descartar.sql (sobre la 0035) contra PGlite.
 * Lo del bot (companies con modo_atencion, catalog, leads, instances, rol_en/puede), simulado.
 *
 *   mkdir <tmp> && cd <tmp> && npm i @electric-sql/pglite@0.2.17
 *   cp <repo>/modules/datos/sql/tests/pruebas_0052_pglite.mjs . && node pruebas_0052_pglite.mjs <repo>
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
const regla = async (c) => (await uno(`select crm_regla($1) as r`, [c])).r;
const poner = (c, l, e) => uno(`select crm_etapa_poner($1, $2, $3) as r`, [c, l, e]);
const aMano = async (c) => (await uno(`select crm_etapas_a_mano($1) as r`, [c])).r;

await ex(`
create role anon; create role authenticated;
create schema auth;
create function auth.uid() returns uuid language sql stable as $$ select '00000000-0000-4000-8000-000000000001'::uuid $$;
create function public.rol_en(p text) returns text language sql stable as $$ select nullif(current_setting('t.rol', true), '') $$;
create function public.puede(p text, permiso text) returns boolean language sql stable as $$ select public.rol_en(p) is not null $$;
create function public.es_admin_plataforma() returns boolean language sql stable as $$ select false $$;
create table companies (id text primary key, business_mode text, modo_atencion text not null default 'cierra',
  servicio_cierre text not null default '', canal_cierre text not null default 'llamada');
create table instances (company_id text primary key);
create table catalog (id text primary key, company_id text, is_active integer not null default 1);
create table leads (id text primary key, company_id text);
insert into companies (id, business_mode, modo_atencion, servicio_cierre) values
  ('cierra', 'appointment', 'cierra', ''),
  ('hib', 'appointment', 'hibrido', 'demo'),
  ('hib-roto', 'appointment', 'hibrido', 'borrado'),
  ('hib-tienda', 'ecommerce', 'hibrido', 'demo2'),
  ('dueno', 'appointment', 'dueno', ''),
  ('sinbot', 'appointment', 'cierra', '');
insert into instances values ('cierra'), ('hib'), ('hib-roto'), ('hib-tienda'), ('dueno');
insert into catalog values ('demo', 'hib', 1), ('borrado', 'hib-roto', 0), ('demo2', 'hib-tienda', 1);
insert into leads values ('l-cierra', 'cierra'), ('l-hib', 'hib'), ('l-dueno', 'dueno'), ('l-sinbot', 'sinbot');
`);
await ex(leer('modules/datos/sql/0035_crm_etapa_a_mano.sql'));
await ex(`insert into crm_etapas (company_id, lead_id, etapa) values ('dueno', 'l-dueno', 'interesado')`);
await ex(leer('modules/datos/sql/0052_crm_descartar.sql'));
await ex(leer('modules/datos/sql/0052_crm_descartar.sql')); // idempotente


console.log('— descartar en cualquier modo —');
await como('empleado');
let r;
ok('0 lo puesto antes de la 0052 sigue', (await aMano('dueno')).etapas[0].etapa === 'interesado');
await poner('cierra', 'l-cierra', 'no_interesa');
r = await aMano('cierra');
ok('1a auto: descartar sí', r.etapas.length === 1 && r.etapas[0].etapa === 'no_interesa', JSON.stringify(r));
await poner('hib', 'l-hib', 'no_interesa');
ok('1b híbrido: descartar sí', (await aMano('hib')).etapas[0].etapa === 'no_interesa');
await poner('dueno', 'l-dueno', 'no_interesa');
ok('1c manual: descartar pisa lo anterior', (await aMano('dueno')).etapas.length === 1 && (await aMano('dueno')).etapas[0].etapa === 'no_interesa');

console.log('— lo de antes sigue igual —');
await espera('2a auto: otra columna no', () => poner('cierra', 'l-cierra', 'cliente'), /las mueve Mia/);
await espera('2b híbrido: a «Interesado» no', () => poner('hib', 'l-hib', 'interesado'), /solo mueves tú/);
await poner('hib', 'l-hib', 'cliente');
ok('2c híbrido: a «Cliente» sí', (await aMano('hib')).etapas[0].etapa === 'cliente');
await espera('2d columna inventada', () => poner('dueno', 'l-dueno', 'ganado'), /no existe/);
await espera('2e contacto de otro negocio', () => poner('dueno', 'l-hib', 'no_interesa'), /no es de este negocio/);

console.log('— devolverlo —');
await poner('cierra', 'l-cierra', null);
ok('3a «Que lo decida Mia» lo devuelve, también en auto', (await aMano('cierra')).etapas.length === 0);

console.log('— sin acceso —');
await como('');
await espera('4a sin rol no descarta', () => poner('hib', 'l-hib', 'no_interesa'), /No tienes acceso/);
await ex(`set role authenticated`);
await espera('4b la tabla no se toca directa', () => uno(`select * from crm_etapas`), /permission denied/);
await ex(`reset role`);

console.log('— deshacer —');
await ex(leer('modules/datos/sql/0052_crm_descartar_deshacer.sql'));
await como('empleado');
r = await aMano('dueno');
ok('5a borra los descartes', r.etapas.length === 0, JSON.stringify(r));
await espera('5b y descartar ya no existe', () => poner('dueno', 'l-dueno', 'no_interesa'), /no existe/);
await poner('dueno', 'l-dueno', 'interesado');
ok('5c lo demás sigue', (await aMano('dueno')).etapas[0].etapa === 'interesado');

console.log(fallos ? `\n${fallos} FALLO(S)` : '\nTODAS LAS PRUEBAS PASARON');
process.exit(fallos ? 1 : 0);
