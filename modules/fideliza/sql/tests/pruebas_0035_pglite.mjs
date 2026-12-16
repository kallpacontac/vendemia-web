/**
 * Prueba de modules/fideliza/sql/0035 (tarjeta guardada, su sello de regalo y «a cuántos puedes
 * avisar») contra PGlite, con 0001–0033 (menos 0023 y 0024, que piden tablas del bot).
 *
 *   mkdir <tmp> && cd <tmp> && npm i @electric-sql/pglite@0.5.8
 *   cp <repo>/modules/fideliza/sql/tests/pruebas_0035_pglite.mjs . && node pruebas_0035_pglite.mjs <repo>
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
const ficheros = readdirSync(dir).filter((f) => /^\d{4}_[a-z0-9_]+\.sql$/.test(f) && !/deshacer/.test(f)).sort();
for (const f of ficheros.filter((f) => Number(f.slice(0, 4)) <= 33 && !/^(0023|0024)/.test(f))) {
  try { await db.exec(sinNotify(readFileSync(dir + f, 'utf8'))); } catch (e) { console.log('FALLA', f, '→', e.message); throw e; }
}
await db.exec(`create or replace function public.loyalty_srv_check() returns void language sql as $$ select $$;`);

let fallos = 0;
const ok = (n, c, extra = '') => { if (!c) fallos++; console.log(c ? 'ok  ' : 'MAL ', n, c ? '' : extra); };
const q = async (s, p) => (await db.query(s, p)).rows;
const v1 = async (s, p) => Object.values((await q(s, p))[0])[0];
const err = async (f) => { try { await f(); return ''; } catch (e) { return e.message; } };
const U = '11111111-1111-1111-1111-111111111111';
const ANALISTA = '44444444-4444-4444-4444-444444444444';
let k = 0;
const clave = () => 'clave-prueba-' + (++k);
const calle = async (f) => {
  await db.exec(`select set_config('t.uid', '', false), set_config('request.headers', '{"x":"1"}', false)`);
  try { return await f(); } finally { await db.exec(`select set_config('t.uid', '${U}', false), set_config('request.headers', '', false)`); }
};

await db.exec(`select set_config('t.uid', '${U}', false);
insert into companies values ('c1','Barbería Norte','');
insert into memberships values ('m1','${U}','c1','owner',null);`);
await q(`select loyalty_settings_save('c1', '{"slug":"barberia-norte","display_name":"Barbería Norte"}')`);
const prog = await v1(`select loyalty_program_save('c1', null, 'Club Norte', 'x', 'repeat', $1::jsonb)`,
  [JSON.stringify({ rule_type: 'stamps', stamps_per_purchase: 1, reward_threshold: 3, reward_description: 'Corte gratis' })]);
await q(`select loyalty_program_publish('c1', $1)`, [prog]);

const m35 = sinNotify(readFileSync(dir + '0035_tarjeta_guardada.sql', 'utf8'));
await db.exec(m35);
await db.exec(m35); // idempotente

const alta = (nombre, tel) => calle(async () => {
  const r = await v1(`select loyalty_srv_join('barberia-norte', $1, null, $2)`, [nombre, clave()]);
  if (tel) await q(`select loyalty_srv_card_action($1, 'contact', $2::jsonb)`, [r.card_token, JSON.stringify({ phone: tel })]);
  const id = await v1(`select id from loyalty_members where card_token_hash = loyalty_hash($1)`, [r.card_token]);
  return { token: r.card_token, id };
});
const guardada = (t, via) => calle(() => v1(`select loyalty_srv_tarjeta_guardada($1, $2)`, [t, via]));
const estado = (t) => calle(() => v1(`select loyalty_srv_guardar_estado($1)`, [t]));
const saldo = (id) => v1(`select balance from loyalty_members where id = $1`, [id]);
const regalo = (on) => q(`update loyalty_settings set page_style = coalesce(page_style, '{}'::jsonb) || jsonb_build_object('regalo_guardar', $1::boolean) where company_id = 'c1'`, [on]);
const cuadra = async () => (await v1(`select loyalty_reconcile('c1', false)`)).mismatches.length === 0;
const sello = (id) => q(`select loyalty_record('c1', $1, 'purchase', 3000, null, null, $2, 'caja')`, [id, clave()]);
const alcance = () => v1(`select loyalty_alcance('c1')`);

// ═══ 1 · Apagado de fábrica ══════════════════════════════════════════════════
const ana = await alta('Ana', '+51911111111');
let e = await estado(ana.token);
ok('de fábrica no hay regalo', e.status === 'ok' && e.regalo === false && e.regalo_dado === false && e.guardada.length === 0, JSON.stringify(e));
let r = await guardada(ana.token, 'app');
ok('instalada sin regalo: se anota y no suma', r.status === 'ok' && r.regalo === false && (await saldo(ana.id)) === 0, JSON.stringify(r));
ok('queda anotada como app', JSON.stringify((await estado(ana.token)).guardada) === '["app"]');
r = await guardada(ana.token, 'app');
ok('anotarla dos veces no duplica', r.status === 'ok' && (await v1(`select count(*)::int from loyalty_tarjeta_guardada where member_id = $1`, [ana.id])) === 1);
ok('una vía inventada no', (await guardada(ana.token, 'sms')).status === 'invalido');
ok('un token que no existe no', (await guardada('x'.repeat(40), 'app')).status === 'not_found');

// ═══ 2 · Prendido: un sello, una sola vez ════════════════════════════════════
await regalo(true);
e = await estado(ana.token);
ok('prendido: la tarjeta lo sabe', e.regalo === true && e.regalo_dado === false);
r = await guardada(ana.token, 'app');
ok('ahora sí: 1 sello', r.regalo === true && r.balance === 1 && (await saldo(ana.id)) === 1, JSON.stringify(r));
ok('es un ajuste «guardar» en el libro', (await v1(`select count(*)::int from loyalty_ledger where member_id = $1 and kind = 'adjust' and created_by = 'guardar' and units = 1`, [ana.id])) === 1);
r = await guardada(ana.token, 'wallet');
ok('guardarla también en Wallet no da otro', r.regalo === false && (await saldo(ana.id)) === 1);
ok('la tarjeta sabe que ya lo recibió', (await estado(ana.token)).regalo_dado === true);
ok('los saldos cuadran', await cuadra());

// ═══ 3 · Mismo celular, otra tarjeta: no hay segundo regalo ══════════════════
await q(`update loyalty_members set status = 'deleted', deleted_at = now() where id = $1`, [ana.id]);
await q(`delete from loyalty_contacts where member_id = $1`, [ana.id]);
const ana2 = await alta('Ana otra vez', '+51911111111');
ok('la nueva tarjeta ya cuenta como regalada', (await estado(ana2.token)).regalo_dado === true);
r = await guardada(ana2.token, 'wallet');
ok('con el mismo número no se repite', r.regalo === false && (await saldo(ana2.id)) === 0, JSON.stringify(r));

// ═══ 4 · Sin celular (tarjeta del panel), y el sello que completa la tarjeta ══
const sinTel = await v1(`select loyalty_member_create('c1', 'Sin número', null, null, false, $1, 'panel')`, [clave()]);
r = await guardada(sinTel.card_token, 'app');
ok('sin celular también recibe su sello', r.regalo === true && (await saldo(sinTel.member_id)) === 1);
const beto = await alta('Beto', '+51922222222');
await sello(beto.id); await sello(beto.id);
r = await guardada(beto.token, 'wallet');
const premios = await q(`select status from loyalty_rewards where member_id = $1`, [beto.id]);
ok('si completa la tarjeta, gana su premio', r.regalo === true && premios.length === 1 && premios[0].status === 'available', JSON.stringify({ r, premios }));
ok('y los saldos siguen cuadrando', await cuadra());

// ═══ 5 · Tarjeta suspendida ══════════════════════════════════════════════════
const caro = await alta('Caro', '+51933333333');
await q(`update loyalty_members set status = 'suspended', suspended_at = now() where id = $1`, [caro.id]);
ok('suspendida: ni se anota ni regala', (await guardada(caro.token, 'app')).status === 'not_found' && (await saldo(caro.id)) === 0);

// ═══ 6 · «Trae a un amigo» no lo cuenta como visita ══════════════════════════
await regalo(false);
await q(`select loyalty_amigos_guardar('c1', $1::jsonb)`, [JSON.stringify({ activo: true, cada: 2, premio: 'Corte clásico', regalo_tipo: 'nada', sello_amigo: true })]);
const diego = await alta('Diego', '+51944444444');
const cod = (await calle(() => v1(`select loyalty_srv_tarjeta_extras($1)`, [diego.token]))).amigos.codigo;
const eva = await alta('Eva', '+51955555555');
await calle(() => q(`select loyalty_srv_amigo_anotar($1, $2)`, [eva.token, cod]));
await regalo(true);
r = await guardada(eva.token, 'app');
ok('Eva recibe su sello por guardarla', r.regalo === true);
ok('pero no cuenta como su visita: Diego no gana nada', (await v1(`select estado from loyalty_amigos where invitado_id = $1`, [eva.id])) === 'espera' && (await saldo(diego.id)) === 0);
await sello(eva.id);
ok('cuando viene de verdad, sí', (await v1(`select estado from loyalty_amigos where invitado_id = $1`, [eva.id])) === 'contado' && (await saldo(diego.id)) === 1);

// ═══ 7 · A cuántos puedes avisar ═════════════════════════════════════════════
await calle(async () => {
  await q(`select loyalty_srv_card_action($1, 'consent', '{"channel":"push","granted":true,"text_version":"push-v1"}'::jsonb)`, [beto.token]);
  await q(`select loyalty_srv_card_action($1, 'push_subscribe', $2::jsonb)`, [beto.token, JSON.stringify({ endpoint: 'https://push.example/1', p256dh: 'p'.repeat(40), auth: 'a'.repeat(16) })]);
  // Diego dio permiso pero su teléfono no quedó suscrito: no cuenta.
  await q(`select loyalty_srv_card_action($1, 'consent', '{"channel":"push","granted":true,"text_version":"push-v1"}'::jsonb)`, [diego.token]);
});
let a = await alcance();
// Activas: ana2, sinTel, beto, diego, eva = 5 (ana borrada, caro suspendida).
ok('cuenta solo tarjetas activas', a.total === 5, JSON.stringify(a));
ok('avisos = permiso + teléfono suscrito', a.avisos === 1, JSON.stringify(a));
ok('Wallet y app por separado', a.wallet === 2 && a.app === 2, JSON.stringify(a)); // wallet: ana2, beto · app: sinTel, eva
ok('guardada = Wallet o app', a.guardada === 4);
ok('puedes avisar = avisos o Wallet', a.alcanzables === 2, JSON.stringify(a)); // beto (los dos), ana2 (wallet)
ok('dice si el regalo está prendido y cuántos se dieron', a.regalo === true && a.regalos_dados === 4, JSON.stringify(a));
await q(`insert into memberships values ('m9','${ANALISTA}','c2','owner',null)`);
await db.exec(`select set_config('t.uid', '${ANALISTA}', false)`);
ok('otro negocio no lo puede leer', (await err(alcance)) !== '');
await db.exec(`select set_config('t.uid', '${U}', false)`);

// ═══ 8 · Niveles del mes: sin sello de regalo ════════════════════════════════
await db.exec(`alter table loyalty_program_versions drop constraint if exists loyalty_versions_period_ck;
update loyalty_program_versions set period = 'month' where id = (select current_version_id from loyalty_programs where id = '${prog}')`);
const fio = await alta('Fio', '+51966666666');
ok('con niveles del mes no se promete', (await estado(fio.token)).regalo === false);
ok('ni se da', (await guardada(fio.token, 'app')).regalo === false && (await saldo(fio.id)) === 0);

// ═══ 9 · Deshacer ════════════════════════════════════════════════════════════
await db.exec(sinNotify(readFileSync(dir + '0035_tarjeta_guardada_deshacer.sql', 'utf8')));
ok('deshacer quita las funciones', (await v1(`select to_regprocedure('public.loyalty_alcance(text)')`)) === null);
ok('y los sellos dados se quedan', (await saldo(sinTel.member_id)) === 1);
await db.exec(m35);
ok('y la 0035 se puede volver a correr', (await alcance()).total === 6);

console.log(fallos ? `\n${fallos} FALLOS` : '\nTODAS LAS PRUEBAS PASARON');
process.exit(fallos ? 1 : 0);
