/**
 * Prueba de modules/datos/sql/0057_mia_equipo.sql (sobre la 0054, 0055 y 0056) contra PGlite.
 *
 *   mkdir <tmp> && cd <tmp> && npm i @electric-sql/pglite@0.2.17
 *   cp <repo>/modules/datos/sql/tests/pruebas_0057_pglite.mjs . && node pruebas_0057_pglite.mjs <repo>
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
create table wa_avisos (company_id text, clave text unique, tipo text, rol text, destino text, texto text, no_antes timestamptz);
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
await ex(leer('modules/datos/sql/0057_mia_equipo.sql')); // idempotente
await ex(`insert into mia_jornada (company_id, auth_user_id, whatsapp, actualizado_at) values
  ('a', '${U}', '51911111111', '2026-12-01'), ('a', '${V}', null, '2026-12-01'), ('a', '${E}', '51987654321', '2026-12-01')`);

console.log('— a quién le toca —');
ok('0a responsable con daily: a él', await f(`mia_le_toca('a', '${E}', 'n1')`) === true);
ok('0b y no al dueño', await f(`mia_le_toca('a', '${U}', 'n1')`) === false);
ok('0c responsable sin daily: al dueño', await f(`mia_le_toca('a', '${U}', 'n2')`) === true && await f(`mia_le_toca('a', '${F}', 'n2')`) === true);
ok('0d sin responsable: dueño sí, empleado no', await f(`mia_le_toca('a', '${U}', 'n3')`) === true && await f(`mia_le_toca('a', '${E}', 'n3')`) === false);
ok('0e de otro negocio no', await f(`mia_le_toca('a', '${X}', 'n3')`) === false);

console.log('— reglas —');
await f(`mia_reglas_tic()`);
const props = async (uid, regla) => (await todas(`select lead_id from mia_propuestas where para = $1 and regla = $2 order by lead_id`, [uid, regla])).map((r) => r.lead_id);
ok('1a Saray: «contestar» solo de lo suyo', JSON.stringify(await props(E, 'R2')) === '["n1"]', JSON.stringify(await props(E, 'R2')));
ok('1b el dueño: lo sin responsable y lo de quien no usa la daily', JSON.stringify(await props(U, 'R2')) === '["n2","n3"]', JSON.stringify(await props(U, 'R2')));
ok('1c el admin igual', JSON.stringify(await props(V, 'R2')) === '["n2","n3"]');
ok('1d R5 (descartar) lo decide el dueño aunque tenga responsable', (await props(U, 'R5')).includes('r5') && (await props(E, 'R5')).length === 0,
   JSON.stringify([await props(U, 'R5'), await props(E, 'R5')]));
ok('1e el post-it de Saray está en su día', (await uno(`select count(*)::int as n from asistente_tareas where auth_user_id = '${E}' and lead_id = 'n1'`)).n === 1);

console.log('— R4 al responsable —');
await srv(true);
let r = await f(`mia_srv_r4_candidatos(5)`);
ok('2a Kline es candidato (su responsable usa la daily)', r.length === 1 && r[0].lead_id === 'f1', JSON.stringify(r));
ok('2b el seguimiento solo a Saray', await f(`mia_srv_r4_proponer('a', 'f1', $1::timestamptz, 'Hola Kline', 'x')`, [r[0].hasta]) === 1
   && JSON.stringify(await props(E, 'R4')) === '["f1"]');
await srv(false);

console.log('— la daily del empleado —');
const nueve = `('${hoy}'::date + time '09:05') at time zone 'America/Lima'`;
await ex(`select mia_daily_tic(${nueve})`);
ok('3a Saray recibe su aviso', (await uno(`select count(*)::int as n from mia_daily where auth_user_id = '${E}' and momento = 'inicio'`)).n === 1);
r = await uno(`select datos from panel_push_events where tipo = 'dia' and datos ->> 'para' = '${E}' and datos ->> 'clase' = 'daily'`);
ok('3b push de la daily para ella', !!r && r.datos.titulo.length > 0, JSON.stringify(r));
ok('3c su resumen cuenta su cita y su chat, no los del negocio', /1 en la agenda/.test(r?.datos.cuerpo ?? '') && /1 chat por contestar/.test(r?.datos.cuerpo ?? ''), r?.datos.cuerpo);
const wa = await todas(`select destino, rol from wa_avisos order by destino`);
ok('3d WhatsApp: el dueño como dueño, Saray como equipo', JSON.stringify(wa) === JSON.stringify([{ destino: '51911111111', rol: 'dueno' }, { destino: '51987654321', rol: 'barbero' }]), JSON.stringify(wa));

console.log('— el despachador —');
await ex(`insert into panel_push_subscriptions (company_id, auth_user_id, endpoint) values ('a', '${U}', 'u'), ('a', '${E}', 'e');
          insert into panel_push_events (company_id, tipo, ref, datos, not_before, estado) values ('a', 'pago', 'p1', '{}', now(), 'pendiente')`);
await srv(true);
r = (await f(`panel_push_srv_pendientes()`)).eventos;
const destinos = (pred) => r.filter(pred).flatMap((e) => e.destinos.map((d) => d.endpoint));
ok('4a la daily de Saray le llega a su celular', JSON.stringify([...new Set(destinos((e) => e.tipo === 'dia' && e.datos.para === E))]) === '["e"]',
   JSON.stringify(r.map((e) => [e.tipo, e.datos.para, e.destinos.map((d) => d.endpoint)])));
ok('4b un pago sigue siendo solo para el dueño', JSON.stringify(destinos((e) => e.tipo === 'pago')) === '["u"]');
ok('4c la del dueño no le llega a Saray', !destinos((e) => e.tipo === 'dia' && e.datos.para === U).includes('e'));
await srv(false);

console.log('— dejarle una tarea —');
await como(U);
const t1 = await f(`mia_tarea_asignar('a', $1, 'Llamar a Nancy', now() + interval '1 day')`, [E]);
await yo();
r = await uno(`select * from asistente_tareas where id = $1`, [t1]);
ok('5a está en el día de Saray, con quién se la dejó', r.auth_user_id === E && r.asignada_por === U && r.detalle.startsWith('Te la dejó Alvaro.') && r.aviso_min === 30, JSON.stringify(r));
r = await uno(`select datos from panel_push_events where ref = 'asignada:' || $1`, [t1]);
ok('5b y le avisa', r?.datos.para === E && r.datos.titulo === 'Alvaro te dejó una tarea', JSON.stringify(r));
await como(E);
await espera('5c un empleado no deja tareas', () => f(`mia_tarea_asignar('a', $1, 'x')`, [U]), /Solo el dueño/);
await como(U);
await espera('5d a uno mismo no', () => f(`mia_tarea_asignar('a', $1, 'x')`, [U]), /no es de tu equipo/);
await espera('5e a alguien de otro negocio no', () => f(`mia_tarea_asignar('a', $1, 'x')`, [X]), /no es de tu equipo/);
await espera('5f vacía no', () => f(`mia_tarea_asignar('a', $1, '  ')`, [E]), /Escribe la tarea/);

console.log('— tu equipo en la daily —');
r = await f(`mia_daily_abrir('a', 'inicio')`);
const eq = Object.fromEntries(r.equipo.map((p) => [p.id, p]));
ok('6a el dueño ve a su equipo, sin él', !!eq[E] && !!eq[V] && !!eq[F] && !eq[U] && r.equipo.length === 3, JSON.stringify(r.equipo.map((p) => p.id)));
ok('6b quién usa la daily', eq[E].con_daily === true && eq[F].con_daily === false);
ok('6c lo que le dejó', eq[E].asignadas.length === 1 && eq[E].asignadas[0].titulo === 'Llamar a Nancy' && eq[E].asignadas[0].hecho === false);
ok('6d el dueño ve todas las citas', r.citas.length === 2);
await como(E);
r = await f(`mia_daily_abrir('a', 'inicio')`);
ok('6e el empleado no ve al equipo', r.equipo.length === 0);
ok('6f sus citas', r.citas.length === 1 && r.citas[0].hora === '10:00', JSON.stringify(r.citas));
ok('6g sus chats por contestar', r.contestar.length === 1 && r.contestar[0].lead_id === 'n1', JSON.stringify(r.contestar));

console.log('— terminarla y cerrar el día —');
await yo();
await ex(`update asistente_tareas set hecho_at = now() where id = '${t1}'`);
r = await uno(`select datos from panel_push_events where ref = 'asignada_hecha:' || $1`, [t1]);
ok('7a al hacerla, le avisa a quien se la dejó', r?.datos.para === U && r.datos.titulo === 'Saray ya hizo: Llamar a Nancy', JSON.stringify(r));
await como(E);
await f(`mia_daily_terminar('a', 'cierre', $1::jsonb)`, [JSON.stringify({ hecho: ['Llamar a Nancy'], quedo: [], trabas: 'Falta el precio del proveedor.' })]);
await f(`mia_daily_terminar('a', 'cierre', $1::jsonb)`, [JSON.stringify({ hecho: ['Llamar a Nancy'], quedo: [], trabas: 'Otra vez.' })]);
await yo();
r = await todas(`select datos ->> 'para' as para, datos ->> 'titulo' as t, datos ->> 'cuerpo' as c from panel_push_events where ref like 'traba:%' order by 1`);
ok('7b «necesita una mano» al dueño y al admin, una vez, no a ella', r.length === 2 && r[0].para === U && r[1].para === V && r[0].t === 'Saray necesita una mano'
   && r[0].c.startsWith('Le trabó: Falta el precio'), JSON.stringify(r));
await como(U);
r = await f(`mia_daily_abrir('a', 'cierre')`);
const s = r.equipo.find((p) => p.id === E);
ok('7c el dueño ve su cierre', s.cierre?.estado === 'hecha' && s.cierre.parte.trabas === 'Otra vez.' && s.asignadas[0].hecho === true, JSON.stringify(s));
const t2 = await f(`mia_tarea_asignar('a', $1, 'Pasar por el banco')`, [E]);
ok('7d quitar una que todavía no hizo', await f(`mia_tarea_asignada_quitar($1)`, [t2]) === true);
ok('7e una hecha no se quita', await f(`mia_tarea_asignada_quitar($1)`, [t1]) === false);
await como(E);
const t3 = (await uno(`select id from asistente_tareas where auth_user_id = '${E}' limit 1`)).id;
ok('7f solo quien la dejó la quita', await f(`mia_tarea_asignada_quitar($1)`, [t3]) === false);

console.log('— deshacer —');
await yo();
await ex(leer('modules/datos/sql/0057_mia_equipo_deshacer.sql'));
ok('8a se fue lo nuevo', (await uno(`select to_regprocedure('public.mia_le_toca(text, uuid, text)') as a`)).a === null
   && (await uno(`select count(*)::int as n from information_schema.columns where table_name = 'asistente_tareas' and column_name = 'asignada_por'`)).n === 0);
await f(`mia_reglas_tic()`);
ok('8b y las reglas vuelven a funcionar como antes', (await uno(`select count(*)::int as n from pg_proc where proname = 'mia_reglas_tic'`)).n === 1);
await ex(leer('modules/datos/sql/0057_mia_equipo.sql'));
ok('8c se puede volver a aplicar', (await uno(`select to_regprocedure('public.mia_le_toca(text, uuid, text)') as a`)).a !== null);

console.log(fallos ? `\n${fallos} FALLO(S)` : '\nTODAS LAS PRUEBAS PASARON');
process.exit(fallos ? 1 : 0);
