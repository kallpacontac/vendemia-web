/**
 * Prueba de modules/fideliza/sql/0034_avisos_por_grupo.sql contra PGlite, con las tablas de
 * Fideliza y de la agenda reducidas a lo que usan estas funciones.
 *
 *   mkdir <tmp> && cd <tmp> && npm i @electric-sql/pglite@0.2.17
 *   cp <repo>/modules/fideliza/sql/tests/pruebas_0034_pglite.mjs . && node pruebas_0034_pglite.mjs <repo>
 */
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';

async function main() {
  const repo = process.argv[2];
  const sql = readFileSync(`${repo}/modules/fideliza/sql/0034_avisos_por_grupo.sql`, 'utf8');
  const deshacer = readFileSync(`${repo}/modules/fideliza/sql/0034_avisos_por_grupo_deshacer.sql`, 'utf8');
  const db = new PGlite();
  const ex = (s) => db.exec(s);
  let fallos = 0;
  const ok = (n, c, extra = '') => { if (!c) fallos++; console.log(c ? 'ok  ' : 'MAL ', n, c ? '' : extra); };
  const espera = async (n, f, patron) => {
    try { await f(); console.log('MAL  (no lanzó)', n); fallos++; }
    catch (e) { const b = patron.test(e.message); if (!b) fallos++; console.log(b ? 'ok  ' : 'MAL ', n, '→', e.message); }
  };
  const uno = async (s, p) => (await db.query(s, p)).rows[0];
  const quienes = async (aud, valor, extra = '') =>
    (await db.query(`select x.id::text from public.loyalty_aviso_miembros('demo', $1, $2, $3) x(id) order by 1`, [aud, valor, extra])).rows.map((r) => r.id);

  const M = (n) => `00000000-0000-0000-0000-00000000000${n}`;
  const mes = new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Lima' }).slice(5, 7);
  const otroMes = mes === '01' ? '02' : '01';

  await ex(`
  create role anon; create role authenticated;
  create schema auth;
  create function auth.uid() returns uuid language sql stable as $$ select null::uuid $$;
  create function public.loyalty_require(p text, perm text) returns void language plpgsql as $$
    begin if coalesce(current_setting('t.no', true), '') = '1' then raise exception 'forbidden'; end if; end $$;
  create function public.loyalty_err(c text, d text default null) returns void language plpgsql as $$ begin raise exception '%', c; end $$;
  create function public.loyalty_next_send_slot() returns timestamptz language sql as $$ select now() $$;
  create function public.loyalty_campaign_config(t text, c jsonb) returns jsonb language sql as $$ select c $$;
  create function public.loyalty_audit(a text, b text, c text, d text, e jsonb) returns void language sql as $$ select $$;
  create function public.loyalty_faltan_texto(n integer, r text) returns text language sql as $$ select n || ' sellos' $$;
  create function public.v2_telefono(p text) returns text language sql immutable as $$
    select case when d ~ '^9\\d{8}$' then '51' || d else d end from (select regexp_replace(coalesce(p, ''), '\\D', '', 'g') as d) x $$;

  create table companies (id text primary key, name text);
  create table leads (id text primary key, company_id text, phone text, name text);
  create table catalog (id text, company_id text, name text, tipo text);
  create table employees (id text, company_id text, name text, is_active integer);
  create table appointments (id text primary key, company_id text, lead_id text, service text, slot_start text, status text,
                             employee_id text, sede text not null default '');
  create table appointment_services (id text, appointment_id text, company_id text, catalog_item_id text, name text);
  create table recordatorios_ajustes (company_id text primary key, modo text);

  create table loyalty_programs (id uuid primary key, company_id text, current_version_id uuid, status text, parent_program_id uuid);
  create table loyalty_program_versions (id uuid primary key, reward_threshold integer, rule_type text);
  create table loyalty_members (id uuid primary key, company_id text, status text default 'active', parent_member_id uuid,
                                program_id uuid, balance integer default 0, rewards_available integer default 0,
                                last_op_at timestamptz, created_at timestamptz default now(), ops_count integer default 0);
  create table loyalty_contacts (company_id text, member_id uuid, kind text, value text);
  create table loyalty_locations (id uuid primary key, company_id text, name text, is_active boolean default true);
  create table loyalty_transactions (id uuid primary key default gen_random_uuid(), company_id text, member_id uuid,
                                     location_id uuid, kind text, idempotency_key text);
  create table loyalty_birthdays (member_id uuid primary key, company_id text, mes_dia text);
  create table loyalty_push_ok (member_id uuid primary key);
  create function public.loyalty_aviso_alcanzable(p uuid) returns boolean language sql stable as $$
    select exists (select 1 from loyalty_push_ok where member_id = p) $$;
  create table loyalty_campaigns (id uuid primary key default gen_random_uuid(), company_id text, template text, status text,
                                  title text, body text, config jsonb, updated_at timestamptz, unique (company_id, template));
  create table loyalty_outbox (id bigserial primary key, company_id text, kind text, payload jsonb, dedupe_key text,
                               next_attempt_at timestamptz, status text default 'pending', created_at timestamptz default now());
  create unique index on loyalty_outbox (dedupe_key) where status in ('pending', 'retry');
  create table loyalty_campaign_events (company_id text, campaign_id uuid, member_id uuid, stage text);
  create table loyalty_avisos_guardados (
    id uuid primary key default gen_random_uuid(), company_id text not null,
    nombre text not null, audiencia text not null check (audiencia in ('todos', 'inactivos', 'cerca')),
    valor integer not null default 1, titulo text not null, texto text not null, creado_por uuid,
    creado_at timestamptz default now(), actualizado_at timestamptz default now());

  insert into companies values ('demo', 'Saray'), ('otro', 'Otro');
  insert into catalog values ('ext', 'demo', 'Extensiones', 'servicio'), ('col', 'demo', 'Color', 'servicio'),
                             ('cera', 'demo', 'Cera', 'producto'), ('nada', 'demo', 'Nadie lo pidió', 'servicio');
  insert into employees values ('e1', 'demo', 'Rosa', 1), ('e2', 'demo', 'Luis', 1), ('e3', 'demo', 'Baja', 0);
  insert into leads values ('l1', 'demo', '987654321', 'Ana'), ('l2', 'demo', '51 912 345 678', 'Beto'),
                           ('l3', 'demo', '999000111', 'Caro'), ('lx', 'otro', '987654321', 'Ana en otro');
  insert into appointments values
    ('a1', 'demo', 'l1', 'Extensiones', '2026-11-01 10:00', 'completed', 'e1', 'Miraflores'),
    ('a2', 'demo', 'l2', 'Color',       '2026-11-02 10:00', 'completed', 'e2', 'Surco'),
    ('a3', 'demo', 'l3', 'Extensiones', '2099-01-01 10:00', 'confirmed', 'e1', 'Miraflores'),   -- futura: no es visita
    ('a4', 'demo', 'l3', 'Color',       '2026-11-03 10:00', 'cancelled', 'e2', 'Surco'),        -- cancelada
    ('a5', 'demo', 'l3', 'Corte',       '2026-11-04 10:00', 'completed', 'e2', ''),             -- sin cuenta de celular: por el sello
    ('ax', 'otro', 'lx', 'Extensiones', '2026-11-01 10:00', 'completed', 'e1', 'Miraflores');
  insert into appointment_services values ('s1', 'a1', 'demo', 'ext', 'Extensiones');           -- a2 sin línea: se casa por nombre

  insert into loyalty_programs values ('${M(9)}', 'demo', '${M(8)}', 'active', null);
  insert into loyalty_program_versions values ('${M(8)}', 10, 'stamps');
  insert into loyalty_members (id, company_id, program_id, balance, last_op_at, ops_count) values
    ('${M(1)}', 'demo', '${M(9)}', 9, now() - interval '50 days', 6),    -- Ana: extensiones, Miraflores, Rosa
    ('${M(2)}', 'demo', '${M(9)}', 2, now() - interval '3 days', 2),     -- Beto: color, Surco, Luis
    ('${M(3)}', 'demo', '${M(9)}', 0, now() - interval '3 days', 12),    -- Caro: corte por el sello; frecuente
    ('${M(4)}', 'demo', '${M(9)}', 0, null, 0);                          -- Dani: nada
  insert into loyalty_members (id, company_id, program_id, parent_member_id) values ('${M(5)}', 'demo', '${M(9)}', '${M(3)}');  -- línea de Caro
  insert into loyalty_contacts values ('demo', '${M(1)}', 'phone', '+51 987 654 321'), ('demo', '${M(2)}', 'phone', '912345678'),
                                      ('demo', '${M(4)}', 'phone', '900000000');
  insert into loyalty_locations values ('${M(7)}', 'demo', 'San Isidro');
  insert into loyalty_transactions (company_id, member_id, location_id, kind, idempotency_key) values
    ('demo', '${M(5)}', null, 'visit', 'cita-a5'),                 -- la línea de Caro: cuenta para Caro
    ('demo', '${M(4)}', '${M(7)}', 'purchase', 'caja-0000001');   -- Dani compró en San Isidro
  insert into loyalty_birthdays values ('${M(2)}', 'demo', '${mes}-15'), ('${M(3)}', 'demo', '${otroMes}-15');
  insert into loyalty_push_ok values ('${M(1)}'), ('${M(2)}');
  `);

  await ex(sql);
  await ex(sql); // idempotente

  ok('1 servicio por línea de la cita (Extensiones → Ana)', JSON.stringify(await quienes('servicio', 1, 'ext')) === JSON.stringify([M(1)]));
  ok('1b servicio por nombre, sin línea (Color → Beto)', JSON.stringify(await quienes('servicio', 1, 'col')) === JSON.stringify([M(2)]));
  ok('1c la cita futura o cancelada no cuenta', !(await quienes('servicio', 1, 'col')).includes(M(3)));
  ok('2 sede de la cita (Miraflores → Ana, no la de otro negocio)', JSON.stringify(await quienes('sede', 1, 'miraflores')) === JSON.stringify([M(1)]));
  ok('2b sede de la sucursal de Fideliza (San Isidro → Dani)', JSON.stringify(await quienes('sede', 1, 'San Isidro')) === JSON.stringify([M(4)]));
  ok('3 barbero (Luis → Beto y Caro, Caro por el sello de su línea)', JSON.stringify(await quienes('barbero', 1, 'e2')) === JSON.stringify([M(2), M(3)]));
  ok('4 cumple este mes (Beto)', JSON.stringify(await quienes('cumple', 1)) === JSON.stringify([M(2)]));
  ok('5 frecuentes 5+ (Ana y Caro)', JSON.stringify(await quienes('frecuentes', 5)) === JSON.stringify([M(1), M(3)]));
  ok('6 elegidos a mano (Beto y Dani; la línea no)', JSON.stringify(await quienes('elegidos', 1, `${M(2)},${M(4)},${M(5)}`)) === JSON.stringify([M(2), M(4)]));
  ok('7 los de antes siguen igual (inactivos 30 → Ana; Dani se apuntó hoy)', JSON.stringify(await quienes('inactivos', 30)) === JSON.stringify([M(1)]));

  await espera('8 grupo sin elegir', () => uno(`select public.loyalty_aviso_audiencia('demo', 'servicio', 1, '')`), /invalid_audience/);
  await espera('8b elegidos con basura', () => uno(`select public.loyalty_aviso_audiencia('demo', 'elegidos', 1, 'x; drop table')`), /invalid_audience/);
  const muchos = Array.from({ length: 201 }, () => M(1)).join(',');
  await espera('8c más de 200 elegidos', () => uno(`select public.loyalty_aviso_audiencia('demo', 'elegidos', 1, $1)`, [muchos]), /invalid_audience/);
  await espera('8d frecuentes con 1', () => uno(`select public.loyalty_aviso_audiencia('demo', 'frecuentes', 1, '')`), /invalid_audience/);

  const au = (await uno(`select public.loyalty_aviso_audiencia('demo', 'barbero', 1, 'e2') as r`)).r;
  ok('9 audiencia: cumplen 2, les llega a 1', au.matching === 2 && au.reachable === 1, JSON.stringify(au));
  const au2 = (await uno(`select public.loyalty_aviso_audiencia(p_company => 'demo', p_audience => 'todos', p_valor => 1) as r`)).r;
  ok('9b la llamada de antes (sin p_extra) sigue valiendo', au2.matching === 4 && au2.reachable === 2, JSON.stringify(au2));

  const env = (await uno(`select public.loyalty_aviso_enviar('demo', 'servicio', 1, 'Hola', 'Te esperamos', 'ext') as r`)).r;
  ok('10 enviar a un grupo: sale a Ana', env.queued === 1, JSON.stringify(env));
  const fila = await uno(`select payload from loyalty_outbox`);
  ok('10b la cola lleva el texto y la tarjeta', fila.payload.member_id === M(1) && fila.payload.title === 'Hola', JSON.stringify(fila));
  const env2 = (await uno(`select public.loyalty_aviso_enviar('demo', 'servicio', 1, 'Hola', 'Te esperamos', 'ext') as r`)).r;
  ok('10c repetido al instante no sale dos veces', env2.queued === 0, JSON.stringify(env2));
  const env3 = (await uno(`select public.loyalty_aviso_enviar('demo', 'servicio', 1, 'Hola', 'Te esperamos', 'col') as r`)).r;
  ok('10d el mismo texto a otro grupo sí sale', env3.queued === 1, JSON.stringify(env3));
  await ex(`select set_config('t.no', '1', false)`);
  await espera('10e sin permiso, no', () => uno(`select public.loyalty_aviso_enviar('demo', 'todos', 1, 'a', 'b', '')`), /forbidden/);
  await ex(`select set_config('t.no', '', false)`);

  const op = (await uno(`select public.loyalty_aviso_opciones('demo') as r`)).r;
  ok('11 opciones: servicios con visitas (sin productos ni los que nadie pidió)',
     JSON.stringify(op.servicios.map((s) => s.id)) === JSON.stringify(['col', 'ext']), JSON.stringify(op.servicios));
  ok('11b opciones: sedes de citas y de Fideliza', JSON.stringify(op.sedes) === JSON.stringify(['Miraflores', 'San Isidro', 'Surco']), JSON.stringify(op.sedes));
  ok('11c opciones: trabajadores activos con citas', JSON.stringify(op.barberos.map((b) => b.nombre)) === JSON.stringify(['Luis', 'Rosa']), JSON.stringify(op.barberos));

  const g = (await uno(`select public.loyalty_aviso_guardado_guardar('demo', '{"audiencia":"sede","valor":1,"extra":"Surco","titulo":"Hola","texto":"Surco te espera"}') as r`)).r;
  ok('12 un aviso guardado recuerda su grupo', g.audiencia === 'sede' && g.extra === 'Surco', JSON.stringify(g));
  await espera('12b y valida igual que al enviar', () => uno(`select public.loyalty_aviso_guardado_guardar('demo', '{"audiencia":"sede","valor":1,"extra":"","titulo":"a","texto":"b"}')`), /invalid_audience/);

  // «¿Te toca volver?»: Ana (50 días) y Dani (sin compras) no; con ciclo 3 días, Beto y Caro.
  const volver = async () => (await db.query(`select x.id::text from public.loyalty_campaign_members('demo', 'return_reminder', '{"cycle_days":2}') x(id) order by 1`)).rows.map((r) => r.id);
  await ex(`insert into loyalty_members (id, company_id, program_id, last_op_at) values ('${M(6)}', 'demo', '${M(9)}', now() - interval '3 days')`);
  ok('13 sin recordatorios por WhatsApp: «¿Te toca volver?» como siempre', JSON.stringify(await volver()) === JSON.stringify([M(2), M(3), M(6)]));
  await ex(`insert into recordatorios_ajustes values ('demo', 'apagado')`);
  ok('13b con los recordatorios apagados, igual', (await volver()).length === 3);
  await ex(`update recordatorios_ajustes set modo = 'automatico'`);
  ok('13c prendidos: solo a quien no viene por la agenda', JSON.stringify(await volver()) === JSON.stringify([M(6)]));
  await ex(`drop table recordatorios_ajustes`);
  ok('13d sin la tabla de recordatorios (sin datos 0046), como siempre', (await volver()).length === 3);

  await ex(deshacer);
  const viejo = (await uno(`select public.loyalty_aviso_audiencia('demo', 'todos', 1) as r`)).r;
  ok('14 deshacer: vuelven las de antes', viejo.matching === 5 && (await uno(`select count(*)::int n from loyalty_avisos_guardados`)).n === 0, JSON.stringify(viejo));
  await ex(sql);
  ok('14b y se puede volver a aplicar', (await uno(`select count(*)::int n from pg_proc where proname = 'loyalty_aviso_opciones'`)).n === 1);

  console.log(fallos ? `\n${fallos} FALLO(S)` : '\nTodo bien');
  process.exit(fallos ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
