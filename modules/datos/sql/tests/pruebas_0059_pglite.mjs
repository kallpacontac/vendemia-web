/**
 * Prueba de modules/datos/sql/0059_daily_whatsapp_puntos.sql (sobre la 0054–0058) contra PGlite.
 *
 *   mkdir <tmp> && cd <tmp> && npm i @electric-sql/pglite@0.2.17
 *   cp <repo>/modules/datos/sql/tests/pruebas_0059_pglite.mjs . && node pruebas_0059_pglite.mjs <repo>
 *
 * Equipo de prueba en el negocio 'a': U dueño, V admin, E empleado con daily, F empleado sin daily.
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
const V = '22222222-2222-2222-2222-222222222222';
const E = '33333333-3333-3333-3333-333333333333';
const F = '44444444-4444-4444-4444-444444444444';
const X = '55555555-5555-5555-5555-555555555555'; // de otro negocio
const como = async (uid) => { await ex(`reset role; select set_config('t.uid', '${uid}', false)`); await ex('set role authenticated'); };
const yo = () => ex(`reset role; select set_config('t.uid', '', false)`);
const srv = (si) => ex(`select set_config('t.srv', '${si ? '1' : ''}', false)`);
const f = async (s, p) => (await uno(`select ${s} as r`, p)).r;
const hoy = (await uno(`select to_char((now() at time zone 'America/Lima')::date, 'YYYY-MM-DD') as d`)).d;

await ex(`
create role anon; create role authenticated;
create schema auth;
create table auth.users (id uuid primary key, email text, raw_user_meta_data jsonb);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('t.uid', true), '')::uuid $$;
grant usage on schema auth to authenticated;
grant usage on schema public to authenticated;
create function public.loyalty_srv_check() returns void language plpgsql as $$
begin if coalesce(current_setting('t.srv', true), '') <> '1' then raise exception 'srv_denegado'; end if; end $$;
create table companies (id text primary key, name text default '', business_mode text default 'citas');
create table memberships (auth_user_id text, company_id text, role text, employee_id text);
create function public.is_member(p text) returns boolean language sql stable security definer as $$
  select exists (select 1 from memberships where company_id = p and auth_user_id = auth.uid()::text) $$;
create function public.avisos_recibe(p_user uuid, p_company text) returns boolean language sql stable security definer as $$
  select exists (select 1 from memberships where auth_user_id = p_user::text and company_id = p_company and role in ('owner', 'admin')) $$;
-- Como con los roles en vigor: el empleado no ve los clientes.
create function public.puede(p text, permiso text) returns boolean language sql stable security definer as $$
  select exists (select 1 from memberships where company_id = p and auth_user_id = auth.uid()::text and role in ('owner', 'admin')) $$;
create table leads (id text primary key, company_id text, name text default '', phone text default '', status text default 'new', created_ts timestamptz default now());
create table messages (id serial, lead_id text, role text, content text default '', media_type text default '', created_ts timestamptz default now());
create table appointments (id text primary key, company_id text, lead_id text, service text default '', slot_start text, status text default 'confirmed', employee_id text);
create table asistente_tareas (id uuid primary key default gen_random_uuid(), company_id text, auth_user_id uuid, titulo text, detalle text default '',
  color text default 'amarillo', cuando timestamptz, aviso_min integer, lead_id text, hecho_at timestamptz, created_at timestamptz default now());
create table crm_quedo (company_id text, lead_id text, quedo text, pendiente_de text, acordado jsonb, hasta_ts timestamptz, actualizado_at timestamptz default now(),
  primary key (company_id, lead_id));
create table crm_etapas (company_id text, lead_id text, etapa text, primary key (company_id, lead_id));
create function public.crm_etapa_poner(p_company text, p_lead text, p_etapa text) returns jsonb language plpgsql security definer as $$
begin return '{}'::jsonb; end $$;
create table panel_push_events (id bigserial primary key, company_id text, tipo text, ref text, datos jsonb, not_before timestamptz, estado text,
  creado timestamptz default now(), enviado_at timestamptz, unique (company_id, tipo, ref));
create table panel_push_subscriptions (id bigserial primary key, company_id text, auth_user_id uuid, endpoint text, p256dh text default '', auth text default '',
  revoked_at timestamptz, prefs jsonb default '{}', silencio_desde time, silencio_hasta time, ultimo_resumen date);
create function public.avisos_para_equipo(p_user uuid, p_company text, p_tipo text, p_datos jsonb) returns boolean language sql stable as $$ select false $$;
create function public.avisos_en_silencio(d time, h time) returns boolean language sql stable as $$ select false $$;
create table bandeja_contactos (company_id text, clave text, responsable text, primary key (company_id, clave));
create function public.bandeja_nombre_de(p_company text, p_user text) returns text language sql stable as $$ select 'Alguien del equipo' $$;
create table wa_avisos (company_id text, clave text unique, tipo text, rol text, destino text, texto text, no_antes timestamptz default now(),
  estado text not null default 'pendiente', motivo text);
grant select, insert, update, delete on all tables in schema public to authenticated;

insert into companies values ('a', 'Vendemia'), ('b', 'Otro');
insert into auth.users values ('${U}', 'u@x', '{"full_name": "Alvaro Pérez"}'), ('${V}', 'v@x', '{"full_name": "Vale"}'),
  ('${E}', 'e@x', '{"full_name": "Saray Ruiz"}'), ('${F}', 'f@x', '{}'), ('${X}', 'x@x', '{}');
insert into memberships values ('${U}', 'a', 'owner', null), ('${V}', 'a', 'admin', null), ('${E}', 'a', 'member', 'emp1'),
  ('${F}', 'a', 'member', 'emp2'), ('${X}', 'b', 'owner', null);
insert into leads (id, company_id, name, phone) values
  ('n1', 'a', 'Nancy', '1'), ('n2', 'a', 'Rosa', '2'), ('n3', 'a', 'Bea', '3'), ('r5', 'a', 'Mudo', '5'), ('f1', 'a', 'Kline', '6');
-- n1 lo atiende Saray (con daily); n2, F (sin daily); n3 sin responsable.
insert into bandeja_contactos values ('a', 'lead:n1', '${E}'), ('a', 'lead:n2', '${F}'), ('a', 'lead:r5', '${E}'), ('a', 'lead:f1', '${E}');
insert into messages (lead_id, role, content, created_ts) values
  ('n1', 'user', 'cuánto cuesta', now() - interval '3 hours'), ('n2', 'user', 'hola', now() - interval '3 hours'),
  ('n3', 'user', 'info', now() - interval '3 hours'),
  ('r5', 'assistant', 'hola', now() - interval '6 days'), ('r5', 'owner', '¿lo viste?', now() - interval '5 days'),
  ('r5', 'owner', '¿seguimos?', now() - interval '4 days'),
  ('f1', 'user', 'mándame la propuesta', now() - interval '4 days'), ('f1', 'assistant', 'Te la mandé', now() - interval '3 days');
insert into crm_quedo (company_id, lead_id, quedo, pendiente_de, hasta_ts) values
  ('a', 'n1', 'Pidió precio.', 'nosotros', now() - interval '3 hours'),
  ('a', 'n2', 'Saludó.', 'nosotros', now() - interval '3 hours'),
  ('a', 'n3', 'Pidió info.', 'nosotros', now() - interval '3 hours'),
  ('a', 'f1', 'Esperamos que revise la propuesta.', 'cliente', now() - interval '3 days');
insert into appointments (id, company_id, lead_id, service, slot_start, employee_id) values
  ('c1', 'a', 'n1', 'Corte', '${hoy} 10:00', 'emp1'), ('c2', 'a', 'n2', 'Barba', '${hoy} 11:00', 'emp2');
`);
await ex(leer('modules/datos/sql/0054_mia_daily.sql'));
await ex(leer('modules/datos/sql/0055_mia_propuestas.sql'));
await ex(leer('modules/datos/sql/0056_mia_servidor.sql'));
await ex(leer('modules/datos/sql/0057_mia_equipo.sql'));
await ex(leer('modules/datos/sql/0058_daily_whatsapp_vence.sql'));
await ex(leer('modules/datos/sql/0059_daily_whatsapp_puntos.sql'));
await ex(leer('modules/datos/sql/0059_daily_whatsapp_puntos.sql')); // idempotente
await ex(`insert into mia_jornada (company_id, auth_user_id, whatsapp, actualizado_at) values
  ('a', '${U}', '51911111111', '2026-12-01'), ('a', '${V}', null, '2026-12-01'), ('a', '${E}', '51987654321', '2026-12-01')`);

const a_las = (hhmm) => `('${hoy}'::date + time '${hhmm}') at time zone 'America/Lima'`;
const hoyA = (hhmm) => `('${hoy}'::date + time '${hhmm}') at time zone 'America/Lima'`;
await ex(`update mia_jornada set dias = '{1,2,3,4,5,6,7}';
          update mia_jornada set whatsapp = '51922222222', push = false where auth_user_id = '${V}';
          update mia_jornada set actualizado_at = '2026-11-30'; -- otra fecha: la misma se toma como «sin cambio» y pone ahora
          insert into asistente_tareas (company_id, auth_user_id, titulo, cuando) values
            ('a', '${U}', 'Llamar al proveedor', ${hoyA('12:00')}), ('a', '${U}', 'Enviar la cotización a Nancy', ${hoyA('15:00')}),
            ('a', '${U}', 'Pagar la luz', ${hoyA('12:00')} - interval '1 day');
          insert into asistente_tareas (company_id, auth_user_id, titulo, asignada_por) values ('a', '${E}', 'Llamar a Nancy por la cotización', '${U}');
          insert into mia_propuestas (company_id, para, regla, tipo, clave, lead_id, titulo, motivo, payload, critica, estado, decidida_at, vence_at)
            values ('a', '${U}', 'R1', 'postit', 'R1:f1:x', 'f1', 'Demo con Kline · ${hoy}, 6 p. m.', '', '{}', false, 'hecha', ${hoyA('08:00')}, ${hoyA('20:00')});`);
const texto = async (tel, m, vez = 1) => (await uno(`select texto from wa_avisos where destino = $1 and clave like '%:' || $2 || ':' || $3`, [tel, m, String(vez)]))?.texto ?? '';
const ver = (t) => console.log('\n' + t.split('\n').map((l) => '      │ ' + l).join('\n') + '\n');

console.log('— inicio —');
await ex(`select mia_daily_tic(${a_las('09:05')})`);
let t = await texto('51911111111', 'inicio');
ver(t);
const puntos = (t) => t.split('\n').filter((l) => l.startsWith('• ')).map((l) => l.slice(2));
let p = puntos(t);
ok('1a dueño: la agenda con la primera', p[0] === '2 en la agenda, la primera a las 10 a. m. con Nancy', p[0]);
ok('1b sus pendientes y atrasados', p[1] === '2 para hoy y 1 atrasado', p[1]);
ok('1c a quién le toca contestar (lo suyo, no lo de Saray)', /^Te toca contestar a (Rosa y Bea|Bea y Rosa)$/.test(p[2] ?? ''), p[2]);
ok('1d lo que Mia agendó', (p[3] ?? '').startsWith('Te agendé: Demo con Kline'), p[3]);
ok('1e máximo 4 puntos y el enlace', p.length === 4 && t.includes('Esto trae hoy:') && t.includes('Lo vemos aquí: https://vendemias.com/panel/dia/daily?m=inicio') && t.endsWith('— Mia'));
t = await texto('51987654321', 'inicio');
ver(t);
p = puntos(t);
ok('1f empleada: su cita, lo que le dejaron y su chat', p[0] === '1 en la agenda: 10 a. m. con Nancy' && p[1] === 'Alvaro te dejó «Llamar a Nancy por la cotización»'
   && p[2] === 'Te toca contestar a Nancy' && p.length === 3, JSON.stringify(p));
const push = await uno(`select datos from panel_push_events where tipo = 'dia' and datos ->> 'para' = '${U}' and datos ->> 'clase' = 'daily'`);
ok('1g el push sigue corto (sin puntos)', !!push && !push.datos.cuerpo.includes('•'), JSON.stringify(push?.datos));

console.log('— recordatorio —');
await ex(`select mia_daily_tic(${a_las('09:40')})`);
t = await texto('51922222222', 'inicio', 2);
ver(t);
ok('2a sin puntos, la hora bien y sin punto doble', t.includes('lo dejo pasar a las 11 a. m.') && !t.includes('..') && !t.includes('•'), t);

console.log('— cierre —');
await ex(`update asistente_tareas set hecho_at = now() where titulo = 'Llamar al proveedor'`);
await ex(`insert into messages (lead_id, role, created_ts) values ('n1', 'owner', ${hoyA('10:00')}), ('n3', 'owner', ${hoyA('11:00')});
          update appointments set status = 'completed' where id = 'c1'`);
await como(E);
await f(`mia_daily_terminar('a', 'cierre', '{}'::jsonb)`);
await yo();
await ex(`select mia_daily_tic(${a_las('18:35')})`);
t = await texto('51911111111', 'cierre');
ver(t);
p = puntos(t);
ok('3a cuántas hizo', p[0] === 'Hiciste 1 de 2', p[0]);
ok('3b la que queda, por nombre', p[1] === 'Queda 1: «Enviar la cotización a Nancy»', p[1]);
ok('3c cifras del día', p[2] === '2 mensajes enviados y 1 atendido en la agenda', p[2]);
ok('3d su equipo', p[3] === 'Tu equipo: Saray ya cerró, Vale todavía no', p[3]);
ok('3e cierre con su enlace', t.includes('Así va hoy:') && t.includes('lo que quede lo paso a mañana: https://vendemias.com/panel/dia/daily?m=cierre'));

console.log('— sin nada —');
ok('4a sin nada que contar, ningún punto', (await f(`mia_daily_puntos('b', '${X}', 'inicio', now())`)).length === 0);

console.log('— deshacer —');
await ex(leer('modules/datos/sql/0059_daily_whatsapp_puntos_deshacer.sql'));
ok('5a se fue lo nuevo', (await uno(`select to_regprocedure('public.mia_daily_puntos(text, uuid, text, timestamptz)') as a`)).a === null);
ok('5b el texto vuelve al de antes', (await f(`mia_daily_texto('inicio', 2, 'A', 0, '', now())`)).cuerpo.includes('lo dejo a las'));

console.log(fallos ? `\n${fallos} FALLO(S)` : '\nTODAS LAS PRUEBAS PASARON');
process.exit(fallos ? 1 : 0);
