/**
 * Prueba de modules/datos/sql/0046_recordatorios.sql, 0047_recordatorios_hora.sql, 0048_recordatorios_al_abrir.sql
 * 0049_recordatorios_por_tarjeta_y_correo.sql y 0050_recordatorios_sucesivos.sql contra PGlite.
 * rol_en y auth.uid() simulados con ajustes de la sesión; el día y la hora de Lima, fijos.
 *
 *   mkdir <tmp> && cd <tmp> && npm i @electric-sql/pglite@0.2.17
 *   cp <repo>/modules/datos/sql/tests/pruebas_0046_pglite.mjs . && node pruebas_0046_pglite.mjs <repo>
 */
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';

const DUENO = '11111111-1111-1111-1111-111111111111';
const EMPLEADO = '22222222-2222-2222-2222-222222222222';

async function main() {
  const repo = process.argv[2];
  const sql = readFileSync(`${repo}/modules/datos/sql/0046_recordatorios.sql`, 'utf8');
  const deshacer = readFileSync(`${repo}/modules/datos/sql/0046_recordatorios_deshacer.sql`, 'utf8');
  const sql47 = readFileSync(`${repo}/modules/datos/sql/0047_recordatorios_hora.sql`, 'utf8');
  const deshacer47 = readFileSync(`${repo}/modules/datos/sql/0047_recordatorios_hora_deshacer.sql`, 'utf8');
  const sql48 = readFileSync(`${repo}/modules/datos/sql/0048_recordatorios_al_abrir.sql`, 'utf8');
  const deshacer48 = readFileSync(`${repo}/modules/datos/sql/0048_recordatorios_al_abrir_deshacer.sql`, 'utf8');
  const db = new PGlite();
  const ex = (s) => db.exec(s);
  let fallos = 0;
  const ok = (n, c, extra = '') => { if (!c) fallos++; console.log(c ? 'ok  ' : 'MAL ', n, c ? '' : extra); };
  const espera = async (n, f, patron) => {
    try { await f(); console.log('MAL  (no lanzó)', n); fallos++; }
    catch (e) { const b = patron.test(e.message); if (!b) fallos++; console.log(b ? 'ok  ' : 'MAL ', n, '→', e.message); }
  };
  const uno = async (s, p) => (await db.query(s, p)).rows[0];
  const como = (rol, uid = DUENO) => ex(`select set_config('t.rol', '${rol}', false), set_config('t.uid', '${uid}', false)`);
  const reloj = (dia, hora = 9) => ex(`
    create or replace function public.recordatorio_hoy() returns date language sql stable as $$ select '${dia}'::date $$;
    create or replace function public.recordatorio_hora() returns integer language sql stable as $$ select ${hora} $$;`);
  const hoy = async () => (await uno(`select public.recordatorios_de_hoy('demo') as r`)).r;

  await ex(`
  create role anon; create role authenticated;
  create schema auth;
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('t.uid', true), '')::uuid $$;
  create function public.rol_en(p text) returns text language sql stable as $$ select nullif(current_setting('t.rol', true), '') $$;
  create function public.loyalty_srv_check() returns void language plpgsql as $$
    begin if coalesce(current_setting('t.srv', true), '') <> '1' then raise exception 'forbidden'; end if; end $$;
  create table companies (id text primary key, name text);
  create table memberships (company_id text, auth_user_id text, role text);
  create table leads (id text primary key, company_id text, phone text, name text);
  create table catalog (id text, company_id text, name text);
  create table appointments (id text primary key, company_id text, lead_id text, service text, slot_start text, status text);
  create table appointment_services (id text, appointment_id text, company_id text, catalog_item_id text, name text);
  create table commands (id uuid primary key default gen_random_uuid(), company_id text, type text, payload jsonb,
                         created_by uuid, status text default 'pending');
  insert into companies values ('demo', 'Saray Hair'), ('otro', 'Otro');
  insert into memberships values ('demo', '${DUENO}', 'owner'), ('demo', '${EMPLEADO}', 'member');
  insert into catalog values ('ext', 'demo', 'Extensiones'), ('col', 'demo', 'Color'), ('cor', 'demo', 'Corte'), ('x', 'otro', 'X');
  insert into leads values
    ('ana', 'demo', '51999000001', 'Ana Ruiz'),
    ('beto', 'demo', '51999000002', 'Beto'),
    ('caro', 'demo', '51999000003', 'Caro'),
    ('dani', 'demo', '', 'Dani sin cel'),
    ('eva', 'demo', '51999000005', 'Eva'),
    ('fio', 'demo', '51999000006', 'Fio');
  -- Hoy será 2026-12-15. Plazo general 45 días; Extensiones 42 (6 semanas); Corte no se recuerda.
  insert into appointments values
    ('a1', 'demo', 'ana',  'Extensiones', '2026-11-01 10:00', 'completed'),   -- 42 d → vence 12-13: sale
    ('a0', 'demo', 'ana',  'Extensiones', '2026-09-01 10:00', 'completed'),   -- visita anterior: no cuenta
    ('b1', 'demo', 'beto', 'Color',       '2026-10-31 11:00', 'confirmed'),   -- 45 d → vence 12-15: sale (confirmed pasada)
    ('c1', 'demo', 'caro', 'Extensiones', '2026-11-01 12:00', 'completed'),
    ('c2', 'demo', 'caro', 'Corte',       '2026-12-20 12:00', 'confirmed'),   -- tiene otra cita después: no sale
    ('d1', 'demo', 'dani', 'Extensiones', '2026-11-01 12:00', 'completed'),   -- sin celular: no sale
    ('e1', 'demo', 'eva',  'Corte',       '2026-10-01 12:00', 'completed'),   -- Corte apagado: no sale
    ('e2', 'demo', 'eva',  'Extensiones', '2026-08-01 12:00', 'completed'),   -- venció hace > 30 días: no sale
    ('f1', 'demo', 'fio',  'Color',       '2026-11-20 12:00', 'completed'),   -- aún no vence (01-04)
    ('g1', 'demo', 'fio',  'Extensiones', '2026-11-02 12:00', 'no_show');      -- no vino: no es visita
  -- Las líneas de servicio (como las crea la agenda); b1 no tiene: se casa por nombre.
  insert into appointment_services values
    ('s1', 'a1', 'demo', 'ext', 'Extensiones'), ('s0', 'a0', 'demo', 'ext', 'Extensiones'),
    ('s3', 'c1', 'demo', 'ext', 'Extensiones'), ('s4', 'c2', 'demo', 'cor', 'Corte'),
    ('s5', 'd1', 'demo', 'ext', 'Extensiones'), ('s6', 'e1', 'demo', 'cor', 'Corte'),
    ('s7', 'e2', 'demo', 'ext', 'Extensiones'), ('s8', 'f1', 'demo', 'col', 'Color');
  `);
  await ex(sql);
  await ex(sql); // idempotente
  await ex(sql47);
  await ex(sql47); // idempotente (sin pg_cron: solo avisa)
  await reloj('2026-12-15');

  // ── Permisos y validación ──
  como('empleado', EMPLEADO);
  await espera('1  un empleado no cambia los ajustes', () => uno(`select public.recordatorios_ajustes_guardar('demo', 'toque', 45, '', 30)`), /Solo el dueño/);
  await espera('1b un empleado no ve la lista', () => hoy(), /Solo el dueño/);
  const lee = (await uno(`select public.recordatorios_ajustes_leer('demo') as r`)).r;
  ok('1c un empleado lee los ajustes, sin poder', lee.modo === 'apagado' && lee.puede === false && lee.pendientes === 0, JSON.stringify(lee));
  como('');
  await espera('1d alguien de fuera no lee', () => uno(`select public.recordatorios_ajustes_leer('demo')`), /No tienes acceso/);
  como('dueno');
  await espera('1e modo raro', () => uno(`select public.recordatorios_ajustes_guardar('demo', 'siempre', 45, '', 30)`), /Modo no válido/);
  await espera('1f plazo 0', () => uno(`select public.recordatorios_ajustes_guardar('demo', 'toque', 0, '', 30)`), /1 a 730/);
  await espera('1g tope 0', () => uno(`select public.recordatorios_ajustes_guardar('demo', 'toque', 45, '', 0)`), /1 a 500/);
  await espera('1h servicio de otro negocio', () => uno(`select public.recordatorio_servicio_guardar('demo', 'x', 30, false)`), /no existe/);

  // ── Apagado: nada ──
  ok('2  apagado: la lista está vacía', (await hoy()).length === 0);

  // ── Con un toque ──
  const g = (await uno(`select public.recordatorios_ajustes_guardar('demo', 'toque', 45, '', 30) as r`)).r;
  ok('3  guarda el modo con un toque, sin autor', g.modo === 'toque' && g.puede === true, JSON.stringify(g));
  ok('3b sin autor en toque', (await uno(`select autor from recordatorios_ajustes where company_id = 'demo'`)).autor === null);
  await uno(`select public.recordatorio_servicio_guardar('demo', 'ext', 42, false)`);
  await uno(`select public.recordatorio_servicio_guardar('demo', 'cor', null, true)`);
  const rs = (await uno(`select public.recordatorio_servicio_leer('demo', 'ext') as r`)).r;
  ok('4  plazo propio del servicio', rs.dias === 42 && rs.apagado === false && rs.general_dias === 45 && rs.modo === 'toque', JSON.stringify(rs));
  const rc = (await uno(`select public.recordatorio_servicio_leer('demo', 'cor') as r`)).r;
  ok('4b servicio sin recordatorio', rc.apagado === true && rc.dias === null, JSON.stringify(rc));

  let lista = await hoy();
  const quien = lista.map((x) => `${x.lead_id}:${x.catalog_id}`).sort().join(',');
  ok('5  salen Ana (extensiones, 42 d) y Beto (color por nombre, 45 d)', quien === 'ana:ext,beto:col', quien);
  const ana = lista.find((x) => x.lead_id === 'ana');
  ok('5b la última visita de Ana, con su vencimiento', ana.appointment_id === 'a1' && ana.vence === '2026-12-13' && ana.visita === '2026-11-01', JSON.stringify(ana));
  ok('5c el mensaje de serie con nombre, servicio y negocio',
     ana.texto.startsWith('Hola Ana 👋') && ana.texto.includes('tu visita a Saray Hair para extensiones.'), ana.texto);
  const leeD = (await uno(`select public.recordatorios_ajustes_leer('demo') as r`)).r;
  ok('5d el dueño ve cuántos tocan hoy', leeD.pendientes === 2, JSON.stringify(leeD));

  // Mensaje propio; guardar el de serie lo deja vacío.
  await uno(`select public.recordatorios_ajustes_guardar('demo', 'toque', 45, 'Hola {nombre}, toca tu {servicio}.', 30)`);
  lista = await hoy();
  ok('6  mensaje propio', lista.find((x) => x.lead_id === 'beto').texto === 'Hola Beto, toca tu color.', JSON.stringify(lista));
  await uno(`select public.recordatorios_ajustes_guardar('demo', 'toque', 45, public.recordatorio_mensaje_serie(), 30)`);
  ok('6b el de serie se guarda como vacío', (await uno(`select mensaje from recordatorios_ajustes`)).mensaje === '');

  // Marcar
  await espera('7  cita de otro negocio', () => uno(`select public.recordatorio_marcar('demo', 'zzz', 'ext', 'enviado', 'x')`), /no es de este negocio/);
  await espera('7b estado raro', () => uno(`select public.recordatorio_marcar('demo', 'a1', 'ext', 'leido', 'x')`), /Estado no válido/);
  await uno(`select public.recordatorio_marcar('demo', 'a1', 'ext', 'enviado', 'hola')`);
  await uno(`select public.recordatorio_marcar('demo', 'a1', 'ext', 'enviado', 'hola')`); // dos veces: una fila
  await uno(`select public.recordatorio_marcar('demo', 'b1', 'col', 'omitido')`);
  ok('7c marcados: ya no salen', (await hoy()).length === 0);
  ok('7d una fila por visita y servicio', (await uno(`select count(*)::int n from recordatorios`)).n === 2);
  const leeE = (await uno(`select public.recordatorios_ajustes_leer('demo') as r`)).r;
  ok('7e cuenta los enviados (no los omitidos)', leeE.enviados_7d === 1, JSON.stringify(leeE));

  // Una visita nueva de Ana vuelve a dar recordatorio, a su plazo.
  await ex(`insert into appointments values ('a2', 'demo', 'ana', 'Extensiones', '2026-12-16 10:00', 'completed');
            insert into appointment_services values ('s9', 'a2', 'demo', 'ext', 'Extensiones');`);
  await reloj('2027-01-27');
  lista = (await hoy()).filter((x) => x.lead_id === 'ana');
  ok('8  nueva visita, nuevo recordatorio', lista.length === 1 && lista[0].appointment_id === 'a2', JSON.stringify(lista));
  await reloj('2026-12-15');
  ok('8b mientras tanto, esa cita nueva frena el de la visita anterior', !(await hoy()).some((x) => x.lead_id === 'ana'));
  await ex(`delete from appointments where id = 'a2'; delete from appointment_services where id = 's9';`);

  // «Usa el general» borra la fila.
  await uno(`select public.recordatorio_servicio_guardar('demo', 'cor', null, false)`);
  ok('9  usar el general borra el plazo propio', (await uno(`select count(*)::int n from recordatorios_servicio where catalog_id = 'cor'`)).n === 0);
  await uno(`select public.recordatorio_servicio_guardar('demo', 'cor', null, true)`);

  // ── Automático ──
  await ex(`delete from recordatorios`);
  ok('9b sin la cita nueva, Ana y Beto vuelven a tocar', (await hoy()).length === 2);
  await espera('10 el cron sin clave no entra', () => uno(`select public.recordatorios_srv_encolar()`), /forbidden/);
  await ex(`select set_config('t.srv', '1', false)`);
  let r = (await uno(`select public.recordatorios_srv_encolar() as r`)).r;
  ok('10b en modo toque no encola nada', r.negocios === 0 && r.encolados === 0, JSON.stringify(r));

  await uno(`select public.recordatorios_ajustes_guardar('demo', 'automatico', 45, '', 1)`);
  ok('11 automático: firma quien lo activó', (await uno(`select autor::text a from recordatorios_ajustes`)).a === DUENO);
  await reloj('2026-12-15', 6);
  r = (await uno(`select public.recordatorios_srv_encolar() as r`)).r;
  ok('11b antes de su hora (9 de serie) no encola', r.negocios === 0 && r.encolados === 0, JSON.stringify(r));
  await reloj('2026-12-15', 9);
  r = (await uno(`select public.recordatorios_srv_encolar() as r`)).r;
  ok('12 respeta el tope diario (1)', r.encolados === 1, JSON.stringify(r));
  const cmd = await uno(`select * from commands`);
  ok('12b el comando: send_message al lead, firmado por el dueño, con clave de recordatorio',
     cmd.type === 'send_message' && cmd.created_by === DUENO && cmd.payload.lead_id === 'ana' && cmd.payload.client_msg_id.startsWith('recordatorio-')
       && cmd.payload.text.startsWith('Hola Ana'), JSON.stringify(cmd));
  ok('12c el recordatorio guarda su comando', (await uno(`select comando_id = $1::uuid as b from recordatorios`, [cmd.id])).b === true);
  r = (await uno(`select public.recordatorios_srv_encolar() as r`)).r;
  ok('12d otra corrida el mismo día no pasa el tope', r.encolados === 0, JSON.stringify(r));
  await reloj('2026-12-16', 9);
  r = (await uno(`select public.recordatorios_srv_encolar() as r`)).r;
  ok('12e al día siguiente sale el que faltaba', r.encolados === 1 && (await uno(`select count(*)::int n from commands`)).n === 2, JSON.stringify(r));

  // ── La hora (0047) ──
  await ex(`delete from recordatorios; delete from commands;`);
  await espera('15 hora fuera de rango', () => uno(`select public.recordatorios_ajustes_guardar('demo', 'automatico', 45, '', 30, 24)`), /0 a 23/);
  const gh = (await uno(`select public.recordatorios_ajustes_guardar('demo', 'automatico', 45, '', 30, 11) as r`)).r;
  ok('15b guarda la hora y la devuelve', gh.hora === 11 && gh.modo === 'automatico' && gh.tope_diario === 30, JSON.stringify(gh));
  await reloj('2026-12-16', 9);
  r = (await uno(`select public.recordatorios_srv_encolar() as r`)).r;
  ok('15c antes de su hora no sale nada', r.negocios === 0 && r.encolados === 0, JSON.stringify(r));
  await reloj('2026-12-16', 11);
  r = (await uno(`select public.recordatorios_encolar_cron() as r`)).r;
  ok('15d a su hora sale (cron de pg_cron)', r.negocios === 1 && r.encolados === 2, JSON.stringify(r));
  await reloj('2026-12-16', 14);
  r = (await uno(`select public.recordatorios_encolar_cron() as r`)).r;
  ok('15e las horas siguientes no repiten', r.encolados === 0, JSON.stringify(r));
  await reloj('2026-12-16', 22);
  r = (await uno(`select public.recordatorios_encolar_cron() as r`)).r;
  ok('15f sin horario de cierre: a las 22 corre (y no repite)', r.negocios === 1 && r.encolados === 0 && !r.omitido, JSON.stringify(r));
  const lh = (await uno(`select public.recordatorios_ajustes_leer('demo') as r`)).r;
  ok('15g cuenta los enviados de hoy', lh.enviados_hoy === 2 && lh.hora === 11, JSON.stringify(lh));
  await uno(`select public.recordatorios_ajustes_guardar('demo', 'automatico', 45, '', 30)`);
  ok('15h la firma vieja (sin hora) no toca la hora', (await uno(`select hora from recordatorios_ajustes`)).hora === 11);

  // ── Al abrir, según el horario de atención (0048) ──
  await ex(`alter table companies add column schedule text`);
  await ex(sql48);
  await ex(sql48); // idempotente
  const encolar = async (dia, hora) => { await reloj(dia, hora); return (await uno(`select public.recordatorios_encolar_cron() as r`)).r; };
  const limpiar = () => ex(`delete from recordatorios; delete from commands;`);
  let l8 = (await uno(`select public.recordatorios_ajustes_leer('demo') as r`)).r;
  ok('16 la hora fija elegida se respeta (11)', l8.hora === 11 && l8.abre === null, JSON.stringify(l8));
  l8 = (await uno(`select public.recordatorios_ajustes_guardar('demo', 'automatico', 45, '', 30, null) as r`)).r;
  ok('16b null = al abrir', l8.hora === null, JSON.stringify(l8));
  await espera('16c la hora sigue de 0 a 23', () => uno(`select public.recordatorios_ajustes_guardar('demo', 'automatico', 45, '', 30, 24)`), /0 a 23/);
  await limpiar();
  r = await encolar('2026-12-16', 8);
  ok('16d sin horario cargado: antes de las 9 no sale', r.negocios === 0, JSON.stringify(r));
  r = await encolar('2026-12-16', 9);
  ok('16e sin horario cargado: a las 9 sale', r.negocios === 1 && r.encolados === 2, JSON.stringify(r));
  await limpiar();
  // Miércoles de 10 a 20; jueves de 18 a 02 (cruza la medianoche); el resto, cerrado.
  await ex(`update companies set schedule = '{"wednesday":{"open":"10:00","close":"20:00"},"thursday":{"open":"18:00","close":"02:00"},"friday":{"closed":true,"open":"09:00","close":"18:00"}}' where id = 'demo'`);
  l8 = (await uno(`select public.recordatorios_ajustes_leer('demo') as r`)).r;
  ok('16f el panel recibe su horario (10:00 a 02:00)', l8.abre === 600 && l8.cierra === 1560, JSON.stringify(l8));
  r = await encolar('2026-12-16', 9);
  ok('16g antes de abrir no sale', r.negocios === 0, JSON.stringify(r));
  r = await encolar('2026-12-16', 20);
  ok('16h ya cerró: no sale', r.negocios === 0, JSON.stringify(r));
  r = await encolar('2026-12-16', 10);
  ok('16i al abrir sale', r.negocios === 1 && r.encolados === 2, JSON.stringify(r));
  await limpiar();
  r = await encolar('2026-12-17', 23);
  ok('16j abierto hasta pasada la medianoche: a las 23 sale', r.negocios === 1 && r.encolados === 2, JSON.stringify(r));
  await limpiar();
  r = await encolar('2026-12-18', 12);
  ok('16k el día que cierra no sale', r.negocios === 0, JSON.stringify(r));
  await uno(`select public.recordatorios_ajustes_guardar('demo', 'automatico', 45, '', 30, 7)`);
  r = await encolar('2026-12-18', 7);
  ok('16l una hora fija no mira el horario', r.negocios === 1 && r.encolados === 2, JSON.stringify(r));
  await ex(`update companies set schedule = 'no es json' where id = 'demo'`);
  l8 = (await uno(`select public.recordatorios_ajustes_leer('demo') as r`)).r;
  ok('16m un horario ilegible cuenta como sin horario', l8.abre === null && l8.hora === 7, JSON.stringify(l8));
  await reloj('2026-12-16', 9);

  // Guardar otro texto no cambia quién firma; si el dueño deja de serlo, se para.
  como('admin', EMPLEADO);
  await uno(`select public.recordatorios_ajustes_guardar('demo', 'automatico', 45, 'Hola', 5)`);
  ok('13 sigue firmando quien lo activó', (await uno(`select autor::text a from recordatorios_ajustes`)).a === DUENO);
  await ex(`update memberships set role = 'member' where auth_user_id = '${DUENO}';
            insert into appointments values ('h1', 'demo', 'beto', 'Extensiones', '2026-11-03 12:00', 'completed');
            insert into appointment_services values ('s10', 'h1', 'demo', 'ext', 'Extensiones');`);
  r = (await uno(`select public.recordatorios_srv_encolar() as r`)).r;
  ok('13b si quien firma ya no es dueño ni admin, no se envía', r.negocios === 0 && r.encolados === 0, JSON.stringify(r));
  await uno(`select public.recordatorios_ajustes_guardar('demo', 'apagado', 45, '', 5)`);
  ok('13c apagar borra el autor', (await uno(`select autor from recordatorios_ajustes`)).autor === null);

  // ── Deshacer ──
  await ex(`update recordatorios_ajustes set hora = null`);
  await ex(deshacer48);
  ok('14c deshacer la 0048: «al abrir» vuelve a las 9', (await uno(`select hora from recordatorios_ajustes`)).hora === 9);
  await ex(deshacer47);
  ok('14a deshacer la 0047 quita la hora', (await uno(`select count(*)::int n from information_schema.columns where table_name = 'recordatorios_ajustes' and column_name = 'hora'`)).n === 0);
  await ex(deshacer);
  ok('14 deshacer borra todo', (await uno(`select count(*)::int n from pg_tables where tablename like 'recordatorio%'`)).n === 0);
  await ex(sql);
  await ex(sql47);
  await ex(sql48);
  ok('14b y se puede volver a aplicar', (await uno(`select count(*)::int n from pg_tables where tablename like 'recordatorio%'`)).n === 3);

  // ── Por la tarjeta y por el correo (0049) ──
  // Lo mínimo de Fideliza (0001, 0003, 0017, 0023) y de Mi página para probarlo.
  await ex(`
  create function public.v2_telefono(p text) returns text language sql immutable as $$
      select case when d ~ '^9\\d{8}$' then '51' || d else d end
        from (select regexp_replace(coalesce(p, ''), '\\D', '', 'g') as d) x $$;
  alter table leads add column customer_email text;
  create table loyalty_members (id uuid primary key, company_id text, status text default 'active', parent_member_id uuid);
  create table loyalty_contacts (company_id text, member_id uuid, kind text, value text);
  create table loyalty_consents (id serial, member_id uuid, channel text, granted boolean);
  create function public.loyalty_consents_now(p_member uuid, p_channel text) returns boolean language sql stable as $$
      select coalesce((select c.granted from public.loyalty_consents c where c.member_id = p_member and c.channel = p_channel
                        order by c.id desc limit 1), false) $$;
  create table loyalty_push_subscriptions (member_id uuid, revoked_at timestamptz);
  create table loyalty_wallet_passes (member_id uuid, state text);
  create table loyalty_outbox (id bigint generated always as identity primary key, company_id text,
      kind text not null check (kind in ('wallet.class.sync', 'wallet.object.sync', 'push.send')),
      payload jsonb not null default '{}'::jsonb, dedupe_key text, status text not null default 'pending',
      next_attempt_at timestamptz not null default now());
  create table loyalty_campaigns (id uuid primary key, company_id text, template text, status text);
  create table loyalty_campaign_events (id bigint generated always as identity primary key, company_id text, campaign_id uuid,
      member_id uuid, stage text, detail text, created_at timestamptz default now());
  create table tu_pagina (company_id text, slug text, publicada boolean, secciones jsonb);
  `);
  const sql49 = readFileSync(`${repo}/modules/datos/sql/0049_recordatorios_por_tarjeta_y_correo.sql`, 'utf8');
  const deshacer49 = readFileSync(`${repo}/modules/datos/sql/0049_recordatorios_por_tarjeta_y_correo_deshacer.sql`, 'utf8');
  await ex(sql49);
  await ex(sql49); // idempotente
  const M_ANA = 'aaaaaaaa-0000-0000-0000-000000000001';
  const M_GABI = 'aaaaaaaa-0000-0000-0000-000000000003';
  const VOLVER = 'cccccccc-0000-0000-0000-000000000001';
  await ex(`
  update memberships set role = 'owner' where auth_user_id = '${DUENO}';
  update companies set schedule = null where id = 'demo';
  delete from commands; delete from recordatorios;
  -- Ana tiene la tarjeta con avisos (su celular escrito de otra forma: 999000001 sin el 51).
  insert into loyalty_members values ('${M_ANA}', 'demo', 'active', null);
  insert into loyalty_contacts values ('demo', '${M_ANA}', 'phone', '+51 999 000 001');
  insert into loyalty_consents (member_id, channel, granted) values ('${M_ANA}', 'push', true);
  insert into loyalty_push_subscriptions values ('${M_ANA}', null);
  -- Beto no tiene tarjeta, pero sí correo. Gabi, solo WhatsApp.
  update leads set customer_email = 'Beto@Correo.pe' where id = 'beto';
  insert into leads values ('gabi', 'demo', '51999000007', 'Gabi Soto', null);
  insert into appointments values ('k1', 'demo', 'gabi', 'Color', '2026-10-31 15:00', 'completed');
  insert into appointment_services values ('s11', 'k1', 'demo', 'col', 'Color');
  -- «¿Te toca volver?» prendida en Fideliza.
  insert into loyalty_campaigns values ('${VOLVER}', 'demo', 'return_reminder', 'active');
  `);
  como('dueno');
  await reloj('2026-12-15', 9);
  let l9 = (await uno(`select public.recordatorios_ajustes_guardar('demo', 'automatico', 45, '', 1, null) as r`)).r;
  await uno(`select public.recordatorio_servicio_guardar('demo', 'ext', 42, false)`);
  ok('17 de serie salen los tres canales; sin página de reservas',
     l9.canales.tarjeta === true && l9.canales.correo === true && l9.canales.whatsapp === true && l9.con_reserva === false, JSON.stringify(l9));
  ok('17b el mensaje de serie ya no pide responder', !l9.mensaje_serie.includes('Respóndenos') && l9.mensaje_serie.includes('¿Te reservamos tu próxima cita?'), l9.mensaje_serie);
  let h9 = await hoy();
  const canales = Object.fromEntries(h9.map((x) => [x.lead_id, x.canal]));
  ok('17c la lista dice el canal de cada uno', canales.ana === 'tarjeta' && canales.beto === 'correo' && canales.gabi === 'whatsapp', JSON.stringify(canales));

  r = (await uno(`select public.recordatorios_encolar_cron() as r`)).r;
  ok('18 el tope (1) es solo para WhatsApp: salen los tres', r.encolados === 3 && r.por_canal.tarjeta === 1 && r.por_canal.correo === 1 && r.por_canal.whatsapp === 1, JSON.stringify(r));
  const cola = (await db.query(`select kind, payload, dedupe_key from loyalty_outbox order by id`)).rows;
  const aviso = cola.find((x) => x.kind === 'aviso.directo');
  const correo = cola.find((x) => x.kind === 'correo.directo');
  ok('18b a la tarjeta de Ana: aviso con el negocio de título y su mensaje',
     aviso && aviso.payload.member_id === M_ANA && aviso.payload.titulo === 'Saray Hair' && aviso.payload.cuerpo.startsWith('Hola Ana') && aviso.payload.url === null,
     JSON.stringify(aviso));
  ok('18c al correo de Beto (en minúsculas)', correo && correo.payload.email === 'beto@correo.pe' && correo.payload.asunto === 'Tu próxima visita a Saray Hair', JSON.stringify(correo));
  const wa = (await db.query(`select payload from commands`)).rows;
  ok('18d por WhatsApp solo Gabi', wa.length === 1 && wa[0].payload.lead_id === 'gabi', JSON.stringify(wa));
  const porCanal = (await db.query(`select lead_id, canal from recordatorios order by lead_id`)).rows.map((x) => `${x.lead_id}:${x.canal}`).join(',');
  ok('18e cada recordatorio guarda su canal', porCanal === 'ana:tarjeta,beto:correo,gabi:whatsapp', porCanal);
  const ev = (await db.query(`select stage from loyalty_campaign_events where member_id = '${M_ANA}' order by id`)).rows.map((x) => x.stage).join(',');
  ok('18f «¿Te toca volver?» no le llega encima a Ana', ev === 'eligible,skipped', ev);
  r = (await uno(`select public.recordatorios_encolar_cron() as r`)).r;
  ok('18g otra corrida no repite nada', r.encolados === 0 && (await uno(`select count(*)::int n from loyalty_outbox`)).n === 2, JSON.stringify(r));
  l9 = (await uno(`select public.recordatorios_ajustes_leer('demo') as r`)).r;
  ok('18h la lectura cuenta por canal', l9.por_canal_7d.tarjeta === 1 && l9.por_canal_7d.correo === 1 && l9.por_canal_7d.whatsapp === 1, JSON.stringify(l9));

  // Canales
  await espera('19 al menos un canal', () => uno(`select public.recordatorios_canales_guardar('demo', false, false, false)`), /al menos un canal/);
  como('empleado', EMPLEADO);
  await espera('19b un empleado no cambia los canales', () => uno(`select public.recordatorios_canales_guardar('demo', true, true, true)`), /Solo el dueño/);
  como('dueno');
  await ex(`delete from recordatorios; delete from commands; delete from loyalty_outbox; delete from loyalty_campaign_events;`);
  l9 = (await uno(`select public.recordatorios_canales_guardar('demo', false, false, true) as r`)).r;
  ok('19c solo WhatsApp', l9.canales.tarjeta === false && l9.canales.correo === false && l9.canales.whatsapp === true, JSON.stringify(l9));
  r = (await uno(`select public.recordatorios_encolar_cron() as r`)).r;
  ok('19d solo WhatsApp: vuelve a mandar el tope (1)', r.encolados === 1 && r.por_canal.whatsapp === 1, JSON.stringify(r));
  await ex(`delete from recordatorios; delete from commands;`);
  await uno(`select public.recordatorios_canales_guardar('demo', true, false, false)`);
  r = (await uno(`select public.recordatorios_encolar_cron() as r`)).r;
  ok('19e solo la tarjeta: a quien no la tiene no le sale nada', r.encolados === 1 && r.por_canal.tarjeta === 1, JSON.stringify(r));
  ok('19f y siguen pendientes para cuando prendan otro canal', (await hoy()).length === 2);

  // Con un toque
  await ex(`delete from recordatorios; delete from loyalty_outbox; delete from loyalty_campaign_events;`);
  await uno(`select public.recordatorios_ajustes_guardar('demo', 'toque', 45, '', 30, null)`);
  await espera('20 sin canal para Gabi', () => uno(`select public.recordatorio_enviar('demo', 'k1', 'col', 'Hola')`), /ningún canal/);
  await espera('20b mensaje vacío', () => uno(`select public.recordatorio_enviar('demo', 'a1', 'ext', '  ')`), /Escribe el mensaje/);
  let c9 = (await uno(`select public.recordatorio_enviar('demo', 'a1', 'ext', 'Hola Ana, te toca') as r`)).r;
  ok('20c con un toque por la tarjeta', c9 === 'tarjeta' && (await uno(`select count(*)::int n from loyalty_outbox where kind = 'aviso.directo'`)).n === 1, c9);
  c9 = (await uno(`select public.recordatorio_enviar('demo', 'a1', 'ext', 'Hola Ana, te toca') as r`)).r;
  ok('20d dos toques: un solo aviso', (await uno(`select count(*)::int n from loyalty_outbox`)).n === 1);
  await uno(`select public.recordatorios_canales_guardar('demo', true, true, true)`);
  c9 = (await uno(`select public.recordatorio_enviar('demo', 'k1', 'col', 'Hola Gabi') as r`)).r;
  ok('20e WhatsApp: no se guarda nada (lo manda el panel)', c9 === 'whatsapp' && (await uno(`select count(*)::int n from recordatorios where lead_id = 'gabi'`)).n === 0, c9);
  await uno(`select public.recordatorio_marcar('demo', 'k1', 'col', 'enviado', 'Hola Gabi')`);
  ok('20f al marcarlo queda como WhatsApp', (await uno(`select canal from recordatorios where lead_id = 'gabi'`)).canal === 'whatsapp');

  // Wallet sin avisos también es la tarjeta; la página de reservas va en el aviso.
  await ex(`
  delete from recordatorios; delete from loyalty_outbox;
  insert into loyalty_members values ('${M_GABI}', 'demo', 'active', null);
  insert into loyalty_contacts values ('demo', '${M_GABI}', 'phone', '51999000007');
  insert into loyalty_wallet_passes values ('${M_GABI}', 'active');
  insert into tu_pagina values ('demo', 'saray', true, '{"reservar": true}');
  `);
  l9 = (await uno(`select public.recordatorios_ajustes_leer('demo') as r`)).r;
  ok('21 con página de reservas', l9.con_reserva === true, JSON.stringify(l9));
  c9 = (await uno(`select public.recordatorio_enviar('demo', 'k1', 'col', 'Hola Gabi') as r`)).r;
  const av = await uno(`select payload from loyalty_outbox`);
  ok('21b con el pase de Wallet (sin avisos) también va a la tarjeta, con el enlace para reservar',
     c9 === 'tarjeta' && av.payload.url === 'https://agenda.vendemias.com/saray/reservar', JSON.stringify(av));

  // Deshacer la 0049
  await ex(deshacer49);
  await ex(sql);
  await ex(sql47);
  await ex(sql48);
  ok('22 deshacer la 0049 quita los canales', (await uno(`select count(*)::int n from information_schema.columns where table_name = 'recordatorios_ajustes' and column_name like 'canal%'`)).n === 0);
  await espera('22b y la cola vuelve a sus tipos', () => ex(`insert into loyalty_outbox (company_id, kind) values ('demo', 'aviso.directo')`), /check/);
  ok('22c el mensaje de serie de antes', (await uno(`select public.recordatorio_mensaje_serie() as m`)).m.includes('Respóndenos'));
  await ex(sql49);
  ok('22d y se puede volver a aplicar', (await uno(`select count(*)::int n from information_schema.columns where table_name = 'recordatorios_ajustes' and column_name like 'canal%'`)).n === 3);

  // ── Recordatorios sucesivos (0050) ──
  const sql50 = readFileSync(`${repo}/modules/datos/sql/0050_recordatorios_sucesivos.sql`, 'utf8');
  const deshacer50 = readFileSync(`${repo}/modules/datos/sql/0050_recordatorios_sucesivos_deshacer.sql`, 'utf8');
  await ex(sql50);
  await ex(sql50); // idempotente
  await ex(`delete from recordatorios; delete from commands; delete from loyalty_outbox; delete from loyalty_campaign_events;`);
  como('dueno');
  await uno(`select public.recordatorios_canales_guardar('demo', false, false, true)`);
  await uno(`select public.recordatorios_ajustes_guardar('demo', 'automatico', 45, '', 100, 9)`);
  let l50 = (await uno(`select public.recordatorios_ajustes_leer('demo') as r`)).r;
  ok('23 de serie: hasta 3, cada 7 días', l50.repetir === 3 && l50.cada_dias === 7 && l50.mensaje_otra === '' && l50.mensaje_otra_serie.includes('{servicio}'), JSON.stringify(l50));
  await espera('23b repetir 4 no', () => uno(`select public.recordatorios_sucesivos_guardar('demo', 4, 7, '')`), /1, 2, 3/);
  await espera('23c cada 0 días no', () => uno(`select public.recordatorios_sucesivos_guardar('demo', 3, 0, '')`), /1 a 60/);
  como('empleado', EMPLEADO);
  await espera('23d un empleado no lo cambia', () => uno(`select public.recordatorios_sucesivos_guardar('demo', 2, 7, '')`), /Solo el dueño/);
  como('dueno');

  const anaWa = async () => (await db.query(`select r.intento, c.payload->>'text' as t from recordatorios r join commands c on c.id = r.comando_id
                                              where r.lead_id = 'ana' order by r.intento`)).rows;
  r = await encolar('2026-12-15', 9);
  const n1 = r.encolados;
  ok('24 el primero sale como siempre', n1 >= 2 && (await anaWa()).length === 1 && (await anaWa())[0].t.startsWith('Hola Ana 👋 Ya pasaron'), JSON.stringify(r));
  r = await encolar('2026-12-21', 9);
  ok('24b a los 6 días no sale el segundo', r.encolados === 0, JSON.stringify(r));
  r = await encolar('2026-12-22', 9);
  let aw = await anaWa();
  ok('24c a los 7 días sale el 2.º, con su propio texto', r.encolados === n1 && aw.length === 2 && aw[1].intento === 2 && aw[1].t.startsWith('Hola Ana 👋 Seguimos'), JSON.stringify(aw));
  r = await encolar('2026-12-22', 15);
  ok('24d otra corrida el mismo día no repite', r.encolados === 0, JSON.stringify(r));
  // Gabi reserva: se corta su cadena.
  await ex(`insert into appointments values ('k2', 'demo', 'gabi', 'Color', '2027-01-10 15:00', 'confirmed')`);
  r = await encolar('2026-12-29', 9);
  aw = await anaWa();
  const gabi3 = (await uno(`select count(*)::int n from recordatorios where lead_id = 'gabi' and intento = 3`)).n;
  ok('24e a los 14 días sale el 3.º (y a Gabi, que reservó, no)', aw.length === 3 && aw[2].intento === 3 && gabi3 === 0 && r.encolados === n1 - 1, JSON.stringify(r));
  r = await encolar('2027-01-05', 9);
  ok('24f con el tope de 3, a Ana no le sale un 4.º', (await anaWa()).length === 3, JSON.stringify(r));

  // Hasta que reserve: techo de 6.
  await uno(`select public.recordatorios_sucesivos_guardar('demo', 0, 7, '')`);
  for (const d of ['2027-01-05', '2027-01-12', '2027-01-19', '2027-01-26']) await encolar(d, 9);
  ok('25 «hasta que reserve» para en 6', (await anaWa()).length === 6, JSON.stringify(await anaWa()));

  // Solo uno; texto propio del 2.º; con un toque, doble toque y Omitir.
  await ex(`delete from recordatorios; delete from commands;`);
  await uno(`select public.recordatorios_sucesivos_guardar('demo', 1, 7, '')`);
  await encolar('2026-12-15', 9);
  r = await encolar('2026-12-22', 9);
  ok('26 «solo uno»: no hay 2.º', r.encolados === 0 && (await anaWa()).length === 1, JSON.stringify(r));
  l50 = (await uno(`select public.recordatorios_sucesivos_guardar('demo', 2, 3, 'Hola {nombre}, ¿agendamos tu {servicio}?') as r`)).r;
  ok('26b guarda 2, cada 3 días y su texto', l50.repetir === 2 && l50.cada_dias === 3 && l50.mensaje_otra.startsWith('Hola {nombre}'), JSON.stringify(l50));
  await uno(`select public.recordatorios_ajustes_guardar('demo', 'toque', 45, '', 100, 9)`);
  await reloj('2026-12-18', 9);
  h9 = await hoy();
  const ana2 = h9.find((x) => x.lead_id === 'ana');
  ok('26c con un toque: la lista trae el 2.º con el texto propio', ana2 && ana2.intento === 2 && ana2.texto === 'Hola Ana, ¿agendamos tu extensiones?', JSON.stringify(ana2));
  await uno(`select public.recordatorio_marcar('demo', 'a1', 'ext', 'enviado', 'x')`);
  await uno(`select public.recordatorio_marcar('demo', 'a1', 'ext', 'enviado', 'x')`);
  ok('26d doble toque: una sola fila del 2.º', (await uno(`select count(*)::int n from recordatorios where lead_id = 'ana' and intento = 2`)).n === 1);
  const otroLead = h9.find((x) => x.lead_id !== 'ana');
  await uno(`select public.recordatorio_marcar('demo', $1, $2, 'omitido')`, [otroLead.appointment_id, otroLead.catalog_id]);
  await uno(`select public.recordatorios_sucesivos_guardar('demo', 3, 3, '')`);
  await reloj('2026-12-21', 9);
  h9 = await hoy();
  ok('26e Omitir corta la cadena; Ana sigue con el 3.º', !h9.some((x) => x.lead_id === otroLead.lead_id && x.catalog_id === otroLead.catalog_id)
     && h9.some((x) => x.lead_id === 'ana' && x.intento === 3), JSON.stringify(h9));

  // Deshacer la 0050 (y volver a correr la 0049).
  await ex(deshacer50);
  await ex(sql49);
  ok('27 deshacer la 0050 quita el intento y deja solo los primeros',
     (await uno(`select count(*)::int n from information_schema.columns where table_name = 'recordatorios' and column_name = 'intento'`)).n === 0
       && (await uno(`select count(*)::int n from recordatorios where lead_id = 'ana'`)).n === 1);
  await espera('27b vuelve la fila única de antes', () => ex(`insert into recordatorios (company_id, lead_id, catalog_id, appointment_id, vence, estado, modo)
      select company_id, lead_id, catalog_id, appointment_id, vence, estado, modo from recordatorios where lead_id = 'ana'`), /duplicate|unique/);
  await ex(sql50);
  ok('27c y se puede volver a aplicar', (await uno(`select count(*)::int n from information_schema.columns where table_name = 'recordatorios' and column_name = 'intento'`)).n === 1);

  console.log(fallos ? `\n${fallos} FALLO(S)` : '\nTodo bien');
  process.exit(fallos ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
