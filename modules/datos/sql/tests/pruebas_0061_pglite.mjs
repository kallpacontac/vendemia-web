/**
 * Prueba de modules/datos/sql/0061_mia_candado_y_whatsapp.sql (sobre la 0054–0060) contra PGlite.
 *
 *   mkdir <tmp> && cd <tmp> && npm i @electric-sql/pglite@0.2.17
 *   cp <repo>/modules/datos/sql/tests/pruebas_0061_pglite.mjs . && node pruebas_0061_pglite.mjs <repo>
 *
 * El montaje es el de la 0060. Equipo en «a»: U dueño, V admin, E empleada (con WhatsApp),
 * F empleado; X dueño de «b».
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

console.log('— todos con jornada —');
const hay = async (c, u) => !!(await uno(`select 1 as s from mia_jornada where company_id = $1 and auth_user_id = $2`, [c, u]));
ok('0a antes: F (empleado) y X (otro negocio) sin jornada', !(await hay('a', F)) && !(await hay('b', X)));
await ex(leer('modules/datos/sql/0060_mia_equipo_por_defecto.sql'));
await ex(leer('modules/datos/sql/0060_mia_equipo_por_defecto.sql')); // idempotente
await ex(`alter table wa_avisos add column id bigserial, add column creado timestamptz default now(), add column estado text default 'pendiente'`);
const jor = async (c, u) => uno(`select activa, bloqueada, whatsapp, hora_inicio::text as hi from mia_jornada where company_id = $1 and auth_user_id = $2`, [c, u]);
const wa = async (patron) => todas(`select clave, rol, destino, texto from wa_avisos where clave like $1 order by id`, [patron]);
const diaria = (uid) => ex(`select mia_daily_enviar(j, 'inicio', current_date, 1, now() + interval '2 hours', now(), true, true)
                            from mia_jornada j where company_id = 'a' and auth_user_id = '${uid}'`);

await ex(leer('modules/datos/sql/0061_mia_candado_y_whatsapp.sql'));
await ex(leer('modules/datos/sql/0061_mia_candado_y_whatsapp.sql')); // idempotente

console.log('— el candado —');
await como(U);
await f(`mia_jornada_poner_activa('a', $1::uuid, false)`, [E]);
await yo();
let x = await jor('a', E);
ok('1a el dueño apaga a Saray: apagada y con candado', x.activa === false && x.bloqueada === true);
await como(E);
await espera('1b Saray no se la vuelve a encender', () => f(`mia_jornada_poner_activa('a', $1::uuid, true)`, [E]), /bloqueada/);
await ex(`insert into mia_jornada (company_id, auth_user_id, activa, bloqueada, hora_inicio) values ('a', '${E}', true, false, '08:00')
          on conflict (company_id, auth_user_id) do update set activa = excluded.activa, bloqueada = excluded.bloqueada, hora_inicio = excluded.hora_inicio`);
await yo();
x = await jor('a', E);
ok('1c guardando sus ajustes tampoco, pero la hora sí se guarda', x.activa === false && x.bloqueada === true && x.hi.startsWith('08:00'), JSON.stringify(x));
await como(E);
await espera('1d ni borrando su fila', () => ex(`delete from mia_jornada where company_id = 'a' and auth_user_id = '${E}'`), /bloqueada/);
ok('1e y la abre: la daily sabe que está bloqueada', (await f(`mia_daily_abrir('a', 'inicio')`)).jornada?.bloqueada === true);
await como(F);
ok('1f quien se apaga solo', await f(`mia_jornada_poner_activa('a', $1::uuid, false)`, [F]) === false);
await yo();
ok('1g no queda bloqueado', (await jor('a', F)).bloqueada === false);
await como(F);
ok('1h y se vuelve a encender', await f(`mia_jornada_poner_activa('a', $1::uuid, true)`, [F]) === true);
await como(V);
await f(`mia_jornada_poner_activa('a', $1::uuid, true)`, [E]);
await yo();
x = await jor('a', E);
ok('1i el admin la enciende y le quita el candado', x.activa === true && x.bloqueada === false);
await como(U);
await f(`mia_jornada_poner_activa('a', $1::uuid, false)`, [U]);
await yo();
ok('1j el dueño que se apaga a sí mismo no se bloquea', (await jor('a', U)).bloqueada === false);
await como(U);
await f(`mia_jornada_poner_activa('a', $1::uuid, true)`, [U]);
await yo();
await ex(`update mia_jornada set activa = false, bloqueada = true where company_id = 'a' and auth_user_id = '${F}'`);
ok('1k desde la base (sin sesión) se pone el candado', (await jor('a', F)).bloqueada === true);
await como(F);
await espera('1l y vale igual', () => f(`mia_jornada_poner_activa('a', $1::uuid, true)`, [F]), /bloqueada/);
await yo();

console.log('— WhatsApp por negocio —');
ok('2a se encienden vendemia y fundexa si existen (aquí no)', (await uno(`select count(*)::int as n from mia_whatsapp`)).n === 0);
await diaria(U);
ok('2b negocio apagado: la daily no sale por WhatsApp', (await wa('daily:%')).length === 0);
ok('2c el push sí', (await uno(`select count(*)::int as n from panel_push_events where ref like 'daily:${U}%'`)).n === 1);
await como(V);
await f(`mia_tarea_asignar('a', $1::uuid, 'Llamar a Nancy', null, null)`, [E]);
await yo();
ok('2d ni los avisos de Mia', (await wa('mia:%')).length === 0);
await como(U);
ok('2e el panel ve que está apagado', await f(`mia_whatsapp_activo('a')`) === false);
await yo();

await ex(`insert into mia_whatsapp (company_id) values ('a')`);
await como(U);
ok('2f encendido, el panel lo ve', await f(`mia_whatsapp_activo('a')`) === true);
await como(X);
ok('2g alguien de otro negocio, no', await f(`mia_whatsapp_activo('a')`) === false);
await yo();
await ex(`delete from panel_push_events where ref like 'daily:%'`);
await diaria(U);
let w = await wa('daily:%');
ok('2h la daily del dueño sale por WhatsApp, a su número', w.length === 1 && w[0].destino === '51911111111' && w[0].rol === 'dueno', JSON.stringify(w));
await como(V);
await f(`mia_tarea_asignar('a', $1::uuid, 'Llamar a Rosa', null, null)`, [E]);
await yo();
w = await wa('mia:%');
ok('2i la tarea que le dejan a Saray le llega por WhatsApp', w.length === 1 && w[0].destino === '51987654321' && w[0].rol === 'barbero' && /Llamar a Rosa/.test(w[0].texto), JSON.stringify(w));
ok('2j con enlace a su día y firmado', /https:\/\/vendemias\.com\/panel\/dia\n— Mia$/.test(w[0].texto), JSON.stringify(w[0].texto));
await como(U);
await f(`mia_tarea_asignar('a', $1::uuid, 'Revisar caja', null, null)`, [V]);
await yo();
ok('2k a quien no tiene número, nada', (await wa('mia:%')).length === 1);
await ex(`insert into panel_push_events (company_id, tipo, ref, datos, not_before, estado)
          select 'a', 'dia', 'x' || g, jsonb_build_object('para', '${E}', 'clase', 'mia', 'titulo', 'T' || g, 'cuerpo', 'c'), now(), 'pendiente'
            from generate_series(1, 12) g`);
ok('2l tope: 8 al día por persona', (await wa('mia:%')).length === 8, (await wa('mia:%')).length);
await ex(`insert into panel_push_events (company_id, tipo, ref, datos, not_before, estado)
          values ('a', 'dia', 'd1', jsonb_build_object('para', '${E}', 'clase', 'daily', 'titulo', 'x'), now(), 'pendiente'),
                 ('a', 'reserva', 'r1', jsonb_build_object('para', '${E}', 'clase', 'mia', 'titulo', 'x'), now(), 'pendiente')`);
ok('2m solo los de Mia (ni daily ni reservas)', (await wa('mia:%')).length === 8);
await como(U);
await f(`mia_jornada_poner_activa('a', $1::uuid, false)`, [U]);
await yo();
await ex(`delete from wa_avisos; insert into panel_push_events (company_id, tipo, ref, datos, not_before, estado)
          values ('a', 'dia', 'apagado', jsonb_build_object('para', '${U}', 'clase', 'mia', 'titulo', 'x'), now(), 'pendiente')`);
ok('2n con la daily apagada, tampoco por WhatsApp', (await wa('mia:%')).length === 0);
await ex(`insert into wa_avisos (company_id, clave, tipo, rol, destino, texto) values ('b', 'ev:1', 'reserva', 'dueno', '51900000000', 'x'),
                                                                                       ('b', 'daily:z', 'recordatorio', 'dueno', '51900000000', 'x')`);
ok('2o lo demás del bot entra en la cola igual; la daily de un negocio apagado, no', JSON.stringify((await todas(`select clave from wa_avisos order by id`)).map((r) => r.clave)) === '["ev:1"]');
await ex(`update mia_whatsapp set activo = false where company_id = 'a'; delete from wa_avisos`);
await ex(`insert into panel_push_events (company_id, tipo, ref, datos, not_before, estado)
          values ('a', 'dia', 'apagado2', jsonb_build_object('para', '${E}', 'clase', 'mia', 'titulo', 'x'), now(), 'pendiente')`);
ok('2p activo = false lo apaga', (await wa('mia:%')).length === 0);

console.log('— deshacer —');
await ex(leer('modules/datos/sql/0061_mia_candado_y_whatsapp_deshacer.sql'));
ok('3a sin columna, sin tabla y sin disparadores',
   (await uno(`select count(*)::int as n from information_schema.columns where table_name = 'mia_jornada' and column_name = 'bloqueada'`)).n === 0
   && (await uno(`select to_regclass('public.mia_whatsapp') is null as s`)).s
   && (await uno(`select count(*)::int as n from pg_trigger where tgname in ('tg_mia_jornada_candado', 'tg_mia_wa_solo_encendidos', 'tg_mia_push_a_whatsapp')`)).n === 0);
await como(F);
ok('3b vuelve el interruptor de la 0060 (sin candado)', await f(`mia_jornada_poner_activa('a', $1::uuid, true)`, [F]) === true);
await yo();
await ex(leer('modules/datos/sql/0061_mia_candado_y_whatsapp.sql'));
ok('3c y se vuelve a aplicar', (await jor('a', F)).bloqueada === false);

console.log(fallos ? `\n${fallos} MAL` : '\nTodo bien.');
process.exit(fallos ? 1 : 0);
