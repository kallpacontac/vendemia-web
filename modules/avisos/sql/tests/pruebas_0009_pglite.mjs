/**
 * Prueba de modules/avisos/sql/0009_reuniones_y_rutina.sql, sobre la 0007 y la 0008 reales
 * (PGlite; simulados: auth.uid, is_member, pg_cron y las tablas de avisos que no se tocan).
 *   mkdir <tmp> && cd <tmp> && npm i @electric-sql/pglite@0.2.17
 *   cp <repo>/modules/avisos/sql/tests/pruebas_0009_pglite.mjs . && node pruebas_0009_pglite.mjs <repo>
 */
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
const repo = process.argv[2];
const leer = (f) => readFileSync(`${repo}/modules/avisos/sql/${f}`, 'utf8').replace(/notify pgrst[^;]*;/g, '');
const db = new PGlite();
let fallos = 0;
const ok = (n, c, x = '') => { if (!c) fallos++; console.log(c ? 'ok  ' : 'MAL ', n, x); };
const uno = async (s, p) => (await db.query(s, p)).rows[0];
const falla = async (s, p) => { try { await db.query(s, p); return null; } catch (e) { return e.message; } };
const corre = async (s) => { try { await db.exec(s); return null; } catch (e) { return e.message; } };

const ANA = '11111111-1111-1111-1111-111111111111';
const LUIS = '22222222-2222-2222-2222-222222222222';

await db.exec(`
create role anon; create role authenticated;
create schema auth;
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('app.uid', true), '')::uuid $$;
create function public.is_member(p text) returns boolean language sql stable as $$ select coalesce(current_setting('app.miembro', true), '') = p $$;
create schema cron;
create table cron.job (jobid bigserial primary key, jobname text, schedule text, command text);
create function cron.schedule(n text, s text, c text) returns bigint language sql as $$ insert into cron.job (jobname, schedule, command) values (n, s, c) returning jobid $$;
create function cron.unschedule(j bigint) returns boolean language sql as $$ delete from cron.job where jobid = j returning true $$;
create table public.companies (id text primary key);
insert into public.companies values ('kallpa'), ('otra');
create table public.panel_push_events (id bigserial, company_id text, tipo text, ref text, datos jsonb, not_before timestamptz,
  estado text, unique (company_id, tipo, ref), constraint panel_push_events_tipo_chk check (tipo is not null));
create function public.avisos_para_equipo(u uuid, c text, t text, d jsonb) returns boolean language sql as $$ select true $$;
create table public.panel_push_subscriptions (company_id text, auth_user_id uuid, revoked_at timestamptz, prefs jsonb);
create function public.avisos_recibe(u uuid, c text) returns boolean language sql as $$ select true $$;
`);

const e7 = await corre(leer('0007_tareas_del_asistente.sql'));
ok('la 0007 corre', !e7, e7 ?? '');
const e8 = await corre(leer('0008_tablero_de_postits.sql'));
ok('la 0008 corre', !e8, e8 ?? '');
const s9 = leer('0009_reuniones_y_rutina.sql');
const e9 = await corre(s9);
ok('la 0009 corre', !e9, e9 ?? '');
const e9b = await corre(s9);
ok('la 0009 corre otra vez', !e9b, e9b ?? '');
ok('un solo trabajo de pg_cron', Number((await uno(`select count(*) n from cron.job where jobname = 'vendemia-asistente-rutina'`)).n) === 1);

// ── Restricciones ──
await db.exec(`set app.uid = '${ANA}'; set app.miembro = 'kallpa';`);
ok('tipo raro, no', !!(await falla(`insert into asistente_tareas (company_id, titulo, tipo) values ('kallpa', 'x', 'otro')`)));
ok('enlace sin https, no', !!(await falla(`insert into asistente_tareas (company_id, titulo, enlace) values ('kallpa', 'x', 'http://meet.google.com/a')`)));
ok('duración de 2 min, no', !!(await falla(`insert into asistente_tareas (company_id, titulo, duracion_min) values ('kallpa', 'x', 2)`)));
const r1 = await falla(`insert into asistente_tareas (company_id, titulo, tipo, duracion_min, lugar, enlace)
  values ('kallpa', 'Reunión con el distribuidor', 'reunion', 60, 'Oficina', 'https://meet.google.com/abc-defg-hij')`);
ok('una reunión con todo, sí', !r1, r1 ?? '');
ok('una tarea vieja queda «tarea»', (await uno(`select tipo from asistente_tareas where titulo = 'Reunión con el distribuidor'`)).tipo === 'reunion'
  && !(await falla(`insert into asistente_tareas (company_id, titulo) values ('kallpa', 'Sin tipo')`))
  && (await uno(`select tipo from asistente_tareas where titulo = 'Sin tipo'`)).tipo === 'tarea');

// ── La rutina ──
const rutina = [
  { id: 'caja', titulo: 'Abrir caja', detalle: 'Contar el sencillo', dias: [1, 2, 3, 4, 5], hora: '09:00', color: 'azul', tipo: 'tarea' },
  { id: 'chicos', titulo: 'Pagar a los chicos', dias: [5], color: 'rojo' },
  { id: 'equipo', titulo: 'Reunión con el equipo', dias: [1], hora: '18:30', duracion_min: 45, tipo: 'reunion', aviso_min: 30 },
  { id: 'MAL ID', titulo: 'No entra', dias: [1] },
  { id: 'vacio', titulo: '   ', dias: [1] },
  { id: 'hora-mala', titulo: 'Hora rara', dias: [2], hora: '25:00', duracion_min: 30 },
  { id: 'sin-dias', titulo: 'Nunca', dias: 'lunes' },
];
await db.query(`insert into asistente_tablero (company_id, auth_user_id, rutina) values ('kallpa', $1, $2)`, [ANA, JSON.stringify(rutina)]);
await db.query(`insert into asistente_tablero (company_id, auth_user_id, rutina) values ('kallpa', $1, $2)`, [LUIS, JSON.stringify([{ id: 'luis', titulo: 'De Luis', dias: [1, 2, 3, 4, 5, 6, 7] }])]);

// Lunes 4 de enero de 2027, una semana: caja ×5, chicos ×1, equipo ×1, hora-mala ×1 (martes) = 8 de Ana; Luis 7.
const n1 = Number((await uno(`select public.asistente_rutina_generar('2027-01-04', 7) n`)).n);
ok('una semana de rutina: 8 de Ana y 7 de Luis', n1 === 15, String(n1));
const n2 = Number((await uno(`select public.asistente_rutina_generar('2027-01-04', 7) n`)).n);
ok('otra vez la misma semana: ninguno nuevo', n2 === 0, String(n2));

const caja = await uno(`select to_char(cuando at time zone 'America/Lima', 'YYYY-MM-DD HH24:MI') c, aviso_min, color, detalle, tipo, rutina_clave
  from asistente_tareas where rutina_clave = 'caja:2027-01-06'`);
ok('caja del miércoles a las 9:00 de Lima, aviso 10 min', caja?.c === '2027-01-06 09:00' && caja.aviso_min === 10 && caja.color === 'azul' && caja.detalle === 'Contar el sencillo', JSON.stringify(caja));
const chicos = await uno(`select to_char(cuando at time zone 'America/Lima', 'YYYY-MM-DD HH24:MI') c, aviso_min, color from asistente_tareas where rutina_clave like 'chicos:%'`);
ok('pagar a los chicos el viernes, sin hora ni aviso', chicos?.c === '2027-01-08 09:00' && chicos.aviso_min === null && chicos.color === 'rojo', JSON.stringify(chicos));
const eq = await uno(`select to_char(cuando at time zone 'America/Lima', 'HH24:MI') h, aviso_min, tipo, duracion_min from asistente_tareas where rutina_clave like 'equipo:%'`);
ok('la reunión del lunes: 18:30, 45 min, aviso 30', eq?.h === '18:30' && eq.tipo === 'reunion' && eq.duracion_min === 45 && eq.aviso_min === 30, JSON.stringify(eq));
const mala = await uno(`select to_char(cuando at time zone 'America/Lima', 'HH24:MI') h, aviso_min, duracion_min from asistente_tareas where rutina_clave like 'hora-mala:%'`);
ok('hora imposible: va sin hora, sin aviso ni duración', mala?.h === '09:00' && mala.aviso_min === null && mala.duracion_min === null, JSON.stringify(mala));
ok('los que no valen, no salen', Number((await uno(`select count(*) n from asistente_tareas where titulo in ('No entra', 'Nunca') or rutina_clave like 'vacio:%'`)).n) === 0);
ok('cada uno con su dueño', Number((await uno(`select count(*) n from asistente_tareas where auth_user_id = $1 and rutina_clave like 'luis:%'`, [LUIS])).n) === 7);

// El trigger de la 0007 programa el aviso de lo que sale de la rutina.
const av = await uno(`select count(*) n from panel_push_events e join asistente_tareas t on e.ref like t.id::text || ':%' where t.rutina_clave like 'caja:%' and e.estado = 'pendiente'`);
ok('los avisos de la rutina quedan programados', Number(av.n) === 5, String(av.n));

// Uno que se borra no vuelve: el cron pide solo mañana, cada día una vez (el día ya creado no se vuelve a pedir).
ok('el cron pide solo mañana', /\+ 1, 1\)/.test((await uno(`select command from cron.job where jobname = 'vendemia-asistente-rutina'`)).command));

// ── Desde el panel ──
await db.exec(`set app.miembro = 'otra';`);
ok('preparar en un negocio ajeno, no', /sin_permiso/.test((await falla(`select public.asistente_rutina_preparar('kallpa')`)) ?? ''));
await db.exec(`set app.miembro = 'kallpa';`);
const p = await falla(`select public.asistente_rutina_preparar('kallpa')`);
ok('preparar el propio, sí', !p, p ?? '');
const hoyLima = (await uno(`select (now() at time zone 'America/Lima')::date::text d`)).d;
const deLuisHoy = Number((await uno(`select count(*) n from asistente_tareas where auth_user_id = $1 and rutina_clave = 'luis:' || $2`, [LUIS, hoyLima])).n);
ok('preparar no toca la rutina de otro', deLuisHoy === 0, String(deLuisHoy));
const deAna = Number((await uno(`select count(*) n from asistente_tareas where auth_user_id = $1 and rutina_clave like '%:' || $2`, [ANA, hoyLima])).n);
const isodow = Number((await uno(`select extract(isodow from (now() at time zone 'America/Lima')::date)::int d`)).d);
// Hoy: la caja (9:00) solo si aún no pasó; lo sin hora siempre. Basta con que no truene y no duplique.
const n3 = Number((await uno(`select public.asistente_rutina_preparar('kallpa') n`)).n);
ok('preparar dos veces no duplica', n3 === 0, `hoy isodow ${isodow}, de Ana hoy ${deAna}`);

// Lo de hoy cuya hora ya pasó no se crea.
await db.query(`update asistente_tablero set rutina = $1 where auth_user_id = $2`, [JSON.stringify([{ id: 'medianoche', titulo: 'Ya pasó', dias: [1, 2, 3, 4, 5, 6, 7], hora: '00:00' }]), ANA]);
await uno(`select public.asistente_rutina_generar((now() at time zone 'America/Lima')::date, 2, 'kallpa', $1::uuid)`, [ANA]);
const pasadas = (await db.query(`select rutina_clave from asistente_tareas where rutina_clave like 'medianoche:%' order by 1`)).rows.map((r) => r.rutina_clave);
ok('la de hoy a las 00:00 no sale; la de mañana sí', pasadas.length === 1 && !pasadas[0].endsWith(hoyLima), JSON.stringify(pasadas));

ok('rutina de más de 30, no', !!(await falla(`update asistente_tablero set rutina = (select jsonb_agg(jsonb_build_object('id', 'x' || g, 'titulo', 't', 'dias', '[1]'::jsonb)) from generate_series(1, 31) g) where auth_user_id = '${ANA}'`)));

// ── Deshacer ──
const d = await corre(leer('0009_reuniones_y_rutina_deshacer.sql'));
ok('el deshacer corre', !d, d ?? '');
ok('sin columnas nuevas', Number((await uno(`select count(*) n from information_schema.columns where table_name = 'asistente_tareas' and column_name in ('tipo', 'rutina_clave')`)).n) === 0);
ok('sin trabajo de pg_cron', Number((await uno(`select count(*) n from cron.job where jobname = 'vendemia-asistente-rutina'`)).n) === 0);
const e9c = await corre(s9);
ok('y se puede volver a correr', !e9c, e9c ?? '');

console.log(fallos ? `\n${fallos} MAL` : '\ntodo bien');
process.exit(fallos ? 1 : 0);
