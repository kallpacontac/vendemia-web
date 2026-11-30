/**
 * Prueba de modules/fideliza/sql/0031 (sello NFC y constancia) contra PGlite, con 0001–0031
 * (menos 0023 y 0024, que piden tablas del bot) cargadas sobre auth.uid(), companies y memberships simulados.
 *
 *   mkdir <tmp> && cd <tmp> && npm i @electric-sql/pglite@0.5.8
 *   cp <repo>/modules/fideliza/sql/tests/pruebas_0031_pglite.mjs . && node pruebas_0031_pglite.mjs <repo>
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
// Dos veces: es idempotente.
await db.exec(sinNotify(readFileSync(dir + '0031_sello_nfc_y_racha.sql', 'utf8')));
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
insert into companies values ('c1','Kallpa',''), ('c2','Otro','');
insert into memberships values ('m1','${U}','c1','owner',null), ('m2','${U}','c2','owner',null), ('m3','${CAJERO}','c1','employee',null);`);

// Kallpa: Asistencia (visitas, niveles del mes, 12 h de espera) + línea Compra (sellos).
await q(`select loyalty_settings_save('c1', '{"slug":"kallpa-x","display_name":"Kallpa"}')`);
const tiers = [
  { at: 12, level: '5% en tu próxima membresía', gift: 'Batido', gift_count: 1 },
  { at: 16, level: '10% en tu próxima membresía', gift: 'Batido', gift_count: 1 },
  { at: 20, level: '15% en tu próxima membresía', gift: 'Batido', gift_count: 1 },
];
const asis = await v1(`select loyalty_program_save('c1', null, 'Club Kallpa', 'x', 'frequency', $1::jsonb)`,
  [JSON.stringify({ rule_type: 'visits', period: 'month', tiers, cooldown_hours: 12, reward_valid_days: 45 })]);
await q(`select loyalty_program_publish('c1', $1)`, [asis]);
await q(`select loyalty_program_line('c1', $1, null, 'Asistencia')`, [asis]);
const tienda = await v1(`select loyalty_program_save('c1', null, 'Tienda', 'x', 'repeat', $1::jsonb)`,
  [JSON.stringify({ rule_type: 'stamps', stamps_per_purchase: 1, reward_threshold: 12, reward_description: 'Un kekito' })]);
await q(`select loyalty_program_line('c1', $1, $2, 'Compra')`, [tienda, asis]);
await q(`select loyalty_program_publish('c1', $1)`, [tienda]);

// Otro negocio con su club
await q(`select loyalty_settings_save('c2', '{"slug":"otro-x","display_name":"Otro"}')`);
const p2 = await v1(`select loyalty_program_save('c2', null, 'Club Otro', 'x', 'repeat', $1::jsonb)`,
  [JSON.stringify({ rule_type: 'stamps', stamps_per_purchase: 1, reward_threshold: 8, reward_description: 'Algo' })]);
await q(`select loyalty_program_publish('c2', $1)`, [p2]);

async function tarjeta(company, nombre, tok) {
  const a = await v1(`select loyalty_member_create($1, $2, null, null, false, $3, 'panel')`, [company, nombre, clave()]);
  await q(`update loyalty_members set card_token_hash = loyalty_hash($2) where id = $1`, [a.member_id, tok]);
  return a.member_id;
}
const TOK_ANA = 'tokenanaaaaaaaaaaaaaaaaaaaaaaaaaaaa1';
const TOK_OTRO = 'tokenotroooooooooooooooooooooooooooo1';
const ANA = await tarjeta('c1', 'Ana', TOK_ANA);
const DEOTRO = await tarjeta('c2', 'Luis', TOK_OTRO);

// ═══ 1 · Configurar sellos ═══════════════════════════════════════════════════
const s1 = await v1(`select loyalty_nfc_guardar('c1', null, '{"nombre":"Fotocheck del profe"}')`);
ok('crea el sello con código y horario de fábrica (5–22, lun–sáb)', /^[A-Za-z0-9_-]{20}$/.test(s1.codigo) && s1.desde === '05:00' && s1.hasta === '22:00' && s1.dias.length === 6 && s1.program_id === null, JSON.stringify(s1));
const s2 = await v1(`select loyalty_nfc_guardar('c1', null, $1::jsonb)`, [JSON.stringify({ nombre: 'Caja cafetería', program_id: tienda, dias: [1, 2, 3, 4, 5, 6, 7], desde: '00:00', hasta: '23:59' })]);
ok('un sello para la línea Compra', s2.program_id === tienda && s2.linea === 'Compra', JSON.stringify(s2));
ok('elegir la línea principal se guarda como null', (await v1(`select loyalty_nfc_guardar('c1', $1, $2::jsonb)`, [s1.id, JSON.stringify({ program_id: asis })])).program_id === null);
ok('una línea de otro negocio no vale', /line_not_found/.test(await err(() => q(`select loyalty_nfc_guardar('c1', null, $1::jsonb)`, [JSON.stringify({ nombre: 'x', program_id: p2 })]))));
ok('hora mal escrita no vale', /invalid_input/.test(await err(() => q(`select loyalty_nfc_guardar('c1', $1, '{"desde":"25:00"}')`, [s1.id]))));
await como(CAJERO);
ok('el cajero no configura sellos', /forbidden/.test(await err(() => q(`select loyalty_nfc_listar('c1')`))));
await como(U);
ok('listar trae los dos y la constancia apagada', await (async () => { const l = await v1(`select loyalty_nfc_listar('c1')`); return l.sellos.length === 2 && l.constancia.racha === false && l.constancia.por_semana === 3; })());

// ═══ 2 · Sellar ══════════════════════════════════════════════════════════════
const lunes10 = '2026-11-30 10:00:00-05'; // lunes
const info = await v1(`select loyalty_srv_nfc_info($1)`, [s1.codigo]);
ok('info: negocio y slug', info.status === 'ok' && info.slug === 'kallpa-x' && info.sello === 'Fotocheck del profe', JSON.stringify(info));
ok('código inexistente → not_found', (await v1(`select loyalty_srv_nfc_info('noexisteeeeeeeeeeeeeee')`)).status === 'not_found');

ok('sin tarjeta → sin_tarjeta', (await v1(`select loyalty_srv_nfc_sellar($1, null, $2, $3)`, [s1.codigo, clave(), lunes10])).status === 'sin_tarjeta');
ok('tarjeta de OTRO negocio → sin_tarjeta', (await v1(`select loyalty_srv_nfc_sellar($1, $2, $3, $4)`, [s1.codigo, TOK_OTRO, clave(), lunes10])).status === 'sin_tarjeta');
ok('domingo → fuera_de_horario', (await v1(`select loyalty_srv_nfc_sellar($1, $2, $3, '2026-11-29 10:00:00-05')`, [s1.codigo, TOK_ANA, clave()])).status === 'fuera_de_horario');
ok('a las 23:00 → fuera_de_horario', (await v1(`select loyalty_srv_nfc_sellar($1, $2, $3, '2026-11-30 23:00:00-05')`, [s1.codigo, TOK_ANA, clave()])).status === 'fuera_de_horario');

const kA = clave();
let r = await v1(`select loyalty_srv_nfc_sellar($1, $2, $3, $4)`, [s1.codigo, TOK_ANA, kA, lunes10]);
ok('sella: Asistencia 1 de 12', r.status === 'created' && r.kind === 'visit' && r.member.lines[0].balance === 1 && r.person_id === ANA, JSON.stringify(r).slice(0, 300));
const tx = await q(`select source, staff_user_id, external_ref from loyalty_transactions where id = $1`, [r.transaction_id]);
ok('queda como operación «nfc», sin cajero', tx[0].source === 'nfc' && tx[0].staff_user_id === null && tx[0].external_ref === null);
ok('cuenta en el sello (usos y hoy)', await (async () => { const l = await v1(`select loyalty_nfc_listar('c1')`); const x = l.sellos.find((s) => s.id === s1.id); return x.usos === 1 && x.hoy === 1; })());
r = await v1(`select loyalty_srv_nfc_sellar($1, $2, $3, $4)`, [s1.codigo, TOK_ANA, kA, lunes10]);
ok('la misma clave otra vez → replayed, sin sumar', r.status === 'replayed' && r.member.lines[0].balance === 1);
r = await v1(`select loyalty_srv_nfc_sellar($1, $2, $3, $4)`, [s1.codigo, TOK_ANA, clave(), lunes10]);
ok('otro toque enseguida → cooldown con la hora', r.status === 'cooldown' && /\d\d\/\d\d \d\d:\d\d/.test(r.hasta) && r.member.lines[0].balance === 1, JSON.stringify(r).slice(0, 200));

r = await v1(`select loyalty_srv_nfc_sellar($1, $2, $3, $4)`, [s2.codigo, TOK_ANA, clave(), lunes10]);
ok('el sello de la cafetería suma en Compra (y crea su miembro de línea)', r.status === 'created' && r.member.lines[1].balance === 1 && r.member.lines[0].balance === 1, JSON.stringify(r.member?.lines));
r = await v1(`select loyalty_srv_nfc_sellar($1, $2, $3, $4)`, [s2.codigo, TOK_ANA, clave(), lunes10]);
ok('sin espera en la regla, el sello espera 60 min por persona', r.status === 'cooldown' && r.member.lines[1].balance === 1, JSON.stringify(r).slice(0, 200));
ok('…y en la Caja sí se puede sumar otra compra al toque', (await v1(`select loyalty_record('c1', $1, 'purchase', 0, null, null, $2, 'caja')`, [r.member.lines[1].member_id, clave()])).member.lines[1].balance === 2);
ok('el resultado trae la compañía', r.company_id === 'c1');
ok('de fábrica, 60 min de espera', s2.espera_min === 60);
ok('espera inválida no vale', /invalid_input/.test(await err(() => q(`select loyalty_nfc_guardar('c1', $1, '{"espera_min":99999}')`, [s2.id]))));
ok('sin espera (0) se guarda', (await v1(`select loyalty_nfc_guardar('c1', $1, '{"espera_min":0}')`, [s2.id])).espera_min === 0);
r = await v1(`select loyalty_srv_nfc_sellar($1, $2, $3, $4)`, [s2.codigo, TOK_ANA, clave(), lunes10]);
ok('sin espera: suma al toque (Compra 3)', r.status === 'created' && r.member.lines[1].balance === 3, JSON.stringify(r).slice(0, 200));
r = await v1(`select loyalty_srv_nfc_sellar($1, $2, $3, $4)`, [s2.codigo, TOK_ANA, clave(), lunes10]);
ok('…y otra vez (Compra 4)', r.status === 'created' && r.member.lines[1].balance === 4);
await q(`select loyalty_nfc_guardar('c1', $1, '{"espera_min":5}')`, [s2.id]);
r = await v1(`select loyalty_srv_nfc_sellar($1, $2, $3, $4)`, [s2.codigo, TOK_ANA, clave(), lunes10]);
ok('«Otro»: 5 min de espera → cooldown', r.status === 'cooldown', JSON.stringify(r).slice(0, 160));
await q(`select loyalty_nfc_guardar('c1', $1, '{"espera_min":0}')`, [s1.id]);
ok('sin espera en el sello, la regla de 12 h manda igual', (await v1(`select loyalty_srv_nfc_sellar($1, $2, $3, $4)`, [s1.codigo, TOK_ANA, clave(), lunes10])).status !== 'created');

await q(`select loyalty_nfc_guardar('c1', $1, '{"activo":false}')`, [s2.id]);
ok('apagado → inactivo', (await v1(`select loyalty_srv_nfc_sellar($1, $2, $3, $4)`, [s2.codigo, TOK_ANA, clave(), lunes10])).status === 'inactivo');
const viejo = s1.codigo;
const s1b = await v1(`select loyalty_nfc_nuevo_codigo('c1', $1)`, [s1.id]);
ok('cambiar enlace: el viejo deja de servir', s1b.codigo !== viejo && (await v1(`select loyalty_srv_nfc_info($1)`, [viejo])).status === 'not_found');
ok('clave mal formada → invalid_input', /invalid_input/.test(await err(() => q(`select loyalty_srv_nfc_sellar($1, $2, 'x', $3)`, [s1b.codigo, TOK_ANA, lunes10]))));

// ═══ 2b · El QR que cambia ═══════════════════════════════════════════════════
const qr = await v1(`select loyalty_nfc_qr('c1')`);
const sq = qr.sellos.find((x) => x.id === s1.id);
ok('la Caja recibe el q vigente (cada 30 s) de los sellos prendidos', qr.cada === 30 && qr.vence_en >= 1 && qr.vence_en <= 30 && /^[A-Za-z0-9_-]{10}$/.test(sq?.q ?? '') && !qr.sellos.some((x) => x.id === s2.id), JSON.stringify(qr));
await como(CAJERO);
ok('el cajero (profe) también puede mostrar el QR', (await v1(`select loyalty_nfc_qr('c1')`)).sellos.length === 1);
await como(U);
let pase = await v1(`select loyalty_srv_nfc_pase($1, $2)`, [s1b.codigo, sq.q]);
ok('q vigente → pase con clave', pase.status === 'ok' && /^[A-Za-z0-9_-]{20,}$/.test(pase.clave), JSON.stringify(pase));
const viejoQ = await v1(`select loyalty_nfc_q(qr_secreto, floor(extract(epoch from now()))::bigint / 30 - 6) from loyalty_nfc_sellos where id = $1`, [s1.id]);
ok('q de hace 3 minutos → qr_vencido', (await v1(`select loyalty_srv_nfc_pase($1, $2)`, [s1b.codigo, viejoQ])).status === 'qr_vencido');
const hace1 = await v1(`select loyalty_nfc_q(qr_secreto, floor(extract(epoch from now()))::bigint / 30 - 2) from loyalty_nfc_sellos where id = $1`, [s1.id]);
ok('q de hace ~1 min todavía vale (tiempo de escanear)', (await v1(`select loyalty_srv_nfc_pase($1, $2)`, [s1b.codigo, hace1])).status === 'ok');
ok('q inventado → qr_vencido', (await v1(`select loyalty_srv_nfc_pase($1, 'AAAAAAAAAA')`, [s1b.codigo])).status === 'qr_vencido');

const SOFI = await tarjeta('c1', 'Sofi', 'tokensofiiiiiiiiiiiiiiiiiiiiiiiiiii1');
ok('solo_qr se guarda', (await v1(`select loyalty_nfc_guardar('c1', $1, '{"solo_qr":true}')`, [s1.id])).solo_qr === true);
r = await v1(`select loyalty_srv_nfc_sellar($1, $2, $3, $4)`, [s1b.codigo, 'tokensofiiiiiiiiiiiiiiiiiiiiiiiiiii1', clave(), lunes10]);
ok('solo_qr: el enlace fijo (sin pase) → pide_qr', r.status === 'pide_qr', JSON.stringify(r).slice(0, 120));
r = await v1(`select loyalty_srv_nfc_sellar($1, $2, $3, $4)`, [s1b.codigo, 'tokensofiiiiiiiiiiiiiiiiiiiiiiiiiii1', pase.clave, lunes10]);
ok('solo_qr: con la clave del pase → sella', r.status === 'created' && r.person_id === SOFI, JSON.stringify(r).slice(0, 160));
ok('sin tarjeta va primero que pide_qr (para mandarlo al alta)', (await v1(`select loyalty_srv_nfc_sellar($1, null, $2, $3)`, [s1b.codigo, clave(), lunes10])).status === 'sin_tarjeta');
const otroSello = await v1(`select loyalty_nfc_guardar('c1', null, '{"nombre":"Otro","solo_qr":true}')`);
ok('un pase de otro sello no sirve', (await v1(`select loyalty_srv_nfc_sellar($1, $2, $3, $4)`, [otroSello.codigo, TOK_ANA, pase.clave, lunes10])).status === 'pide_qr');
const antes = await v1(`select qr_secreto from loyalty_nfc_sellos where id = $1`, [s1.id]);
await q(`select loyalty_nfc_nuevo_codigo('c1', $1)`, [s1.id]);
ok('cambiar enlace también cambia el secreto del QR', (await v1(`select qr_secreto from loyalty_nfc_sellos where id = $1`, [s1.id])) !== antes);
await q(`select loyalty_nfc_guardar('c1', $1, '{"solo_qr":false}')`, [s1.id]);
ok('solo_qr con valor raro no vale', /invalid_input/.test(await err(() => q(`select loyalty_nfc_guardar('c1', $1, '{"solo_qr":"si"}')`, [s1.id]))));

// ═══ 3 · Racha ═══════════════════════════════════════════════════════════════
// Bruno: visitas plantadas con fecha (las semanas empiezan en lunes, hora de Lima).
const BRUNO = await tarjeta('c1', 'Bruno', 'tokenbrunoooooooooooooooooooooooooo1');
async function visitas(member, fechas) {
  // Se siembran con fecha: la espera de 12 h (trigger de 0015) se apaga mientras tanto.
  await q(`alter table loyalty_transactions disable trigger tr_loyalty_tx_reglas`);
  for (const f of fechas) {
    const t = await v1(`select loyalty_record('c1', $1, 'visit', 0, null, null, $2, 'caja')`, [member, clave()]);
    await q(`update loyalty_transactions set created_at = $2::timestamptz where id = $1`, [t.transaction_id, f]);
  }
  await q(`alter table loyalty_transactions enable trigger tr_loyalty_tx_reglas`);
}
// semanas: 2-nov ✔ (3) · 9-nov ✔ (3) · 16-nov ✘ (1) · 23-nov ✔ (3) · 30-nov (esta): 1
await visitas(BRUNO, [
  '2026-11-02 07:00-05', '2026-11-04 07:00-05', '2026-11-06 07:00-05',
  '2026-11-09 07:00-05', '2026-11-11 07:00-05', '2026-11-13 07:00-05',
  '2026-11-17 07:00-05',
  '2026-11-23 07:00-05', '2026-11-25 07:00-05', '2026-11-27 19:00-05',
  '2026-11-30 07:00-05',
]);
let ra = await v1(`select loyalty_racha($1, 3, '2026-12-02')`, [BRUNO]);
ok('racha 3 semanas: la floja del 16-nov la tapa el comodín de noviembre', ra.racha === 3 && ra.semana === 1 && ra.cortada === 0, JSON.stringify(ra));
ok('hora de costumbre: 7 am', ra.hora === 7, JSON.stringify(ra));
ra = await v1(`select loyalty_racha($1, 4, '2026-12-02')`, [BRUNO]);
ok('con 4 por semana no hay racha', ra.racha === 0);
ra = await v1(`select loyalty_racha($1, 3, '2026-12-09')`, [BRUNO]);
ok('la semana siguiente: la del 30-nov fue floja y noviembre ya usó su comodín → cortada 3', ra.racha === 0 && ra.cortada === 3, JSON.stringify(ra));

// Una devolución deshace la visita también para la racha.
const CARLA = await tarjeta('c1', 'Carla', 'tokencarlaaaaaaaaaaaaaaaaaaaaaaaaaa1');
await visitas(CARLA, ['2026-11-16 08:00-05', '2026-11-18 08:00-05', '2026-11-20 08:00-05', '2026-11-23 08:00-05', '2026-11-25 08:00-05', '2026-11-27 08:00-05']);
ok('Carla: 2 semanas', (await v1(`select loyalty_racha($1, 3, '2026-12-01')`, [CARLA])).racha === 2);

// ═══ 4 · Avisos de constancia ════════════════════════════════════════════════
await q(`update loyalty_push_subscriptions set revoked_at = null where false`);
async function suscribir(member) {
  await q(`insert into loyalty_push_subscriptions (company_id, member_id, endpoint, p256dh, auth) values ('c1', $1::uuid, 'https://push.example/' || $1::text, 'p256dhxxxxxxxxxxxxxxxxxxxxxx', 'authxxxxxxxx')`, [member]);
  await q(`insert into loyalty_consents (company_id, member_id, channel, granted, text_version, source) values ('c1', $1, 'push', true, 'v1', 'card')`, [member]);
}
await suscribir(BRUNO); await suscribir(CARLA); await suscribir(ANA);
await q(`update loyalty_members set last_op_at = '2026-11-30 07:00-05' where id in ($1, $2, $3)`, [BRUNO, CARLA, ANA]);

ok('con la constancia apagada, nada', (await v1(`select loyalty_srv_constancia_hoy('2026-12-07 09:00-05')`)).length === 0);
await como(CAJERO);
ok('el cajero no la prende', /forbidden/.test(await err(() => q(`select loyalty_constancia_guardar('c1', '{"racha":true}')`))));
await como(U);
const cfg = await v1(`select loyalty_constancia_guardar('c1', '{"racha":true,"nivel":true,"por_semana":3,"basura":1}')`);
ok('guarda racha y nivel; ignora lo que no conoce', cfg.racha === true && cfg.nivel === true && cfg.por_semana === 3 && !('basura' in cfg));

// Lunes 7-dic: Bruno (racha 3 hasta el 23-nov, la del 30-nov floja y noviembre sin comodín) → cortada.
let hoy = await v1(`select loyalty_srv_constancia_hoy('2026-12-07 09:00-05')`);
let b = hoy.find((x) => x.member_id === BRUNO);
ok('lunes: a Bruno le llega «Tu racha llegó a 3 semanas»', b?.tipo === 'racha_cortada' && /3 semanas/.test(b.titulo), JSON.stringify(hoy));
ok('Carla: la del 30-nov floja y noviembre aún tenía su comodín → «Usamos tu comodín»', hoy.find((x) => x.member_id === CARLA)?.tipo === 'comodin', JSON.stringify(hoy));
ok('mismo día otra vez: no repite', (await v1(`select loyalty_srv_constancia_hoy('2026-12-07 15:00-05')`)).length === 0);

// Racha en riesgo: Dana con 3 semanas, esta semana 1 visita; el viernes le faltan 2 y quedan 2 días (vie, sáb).
const DANA = await tarjeta('c1', 'Dana', 'tokendanaaaaaaaaaaaaaaaaaaaaaaaaaaa1');
await visitas(DANA, ['2026-11-16 19:00-05', '2026-11-17 19:00-05', '2026-11-18 19:00-05', '2026-11-23 19:00-05', '2026-11-24 19:00-05', '2026-11-25 19:00-05', '2026-11-30 19:00-05', '2026-12-01 19:00-05', '2026-12-02 19:00-05', '2026-12-07 19:00-05']);
await suscribir(DANA);
await q(`update loyalty_members set last_op_at = '2026-12-07 19:00-05' where id = $1`, [DANA]);
ok('jueves: aún tiene margen → nada para Dana', !(await v1(`select loyalty_srv_constancia_hoy('2026-12-10 09:00-05')`)).some((x) => x.member_id === DANA));
hoy = await v1(`select loyalty_srv_constancia_hoy('2026-12-11 09:00-05')`);
const d = hoy.find((x) => x.member_id === DANA);
ok('viernes: «Tus 3 semanas siguen en pie… ¿Hoy a las 7 p. m.?»', d?.tipo === 'racha_riesgo' && /3 semanas/.test(d.titulo) && /faltan 2/.test(d.texto) && /7 p\. m\./.test(d.texto), JSON.stringify(d));

// Nivel cerca: Eva lleva 9 en diciembre (meta 12). Días de atención que quedan: del 26 al 31 = 26,28,29,30,31 → 5; faltan 3 → margen 2.
const EVA = await tarjeta('c1', 'Eva', 'tokenevaaaaaaaaaaaaaaaaaaaaaaaaaaaa1');
await suscribir(EVA);
await q(`update loyalty_members set balance = 9, period_start = '2026-12-01', last_op_at = '2026-12-24 10:00-05' where id = $1`, [EVA]);
hoy = await v1(`select loyalty_srv_constancia_hoy('2026-12-26 09:00-05')`);
const e = hoy.find((x) => x.member_id === EVA);
ok('nivel cerca: «Te faltan 3 para tu siguiente nivel», con lo que gana', e?.tipo === 'nivel_cerca' && /faltan 3/.test(e.titulo) && /5% en tu próxima membresía/.test(e.texto), JSON.stringify(e));
ok('al día siguiente (margen 1) no repite el «cerca»', !(await v1(`select loyalty_srv_constancia_hoy('2026-12-28 09:00-05')`)).some((x) => x.member_id === EVA));
hoy = await v1(`select loyalty_srv_constancia_hoy('2026-12-29 09:00-05')`);
ok('margen 0: «Último empujón»', hoy.find((x) => x.member_id === EVA)?.titulo?.startsWith('Último empujón'), JSON.stringify(hoy));
ok('domingo (día cerrado): nada', (await v1(`select loyalty_srv_constancia_hoy('2026-12-27 09:00-05')`)).length === 0);
ok('tope: como mucho 3 por semana por persona', (await v1(`select max(n)::int from (select count(*) n from loyalty_constancia_envios group by member_id, date_trunc('week', created_at at time zone 'America/Lima')) x`)) <= 3);

// Sin avisos aceptados → no se elige (no gasta el aviso del día).
const FER = await tarjeta('c1', 'Fer', 'tokenferrrrrrrrrrrrrrrrrrrrrrrrrrrr1');
await q(`update loyalty_members set balance = 9, period_start = '2026-12-01', last_op_at = '2026-12-24 10:00-05' where id = $1`, [FER]);
ok('sin avisos aceptados no se elige', !(await v1(`select loyalty_srv_constancia_hoy('2026-12-26 09:00-05')`)).some((x) => x.member_id === FER));

// srv_racha para el aviso del sello
ok('srv_racha con la racha prendida', (await v1(`select loyalty_srv_racha('c1', $1)`, [BRUNO])).activa === true);
await q(`select loyalty_constancia_guardar('c1', '{"racha":false}')`);
ok('srv_racha apagada', (await v1(`select loyalty_srv_racha('c1', $1)`, [BRUNO])).activa === false);

console.log(fallos ? `\n${fallos} FALLO(S)` : '\nTodo bien');
process.exit(fallos ? 1 : 0);
