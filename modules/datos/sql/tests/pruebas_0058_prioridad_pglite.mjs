/**
 * Prueba de modules/datos/sql/0058_mia_prioridad.sql (sobre la 0054–0057) contra PGlite.
 *
 *   mkdir <tmp> && cd <tmp> && npm i @electric-sql/pglite@0.2.17
 *   cp <repo>/modules/datos/sql/tests/pruebas_0058_prioridad_pglite.mjs . && node pruebas_0058_prioridad_pglite.mjs <repo>
 *
 * El montaje es el de la 0057. Más: custom_data en leads y v2_json (datos 0004).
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
await ex(`
alter table leads add column custom_data text;
create function public.v2_json(p text) returns jsonb language plpgsql immutable as $$
begin return coalesce(nullif(btrim(coalesce(p, '')), '')::jsonb, '{}'::jsonb); exception when others then return '{}'::jsonb; end $$;
`);
await ex(leer('modules/datos/sql/0054_mia_daily.sql'));
await ex(leer('modules/datos/sql/0055_mia_propuestas.sql'));
await ex(leer('modules/datos/sql/0056_mia_servidor.sql'));
await ex(leer('modules/datos/sql/0057_mia_equipo.sql'));
await ex(leer('modules/datos/sql/0057_mia_equipo.sql')); // idempotente
await ex(`insert into mia_jornada (company_id, auth_user_id, whatsapp, actualizado_at) values
  ('a', '${U}', '51911111111', '2026-12-01'), ('a', '${V}', null, '2026-12-01'), ('a', '${E}', '51987654321', '2026-12-01')`);


// Contactos con su ficha: dónde están y cuándo abrieron.
await ex(`
insert into leads (id, company_id, name, phone, custom_data) values
  ('p1', 'a', 'Decantador', '7', '{"lugar": "Arequipa / Arequipa / Arequipa"}'),
  ('l1', 'a', 'Lince', '8', '{"lugar": "Lima / Lima / Lince"}'),
  ('l2', 'a', 'Huaral', '9', '{"lugar": "Lima / Huaral / Huaral"}'),
  ('l3', 'a', 'Perla', '10', '{"lugar": "Callao / Callao / La Perla"}'),
  ('l4', 'a', 'Nuevo', '11', '{"lugar": "Lima / Lima / Breña", "apertura": "nov 2025"}'),
  ('l5', 'a', 'Solo Lima', '12', '{"lugar": "Lima"}'),
  ('l6', 'a', 'Roto', '13', '{no es json');
insert into messages (lead_id, role, content, created_ts) values
  ('p1', 'user', '¿cuánto cuesta?', now() - interval '4 days'), ('p1', 'assistant', 'Te pasé los precios', now() - interval '50 hours');
-- f1 (Lima, sin ficha) espera desde hace 3 días; p1 (Arequipa), desde hace 50 h: sin prioridad, f1 iría primero.
insert into crm_quedo (company_id, lead_id, quedo, pendiente_de, hasta_ts) values
  ('a', 'p1', 'Le pasamos precios.', 'cliente', now() - interval '50 hours');
`);

console.log('— ¿es prioritario? —');
const pr = (l) => f(`mia_lead_prioridad('a', '${l}')`);
await ex(leer('modules/datos/sql/0058_mia_prioridad.sql'));
await ex(leer('modules/datos/sql/0058_mia_prioridad.sql')); // idempotente
ok('1a Arequipa: provincia', await pr('p1') === true);
ok('1b Lince: no', await pr('l1') === false);
ok('1c Huaral (Lima / Huaral): provincia', await pr('l2') === true);
ok('1d Callao: no', await pr('l3') === false);
ok('1e en Lima pero con apertura: negocio nuevo', await pr('l4') === true);
ok('1f «Lima» solo: no', await pr('l5') === false);
ok('1g ficha rota o sin ficha: no', await pr('l6') === false && await pr('f1') === false && await pr('nadie') === false);

console.log('— R4: los prioritarios primero —');
await srv(true);
let r = await f(`mia_srv_r4_candidatos(5)`);
ok('2a p1 (Arequipa) antes que f1, aunque espera menos', JSON.stringify(r.map((x) => x.lead_id)) === '["p1","f1"]', JSON.stringify(r.map((x) => x.lead_id)));
r = await f(`mia_srv_r4_candidatos(1)`);
ok('2b con cupo 1, entra el prioritario', r.length === 1 && r[0].lead_id === 'p1');
await f(`mia_srv_r4_proponer('a', 'p1', $1::timestamptz, 'Hola, ¿viste los precios?', 'x')`, [r[0].hasta]);
const hf1 = (await f(`mia_srv_r4_candidatos(5)`)).find((x) => x.lead_id === 'f1').hasta;
await f(`mia_srv_r4_proponer('a', 'f1', $1::timestamptz, 'Hola Kline', 'x')`, [hf1]);
await srv(false);
const prio = async (lead, uid) => (await uno(`select prioridad from mia_propuestas where lead_id = $1 and para = $2 and regla = 'R4'`, [lead, uid]))?.prioridad;
ok('2c la de p1 nace prioritaria (dueño y admin)', await prio('p1', U) === true && await prio('p1', V) === true);
ok('2d la de f1, no (a Saray)', await prio('f1', E) === false);

console.log('— leer —');
await como(U);
let l = await f(`mia_propuestas_leer('a')`);
const r4u = l.filter((x) => x.regla === 'R4');
ok('3a trae prioridad, lugar y apertura', r4u.length === 1 && r4u[0].prioridad === true && r4u[0].lugar === 'Arequipa / Arequipa / Arequipa' && r4u[0].apertura === '', JSON.stringify(r4u));

console.log('— priorizar —');
await como(E);
const idF1 = (await f(`mia_propuestas_leer('a')`)).find((x) => x.lead_id === 'f1').id;
ok('4a Saray prioriza lo suyo', await f(`mia_propuesta_priorizar($1::uuid, true)`, [idF1]) === true);
l = await f(`mia_propuestas_leer('a')`);
ok('4b y sale prioritaria', l.find((x) => x.id === idF1).prioridad === true);
ok('4c se le quita', await f(`mia_propuesta_priorizar($1::uuid, false)`, [idF1]) === true && (await f(`mia_propuestas_leer('a')`)).find((x) => x.id === idF1).prioridad === false);
await como(U);
await espera('4d el dueño no toca la de otra persona', () => f(`mia_propuesta_priorizar($1::uuid, true)`, [idF1]), /sin_permiso/);

console.log('— agregar a la cola —');
ok('5a agrega', await f(`mia_seguimiento_agregar('a', 'n3', 'Hola Bea, ¿te ayudo con la info?')`) === 'agregado');
ok('5b otra vez: cambia el texto, no duplica', await f(`mia_seguimiento_agregar('a', 'n3', 'Hola Bea, ¿seguimos?', '', true)`) === 'actualizado');
l = (await f(`mia_propuestas_leer('a')`)).filter((x) => x.lead_id === 'n3' && x.tipo === 'mensaje');
ok('5c uno solo, con el texto nuevo y prioritario', l.length === 1 && l[0].texto === 'Hola Bea, ¿seguimos?' && l[0].prioridad === true && l[0].regla === 'R4', JSON.stringify(l));
ok('5d en Huaral nace prioritario solo', await f(`mia_seguimiento_agregar('a', 'l2', 'Hola')`) === 'agregado'
   && (await f(`mia_propuestas_leer('a')`)).find((x) => x.lead_id === 'l2').prioridad === true);
await yo();
await ex(`insert into crm_etapas values ('a', 'n2', 'no_interesa')`);
await como(U);
ok('5e descartado: no entra', await f(`mia_seguimiento_agregar('a', 'n2', 'Hola')`) === 'descartado');
ok('5f contacto que no existe', await f(`mia_seguimiento_agregar('a', 'nadie', 'Hola')`) === 'sin_contacto');
await espera('5g texto vacío', () => f(`mia_seguimiento_agregar('a', 'n3', '  ')`), /texto_vacio/);
await como(F);
await espera('5h un empleado, con un contacto que no es suyo', () => f(`mia_seguimiento_agregar('a', 'n3', 'Hola')`), /sin_permiso/);
await como(X);
await espera('5i otro negocio', () => f(`mia_seguimiento_agregar('a', 'n3', 'Hola')`), /sin_permiso/);
await como(E);
ok('5j Saray, con lo suyo', await f(`mia_seguimiento_agregar('a', 'n1', 'Hola Nancy')`) === 'agregado');

console.log('— deshacer —');
await yo();
await ex(leer('modules/datos/sql/0058_mia_prioridad_deshacer.sql'));
ok('6a sin columna ni funciones nuevas', (await uno(`select count(*)::int as n from information_schema.columns where table_name = 'mia_propuestas' and column_name = 'prioridad'`)).n === 0
   && (await uno(`select count(*)::int as n from pg_proc where proname in ('mia_lead_prioridad', 'mia_seguimiento_agregar', 'mia_propuesta_priorizar')`)).n === 0);
await como(U);
ok('6b leer sigue funcionando', Array.isArray(await f(`mia_propuestas_leer('a')`)));
await yo();
await srv(true);
ok('6c R4 sigue funcionando', Array.isArray(await f(`mia_srv_r4_candidatos(5)`)));
await srv(false);
await ex(leer('modules/datos/sql/0058_mia_prioridad.sql'));
ok('6d y se vuelve a aplicar', await f(`mia_lead_prioridad('a', 'p1')`) === true);

console.log(fallos ? `\n${fallos} MAL` : '\nTodo bien.');
process.exit(fallos ? 1 : 0);
