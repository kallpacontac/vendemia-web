/**
 * Prueba de modules/fideliza/sql/0032 (hasta N dentro de la espera) contra PGlite, con 0001–0031
 * (menos 0023 y 0024, que piden tablas del bot) cargadas sobre auth.uid(), companies y memberships simulados.
 *
 *   mkdir <tmp> && cd <tmp> && npm i @electric-sql/pglite@0.5.8
 *   cp <repo>/modules/fideliza/sql/tests/pruebas_0032_pglite.mjs . && node pruebas_0032_pglite.mjs <repo>
 */
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
const repo = process.argv[2];
const dir = `${repo}/modules/fideliza/sql/`;
const sinNotify = (s) => s.replace(/notify pgrst[^;]*;/g, '');

const db = new PGlite();
await db.exec(`
create role anon; create role authenticated; create role service_role;
create schema auth; create schema extensions;
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('t.uid', true), '')::uuid $$;
create function auth.role() returns text language sql stable as $$ select 'authenticated' $$;
create function auth.jwt() returns jsonb language sql stable as $$ select '{}'::jsonb $$;
create table public.companies (id text primary key, name text, owner_phone text);
create table public.platform_admins (auth_user_id text primary key);
create table public.memberships (id text primary key, auth_user_id text, company_id text, role text, employee_id text);
`);
// 0023 y 0024 tocan tablas del bot (leads, citas) que aquí no existen: no hacen falta para 0031.
const fuera = new Set([23, 24]);
for (const f of readdirSync(dir).filter((f) => /^\d{4}_[a-z0-9_]+\.sql$/.test(f) && !/deshacer/.test(f) && Number(f.slice(0, 4)) <= 31 && !fuera.has(Number(f.slice(0, 4)))).sort()) {
  try { await db.exec(sinNotify(readFileSync(dir + f, 'utf8'))); } catch (e) { console.log('FALLA', f, '→', e.message); throw e; }
}
await db.exec(`create or replace function public.loyalty_srv_check() returns void language sql as $$ select $$;`);

let fallos = 0;
const ok = (n, c, extra = '') => { if (!c) fallos++; console.log(c ? 'ok  ' : 'MAL ', n, c ? '' : extra); };
const q = async (s, p) => (await db.query(s, p)).rows;
const v1 = async (s, p) => Object.values((await q(s, p))[0])[0];
const err = async (f) => { try { await f(); return ''; } catch (e) { return e.message; } };
const U = '11111111-1111-1111-1111-111111111111';
const CAJERO = '33333333-3333-3333-3333-333333333333';
let k = 0;
const clave = () => 'clave-prueba-' + String(++k).padStart(6, '0');
const como = (uid) => db.exec(`select set_config('t.uid', '${uid}', false)`);

await db.exec(`select set_config('t.uid', '${U}', false);
insert into companies values ('kallpa','Kallpa',''), ('c2','Otro','');
insert into memberships values ('m1','${U}','kallpa','owner',null), ('m2','${U}','c2','owner',null), ('m3','${CAJERO}','kallpa','employee',null);`);

// Kallpa: Asistencia (visitas, niveles del mes, 12 h de espera) + línea Compra (sellos).
await q(`select loyalty_settings_save('kallpa', '{"slug":"kallpa-x","display_name":"Kallpa"}')`);
const tiers = [
  { at: 12, level: '5% en tu próxima membresía', gift: 'Batido', gift_count: 1 },
  { at: 16, level: '10% en tu próxima membresía', gift: 'Batido', gift_count: 1 },
  { at: 20, level: '15% en tu próxima membresía', gift: 'Batido', gift_count: 1 },
];
const asis = await v1(`select loyalty_program_save('kallpa', null, 'Club Kallpa', 'x', 'frequency', $1::jsonb)`,
  [JSON.stringify({ rule_type: 'visits', period: 'month', tiers, cooldown_hours: 12, reward_valid_days: 45 })]);
await q(`select loyalty_program_publish('kallpa', $1)`, [asis]);
await q(`select loyalty_program_line('kallpa', $1, null, 'Asistencia')`, [asis]);
const tienda = await v1(`select loyalty_program_save('kallpa', null, 'Tienda', 'x', 'repeat', $1::jsonb)`,
  [JSON.stringify({ rule_type: 'stamps', stamps_per_purchase: 1, reward_threshold: 12, reward_description: 'Un kekito' })]);
await q(`select loyalty_program_line('kallpa', $1, $2, 'Compra')`, [tienda, asis]);
await q(`select loyalty_program_publish('kallpa', $1)`, [tienda]);

const S32 = sinNotify(readFileSync(dir + '0032_varias_por_espera.sql', 'utf8'));
const D32 = sinNotify(readFileSync(dir + '0032_varias_por_espera_deshacer.sql', 'utf8'));
// Un segundo negocio con la misma regla: no debe cambiar.
await q(`select loyalty_settings_save('c2', '{"slug":"otro-x","display_name":"Otro"}')`);
const p2 = await v1(`select loyalty_program_save('c2', null, 'Club Otro', 'x', 'repeat', $1::jsonb)`,
  [JSON.stringify({ rule_type: 'stamps', stamps_per_purchase: 1, reward_threshold: 8, reward_description: 'Algo', cooldown_hours: 12 })]);
await q(`select loyalty_program_publish('c2', $1)`, [p2]);
const alta = async (c, n, tok) => {
  const a = await v1(`select loyalty_member_create($1, $2, null, null, false, $3, 'panel')`, [c, n, clave()]);
  if (tok) await q(`update loyalty_members set card_token_hash = loyalty_hash($2::text) where id = $1::uuid`, [a.member_id, tok]);
  return a.member_id;
};
// Se siembra una visita de hace X horas con el trigger apagado (la base real ya las tiene).
const hace = async (c, prog, m, horas, kind = 'visit') => {
  await db.exec('alter table loyalty_transactions disable trigger tr_loyalty_tx_reglas');
  await q(`insert into loyalty_transactions (company_id, program_id, version_id, member_id, kind, source, idempotency_key, request_hash, amount_cents, units, created_at)
           select $1::text, $2::uuid, current_version_id, $3::uuid, $4::text, 'cashier', $5::text, 'x', 0, 1, now() - make_interval(mins => $6::int) from loyalty_programs where id = $2::uuid`,
    [c, prog, m, kind, clave(), Math.round(horas * 60)]);
  await db.exec('alter table loyalty_transactions enable trigger tr_loyalty_tx_reglas');
};
const marca = (c, m, kind = 'visit') => q(FIRMA, [c, m, kind, clave()]);
const FIRMA = `select loyalty_record(p_company => $1, p_member => $2::uuid, p_kind => $3, p_idempotency_key => $4, p_amount_cents => 0, p_location => null, p_external_ref => null, p_source => 'cashier')`;
const sello = await v1(`select loyalty_nfc_guardar('kallpa', null, '{"nombre":"Fotocheck","desde":"00:00","hasta":"23:59","dias":[1,2,3,4,5,6,7],"espera_min":0}'::jsonb)`);

const alta6 = async () => { const m = await alta('kallpa', 'Seis'); await hace('kallpa', asis, m, 11); return m; };
const ana = await alta('kallpa', 'Ana', 'A'.repeat(40));
await hace('kallpa', asis, ana, 11);
ok('ANTES: marcó hace 11 h y no deja (lo de Luis)', /cooldown/.test(await err(() => marca('kallpa', ana))));

await db.exec(S32);
const r2 = (await db.exec(S32)).at(-1).rows;
console.log(r2);
ok('se corre dos veces y nadie cambia: 1 vez', r2.length === 2 && r2.every((x) => x.veces === 1 && x.en_horas === 12));
ok('recién corrida, Kallpa sigue igual', /cooldown/.test(await err(() => marca('kallpa', ana))));

// El dueño lo elige en el panel.
const espera = (c, prog, h, n) => v1(`select loyalty_espera_guardar($1, $2::uuid, $3::int, $4::int)`, [c, prog, h, n]);
const estado = async (prog) => (await q(`select p.cooldown_max m, v.cooldown_hours h, p.draft ->> 'cooldown_hours' dh, p.draft ->> 'cooldown_max' dm, p.draft -> 'tiers' is not null t from loyalty_programs p join loyalty_program_versions v on v.id = p.current_version_id where p.id = $1`, [prog]))[0];
await como(CAJERO);
ok('un cajero no puede cambiarla', (await err(() => espera('kallpa', asis, 12, 3))) !== '');
await como(U);
ok('0 veces, 21 veces, 0 h y 169 h no valen', (await Promise.all([[12, 0], [12, 21], [0, 1], [169, 1]].map(([h, n]) => err(() => espera('kallpa', asis, h, n))))).every((e) => /invalid_rule/.test(e)));
ok('no se puede tocar la tarjeta de otro negocio', /not_found/.test(await err(() => espera('c2', asis, 12, 3))));
await espera('kallpa', asis, 6, 1);
const seis = await alta6();
ok('1 vez cada 6 h: marcó hace 11 h → deja', (await err(() => marca('kallpa', seis))) === '');
await espera('kallpa', asis, null, 5);
let e1 = await estado(asis);
ok('sin espera: se guarda sin horas y con 1 vez', e1.h === null && e1.m === 1);
await espera('kallpa', asis, 12, 3);
e1 = await estado(asis);
ok('12 h y 3 veces: versión, tarjeta y borrador de acuerdo; los niveles siguen', e1.h === 12 && e1.m === 3 && e1.dh === '12' && e1.dm === '3' && e1.t);
ok('marcó hace 11 h → ya deja', (await err(() => marca('kallpa', ana))) === '');
ok('3.ª en 12 h → deja', (await err(() => marca('kallpa', ana))) === '');
let det = '';
try { await marca('kallpa', ana); } catch (e) { det = `${e.message}|${e.detail}`; }
const libre = await v1(`select to_char((min(created_at) + interval '12 hours') at time zone 'America/Lima', 'DD/MM HH24:MI') from loyalty_transactions where member_id = $1`, [ana]);
ok('4.ª → se bloquea', /cooldown/.test(det), det);
ok('y dice la hora en que se libera el primer lugar', det.endsWith(libre), `${det} / ${libre}`);

const tres = await alta('kallpa', 'Tres');
for (let i = 1; i <= 3; i++) ok(`tres seguidas: la ${i}.ª deja`, (await err(() => marca('kallpa', tres))) === '');
ok('la 4.ª seguida se bloquea', /cooldown/.test(await err(() => marca('kallpa', tres))));
const ult = await v1(`select id from loyalty_transactions where member_id = $1 order by created_at desc limit 1`, [tres]);
await q(`select loyalty_refund($1, $2::uuid, null, $3, $4)`, ['kallpa', ult, 'me equivoqué', clave()]);
ok('si se deshace una, vuelve a haber lugar', (await err(() => marca('kallpa', tres))) === '');

// El sello tiene su propia espera entre toques.
await q(`select loyalty_nfc_guardar('kallpa', id, '{"espera_min":60}'::jsonb) from loyalty_nfc_sellos where company_id = 'kallpa'`);
const cod = await v1(`select codigo from loyalty_nfc_sellos where company_id = 'kallpa'`);
const eva = await alta('kallpa', 'Eva', 'E'.repeat(40));
await hace('kallpa', asis, eva, 11);
const toque = () => v1(`select loyalty_srv_nfc_sellar($1, $2, $3)`, [cod, 'E'.repeat(40), clave() + 'xx']);
ok('fotocheck: marcó hace 11 h → suma', (await toque()).status === 'created');
ok('fotocheck: otro toque enseguida → no suma', (await toque()).status === 'cooldown');

const beto = await alta('c2', 'Beto');
ok('otro negocio: la 1.ª deja', (await err(() => marca('c2', beto, 'purchase'))) === '');
ok('otro negocio: la 2.ª se bloquea, como siempre', /cooldown/.test(await err(() => marca('c2', beto, 'purchase'))));

await q(`select loyalty_program_publish('kallpa', $1)`, [asis]).catch((e) => console.log('publicar:', e.message));
ok('volver a publicar no lo quita', (await estado(asis)).m === 3 && (await estado(asis)).h === 12);
const b2 = { rule_type: 'stamps', stamps_per_purchase: 1, reward_threshold: 8, reward_description: 'Algo', cooldown_hours: 24 };
await q(`select loyalty_program_save('c2', $1, 'Club Otro', 'x', 'repeat', $2::jsonb)`, [p2, JSON.stringify({ ...b2, cooldown_max: 2 })]);
ok('guardar el borrador no cambia nada hasta publicar', (await estado(p2)).m === 1);
await q(`select loyalty_program_publish('c2', $1)`, [p2]);
ok('publicar aplica las veces del borrador', (await estado(p2)).m === 2 && (await estado(p2)).h === 24);
ok('y ahora deja la 2.ª', (await err(() => marca('c2', beto, 'purchase'))) === '');
ok('pero no la 3.ª', /cooldown/.test(await err(() => marca('c2', beto, 'purchase'))));
await q(`select loyalty_program_save('c2', $1, 'Club Otro', 'x', 'repeat', $2::jsonb)`, [p2, JSON.stringify(b2)]);
await q(`select loyalty_program_publish('c2', $1)`, [p2]);
ok('publicar sin ese dato lo conserva', (await estado(p2)).m === 2);

await db.exec(D32);
ok('deshacer: vuelve a bloquear la 2.ª', /cooldown/.test(await err(() => marca('kallpa', eva))));
await db.exec(S32);
await espera('kallpa', asis, 12, 3);
ok('y se puede volver a aplicar', (await estado(asis)).m === 3);
console.log(fallos ? `\n${fallos} MAL` : '\nTodo bien');
process.exit(fallos ? 1 : 0);
