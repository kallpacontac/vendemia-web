/**
 * Prueba de modules/datos/sql/0056_mia_servidor.sql (sobre la 0054 y la 0055) contra PGlite.
 *
 *   mkdir <tmp> && cd <tmp> && npm i @electric-sql/pglite@0.2.17
 *   cp <repo>/modules/datos/sql/tests/pruebas_0056_pglite.mjs . && node pruebas_0056_pglite.mjs <repo>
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
const U = '11111111-1111-1111-1111-111111111111'; // automático
const V = '22222222-2222-2222-2222-222222222222'; // pedir permiso
const como = (uid) => ex(`select set_config('t.uid', '${uid}', false)`);
const srv = (si) => ex(`select set_config('t.srv', '${si ? '1' : ''}', false)`);
const f = async (s, p) => (await uno(`select ${s} as r`, p)).r;

await ex(`
create role anon; create role authenticated;
create schema auth;
create table auth.users (id uuid primary key, raw_user_meta_data jsonb);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('t.uid', true), '')::uuid $$;
grant usage on schema auth to authenticated;
create function public.loyalty_srv_check() returns void language plpgsql as $$
begin if coalesce(current_setting('t.srv', true), '') <> '1' then raise exception 'srv_denegado'; end if; end $$;
create table companies (id text primary key, name text default '');
create table memberships (auth_user_id text, company_id text, role text);
create function public.is_member(p text) returns boolean language sql stable security definer as $$
  select exists (select 1 from memberships where company_id = p and auth_user_id = auth.uid()::text) $$;
create function public.avisos_recibe(p_user uuid, p_company text) returns boolean language sql stable as $$
  select exists (select 1 from memberships where auth_user_id = p_user::text and company_id = p_company and role in ('owner', 'admin')) $$;
create function public.puede(p text, permiso text) returns boolean language sql stable as $$ select public.is_member(p) $$;
create table leads (id text primary key, company_id text, name text default '', phone text default '', status text default 'new', created_ts timestamptz default now());
create table messages (id serial, lead_id text, role text, content text default '', media_type text default '', created_ts timestamptz default now());
create table appointments (id text primary key, company_id text, lead_id text, service text default '', slot_start text, status text default 'confirmed');
create table asistente_tareas (id uuid primary key default gen_random_uuid(), company_id text, auth_user_id uuid, titulo text, detalle text default '',
  color text default 'amarillo', cuando timestamptz, aviso_min integer, lead_id text, hecho_at timestamptz);
create table crm_quedo (company_id text, lead_id text, quedo text, pendiente_de text, acordado jsonb, hasta_ts timestamptz, actualizado_at timestamptz default now(),
  primary key (company_id, lead_id));
create table crm_etapas (company_id text, lead_id text, etapa text, primary key (company_id, lead_id));
create function public.crm_etapa_poner(p_company text, p_lead text, p_etapa text) returns jsonb language plpgsql security definer as $$
begin
  if p_etapa is null then delete from crm_etapas where company_id = p_company and lead_id = p_lead;
  else insert into crm_etapas values (p_company, p_lead, p_etapa) on conflict (company_id, lead_id) do update set etapa = excluded.etapa; end if;
  return '{}'::jsonb;
end $$;
create table panel_push_events (id bigserial primary key, company_id text, tipo text, ref text, datos jsonb, not_before timestamptz, estado text, unique (company_id, tipo, ref));
insert into companies values ('a', 'Vendemia'), ('b', 'Otro');
insert into memberships values ('${U}', 'a', 'owner'), ('${V}', 'a', 'admin'), ('${U}', 'b', 'owner');
insert into leads (id, company_id, name, phone) values
  ('n1', 'a', 'Nancy', '1'), ('n2', 'a', 'Rosa', '2'), ('n3', 'a', '', '519'), ('bt', 'a', 'Bot', '4'),
  ('f1', 'a', 'Kline', '5'), ('f2', 'a', 'Ana', '6'), ('f3', 'a', 'Bea', '7'), ('xb', 'b', 'Ajeno', '8');
insert into messages (lead_id, role, content, created_ts) values
  ('n1', 'user', 'hola, cuánto cuesta', now() - interval '1 hour'),
  ('n2', 'user', 'ok', now() - interval '2 hours'),
  ('n3', 'user', 'buenas', now() - interval '5 hours'), ('n3', 'assistant', 'hola!', now() - interval '4 hours'),
  ('bt', 'user', 'menú: 1, 2, 3', now() - interval '1 hour'),
  ('xb', 'user', 'hola', now() - interval '1 hour'),
  ('f1', 'user', 'mándame la propuesta', now() - interval '4 days'), ('f1', 'assistant', 'Te la mandé, ¿la viste?', now() - interval '3 days'),
  ('f2', 'assistant', 'Te escribo por la demo', now() - interval '3 days'), ('f2', 'user', 'luego veo', now() - interval '3 days' + interval '1 minute'),
  ('f3', 'user', 'ya', now() - interval '4 days'), ('f3', 'assistant', 'Perfecto, quedo atento', now() - interval '3 days');
insert into crm_etapas values ('a', 'bt', 'bot'), ('a', 'f3', 'no_interesa');
-- n2 ya está resumido al día; f1, f2, f3: esperando al cliente.
insert into crm_quedo (company_id, lead_id, quedo, pendiente_de, hasta_ts) values
  ('a', 'n2', 'Dijo ok.', 'nadie', now() - interval '2 hours'),
  ('a', 'f1', 'Le mandamos la propuesta; esperamos que la revise.', 'cliente', now() - interval '3 days'),
  ('a', 'f2', 'Dijo que luego ve la demo.', 'cliente', now() - interval '3 days' + interval '1 minute'),
  ('a', 'f3', 'Quedamos atentos.', 'cliente', now() - interval '3 days');
`);
await ex(leer('modules/datos/sql/0054_mia_daily.sql'));
await ex(leer('modules/datos/sql/0055_mia_propuestas.sql'));
await ex(leer('modules/datos/sql/0056_mia_servidor.sql'));
await ex(leer('modules/datos/sql/0056_mia_servidor.sql')); // idempotente
await ex(`insert into mia_jornada (company_id, auth_user_id) values ('a', '${U}')`);
await ex(`insert into mia_jornada (company_id, auth_user_id, modo_aprobacion) values ('a', '${V}', 'pedir')`);

console.log('— la clave del servidor —');
await srv(false);
await espera('0a sin la clave no lee', () => f(`mia_srv_quedo_por_hacer(10)`), /srv_denegado/);
await srv(true);

console.log('— «Lo que quedó» desde el servidor —');
let r = await f(`mia_srv_quedo_por_hacer(10)`);
const ids = r.map((x) => x.lead_id);
ok('1a los chats nuevos sin resumen, el más reciente primero', ids[0] === 'n1' && ids.includes('n3'), JSON.stringify(r));
ok('1b no el que ya está al día, ni el bot, ni el de un negocio sin jornada', !ids.includes('n2') && !ids.includes('bt') && !ids.includes('xb'), JSON.stringify(ids));
ok('1c sin nombre va el número', r.find((x) => x.lead_id === 'n3')?.nombre === '+519');
r = await f(`mia_srv_mensajes('a', 'n3', 40)`);
ok('1d los mensajes, del más viejo al más nuevo', r.length === 2 && r[0].role === 'user' && r[1].role === 'assistant', JSON.stringify(r));
ok('1e de otro negocio no', (await f(`mia_srv_mensajes('b', 'n3', 40)`)).length === 0);
ok('1f guarda', (await f(`mia_srv_quedo_guardar('a', 'n1', 'Pidió precio.', 'nosotros', null, now() - interval '1 hour')`)) === true);
ok('1g uno más viejo no pisa', (await f(`mia_srv_quedo_guardar('a', 'n1', 'VIEJO', 'nadie', null, now() - interval '3 hours')`)) === false);
ok('1h ya no sale para resumir', !(await f(`mia_srv_quedo_por_hacer(10)`)).some((x) => x.lead_id === 'n1'));

console.log('— R4 · seguimientos —');
r = await f(`mia_srv_r4_candidatos(5)`);
ok('2a esperando al cliente hace 48 h y lo último es nuestro: Kline', r.length === 1 && r[0].lead_id === 'f1' && r[0].negocio === 'Vendemia', JSON.stringify(r));
const hasta = r[0].hasta;
ok('2b propone a los dos de la jornada', (await f(`mia_srv_r4_proponer('a', 'f1', $1::timestamptz, $2, $3)`, [hasta, 'Hola Kline, ¿pudiste ver la propuesta?', 'Le mandamos la propuesta hace 3 días y no contestó.'])) === 2);
r = await uno(`select * from mia_propuestas where para = '${U}' and regla = 'R4'`);
ok('2c es crítica: pendiente aunque sea automático', r.estado === 'pendiente' && r.critica && r.tipo === 'mensaje' && r.payload.texto.startsWith('Hola Kline'), JSON.stringify(r));
ok('2d ya no es candidato', (await f(`mia_srv_r4_candidatos(5)`)).length === 0);
ok('2e repetirlo no duplica', (await f(`mia_srv_r4_proponer('a', 'f1', $1::timestamptz, 'x', 'y')`, [hasta])) === 0);

console.log('— aceptar y descartar —');
await srv(false);
await como(U);
await ex('set role authenticated');
r = await f(`mia_propuestas_leer('a')`);
const m = r.find((x) => x.regla === 'R4');
ok('3a se lee con su texto', m?.texto === 'Hola Kline, ¿pudiste ver la propuesta?', JSON.stringify(r));
ok('3b aceptar (la pantalla ya lo envió)', (await f(`mia_propuesta_decidir($1, 'aceptar')`, [m.id])) === 'aceptada');
ok('3c un mensaje no se deshace', (await f(`mia_propuesta_decidir($1, 'deshacer')`, [m.id])) === 'aceptada');
await ex('reset role');
ok('3d al otro del equipo ya no le sale', (await uno(`select estado from mia_propuestas where para = '${V}' and regla = 'R4'`)).estado === 'descartada');
ok('3e lo enviado no se queda en la lista', !(await (async () => { await ex('set role authenticated'); const x = await f(`mia_propuestas_leer('a')`); await ex('reset role'); return x; })()).some((x) => x.regla === 'R4'));

console.log('— sin texto: no insistir —');
await srv(true);
await ex(`update crm_quedo set hasta_ts = now() - interval '50 hours' where lead_id = 'f1'`);
await ex(`delete from messages where lead_id = 'f1'; insert into messages (lead_id, role, created_ts) values ('f1', 'assistant', now() - interval '50 hours')`);
r = await f(`mia_srv_r4_candidatos(5)`);
ok('4a con otro mensaje nuestro vuelve a ser candidato (2.º seguimiento)', r.length === 1, JSON.stringify(r));
await f(`mia_srv_r4_proponer('a', 'f1', $1::timestamptz, null, 'Dijo que avisaba en enero.')`, [r[0].hasta]);
ok('4b sin texto queda vencida y no vuelve', (await uno(`select count(*)::int as n from mia_propuestas where regla = 'R4' and estado = 'vencida'`)).n === 2
   && (await f(`mia_srv_r4_candidatos(5)`)).length === 0);
await ex(`update crm_quedo set hasta_ts = now() - interval '49 hours' where lead_id = 'f1'`);
await ex(`insert into messages (lead_id, role, created_ts) values ('f1', 'owner', now() - interval '49 hours')`);
ok('4c como mucho 2 seguimientos en 14 días', (await f(`mia_srv_r4_candidatos(5)`)).length === 0);

console.log('— deshacer —');
await ex(leer('modules/datos/sql/0056_mia_servidor_deshacer.sql'));
ok('5a se fueron las funciones y los R4', (await uno(`select to_regprocedure('public.mia_srv_quedo_por_hacer(integer)') as a`)).a === null
   && (await uno(`select count(*)::int as n from mia_propuestas where regla = 'R4'`)).n === 0);

console.log(fallos ? `\n${fallos} FALLO(S)` : '\nTODAS LAS PRUEBAS PASARON');
process.exit(fallos ? 1 : 0);
