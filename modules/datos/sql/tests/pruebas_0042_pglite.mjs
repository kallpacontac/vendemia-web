/**
 * Prueba de modules/datos/sql/0042_correo_servidor.sql (sobre la 0041) contra PGlite.
 * loyalty_srv_check simulado: compara la cabecera x-fideliza-key de request.headers.
 *
 *   mkdir <tmp> && cd <tmp> && npm i @electric-sql/pglite@0.2.17
 *   cp <repo>/modules/datos/sql/tests/pruebas_0042_pglite.mjs . && node pruebas_0042_pglite.mjs <repo>
 */
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
const repo = process.argv[2];
const leer = (f) => readFileSync(`${repo}/modules/datos/sql/${f}`, 'utf8').replace(/notify pgrst[^;]*;/g, '').replace(/select cron\.[\s\S]*$/, '');

const db = new PGlite();
const ex = (s) => db.exec(s);
let fallos = 0;
const ok = (n, c, extra = '') => { if (!c) fallos++; console.log(c ? 'ok  ' : 'MAL ', n, c ? '' : extra); };
const espera = async (n, f, patron) => {
  try { await f(); console.log('MAL  (no lanzó)', n); fallos++; }
  catch (e) { const b = patron.test(e.message); if (!b) fallos++; console.log(b ? 'ok  ' : 'MAL ', n, '→', e.message); }
};
const uno = async (s, p) => (await db.query(s, p)).rows[0];
const clave = (k) => ex(`select set_config('request.headers', '${JSON.stringify({ 'x-fideliza-key': k })}', false)`);

await ex(`
create role anon; create role authenticated;
create function public.rol_en(p text) returns text language sql stable as $$ select 'dueno'::text $$;
create function public.avisos_base_url() returns text language sql immutable as $$ select 'https://x'::text $$;
create function public.loyalty_srv_check() returns void language plpgsql stable as $$
begin
  if coalesce(nullif(current_setting('request.headers', true), '')::json ->> 'x-fideliza-key', '') <> 'clave-buena' then
    raise exception 'loyalty:server_key' using errcode = '42501';
  end if;
end $$;
create table leads (id text primary key, company_id text, name text, customer_email text);
create table companies (id text primary key, name text);
insert into companies values ('demo', 'Vendemia');
`);
await ex(leer('0041_correo_en_bandeja.sql'));
await ex(leer('0042_correo_servidor.sql'));

const cuenta = { email: ' Kallpa.Contacto.Peru@gmail.com ', proveedor: 'gmail', imap_host: 'imap.gmail.com', imap_port: 993,
  smtp_host: 'smtp.gmail.com', smtp_port: 465, usuario: 'kallpa.contacto.peru@gmail.com', clave_cifrada: 'v1.a.b.c',
  creado_por: '00000000-0000-4000-8000-000000000001' };
const guardarCuenta = (c) => uno(`select correo_srv_guardar_cuenta('demo', $1::jsonb)`, [JSON.stringify(c)]);

console.log('— sin la clave del servidor —');
await clave('otra');
await espera('1a no guarda la cuenta', () => guardarCuenta(cuenta), /server_key/);
await espera('1b no lista cuentas (ni la contraseña cifrada)', () => uno(`select correo_srv_cuentas(null)`), /server_key/);
const g = await uno(`select has_function_privilege('authenticated', 'correo_srv_cuentas(text)', 'execute') as a`);
ok('1c un usuario con sesión ni puede llamarlas', g.a === false);

console.log('— con la clave —');
await clave('clave-buena');
await espera('2a contraseña sin cifrar: no', () => guardarCuenta({ ...cuenta, clave_cifrada: 'en-claro' }), /cifrada/);
await guardarCuenta(cuenta);
let cs = (await uno(`select correo_srv_cuentas('demo') as r`)).r;
ok('2b guarda la cuenta (correo en minúsculas)', cs.length === 1 && cs[0].email === 'kallpa.contacto.peru@gmail.com' && cs[0].ultimo_uid === 0, JSON.stringify(cs));
await uno(`select correo_srv_marcar('demo', '{"ultimo_uid": 120, "uidvalidity": 7, "estado": "ok", "error": ""}'::jsonb)`);
cs = (await uno(`select correo_srv_cuentas(null) as r`)).r;
ok('2c marca hasta dónde leyó', cs[0].ultimo_uid === 120 && cs[0].uidvalidity === 7 && cs[0].revisado_at, JSON.stringify(cs[0]));
await guardarCuenta(cuenta);
cs = (await uno(`select correo_srv_cuentas('demo') as r`)).r;
ok('2d reconectar empieza de cero', cs[0].ultimo_uid === 0 && cs[0].uidvalidity === null, JSON.stringify(cs[0]));

const filas = [
  { contacto: 'Grosales@bcgroup.com.pe', contacto_nombre: 'Gerardo', asunto: 'Demo', texto: 'Hola', message_id: 'm1', fecha: '2026-12-06T10:00:00Z' },
  { contacto: 'grosales@bcgroup.com.pe', asunto: 'Demo 2', texto: 'Otra', message_id: 'm2', fecha: '2026-12-06T11:00:00Z' },
  { contacto: '', message_id: 'm3' },
];
let n = (await uno(`select correo_srv_guardar('demo', $1::jsonb) as r`, [JSON.stringify(filas)])).r;
ok('3a guarda los válidos (sin contacto no)', n === 2, String(n));
n = (await uno(`select correo_srv_guardar('demo', $1::jsonb) as r`, [JSON.stringify(filas)])).r;
ok('3b repetidos no entran ni cuentan', n === 0, String(n));
const u = (await uno(`select correo_srv_ultima('demo', 'GROSALES@bcgroup.com.pe') as r`)).r;
ok('3c el último que llegó, para responder en el hilo', u && u.message_id === 'm2' && u.asunto === 'Demo 2', JSON.stringify(u));
await uno(`select correo_srv_guardar('demo', $1::jsonb)`, [JSON.stringify([{ direccion: 'salida', contacto: 'grosales@bcgroup.com.pe', asunto: 'Re: Demo 2', texto: 'Ok', message_id: 's1' }])]);
const u2 = (await uno(`select correo_srv_ultima('demo', 'grosales@bcgroup.com.pe') as r`)).r;
ok('3d nuestra respuesta no cuenta como «el último que llegó»', u2.message_id === 'm2', JSON.stringify(u2));
const hilos = (await uno(`select correo_hilos('demo') as r`)).r;
ok('3e el panel ve el hilo, ya contestado', hilos.length === 1 && hilos[0].espera === false, JSON.stringify(hilos));
ok('3f nombre del negocio', (await uno(`select correo_srv_negocio('demo') as r`)).r === 'Vendemia');

await uno(`select correo_srv_borrar_cuenta('demo')`);
ok('4a desconectar borra la cuenta y deja los correos',
  (await uno(`select correo_srv_cuentas(null) as r`)).r.length === 0 && (await uno(`select count(*)::int as n from correos`)).n === 3);

console.log(fallos ? `\n${fallos} MAL` : '\nTodo bien');
process.exit(fallos ? 1 : 0);
