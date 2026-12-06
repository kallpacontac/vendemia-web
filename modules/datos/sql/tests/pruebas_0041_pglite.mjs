/**
 * Prueba de modules/datos/sql/0041_correo_en_bandeja.sql contra PGlite.
 * Sin pg_cron ni Vault: se quita la programación del final y se prueban tablas y RPC.
 *
 *   mkdir <tmp> && cd <tmp> && npm i @electric-sql/pglite@0.2.17
 *   cp <repo>/modules/datos/sql/tests/pruebas_0041_pglite.mjs . && node pruebas_0041_pglite.mjs <repo>
 */
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
const repo = process.argv[2];
const sql = readFileSync(`${repo}/modules/datos/sql/0041_correo_en_bandeja.sql`, 'utf8')
  .replace(/notify pgrst[^;]*;/g, '')
  .replace(/select cron\.[\s\S]*$/, '');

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

await ex(`
create role anon; create role authenticated;
create function public.rol_en(p text) returns text language sql stable as $$ select nullif(current_setting('t.rol', true), '') $$;
create function public.avisos_base_url() returns text language sql immutable as $$ select 'https://x'::text $$;
create table leads (id text primary key, company_id text, name text, customer_email text);
insert into leads values ('l1', 'demo', 'Gerardo Rosales', ' Grosales@BCGroup.com.pe '), ('l2', 'otro', 'Otro', 'ana@x.com');
`);
await ex(sql);

await ex(`
insert into correo_cuentas (company_id, email, imap_host, smtp_host, usuario, clave_cifrada)
values ('demo', 'hola@vendemias.com', 'imap.gmail.com', 'smtp.gmail.com', 'hola@vendemias.com', 'v1.x.y.z');
insert into correos (company_id, direccion, contacto, contacto_nombre, asunto, texto, message_id, fecha) values
 ('demo', 'entrada', 'grosales@bcgroup.com.pe', 'Gerardo R.', 'Demo del lunes', 'Hola, ¿a qué hora?', 'm1', now() - interval '2 hours'),
 ('demo', 'salida',  'grosales@bcgroup.com.pe', '', 'Re: Demo del lunes', 'A las 6 pm', 'm2', now() - interval '1 hour'),
 ('demo', 'entrada', 'ana@x.com', 'Ana   Pérez', 'Precios', E'Quiero\\n\\n  saber   precios', 'm3', now() - interval '30 minutes'),
 ('otro', 'entrada', 'ana@x.com', 'Ana', 'De otro negocio', 'no se ve', 'm4', now());
`);

console.log('— permisos —');
await como('');
await espera('1a sin rol no ve el estado', () => uno(`select correo_estado('demo')`), /dueño y el administrador/);
await como('empleado');
await espera('1b el empleado tampoco', () => uno(`select correo_hilos('demo')`), /dueño y el administrador/);
await como('admin');
let r = (await uno(`select correo_estado('demo') as r`)).r;
ok('1c el admin ve el estado (sin la contraseña)', r.conectado === true && r.email === 'hola@vendemias.com' && !('clave_cifrada' in r), JSON.stringify(r));
await como('dueno');
r = (await uno(`select correo_estado('otro') as r`)).r;
ok('1d sin cuenta: conectado false', r.conectado === false, JSON.stringify(r));

console.log('— hilos —');
const hilos = (await uno(`select correo_hilos('demo') as r`)).r;
ok('2a uno por persona, el más reciente primero', hilos.length === 2 && hilos[0].contacto === 'ana@x.com', JSON.stringify(hilos));
const ger = hilos.find((h) => h.contacto === 'grosales@bcgroup.com.pe');
ok('2b el último es nuestro → no espera', ger && ger.espera === false && ger.asunto === 'Re: Demo del lunes', JSON.stringify(ger));
ok('2c pegado al contacto de WhatsApp por su correo (mayúsculas y espacios aparte)', ger.lead_id === 'l1' && ger.nombre === 'Gerardo Rosales', JSON.stringify(ger));
const ana = hilos[0];
ok('2d sin contacto de WhatsApp: el nombre del correo; espera respuesta', ana.lead_id === null && ana.nombre === 'Ana   Pérez' && ana.espera === true, JSON.stringify(ana));
ok('2e el resumen sin saltos ni espacios de más', ana.resumen === 'Quiero saber precios', JSON.stringify(ana.resumen));
ok('2f no se ven correos de otro negocio', !hilos.some((h) => h.asunto === 'De otro negocio'));

console.log('— un hilo —');
const hilo = (await uno(`select correo_hilo('demo', ' GROSALES@bcgroup.com.pe ') as r`)).r;
ok('3a en orden, de lo viejo a lo nuevo', hilo.length === 2 && hilo[0].direccion === 'entrada' && hilo[1].direccion === 'salida', JSON.stringify(hilo));

console.log('— tablas cerradas —');
const g = await uno(`select has_table_privilege('authenticated', 'correo_cuentas', 'select') as a, has_table_privilege('authenticated', 'correos', 'select') as b`);
ok('4a ni la cuenta ni los correos se leen directo', g.a === false && g.b === false, JSON.stringify(g));
await espera('4b message_id repetido no entra dos veces', () => ex(`insert into correos (company_id, direccion, contacto, message_id, fecha) values ('demo','entrada','x@y.com','m1',now())`), /duplicate|unique/);

console.log(fallos ? `\n${fallos} MAL` : '\nTodo bien');
process.exit(fallos ? 1 : 0);
