/**
 * Prueba de modules/datos/sql/0060_mia_equipo_por_defecto.sql (sobre la 0054–0058) contra PGlite.
 *
 *   mkdir <tmp> && cd <tmp> && npm i @electric-sql/pglite@0.2.17
 *   cp <repo>/modules/datos/sql/tests/pruebas_0060_pglite.mjs . && node pruebas_0060_pglite.mjs <repo>
 *
 * El montaje es el de la 0058 (prioridad). Equipo en 'a': U dueño, V admin, E empleada con daily,
 * F empleado sin daily; X dueño de 'b'.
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

await ex(leer('modules/datos/sql/0058_mia_prioridad.sql'));
await ex(`update mia_jornada set whatsapp = '51911111111' where auth_user_id = '${U}'`);
const jor = async (c, u) => uno(`select activa, creada_sola, whatsapp from mia_jornada where company_id = $1 and auth_user_id = $2`, [c, u]);

console.log('— todos con jornada —');
const hay = async (c, u) => !!(await uno(`select 1 as s from mia_jornada where company_id = $1 and auth_user_id = $2`, [c, u]));
ok('0a antes: F (empleado) y X (otro negocio) sin jornada', !(await hay('a', F)) && !(await hay('b', X)));
await ex(leer('modules/datos/sql/0060_mia_equipo_por_defecto.sql'));
await ex(leer('modules/datos/sql/0060_mia_equipo_por_defecto.sql')); // idempotente
ok('1a una por cada persona de cada equipo', (await uno(`select count(*)::int as n from mia_jornada`)).n === 5, (await uno(`select count(*)::int as n from mia_jornada`)).n);
let x = await jor('a', F);
ok('1b F la recibe encendida y marcada', x?.activa === true && x?.creada_sola === true);
ok('1c X también, en su negocio', (await jor('b', X))?.activa === true);
x = await jor('a', U);
ok('1d la de quien ya la tenía no se toca', x.whatsapp === '51911111111' && x.creada_sola === false);
const G = '66666666-6666-6666-6666-666666666666';
await ex(`insert into auth.users values ('${G}', 'g@x', '{}'); insert into memberships values ('${G}', 'a', 'member', null)`);
ok('1e quien entra después la recibe sola', (await jor('a', G))?.creada_sola === true);
await ex(`insert into memberships values ('no-es-uuid', 'a', 'member', null)`);
ok('1f un alta con un id raro no se cae', (await uno(`select count(*)::int as n from memberships where auth_user_id = 'no-es-uuid'`)).n === 1);

console.log('— el interruptor —');
await como(U);
ok('2a el dueño apaga a Saray', await f(`mia_jornada_poner_activa('a', $1::uuid, false)`, [E]) === false);
await yo();
ok('2b y queda apagada', (await jor('a', E)).activa === false);
await como(F);
await espera('2c un empleado no apaga a otro', () => f(`mia_jornada_poner_activa('a', $1::uuid, false)`, [V]), /sin_permiso/);
ok('2d pero sí a sí mismo', await f(`mia_jornada_poner_activa('a', $1::uuid, false)`, [F]) === false);
await yo();
ok('2e y al tocarla deja de estar marcada', (await jor('a', F)).creada_sola === false && (await jor('a', F)).activa === false);
await como(U);
await espera('2f no a alguien de otro negocio', () => f(`mia_jornada_poner_activa('a', $1::uuid, true)`, [X]), /no es de tu equipo/);
await como(X);
await espera('2g ni desde otro negocio', () => f(`mia_jornada_poner_activa('a', $1::uuid, true)`, [F]), /sin_permiso/);
await como(V);
ok('2h el admin enciende a F', await f(`mia_jornada_poner_activa('a', $1::uuid, true)`, [F]) === true);
await yo();
await ex(`update mia_jornada set pausadas = '{inicio}' where company_id = 'a' and auth_user_id = '${G}'`);
ok('2i el reloj (sin sesión) no le quita la marca', (await jor('a', G)).creada_sola === true);

console.log('— apagada = apagada —');
// Saray (E) está apagada: n1 y f1 son suyos.
ok('3a lo de Saray va al dueño', await f(`mia_le_toca('a', '${U}', 'n1')`) === true);
await como(U);
const eq = (await f(`mia_daily_abrir('a', 'inicio')`)).equipo;
ok('3b «Tu equipo» la muestra apagada y a F encendido', eq.find((p) => p.id === E)?.con_daily === false && eq.find((p) => p.id === F)?.con_daily === true, JSON.stringify(eq.map((p) => [p.nombre, p.con_daily])));
await yo();
await f(`mia_reglas_tic()`);
const props = async (uid, regla) => (await todas(`select lead_id from mia_propuestas where para = $1 and regla = $2 order by lead_id`, [uid, regla])).map((r) => r.lead_id);
ok('3c a Saray no le llega nada', (await uno(`select count(*)::int as n from mia_propuestas where para = '${E}'`)).n === 0);
ok('3d su «contestar a Nancy» lo recibe el dueño', (await props(U, 'R2')).includes('n1'), JSON.stringify(await props(U, 'R2')));
await srv(true);
let c = await f(`mia_srv_r4_candidatos(5)`);
ok('3e Kline (de Saray) sigue siendo candidato: va al dueño', c.some((y) => y.lead_id === 'f1'), JSON.stringify(c.map((y) => y.lead_id)));
const hf1 = c.find((y) => y.lead_id === 'f1').hasta;
await f(`mia_srv_r4_proponer('a', 'f1', $1::timestamptz, 'Hola Kline', 'x')`, [hf1]);
ok('3f su seguimiento, al dueño y al admin, no a Saray', JSON.stringify(await props(U, 'R4')) === '["f1"]' && JSON.stringify(await props(E, 'R4')) === '[]');
// Todo el negocio 'b' apagado: no se resume nada de él.
await ex(`update mia_jornada set activa = false where company_id = 'b'`);
await ex(`insert into leads (id, company_id, name, phone) values ('b1', 'b', 'Otro', '99'); insert into messages (lead_id, role, content) values ('b1', 'user', 'hola')`);
c = await f(`mia_srv_quedo_por_hacer(40)`);
ok('3g un negocio con todos apagados no se resume', !c.some((y) => y.company_id === 'b'));
await ex(`update mia_jornada set activa = true where company_id = 'b'`);
c = await f(`mia_srv_quedo_por_hacer(40)`);
ok('3h encendido, sí', c.some((y) => y.lead_id === 'b1'));
await srv(false);

console.log('— deshacer —');
await ex(leer('modules/datos/sql/0060_mia_equipo_por_defecto_deshacer.sql'));
ok('4a borra solo las que nadie tocó (X y G), deja la de F', !(await hay('b', X)) && !(await hay('a', G)) && await hay('a', F));
ok('4b sin columna ni interruptor', (await uno(`select count(*)::int as n from information_schema.columns where table_name = 'mia_jornada' and column_name = 'creada_sola'`)).n === 0
   && (await uno(`select count(*)::int as n from pg_proc where proname in ('mia_jornada_poner_activa', 'mia_jornada_por_defecto', 'mia_tg_membresia_jornada', 'mia_jornada_tg_humana')`)).n === 0);
const H = '77777777-7777-7777-7777-777777777777';
await ex(`insert into memberships values ('${H}', 'a', 'member', null)`);
ok('4c sin disparador: el alta nueva ya no recibe jornada', !(await hay('a', H)));
await srv(true);
ok('4d R4 sigue funcionando', Array.isArray(await f(`mia_srv_r4_candidatos(5)`)));
await srv(false);
await ex(leer('modules/datos/sql/0060_mia_equipo_por_defecto.sql'));
ok('4e y se vuelve a aplicar', (await jor('a', H))?.creada_sola === true);

console.log(fallos ? `\n${fallos} MAL` : '\nTodo bien.');
process.exit(fallos ? 1 : 0);
