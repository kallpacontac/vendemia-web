/**
 * Prueba de modules/datos/sql/0054_mia_daily.sql contra PGlite (auth, membresías, avisos y crm simulados).
 *
 *   mkdir <tmp> && cd <tmp> && npm i @electric-sql/pglite@0.2.17
 *   cp <repo>/modules/datos/sql/tests/pruebas_0054_pglite.mjs . && node pruebas_0054_pglite.mjs <repo>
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
const todas = async (s, p) => (await db.query(s, p)).rows;
const U = '11111111-1111-1111-1111-111111111111';
const E = '22222222-2222-2222-2222-222222222222'; // del equipo, sin avisos
const X = '33333333-3333-3333-3333-333333333333'; // de otro negocio
const como = (uid) => ex(`select set_config('t.uid', '${uid}', false)`);
const tic = async (lima) => (await uno(`select mia_daily_tic($1::timestamptz) as n`, [`${lima}-05:00`])).n;
const sesion = (f, m) => uno(`select * from mia_daily where auth_user_id = $1 and fecha = $2 and momento = $3`, [U, f, m]);
const hoyLima = new Date(Date.now() - 5 * 3600_000).toISOString().slice(0, 10);
const enDias = (n) => new Date(Date.parse(`${hoyLima}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);

await ex(`
create role anon; create role authenticated;
create schema auth;
create table auth.users (id uuid primary key, raw_user_meta_data jsonb);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('t.uid', true), '')::uuid $$;
grant usage on schema auth to authenticated;
create table companies (id text primary key);
create table memberships (auth_user_id text, company_id text, role text);
create function public.is_member(p text) returns boolean language sql stable security definer as $$
  select exists (select 1 from memberships where company_id = p and auth_user_id = auth.uid()::text) $$;
create function public.avisos_recibe(p_user uuid, p_company text) returns boolean language sql stable as $$
  select exists (select 1 from memberships where auth_user_id = p_user::text and company_id = p_company and role in ('owner', 'admin')) $$;
create function public.puede(p text, permiso text) returns boolean language sql stable as $$ select public.is_member(p) $$;
create table leads (id text primary key, company_id text, name text default '', phone text default '', created_ts timestamptz default now());
create table messages (id serial, lead_id text, role text, created_ts timestamptz default now());
create table appointments (id serial, company_id text, lead_id text, service text default '', slot_start text, status text default 'confirmed');
create table asistente_tareas (id uuid primary key default gen_random_uuid(), company_id text, auth_user_id uuid, titulo text, cuando timestamptz, hecho_at timestamptz);
create table crm_quedo (company_id text, lead_id text, quedo text, pendiente_de text, acordado jsonb, actualizado_at timestamptz default now());
create table panel_push_events (id bigserial primary key, company_id text, tipo text, ref text, datos jsonb, not_before timestamptz, estado text, unique (company_id, tipo, ref));
create table wa_avisos (id bigserial primary key, company_id text, clave text unique, tipo text, rol text, destino text, texto text, no_antes timestamptz);
insert into companies values ('a'), ('b');
insert into memberships values ('${U}', 'a', 'owner'), ('${E}', 'a', 'staff'), ('${X}', 'b', 'owner');
insert into auth.users values ('${U}', '{"full_name": "Alvaro Peláez"}'), ('${E}', '{}');
insert into leads (id, company_id, name, phone) values ('l1', 'a', 'Nancy', '519'), ('l2', 'a', '', '51988'), ('l3', 'a', 'Kline', '51977');
`);
await ex(leer('modules/datos/sql/0054_mia_daily.sql'));
await ex(leer('modules/datos/sql/0054_mia_daily.sql')); // idempotente

// Jornada por defecto (9:00 y 18:30, L–S, push, recordar 30, espera 120), guardada ayer.
await ex(`insert into mia_jornada (company_id, auth_user_id, actualizado_at) values ('a', '${U}', '2026-12-01')`);
await ex(`insert into mia_jornada (company_id, auth_user_id, actualizado_at) values ('a', '${E}', '2026-12-01')`);
await ex(`insert into asistente_tareas (company_id, auth_user_id, titulo, cuando) values
  ('a', '${U}', 'Llamar a Nancy', '2026-12-21 11:00-05'), ('a', '${U}', 'Pagar la luz', '2026-12-18 10:00-05')`);
await ex(`insert into appointments (company_id, lead_id, slot_start) values ('a', 'l1', '2026-12-21 16:00')`);

console.log('— el aviso de inicio (lunes 21) —');
ok('1a a las 7:00 no avisa', (await tic('2026-12-21 07:00')) === 0);
let r = await uno(`select estado from panel_push_events where tipo = 'dia' and ref = 'dia:${U}:2026-12-21'`);
ok('1b el resumen de las 8:00 queda apagado ese día', r?.estado === 'cancelado', JSON.stringify(r));
ok('1c a las 9:02 avisa a uno (el del equipo no recibe avisos)', (await tic('2026-12-21 09:02')) === 1);
let s = await sesion('2026-12-21', 'inicio');
ok('1d queda avisada con su deadline a las 11:00', s?.estado === 'avisada' && new Date(s.vence_at).toISOString() === '2026-12-21T16:00:00.000Z', JSON.stringify(s));
r = await uno(`select datos from panel_push_events where ref = 'daily:${U}:2026-12-21:inicio:1'`);
ok('1e el push lleva título, cuerpo y enlace', r && r.datos.clase === 'daily' && r.datos.para === U && r.datos.titulo.length > 5
   && /1 en la agenda, 1 pendiente y 1 atrasado/.test(r.datos.cuerpo) && r.datos.url === '/panel/dia/daily?m=inicio', JSON.stringify(r?.datos));
console.log('     ', r?.datos.titulo, '|', r?.datos.cuerpo);
ok('1f sin número no va por WhatsApp', (await uno(`select count(*)::int as n from wa_avisos`)).n === 0);
ok('1g a las 9:07 no repite', (await tic('2026-12-21 09:07')) === 0);

console.log('— recordar una vez y dejarlo pasar —');
ok('2a a las 9:33 recuerda', (await tic('2026-12-21 09:33')) === 1);
r = await uno(`select datos from panel_push_events where ref = 'daily:${U}:2026-12-21:inicio:2'`);
ok('2b el recordatorio dice hasta cuándo', /lo dejo a las 11:00 a\. m\./.test(r?.datos.cuerpo ?? ''), JSON.stringify(r?.datos));
ok('2c no recuerda dos veces', (await tic('2026-12-21 10:10')) === 0);
await tic('2026-12-21 11:00');
ok('2d a las 11:00 se deja pasar', (await sesion('2026-12-21', 'inicio')).estado === 'saltada');

console.log('— cierre y WhatsApp (martes 22) —');
await ex(`update mia_jornada set whatsapp = '51999888777' where auth_user_id = '${U}'`);
await ex(`update mia_jornada set actualizado_at = '2026-12-01' where auth_user_id = '${U}'`);
ok('3a 9:00 del martes avisa', (await tic('2026-12-22 09:00')) === 1);
r = await uno(`select * from wa_avisos where clave = 'daily:${U}:2026-12-22:inicio:1'`);
ok('3b WhatsApp al número, como recordatorio al dueño, con el enlace', r && r.destino === '51999888777' && r.tipo === 'recordatorio' && r.rol === 'dueno'
   && r.texto.includes('https://vendemias.com/panel/dia/daily?m=inicio') && r.texto.endsWith('— Mia'), JSON.stringify(r));
await tic('2026-12-22 09:31');
ok('3c el recordatorio NO va por WhatsApp si tiene push', (await uno(`select count(*)::int as n from wa_avisos`)).n === 1);
await ex(`update asistente_tareas set hecho_at = '2026-12-22 15:00-05' where titulo = 'Llamar a Nancy'`);
ok('3d 18:30 avisa el cierre', (await tic('2026-12-22 18:30')) === 1);
r = await uno(`select datos from panel_push_events where ref = 'daily:${U}:2026-12-22:cierre:1'`);
ok('3e el cierre cuenta lo hecho', /Marcaste 1 como hecha/.test(r?.datos.cuerpo ?? ''), JSON.stringify(r?.datos));
console.log('     ', r?.datos.titulo, '|', r?.datos.cuerpo);

console.log('— no preguntar siempre lo mismo —');
await ex(`update mia_jornada set actualizado_at = '2026-12-23 09:10-05' where auth_user_id = '${U}'`);
ok('4a guardó su jornada después de la hora: hoy no', (await tic('2026-12-23 09:15')) === 0);
await ex(`update mia_jornada set actualizado_at = '2026-12-01' where auth_user_id = '${U}'`);
ok('4b domingo no es día de trabajo', (await tic('2026-12-27 09:05')) === 0);
await ex(`insert into mia_daily (company_id, auth_user_id, fecha, momento, estado) values
  ('a', '${U}', '2026-12-23', 'cierre', 'saltada'), ('a', '${U}', '2026-12-24', 'cierre', 'saltada'), ('a', '${U}', '2026-12-26', 'cierre', 'saltada')`);
ok('4c tras 3 cierres saltados no avisa', (await tic('2026-12-28 18:35')) === 0);
ok('4d y lo pausa', (await uno(`select pausadas from mia_jornada where auth_user_id = '${U}'`)).pausadas.includes('cierre'));
await ex(`update mia_jornada set momentos = 'cierre' where auth_user_id = '${U}'`);
ok('4e «solo cierre» no avisa el inicio', (await tic('2026-12-29 09:05')) === 0);
await ex(`update mia_jornada set momentos = 'dos', actualizado_at = '2026-12-01' where auth_user_id = '${U}'`);

console.log('— abrir y terminar desde el panel —');
await ex(`insert into appointments (company_id, lead_id, slot_start, service) values ('a', 'l2', '${hoyLima} 10:30', 'Demo'), ('a', 'l3', '${enDias(2)} 18:00', 'Demo')`);
await ex(`insert into crm_quedo (company_id, lead_id, quedo, pendiente_de, acordado) values
  ('a', 'l1', 'Pidió el precio del plan anual.', 'nosotros', '{"que":"demo","fecha":"${enDias(1)}","hora":"18:00"}'),
  ('a', 'l3', 'Aceptó la demo.', 'nadie', '{"que":"demo","fecha":"${enDias(2)}","hora":"18:00"}')`);
await como(U);
await ex(`set role authenticated`);
r = (await uno(`select mia_daily_abrir('a', 'cierre') as r`)).r;
ok('5a abre y retoma la pausa', r.sesion.estado === 'abierta' && r.jornada && !r.jornada.pausadas.includes('cierre'), JSON.stringify(r.jornada));
ok('5b trae las citas de hoy y su nombre', r.citas.some((c) => c.hora === '10:30' && c.cliente === '51988' && c.servicio === 'Demo') && r.nombre === 'Alvaro', JSON.stringify(r.citas));
ok('5c «te toca a ti» sale de lo que quedó', r.contestar.length === 1 && r.contestar[0].nombre === 'Nancy', JSON.stringify(r.contestar));
ok('5d acordado sin cita: solo el que no está en la agenda', r.sin_agendar.length === 1 && r.sin_agendar[0].lead_id === 'l1' && r.sin_agendar[0].hora === '18:00', JSON.stringify(r.sin_agendar));
ok('5e cifras del día', typeof r.cifras.enviados === 'number' && r.cifras.nuevos === 3, JSON.stringify(r.cifras));
ok('5f termina', (await uno(`select mia_daily_terminar('a', 'cierre', '{"trabas":"El proveedor no mandó el precio","quedo":["Pagar la luz"]}') as r`)).r === true);
r = (await uno(`select mia_daily_abrir('a', 'cierre') as r`)).r;
ok('5g volver a abrirla no la deshace', r.sesion.estado === 'hecha' && r.sesion.parte.trabas.startsWith('El proveedor'));
ok('5h ve solo lo suyo', (await todas(`select * from mia_daily`)).every((x) => x.auth_user_id === U));
await espera('5i la tabla de la daily no se escribe directa', () => ex(`update mia_daily set estado = 'hecha'`), /permission denied/);
await espera('5j parte que no es objeto', () => uno(`select mia_daily_terminar('a', 'cierre', '[1]') as r`), /parte_invalido/);
await espera('5k momento inventado', () => uno(`select mia_daily_abrir('a', 'mediodia') as r`), /momento_invalido/);
await espera('5l negocio ajeno', () => uno(`select mia_daily_abrir('b', 'inicio') as r`), /sin_permiso/);
await ex(`update mia_jornada set hora_inicio = '08:00' where company_id = 'a'`);
ok('5m su jornada la edita él', (await uno(`select hora_inicio from mia_jornada where auth_user_id = '${U}'`)).hora_inicio === '08:00:00');
ok('5n la de otro no la ve', (await todas(`select * from mia_jornada`)).length === 1);
await espera('5o el deadline no puede ser menor que el recordatorio', () => ex(`update mia_jornada set espera_min = 30 where company_id = 'a'`), /check/);
await ex(`reset role`);
r = (await todas(`select ref from panel_push_events where estado <> 'cancelado' order by id`)).map((x) => x.ref);
ok('5p al abrir no se manda nada', r.length === 5, JSON.stringify(r));

console.log('— deshacer —');
await ex(leer('modules/datos/sql/0054_mia_daily_deshacer.sql'));
ok('6a se fue', (await uno(`select to_regclass('public.mia_daily') as a, to_regclass('public.mia_jornada') as b`)).a === null);

console.log(fallos ? `\n${fallos} FALLO(S)` : '\nTODAS LAS PRUEBAS PASARON');
process.exit(fallos ? 1 : 0);
