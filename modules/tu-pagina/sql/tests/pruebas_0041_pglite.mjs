/**
 * Prueba de modules/tu-pagina/sql/0041_descuento_con_google.sql (PGlite, tablas simuladas).
 *   mkdir <tmp> && cd <tmp> && npm i @electric-sql/pglite@0.2.17
 *   cp <repo>/modules/tu-pagina/sql/tests/pruebas_0041_pglite.mjs . && node pruebas_0041_pglite.mjs <repo>
 */
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
const repo = process.argv[2];
const leer = (f) => readFileSync(`${repo}/modules/tu-pagina/sql/${f}`, 'utf8').replace(/notify pgrst[^;]*;/g, '').replace(/-- Comprobación[\s\S]*$/, '');
const db = new PGlite();
let fallos = 0;
const ok = (n, c, x = '') => { if (!c) fallos++; console.log(c ? 'ok  ' : 'MAL ', n, x); };
await db.exec(`create role anon; create role authenticated; create schema auth;
create table public.tu_pagina (company_id text, slug text, publicada boolean, secciones jsonb);
insert into public.tu_pagina values ('c1', 'the247', true, '{"descuentoWeb": {"activo": true, "pct": 20}}');
create table public.leads (id text, company_id text, phone text);
insert into public.leads values ('l1', 'c1', '51911111111'), ('l2', 'c1', '51922222222'), ('l3', 'c1', '51933333333');
create table public.appointments (id text primary key, company_id text, lead_id text, status text, slot_end text, created_at numeric);
create table public.appointment_services (appointment_id text, price numeric);
create table public.pagina_idem (company_id text, codigo text, ref_id text);
create function public.loyalty_srv_check() returns void language sql as $$ select $$;
create function public.rol_en(p text) returns text language sql as $$ select null::text $$;
create function public.v2_telefono(p text) returns text language sql immutable as $$
  select case when length(regexp_replace(coalesce(p, ''), '\\D', '', 'g')) = 9 then '51' || regexp_replace(p, '\\D', '', 'g') else regexp_replace(coalesce(p, ''), '\\D', '', 'g') end $$;
create function public.v2_ocupa_hora(s text, c numeric) returns boolean language sql as $$
  select s <> 'pending_payment' or c > extract(epoch from now() - interval '1 day') $$;`);
await db.exec(leer('0038_descuento_web.sql'));
await db.exec(leer('0041_descuento_con_google.sql'));
await db.exec(leer('0041_descuento_con_google.sql'));

const G1 = 'a'.repeat(64);
const G2 = 'b'.repeat(64);
const cita = async (id, lead, codigo, precio) => {
  await db.exec(`insert into public.appointments values ('${id}', 'c1', '${lead}', 'confirmed', '2026-12-01 10:30', extract(epoch from now()));
    insert into public.appointment_services values ('${id}', ${precio});
    insert into public.pagina_idem values ('c1', '${codigo}', '${id}');`);
};
const sinGoogle = async (codigo, tel) => (await db.query(`select public.cita_srv_descuento_web('the247', $1, $2) r`, [codigo, tel])).rows[0].r;
const conGoogle = async (codigo, tel, g) => (await db.query(`select public.cita_srv_descuento_web('the247', $1, $2, $3) r`, [codigo, tel, g])).rows[0].r;
const pide = (si) => db.exec(`update public.tu_pagina set secciones = jsonb_set(secciones, '{descuentoWeb,google}', '${si}')`);

// Sin pedir Google: como la 0038.
await cita('a0', 'l3', 'R0', 30);
ok('sin pedir Google, la de 3 argumentos sigue igual', (await sinGoogle('R0', '933333333')).status === 'ok');

await pide('true');
await cita('a1', 'l1', 'R1', 35);
ok('pide Google y no entró: sin descuento', (await sinGoogle('R1', '911111111')).status === 'sin_google');
ok('con un token raro, tampoco', (await conGoogle('R1', '911111111', 'xyz')).status === 'sin_google');
let r = await conGoogle('R1', '911111111', G1);
ok('con Google: 20 %', r.status === 'ok' && Number(r.precio) === 28, JSON.stringify(r));

await cita('a2', 'l2', 'R2', 35);
ok('misma cuenta de Google con OTRO celular: ya usado', (await conGoogle('R2', '922222222', G1)).status === 'usado');
await cita('a3', 'l1', 'R3', 35);
ok('mismo celular con OTRA cuenta: ya usado', (await conGoogle('R3', '911111111', G2)).status === 'usado');

await db.exec(`update public.appointments set status = 'cancelled' where id = 'a1'`);
r = await conGoogle('R2', '922222222', G1);
ok('si la cita del descuento se canceló, la cuenta vuelve a valer (otro celular)', r.status === 'ok', JSON.stringify(r));
ok('queda una sola fila con esa cuenta', (await db.query(`select count(*)::int n from public.descuentos_web where google = $1`, [G1])).rows[0].n === 1);

await pide('false');
await cita('a4', 'l3', 'R4', 30);
ok('sin pedir Google, la cuenta no se guarda', (await conGoogle('R4', '933333333', G2)).status !== 'sin_google'
  && (await db.query(`select count(*)::int n from public.descuentos_web where google = $1`, [G2])).rows[0].n === 0);

await db.exec(leer('0041_descuento_con_google_deshacer.sql'));
ok('deshacer quita la función de 4 argumentos y la columna', (await db.query(`select to_regprocedure('public.cita_srv_descuento_web(text,text,text,text)') f,
  exists (select 1 from information_schema.columns where table_name = 'descuentos_web' and column_name = 'google') c`)).rows.every((x) => x.f === null && x.c === false));
await cita('a5', 'l2', 'R5', 40);
ok('tras deshacer, la de 3 argumentos sigue', ['ok', 'usado'].includes((await sinGoogle('R5', '922222222')).status));

console.log(fallos ? `\n${fallos} FALLO(S)` : '\nTODAS LAS PRUEBAS PASARON');
process.exit(fallos ? 1 : 0);
