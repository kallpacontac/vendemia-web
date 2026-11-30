// node pruebas_0030_pglite.mjs <repo>, con @electric-sql/pglite@0.5.8.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { PGlite } from '@electric-sql/pglite';

const dir = resolve(process.argv[2] ?? process.cwd(), 'modules/fideliza/sql');
const sql = (f) => readFileSync(resolve(dir, f), 'utf8').replace(/^notify pgrst.*;$/gm, '');
const db = new PGlite();
const leer = async (s, p) => Object.values((await db.query(s, p)).rows[0])[0];
const guardar = (empresa, config) => leer('select loyalty_registro_guardar($1, $2)', [empresa, config]);
const google = (slug, huella) => leer('select loyalty_srv_google_entrar($1, $2, null)', [slug, huella]);
const formulario = () => leer("select loyalty_srv_registro_formulario('barberia-norte', 'Luisa', null, 'formulario-0030')");
const perfil = (token) => leer('select loyalty_srv_registro_perfil($1)', [token]);
const completar = (token, nombre, celular) => leer('select loyalty_srv_registro_completar($1, $2, $3)', [token, nombre, celular]);
const miembro = (token) => leer('select id from loyalty_members where card_token_hash = loyalty_hash($1)', [token]);
const base = { modo: 'nombre-celular', nombre: true, celular: true, correo: true };
const googleSolo = { ...base, modo: 'solo-google' };
const googlePerfil = { ...base, modo: 'google-perfil', celular: false };
const clave = 'clave-exclusiva-para-pruebas-locales-0030';

try {
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth; create schema extensions;
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('t.uid', true), '')::uuid $$;
    create function auth.role() returns text language sql stable as $$ select 'authenticated' $$;
    create function auth.jwt() returns jsonb language sql stable as $$ select '{}'::jsonb $$;
    create table companies (id text primary key, name text, owner_phone text);
    create table platform_admins (auth_user_id text primary key);
    create table memberships (id text primary key, auth_user_id text, company_id text, role text, employee_id text);
  `);
  for (const f of readdirSync(dir).filter((f) => /^\d{4}_[a-z0-9_]+\.sql$/.test(f) && !f.includes('deshacer') && Number(f.slice(0, 4)) <= 19).sort()) {
    await db.exec(sql(f));
  }
  await db.exec(sql('0028_amigos_y_google.sql'));
  await db.exec(`
    set t.uid = '11111111-1111-1111-1111-111111111111';
    insert into companies values ('a', 'Barbería Norte', ''), ('b', 'Barbería Sur', '');
    insert into memberships values
      ('m1','11111111-1111-1111-1111-111111111111','a','owner',null),
      ('m2','11111111-1111-1111-1111-111111111111','b','owner',null);
    insert into loyalty_server_keys (key_hash) values (sha256(convert_to('${clave}', 'UTF8')));
    select set_config('request.headers', '{"x-fideliza-key":"${clave}"}', false);
  `);
  for (const [empresa, slug] of [['a', 'barberia-norte'], ['b', 'barberia-sur']]) {
    await leer('select loyalty_settings_save($1, $2)', [empresa, { slug, display_name: slug }]);
    const programa = await leer("select loyalty_program_save($1, null, 'Club', '', 'repeat', $2)", [empresa, {
      rule_type: 'stamps', stamps_per_purchase: 1, reward_threshold: 6, reward_description: 'Corte gratis',
    }]);
    await leer('select loyalty_program_publish($1, $2)', [empresa, programa]);
  }
  const vieja = await leer("select loyalty_member_create('a', 'Ana', '+51999888777', 'ana@example.test', false, 'previa-0030', 'panel')");
  const huellaVieja = '1'.repeat(64);
  await leer('select loyalty_srv_google_vincular($1, $2)', [vieja.card_token, huellaVieja]);
  await leer("select loyalty_adjust('a', $1, 2, 'Prueba de saldo', 'saldo-0030')", [vieja.member_id]);
  const anterior = await leer('select loyalty_srv_card($1, false)', [vieja.card_token]);
  const migracion = '0030_registro_configurable.sql';
  await db.exec(sql(migracion));
  await db.exec(sql(migracion));
  assert.deepEqual(await leer("select loyalty_registro_leer('a')"), base);
  const actual = await leer('select loyalty_srv_card($1, false)', [vieja.card_token]);
  assert.deepEqual(actual.member, anterior.member);
  assert.deepEqual(actual.rewards, anterior.rewards);
  assert.deepEqual(actual.brand.style, anterior.brand.style);
  assert.deepEqual(actual.brand.registro, base);
  assert.equal(await perfil(vieja.card_token), null);
  assert.equal((await google('barberia-norte', '2'.repeat(64))).status, 'modo_registro');
  assert.ok((await formulario()).card_token);

  await db.exec("set t.uid = '22222222-2222-2222-2222-222222222222'");
  await assert.rejects(guardar('a', googleSolo), /loyalty:forbidden/);
  await db.exec("set t.uid = '11111111-1111-1111-1111-111111111111'");
  await assert.rejects(guardar('a', { ...base, nombre: 'true' }), /invalid_settings/);
  await guardar('a', googlePerfil);
  await assert.rejects(formulario(), /modo_registro/);
  assert.deepEqual((await leer("select loyalty_srv_business('barberia-norte', null)")).brand.registro, googlePerfil);
  assert.deepEqual(await leer("select loyalty_registro_leer('b')"), base);
  const huellaNueva = '2'.repeat(64);
  const nueva = await google('barberia-norte', huellaNueva);
  assert.equal(nueva.creada, true);
  assert.deepEqual(await perfil(nueva.card_token), { nombre: true, celular: false });
  await assert.rejects(completar(nueva.card_token, 'José', '987654321'), /invalid_action/);
  assert.deepEqual(await perfil(nueva.card_token), { nombre: true, celular: false });
  assert.deepEqual(await completar(nueva.card_token, 'José', null), { nombre: false, celular: false });
  await assert.rejects(completar(nueva.card_token, 'Otro', null), /invalid_action/);

  const huellaPerfil = '3'.repeat(64);
  await guardar('a', { ...googlePerfil, nombre: false, celular: true });
  const conCelular = await google('barberia-norte', huellaPerfil);
  await assert.rejects(completar(conCelular.card_token, null, '123'), /invalid_phone/);
  assert.deepEqual(await completar(conCelular.card_token, null, '987654321'), { nombre: false, celular: false });
  assert.equal(await leer("select verified_at from loyalty_contacts where member_id = $1 and kind = 'phone'", [await miembro(conCelular.card_token)]), null);

  await guardar('a', googleSolo);
  assert.deepEqual(await perfil(nueva.card_token), { nombre: false, celular: false });
  const idNueva = await miembro(nueva.card_token);
  const acceso = await google('barberia-norte', huellaNueva);
  assert.equal(acceso.creada, false);
  assert.equal(await miembro(acceso.card_token), idNueva);
  const recuperada = await google('barberia-norte', huellaVieja);
  assert.equal(await miembro(recuperada.card_token), vieja.member_id);
  assert.equal((await leer('select loyalty_srv_card($1, false)', [recuperada.card_token])).member.balance, anterior.member.balance);
  const sinPerfil = await google('barberia-norte', '4'.repeat(64));
  assert.equal(await perfil(sinPerfil.card_token), null);
  await assert.rejects(completar(sinPerfil.card_token, 'Ana', null), /invalid_action/);
  await guardar('b', googleSolo);
  const otroClub = await google('barberia-sur', huellaNueva);
  assert.notEqual(await miembro(otroClub.card_token), idNueva);

  await db.query("update loyalty_members set status = 'suspended' where id = $1", [idNueva]);
  assert.equal((await google('barberia-norte', huellaNueva)).status, 'member_inactive');
  await db.exec("set request.headers = '{}'; set role anon");
  await assert.rejects(google('barberia-norte', '5'.repeat(64)), /loyalty:server_key/);
  await assert.rejects(guardar('a', googleSolo), /permission denied/);
  await db.exec(`reset role; select set_config('request.headers', '{"x-fideliza-key":"${clave}"}', false);`);
  await db.exec(sql('0030_registro_configurable_deshacer.sql'));
  assert.equal((await leer('select loyalty_srv_card($1, false)', [sinPerfil.card_token])).brand.registro, undefined);
  assert.equal((await leer("select loyalty_srv_google_recuperar('barberia-norte', $1)", ['4'.repeat(64)])).status, 'ok');
  console.log('Fideliza 0030: alta, recuperación, perfil, permisos y reversión.');
} finally {
  await db.close();
}
