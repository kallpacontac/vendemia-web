/**
 * Prueba de modules/fideliza/sql/0033 («Regala una visita» y el celular que ya tiene tarjeta) contra
 * PGlite, con 0001–0030 (menos 0023 y 0024, que piden tablas del bot) y SIN la 0031 ni la 0032.
 *
 *   mkdir <tmp> && cd <tmp> && npm i @electric-sql/pglite@0.5.8
 *   cp <repo>/modules/fideliza/sql/tests/pruebas_0033_pglite.mjs . && node pruebas_0033_pglite.mjs <repo>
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
for (const f of ficheros.filter((f) => Number(f.slice(0, 4)) <= 30 && !/^(0023|0024)/.test(f))) {
  try { await db.exec(sinNotify(readFileSync(dir + f, 'utf8'))); } catch (e) { console.log('FALLA', f, '→', e.message); throw e; }
}
await db.exec(`create or replace function public.loyalty_srv_check() returns void language sql as $$ select $$;`);

let fallos = 0;
const ok = (n, c, extra = '') => { if (!c) fallos++; console.log(c ? 'ok  ' : 'MAL ', n, c ? '' : extra); };
const q = async (s, p) => (await db.query(s, p)).rows;
const v1 = async (s, p) => Object.values((await q(s, p))[0])[0];
const err = async (f) => { try { await f(); return ''; } catch (e) { return e.message; } };
const U = '11111111-1111-1111-1111-111111111111';
const CAJERA = '33333333-3333-3333-3333-333333333333';
let k = 0;
const clave = () => 'clave-prueba-' + (++k);
const como = (uid) => db.exec(`select set_config('t.uid', '${uid}', false)`);
/** Como la página pública: por la API y sin usuario. */
const calle = async (f) => {
  await db.exec(`select set_config('t.uid', '', false), set_config('request.headers', '{"x":"1"}', false)`);
  try { return await f(); } finally { await db.exec(`select set_config('t.uid', '${U}', false), set_config('request.headers', '', false)`); }
};

await db.exec(`select set_config('t.uid', '${U}', false);
insert into companies values ('c1','Barbería Norte','');
insert into memberships values ('m1','${U}','c1','owner',null), ('m2','${CAJERA}','c1','employee',null);`);
await q(`select loyalty_settings_save('c1', '{"slug":"barberia-norte","display_name":"Barbería Norte"}')`);
const prog = await v1(`select loyalty_program_save('c1', null, 'Club Norte', 'x', 'repeat', $1::jsonb)`,
  [JSON.stringify({ rule_type: 'stamps', stamps_per_purchase: 1, reward_threshold: 3, reward_description: 'Corte gratis' })]);
await q(`select loyalty_program_publish('c1', $1)`, [prog]);

const crear = (n, t) => v1(`select loyalty_member_create('c1', $1, $2, null, false, $3, 'panel')`, [n, t, clave()]);
const guardar = (d) => v1(`select loyalty_amigos_guardar('c1', $1::jsonb)`, [JSON.stringify(d)]);
const leer = () => v1(`select loyalty_amigos_leer('c1')`);
const extras = (t) => v1(`select loyalty_srv_tarjeta_extras($1)`, [t]);
const invita = (c) => v1(`select loyalty_srv_amigos_invita('barberia-norte', $1)`, [c]);
const saldo = (id) => v1(`select balance from loyalty_members where id = $1`, [id]);
const alta = (nombre, tel, codigo) => calle(async () => {
  const r = await v1(`select loyalty_srv_join('barberia-norte', $1, null, $2)`, [nombre, clave()]);
  const contacto = await err(() => q(`select loyalty_srv_card_action($1, 'contact', $2::jsonb)`, [r.card_token, JSON.stringify({ phone: tel })]));
  const anotar = codigo ? await v1(`select loyalty_srv_amigo_anotar($1, $2)`, [r.card_token, codigo]) : null;
  const id = await v1(`select id from loyalty_members where card_token_hash = loyalty_hash($1)`, [r.card_token]);
  return { token: r.card_token, id, anotar, contacto };
});
const sello = (id) => q(`select loyalty_record('c1', $1, 'purchase', 3000, null, null, $2, 'caja')`, [id, clave()]);
const restar = (id) => q(`select loyalty_adjust('c1', $1, -1, 'Se marcó por error', $2)`, [id, clave()]);
const premios = (id, origen) => q(`select id, status, description, expires_at from loyalty_rewards where member_id = $1 and origen is not distinct from $2 order by issued_at, id`, [id, origen]);
const cuadra = async () => (await v1(`select loyalty_reconcile('c1', false)`)).mismatches.length === 0;

// ═══ 0 · Con lo guardado ANTES de la 0033 ════════════════════════════════════
const diego = await crear('Diego Ramos', '+51911111111');
await guardar({ activo: true, cada: 2, premio: 'Corte clásico', regalo: true });
const COD0 = (await extras(diego.card_token)).amigos.codigo;
const antigua = await alta('Antigua', '+51900000001', COD0);
ok('antes de la 0033 la invitación se anota', antigua.anotar.status === 'anotado');
const m33 = sinNotify(readFileSync(dir + '0033_regala_una_visita.sql', 'utf8'));
await db.exec(m33);
await db.exec(m33); // idempotente
let c = await leer();
ok('lo guardado antes sigue: 1 sello', c.regalo_tipo === 'sello' && c.regalo === true && c.activo && c.cada === 2 && c.vale_color === 'marca' && c.sello_posible === true, JSON.stringify(c));
ok('la invitación de antes recibe su huella', (await v1(`select huella ~ '^[0-9a-f]{64}$' from loyalty_amigos where invitado_id = $1`, [antigua.id])) === true);
c = await guardar({ activo: true, cada: 2, premio: 'Corte clásico', regalo: false });
ok('la pantalla de antes sigue guardando', c.regalo_tipo === 'nada');

// ═══ 1 · Configuración ═══════════════════════════════════════════════════════
const base = { activo: true, cada: 2, premio: 'Corte clásico', regalo_dias: 30, sello_amigo: false, vale_color: 'marca' };
ok('descuento sin monto no', /invalid_settings/.test(await err(() => guardar({ ...base, regalo_tipo: 'monto' }))));
ok('150 % no', /invalid_settings/.test(await err(() => guardar({ ...base, regalo_tipo: 'porcentaje', regalo_valor: 150 }))));
ok('otro regalo sin escribirlo no', /invalid_settings/.test(await err(() => guardar({ ...base, regalo_tipo: 'otro', regalo_texto: ' ' }))));
ok('un color inventado no', /invalid_settings/.test(await err(() => guardar({ ...base, regalo_tipo: 'nada', vale_color: 'url(x)' }))));
ok('el monto en letras no', /invalid_settings/.test(await err(() => guardar({ ...base, regalo_tipo: 'monto', regalo_valor: 'seis' }))));
c = await guardar({ ...base, regalo_tipo: 'monto', regalo_valor: 6.5, vale_color: '#AA3355' });
ok('S/ 6.50 se guarda y se lee', c.regalo_valor === 6.5 && c.vale_color === '#AA3355' && (await v1(`select loyalty_regalo_de('c1')`)) === 'S/ 6.50 de descuento', JSON.stringify(c));
await guardar({ ...base, regalo_tipo: 'porcentaje', regalo_valor: 20 });
ok('20 %', (await v1(`select loyalty_regalo_de('c1')`)) === '20 % de descuento');
await guardar({ ...base, regalo_tipo: 'item', regalo_texto: 'Perfilado de cejas', regalo_catalogo_id: 'svc-9' });
ok('un servicio', (await v1(`select loyalty_regalo_de('c1')`)) === 'Perfilado de cejas');

// ═══ 2 · El vale en la tarjeta y en la página ════════════════════════════════
await guardar({ ...base, regalo_tipo: 'monto', regalo_valor: 6, sello_amigo: true });
let e = (await extras(diego.card_token)).amigos;
const COD = e.codigo;
ok('la tarjeta dice qué regala y qué gana', e.regalo_texto === 'S/ 6 de descuento' && e.sello_amigo === true && e.vale_color === 'marca', JSON.stringify(e));
ok('la lista de amigos: nombre y si vino', e.lista.length === 1 && e.lista[0].nombre === 'Antigua' && e.lista[0].vino === false && Object.keys(e.lista[0]).length === 2);
let i = await invita(COD);
ok('la página del vale lo dice', i.status === 'ok' && i.invita === 'Diego' && i.regalo_texto === 'S/ 6 de descuento' && i.regalo_dias === 30 && i.regalo === false, JSON.stringify(i));

// ═══ 3 · El amigo recibe su regalo ═══════════════════════════════════════════
const carla = await alta('Carla Pérez', '+51933333333', COD);
ok('Carla queda anotada con su regalo', carla.anotar.status === 'anotado' && carla.anotar.regalo_texto === 'S/ 6 de descuento', JSON.stringify(carla.anotar));
let pr = await premios(carla.id, 'regalo');
ok('tiene un premio con el nombre de Diego', pr.length === 1 && pr[0].description === 'S/ 6 de descuento · regalo de Diego' && pr[0].status === 'available', JSON.stringify(pr));
ok('que vence en 30 días', Math.abs((new Date(pr[0].expires_at) - Date.now()) / 864e5 - 30) < 0.1);
ok('sus sellos siguen en 0 y los saldos cuadran', (await saldo(carla.id)) === 0 && await cuadra());
await q(`select loyalty_redeem('c1', $1, $2, null, $3)`, [carla.id, pr[0].id, clave()]);
ok('se canjea en la Caja como cualquier premio', (await premios(carla.id, 'regalo'))[0].status === 'redeemed');
ok('canjear no es venir: Diego aún no suma', (await extras(diego.card_token)).amigos.vinieron === 0);

// ═══ 4 · Carla viene: 1 sello para Diego ═════════════════════════════════════
await sello(carla.id);
ok('Diego gana 1 sello', (await saldo(diego.member_id)) === 1);
const av = await v1(`select loyalty_srv_amigo_avisos('c1', $1)`, [carla.id]);
ok('el aviso dice que ganó un sello', av.length === 1 && av[0].sello === true && av[0].aviso === 'vino' && av[0].faltan === 1, JSON.stringify(av));
await sello(carla.id);
ok('su segunda visita no da otro', (await saldo(diego.member_id)) === 1);
await restar(carla.id); await restar(carla.id);
ok('si le quitan sus visitas, Diego pierde el sello', (await saldo(diego.member_id)) === 0 && await cuadra());
await sello(carla.id);
ok('y vuelve cuando viene de verdad', (await saldo(diego.member_id)) === 1);
const beto = await alta('Beto', '+51944444444', COD);
await sello(beto.id);
ok('con 2 amigos: 2 sellos y su premio', (await saldo(diego.member_id)) === 2 && (await premios(diego.member_id, 'amigos')).length === 1);
await sello(antigua.id);
ok('el sello que completa la tarjeta da el premio normal', (await saldo(diego.member_id)) === 0 && (await premios(diego.member_id, null)).length === 1);
await restar(antigua.id);
ok('un sello ya gastado no deja el saldo en negativo', (await saldo(diego.member_id)) === 0 && await cuadra());
await sello(antigua.id);
ok('ni se gana dos veces con el mismo amigo', (await saldo(diego.member_id)) === 0);

// ═══ 5 · Malicia ═════════════════════════════════════════════════════════════
const copia = await alta('Copia', '+51911111111', COD);
ok('desde la calle no se pone un celular ajeno', /phone_in_use/.test(copia.contacto), copia.contacto);
ok('y sin celular no hay regalo', copia.anotar.status === 'sin_celular' && (await premios(copia.id, 'regalo')).length === 0);
ok('tampoco cambiando el de una tarjeta que ya existe',
  /phone_in_use/.test(await calle(() => err(() => q(`select loyalty_srv_card_action($1, 'contact', '{"phone":"911111111"}')`, [carla.token])))));
ok('el celular de Carla sigue siendo el suyo', (await v1(`select value from loyalty_contacts where member_id = $1 and kind = 'phone'`, [carla.id])) === '+51933333333');
ok('en el panel sí (la mamá y el hijo)', Boolean((await crear('Hijo de Diego', '+51911111111')).member_id));
// Borra su tarjeta y vuelve por otro regalo.
await calle(() => q(`select loyalty_srv_card_action($1, 'erase', '{}')`, [beto.token]));
const beto2 = await alta('Beto', '+51944444444', COD);
ok('borrarse y volver no da otro regalo', beto2.contacto === '' && beto2.anotar.status === 'ya_cliente' && (await premios(beto2.id, 'regalo')).length === 0, JSON.stringify(beto2));
// Suspendida.
await q(`select loyalty_member_set_status('c1', $1, 'suspended', 'prueba')`, [carla.id]).catch(async () => {
  await q(`update loyalty_members set status = 'suspended' where id = $1`, [carla.id]);
});
const uso = await v1(`select loyalty_srv_celular_en_uso('barberia-norte', '933 333 333')`);
ok('una suspendida también ocupa su número, y no se dice nada más', uso.existe === true && Object.keys(uso).length === 1, JSON.stringify(uso));
await q(`update loyalty_members set status = 'active' where id = $1`, [carla.id]);
// 10 regalos al mes.
let dados = await v1(`select count(*)::int from loyalty_amigos where invitador_id = $1 and regalo is not null`, [diego.member_id]);
for (let n = dados; n < 10; n++) await alta('Amigo ' + n, '+5195000000' + n, COD);
ok('con 10 en el mes, la página ya no promete regalo', (await invita(COD)).regalo_texto === null && (await extras(diego.card_token)).amigos.regalo_texto === null);
const once = await alta('Once', '+51960000011', COD);
ok('el 11.º se anota sin regalo', once.anotar.status === 'anotado' && once.anotar.regalo_texto === null && (await premios(once.id, 'regalo')).length === 0);

// ═══ 6 · Pasar a su celular ══════════════════════════════════════════════════
await q(`select loyalty_srv_google_vincular($1, $2)`, [carla.token, 'a'.repeat(64)]);
await q(`insert into loyalty_push_subscriptions (company_id, member_id, endpoint, p256dh, auth) values ('c1', $1, 'https://push.ejemplo/1', 'p', 'a')`, [carla.id]);
await q(`insert into loyalty_wallet_passes (company_id, member_id, program_id, object_id, class_id) values ('c1', $1, $2, '123.vf_1', 'x')`, [carla.id, prog]);
const qrAntes = await v1(`select qr_token from loyalty_members where id = $1`, [carla.id]);
const sellosAntes = await saldo(carla.id);
const rot = await v1(`select loyalty_member_rotate_card('c1', $1)`, [carla.id]);
ok('enlace nuevo y el celular para mandárselo', rot.card_token !== carla.token && rot.phone === '+51933333333');
ok('el enlace viejo ya no abre', (await extras(carla.token)).status === 'not_found' && (await extras(rot.card_token)).status === 'ok');
ok('el QR viejo ya no sirve', (await v1(`select qr_token from loyalty_members where id = $1`, [carla.id])) !== qrAntes);
ok('con Google ya no la recupera el de antes', (await v1(`select loyalty_srv_google_recuperar('barberia-norte', $1)`, ['a'.repeat(64)])).status === 'sin_tarjeta');
ok('sale a quién avisar y qué pase apagar', rot.antes.wallet === '123.vf_1' && rot.antes.push.length === 1 && rot.antes.push[0].endpoint === 'https://push.ejemplo/1');
ok('los sellos siguen', (await saldo(carla.id)) === sellosAntes && sellosAntes > 0);

// ═══ 7 · Liberar el número ═══════════════════════════════════════════════════
await q(`select loyalty_member_liberar_celular('c1', $1)`, [beto2.id]);
ok('el número queda libre', (await v1(`select loyalty_srv_celular_en_uso('barberia-norte', '944444444')`)).existe === false);
ok('sin celular: lo dice', /contact_missing/.test(await err(() => q(`select loyalty_member_liberar_celular('c1', $1)`, [beto2.id]))));
const ajeno = await alta('Ajeno', '+51970000001', null);
await q(`select loyalty_member_liberar_celular('c1', $1)`, [ajeno.id]);
const duena = await alta('Dueña', '+51970000001', null);
ok('y su dueña saca su tarjeta', duena.contacto === '');

// ═══ 8 · «¿Quién le recomendó?» ══════════════════════════════════════════════
const rosa = await crear('Rosa Díaz', '+51980000001');
const nuevo = await crear('Nuevo', '+51980000002');
const an = (m, i) => v1(`select loyalty_amigo_anotar_panel('c1', $1, $2)`, [m, i]);
let r = await an(nuevo.member_id, rosa.member_id);
ok('la caja lo anota y el nuevo recibe su regalo', r.status === 'anotado' && r.regalo_texto === 'S/ 6 de descuento' && (await premios(nuevo.member_id, 'regalo'))[0].description.endsWith('regalo de Rosa'), JSON.stringify(r));
ok('dos veces no', (await an(nuevo.member_id, rosa.member_id)).status === 'ya_cliente');
ok('a sí mismo no', (await an(rosa.member_id, rosa.member_id)).status === 'mismo');
const sinTel = await crear('Sin celular', null);
ok('sin celular no', (await an(sinTel.member_id, rosa.member_id)).status === 'sin_celular');
await q(`update loyalty_members set created_at = now() - interval '2 days' where id = $1`, [sinTel.member_id]);
ok('a un cliente de antes no', (await an(sinTel.member_id, rosa.member_id)).status === 'ya_cliente');
await sello(nuevo.member_id);
ok('cuando viene, cuenta para Rosa', (await saldo(rosa.member_id)) === 1);

// ═══ 9 · Permisos ════════════════════════════════════════════════════════════
await como(CAJERA);
const rolCajera = await v1(`select loyalty_role('c1')`);
if (rolCajera === 'cashier') {
  ok('la caja puede pasar una tarjeta', Boolean((await v1(`select loyalty_member_rotate_card('c1', $1)`, [carla.id])).card_token));
  await q(`update loyalty_contacts set verified_at = now(), verified_method = 'in_person' where member_id = $1`, [carla.id]);
  ok('pero no quitar un número comprobado', /solo_encargado/.test(await err(() => q(`select loyalty_member_liberar_celular('c1', $1)`, [carla.id]))));
  await q(`update loyalty_settings set page_style = coalesce(page_style, '{}'::jsonb) || '{"caja_solo_qr": true}' where company_id = 'c1'`);
  ok('con «solo QR», ni pasar la tarjeta', /solo_encargado/.test(await err(() => q(`select loyalty_member_rotate_card('c1', $1)`, [carla.id]))));
  await como(U);
  ok('el dueño sí', Boolean((await v1(`select loyalty_member_rotate_card('c1', $1)`, [carla.id])).card_token));
} else ok('el rol de la cajera es cashier', false, rolCajera);
await como('99999999-9999-9999-9999-999999999999');
ok('alguien de fuera, nada', /loyalty:/.test(await err(() => q(`select loyalty_member_rotate_card('c1', $1)`, [carla.id]))) && /loyalty:/.test(await err(() => an(nuevo.member_id, rosa.member_id))));
await como(U);
const g = Object.fromEntries((await q(`select p.proname, has_function_privilege('anon', p.oid, 'execute') anon, has_function_privilege('authenticated', p.oid, 'execute') auth
  from pg_proc p where p.proname like 'loyalty_%'`)).map((x) => [x.proname, x]));
for (const f of ['loyalty_amigo_registrar', 'loyalty_amigos_mover', 'loyalty_regalo_de', 'loyalty_regalos_quedan', 'loyalty_amigo_huella', 'loyalty_require_acceso', 'loyalty_amigos_cfg']) {
  ok(`${f}: por dentro`, !g[f].anon && !g[f].auth);
}
ok('lo del panel: solo con sesión', ['loyalty_member_rotate_card', 'loyalty_member_liberar_celular', 'loyalty_amigo_anotar_panel'].every((f) => !g[f].anon && g[f].auth));
ok('lo público: solo el servidor', ['loyalty_srv_amigo_anotar', 'loyalty_srv_amigos_invita', 'loyalty_srv_tarjeta_extras', 'loyalty_srv_celular_en_uso', 'loyalty_srv_amigo_avisos'].every((f) => g[f].anon && !g[f].auth));
ok('los saldos cuadran al final', await cuadra());

// ═══ 10 · Kallpa: niveles del mes, sin sellos de regalo ══════════════════════
await db.exec(`alter table loyalty_program_versions drop constraint if exists loyalty_versions_period_ck;
update loyalty_program_versions set period = 'month' where id = (select current_version_id from loyalty_programs where id = '${prog}')`);
await guardar({ ...base, regalo_tipo: 'sello', sello_amigo: true });
ok('con niveles del mes no se promete un sello', (await leer()).sello_posible === false && (await v1(`select loyalty_regalo_de('c1')`)) === null);

// ═══ 11 · Deshacer ═══════════════════════════════════════════════════════════
await db.exec(sinNotify(readFileSync(dir + '0033_regala_una_visita_deshacer.sql', 'utf8')));
await db.exec(sinNotify(readFileSync(dir + '0028_amigos_y_google.sql', 'utf8')));
ok('deshacer + 0028 vuelve a lo de antes', (await leer()).regalo_tipo === undefined && (await v1(`select to_regprocedure('public.loyalty_member_liberar_celular(text,uuid)')`)) === null);
await db.exec(m33);
ok('y la 0033 se puede volver a correr', (await leer()).regalo_tipo === 'sello');

console.log(fallos ? `\n${fallos} FALLOS` : '\nTODAS LAS PRUEBAS PASARON');
process.exit(fallos ? 1 : 0);
