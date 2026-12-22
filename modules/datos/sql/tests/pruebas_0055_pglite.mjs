/**
 * Prueba de modules/datos/sql/0055_mia_propuestas.sql (sobre la 0054) contra PGlite.
 *
 *   mkdir <tmp> && cd <tmp> && npm i @electric-sql/pglite@0.2.17
 *   cp <repo>/modules/datos/sql/tests/pruebas_0055_pglite.mjs . && node pruebas_0055_pglite.mjs <repo>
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
const U = '11111111-1111-1111-1111-111111111111'; // automático
const V = '22222222-2222-2222-2222-222222222222'; // pedir permiso
const como = (uid) => ex(`select set_config('t.uid', '${uid}', false)`);
const tic = async (lima) => (await uno(`select mia_reglas_tic($1::timestamptz) as n`, [`${lima}-05:00`])).n;
const prop = (para, regla) => uno(`select * from mia_propuestas where para = $1 and regla = $2 order by creada_at limit 1`, [para, regla]);
const decidir = async (id, a) => (await uno(`select mia_propuesta_decidir($1, $2) as r`, [id, a])).r;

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
create table leads (id text primary key, company_id text, name text default '', phone text default '', status text default 'new', created_ts timestamptz default now());
create table messages (id serial, lead_id text, role text, created_ts timestamptz default now());
create table appointments (id text primary key, company_id text, lead_id text, service text default '', slot_start text, status text default 'confirmed');
create table asistente_tareas (id uuid primary key default gen_random_uuid(), company_id text, auth_user_id uuid, titulo text, detalle text default '',
  color text default 'amarillo', cuando timestamptz, aviso_min integer, lead_id text, hecho_at timestamptz);
create table crm_quedo (company_id text, lead_id text, quedo text, pendiente_de text, acordado jsonb, hasta_ts timestamptz, actualizado_at timestamptz default now());
create table crm_etapas (company_id text, lead_id text, etapa text, primary key (company_id, lead_id));
create function public.crm_etapa_poner(p_company text, p_lead text, p_etapa text) returns jsonb language plpgsql security definer as $$
begin
  if not public.puede(p_company, 'clientes.ver') then raise exception 'No tienes acceso'; end if;
  if p_etapa is null then delete from crm_etapas where company_id = p_company and lead_id = p_lead;
  else insert into crm_etapas values (p_company, p_lead, p_etapa) on conflict (company_id, lead_id) do update set etapa = excluded.etapa; end if;
  return '{}'::jsonb;
end $$;
create table panel_push_events (id bigserial primary key, company_id text, tipo text, ref text, datos jsonb, not_before timestamptz, estado text, unique (company_id, tipo, ref));
insert into companies values ('a'), ('b');
insert into memberships values ('${U}', 'a', 'owner'), ('${V}', 'a', 'admin');
insert into leads (id, company_id, name, phone) values
  ('l1', 'a', 'Nancy', '1'), ('l2', 'a', 'Rosa', '2'), ('l3', 'a', 'Pedro', '3'), ('l4', 'a', 'Dra. Kubinska', '4'),
  ('l5', 'a', 'Juan', '5'), ('l6', 'a', 'Kline', '6'), ('l7', 'a', 'Ana', '7'), ('l8', 'a', 'Bea', '8');
-- R1: demo acordada para mañana 6 pm, sin cita. l8: acordada pero con cita.
insert into crm_quedo (company_id, lead_id, quedo, pendiente_de, acordado, hasta_ts) values
  ('a', 'l1', 'Aceptó la demo del miércoles 6 pm.', 'nadie', '{"que":"demo","fecha":"2026-12-23","hora":"18:00"}', '2026-12-21 20:00-05'),
  ('a', 'l8', 'Aceptó la demo.', 'nadie', '{"que":"demo","fecha":"2026-12-23","hora":"10:00"}', '2026-12-21 20:00-05'),
  ('a', 'l2', 'Pidió el precio del plan anual.', 'nosotros', null, '2026-12-22 07:00-05'),
  ('a', 'l3', 'Preguntó por el horario.', 'nosotros', null, '2026-12-22 07:00-05');
insert into appointments values ('c8', 'a', 'l8', 'Demo', '2026-12-23 10:00'), ('c4', 'a', 'l4', 'Demo de la agenda', '2026-12-23 18:00'),
  ('c5', 'a', 'l5', 'Corte', '2026-12-23 11:00');
-- l3: ya le contestamos. l6: 3 días distintos sin respuesta. l7: 3 mensajes el mismo día.
insert into messages (lead_id, role, created_ts) values
  ('l3', 'assistant', '2026-12-22 08:00-05'),
  ('l6', 'user', '2026-12-05 10:00-05'), ('l6', 'assistant', '2026-12-10 10:00-05'), ('l6', 'owner', '2026-12-14 10:00-05'), ('l6', 'assistant', '2026-12-18 10:00-05'),
  ('l7', 'assistant', '2026-12-15 10:00-05'), ('l7', 'assistant', '2026-12-15 10:01-05'), ('l7', 'assistant', '2026-12-15 10:02-05');
insert into asistente_tareas (company_id, auth_user_id, titulo, cuando) values ('a', '${U}', 'Pagar la luz', '2026-12-21 10:00-05');
`);
await ex(leer('modules/datos/sql/0054_mia_daily.sql'));
await ex(leer('modules/datos/sql/0055_mia_propuestas.sql'));
await ex(leer('modules/datos/sql/0055_mia_propuestas.sql')); // idempotente
await ex(`insert into mia_jornada (company_id, auth_user_id) values ('a', '${U}')`);
await ex(`insert into mia_jornada (company_id, auth_user_id, modo_aprobacion) values ('a', '${V}', 'pedir')`);

console.log('— las reglas (martes 22, 10:00) —');
const n = await tic('2026-12-22 10:00');
let r = await todas(`select para, regla, estado from mia_propuestas order by para, regla`);
console.log('     ', n, 'propuestas:', r.map((x) => `${x.para === U ? 'U' : 'V'}:${x.regla}:${x.estado}`).join(' '));
let p = await prop(U, 'R1');
ok('1a R1 en automático: hecha, post-it a la hora con aviso 1 h', p?.estado === 'hecha' && p.titulo === 'Demo con Nancy · mié 23 dic, 6 p. m.', JSON.stringify(p));
let t = await uno(`select * from asistente_tareas where id = $1`, [p?.resultado?.tarea_id]);
ok('1b el post-it existe', t && t.titulo === 'Demo con Nancy' && new Date(t.cuando).toISOString() === '2026-12-23T23:00:00.000Z' && t.aviso_min === 60 && t.lead_id === 'l1', JSON.stringify(t));
ok('1c R1 no sale para quien ya tiene cita', !(await todas(`select 1 from mia_propuestas where lead_id = 'l8' and regla = 'R1'`)).length);
p = await prop(V, 'R1');
ok('1d R1 en «pedir»: pendiente, sin post-it', p?.estado === 'pendiente' && !(await uno(`select count(*)::int as n from asistente_tareas where auth_user_id = '${V}'`)).n);
r = await todas(`select datos from panel_push_events where tipo = 'dia' and datos->>'clase' = 'mia' order by id`);
ok('1e R1 avisa: «Te agendé» a uno, «¿Te agendo?» al otro', r.some((x) => x.datos.titulo.startsWith('Te agendé: Demo con Nancy')) && r.some((x) => x.datos.titulo.startsWith('¿Te agendo «Demo con Nancy')), JSON.stringify(r.map((x) => x.datos.titulo)));
p = await prop(U, 'R2');
t = await uno(`select * from asistente_tareas where id = $1`, [p?.resultado?.tarea_id]);
ok('1f R2: «Contestar a Rosa» ahora, con aviso al momento', p?.titulo === 'Contestar a Rosa' && t?.aviso_min === 0 && t?.color === 'rojo', JSON.stringify([p?.titulo, t]));
ok('1g R2 no sale si ya le contestamos', !(await todas(`select 1 from mia_propuestas where lead_id = 'l3'`)).length);
p = await prop(U, 'R3');
ok('1h R3: preparar la demo de mañana, no el corte', p?.titulo === 'Preparar: Demo de la agenda con Dra. Kubinska · mañana, 6 p. m.' && !(await todas(`select 1 from mia_propuestas where lead_id = 'l5'`)).length, p?.titulo);
p = await prop(U, 'R5');
ok('1i R5: descartar a Kline queda pendiente aunque sea automático (es crítica)', p?.estado === 'pendiente' && p.critica && p.lead_id === 'l6' && /3 días distintos desde el jue 10 dic/.test(p.motivo), JSON.stringify(p));
ok('1j R5: tres mensajes el mismo día no cuentan', !(await todas(`select 1 from mia_propuestas where lead_id = 'l7'`)).length);
p = await prop(U, 'R6');
t = await uno(`select cuando from asistente_tareas where titulo = 'Pagar la luz'`);
ok('1k R6: el post-it de ayer pasa a hoy', p?.estado === 'hecha' && new Date(t.cuando).toISOString() === '2026-12-22T15:00:00.000Z', JSON.stringify([p?.estado, t]));

console.log('— no repetir —');
ok('2a otra pasada no crea nada', (await tic('2026-12-22 10:10')) === 0);
ok('2b R5/R6 solo una vez al día', (await uno(`select count(*)::int as n from mia_propuestas where regla in ('R5', 'R6') and para = '${U}'`)).n === 2);

console.log('— decidir desde el panel —');
await como(V);
await ex(`set role authenticated`);
r = (await uno(`select mia_propuestas_leer('a') as r`)).r;
ok('3a lee lo suyo, lo pendiente primero', r.length >= 2 && r.every((x) => x.estado === 'pendiente') && r.some((x) => x.regla === 'R1'), JSON.stringify(r));
const pv1 = r.find((x) => x.regla === 'R1').id;
const pv2 = r.find((x) => x.regla === 'R2').id;
ok('3b aceptar crea el post-it', (await decidir(pv1, 'aceptar')) === 'aceptada');
ok('3c descartar', (await decidir(pv2, 'descartar')) === 'descartada');
ok('3d decidir dos veces no hace nada', (await decidir(pv2, 'aceptar')) === 'descartada');
const pu5 = (await (async () => { await ex('reset role'); const x = await prop(U, 'R5'); await ex('set role authenticated'); return x; })()).id;
await espera('3e no decide lo de otro', () => decidir(pu5, 'aceptar'), /sin_permiso/);
await espera('3f la tabla no se toca directa', () => todas(`select * from mia_propuestas`), /permission denied/);
await como(U);
ok('3g R5 aceptado descarta', (await decidir(pu5, 'aceptar')) === 'aceptada');
await ex('reset role');
ok('3h quedó en «No le interesa»', (await uno(`select etapa from crm_etapas where lead_id = 'l6'`))?.etapa === 'no_interesa');
await ex('set role authenticated');
ok('3i deshacer el descarte', (await decidir(pu5, 'deshacer')) === 'deshecha');
const pu1 = (await (async () => { await ex('reset role'); const x = await prop(U, 'R1'); await ex('set role authenticated'); return x; })());
ok('3j deshacer lo que hizo sola (R1)', (await decidir(pu1.id, 'deshacer')) === 'deshecha');
await ex('reset role');
ok('3k el descarte se fue y el post-it de R1 también', !(await uno(`select etapa from crm_etapas where lead_id = 'l6'`))
   && !(await uno(`select 1 as x from asistente_tareas where id = $1`, [pu1.resultado.tarea_id])));
const pu6 = await prop(U, 'R6');
await ex('set role authenticated');
await decidir(pu6.id, 'deshacer');
await ex('reset role');
ok('3l deshacer R6 lo devuelve a ayer', new Date((await uno(`select cuando from asistente_tareas where titulo = 'Pagar la luz'`)).cuando).toISOString() === '2026-12-21T15:00:00.000Z');
ok('3m lo deshecho no vuelve', (await tic('2026-12-22 10:20')) === 0 && (await prop(U, 'R1')).estado === 'deshecha');

console.log('— vencer —');
await tic('2026-12-24 10:00');
ok('4a lo pendiente que pasó su hora vence', (await uno(`select count(*)::int as n from mia_propuestas where estado = 'pendiente' and vence_at <= '2026-12-24 10:00-05'`)).n === 0
   && (await uno(`select count(*)::int as n from mia_propuestas where estado = 'vencida'`)).n >= 1);

console.log('— deshacer la 0055 —');
await ex(leer('modules/datos/sql/0055_mia_propuestas_deshacer.sql'));
ok('5a se fue', (await uno(`select to_regclass('public.mia_propuestas') as a`)).a === null);

console.log(fallos ? `\n${fallos} FALLO(S)` : '\nTODAS LAS PRUEBAS PASARON');
process.exit(fallos ? 1 : 0);
