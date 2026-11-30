/**
 * Prueba de modules/avisos/sql/0005_whatsapp.sql (y de la 0048 del bot, que la precede)
 * contra un Postgres de verdad (PGlite).
 * Reales: las tablas wa_avisos_* (0048 del bot), wa_avisos_panel y wa_avisos_guardar.
 * Simulado: tu_pagina_autorizar (devuelve el rol de app.rol o rechaza si está vacío).
 *
 *   mkdir <tmp> && cd <tmp> && npm i @electric-sql/pglite@0.2.17
 *   cp <repo>/modules/avisos/sql/tests/pruebas_0005_whatsapp_pglite.mjs .
 *   node pruebas_0005_whatsapp_pglite.mjs <repo-web> <repo-bot>
 */
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
const [web, bot] = process.argv.slice(2);
const s0048 = readFileSync(`${bot}/supabase/migrations/0048_avisos_whatsapp.sql`, 'utf8').replace(/notify pgrst[^;]*;/g, '');
const s0001 = readFileSync(`${web}/modules/avisos/sql/0005_whatsapp.sql`, 'utf8').replace(/notify pgrst[^;]*;/g, '');

const db = new PGlite();
let fallos = 0;
const ok = (n, c, extra = '') => { if (!c) fallos++; console.log(c ? 'ok  ' : 'MAL ', n, extra); };
const uno = async (s, p) => (await db.query(s, p)).rows[0];
const falla = async (s, p) => { try { await db.query(s, p); return null; } catch (e) { return e.message; } };

await db.exec(`
create role anon; create role authenticated;
create table companies (id text primary key, name text, owner_phone text);
create table employees (id text, company_id text, name text, is_active integer);
create table empleado_fichas (company_id text, employee_id text, telefono text);
create function public.tu_pagina_autorizar(p_company text) returns text language plpgsql as $$
begin
  if coalesce(current_setting('app.rol', true), '') = '' then raise exception 'No tienes acceso a este negocio.' using errcode = '42501'; end if;
  return current_setting('app.rol', true);
end $$;
insert into companies values ('the247barbershop', 'The 24/7', '51914440960'), ('otra', 'Otra', '');
insert into employees values ('e-victor', 'the247barbershop', 'Víctor', 1), ('e-nico', 'the247barbershop', 'Nicolás', 1),
  ('e-sin', 'the247barbershop', 'Sin', 1), ('e-baja', 'the247barbershop', 'Ya no', 0);
insert into empleado_fichas values ('the247barbershop', 'e-victor', '900952542'), ('the247barbershop', 'e-nico', '900952542'),
  ('the247barbershop', 'e-baja', '911111111');
`);

// ── 0048 ──
await db.exec(s0048);
await db.exec(s0048);
ok('la 0048 se puede correr dos veces', true);
ok('la 0048 enciende a The 24/7', (await uno(`select activo from wa_avisos_config where company_id = 'the247barbershop'`))?.activo === true);
ok('y a nadie más', (await uno(`select count(*)::int n from wa_avisos_config`)).n === 1);
ok('el latido tiene modo', (await uno(`select count(*)::int n from information_schema.columns where table_name = 'wa_avisos_latido' and column_name = 'modo'`)).n === 1);
ok('authenticated no lee wa_avisos directo', (await uno(`select has_table_privilege('authenticated', 'public.wa_avisos', 'select') p`)).p === false);
ok('clave única: el mismo aviso no entra dos veces',
  (await falla(`insert into wa_avisos (company_id, clave, tipo, rol, destino, texto) values
     ('otra', 'k1', 'reserva', 'dueno', '51911111111', 'x'), ('otra', 'k1', 'reserva', 'dueno', '51911111111', 'x')`)) !== null);
ok('un destino que no es número no entra',
  (await falla(`insert into wa_avisos (company_id, clave, tipo, rol, destino, texto) values ('otra', 'k2', 'reserva', 'dueno', '9xx', 'x')`)) !== null);

// ── 0005 ──
await db.exec(s0001);
await db.exec(s0001);
ok('la 0005 se puede correr dos veces', true);
ok('authenticated puede llamar al panel', (await uno(`select has_function_privilege('authenticated', 'public.wa_avisos_panel(text)', 'execute') p`)).p === true);
ok('anon no', (await uno(`select has_function_privilege('anon', 'public.wa_avisos_panel(text)', 'execute') p`)).p === false);

ok('sin rol en el negocio → rechazo', /No tienes acceso/.test(await falla(`select wa_avisos_panel('the247barbershop')`) ?? ''));

await db.exec(`select set_config('app.rol', 'dueno', false)`);
await db.exec(`insert into wa_avisos (company_id, clave, tipo, rol, destino, texto, estado) values
  ('the247barbershop', 'a1', 'reserva', 'dueno', '51914440960', 'hola', 'enviado'),
  ('the247barbershop', 'a2', 'confirmacion', 'cliente', '51951761191', 'hola', 'omitido'),
  ('otra', 'a3', 'reserva', 'dueno', '51911111111', 'de otro negocio', 'enviado')`);
{
  const p = (await uno(`select wa_avisos_panel('the247barbershop') p`)).p;
  ok('panel: trae la config', p.config?.activo === true && p.config.recordar_cliente_min === 120);
  ok('panel: el dueño por defecto', p.dueno_por_defecto === '51914440960');
  ok('panel: sin instancia todavía, servicio null', p.servicio === null);
  ok('panel: solo el equipo activo, con el celular normalizado',
    p.equipo.length === 3 && p.equipo.find((e) => e.id === 'e-victor').telefono === '51900952542' && p.equipo.find((e) => e.id === 'e-sin').telefono === '',
    JSON.stringify(p.equipo));
  ok('panel: solo los avisos de SU negocio', p.ultimos.length === 2 && p.ultimos.every((a) => a.texto === 'hola'));
  ok('panel: el resumen de la semana', p.semana.enviado === 1 && p.semana.omitido === 1, JSON.stringify(p.semana));
}
{
  const p = (await uno(`select wa_avisos_panel('otra') p`)).p;
  ok('panel de un negocio sin config: config null', p.config === null);
}
await db.exec(`insert into wa_avisos_latido (id, estado, modo, numero, latido) values (1, 'conectado', 'simulando', '51999999999', now())`);
ok('panel: el estado del número', (await uno(`select wa_avisos_panel('otra')->'servicio' s`)).s.vivo === true);

// ── guardar ──
{
  const p = (await uno(`select wa_avisos_guardar('otra', '{"telefonos_caja": ["987 654 321", "+51 912 345 678"]}') p`)).p;
  ok('guardar en un negocio sin config: la crea APAGADA', p.config.activo === false);
  ok('guardar: normaliza los números', JSON.stringify(p.config.telefonos_caja.sort()) === JSON.stringify(['51912345678', '51987654321']), JSON.stringify(p.config.telefonos_caja));
  const p2 = (await uno(`select wa_avisos_guardar('otra', '{"activo": true, "al_cliente": false}') p`)).p;
  ok('guardar es PATCH: lo que no viene se conserva', p2.config.telefonos_caja.length === 2 && p2.config.activo === true && p2.config.al_cliente === false && p2.config.al_dueno === true);
}
ok('un número malo se dice cuál', /Revisa estos números de caja: 123/.test(await falla(`select wa_avisos_guardar('otra', '{"telefonos_caja": ["123"]}')`) ?? ''));
ok('más de 5 números, no', /Como mucho 5/.test(await falla(`select wa_avisos_guardar('otra', '{"telefonos_dueno": ["911111111","922222222","933333333","944444444","955555555","966666666"]}')`) ?? ''));
ok('repetidos cuentan una vez', (await uno(`select wa_avisos_guardar('otra', '{"telefonos_dueno": ["911111111","+51911111111"]}')->'config'->'telefonos_dueno' t`)).t.length === 1);
ok('recordatorio fuera de la lista, no', /Recordatorio no válido/.test(await falla(`select wa_avisos_guardar('otra', '{"recordar_cliente_min": 45}')`) ?? ''));
ok('lista vacía borra los números', (await uno(`select wa_avisos_guardar('otra', '{"telefonos_caja": []}')->'config'->'telefonos_caja' t`)).t.length === 0);

await db.exec(`select set_config('app.rol', '', false)`);
ok('sin rol no se guarda', /No tienes acceso/.test(await falla(`select wa_avisos_guardar('otra', '{"activo": false}')`) ?? ''));

console.log(fallos ? `\n${fallos} MAL` : '\nTodo bien');
process.exit(fallos ? 1 : 0);
