/**
 * Prueba de modules/datos/sql/0044_proximo_paso.sql (sobre la 0041, 0042 y 0043) contra PGlite.
 * rol_en y auth.uid simulados con ajustes de la sesión.
 *
 *   mkdir <tmp> && cd <tmp> && npm i @electric-sql/pglite@0.2.17
 *   cp <repo>/modules/datos/sql/tests/pruebas_0044_pglite.mjs . && node pruebas_0044_pglite.mjs <repo>
 */
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';

async function main() {
  const repo = process.argv[2];
  const leer = (f) => readFileSync(`${repo}/modules/datos/sql/${f}`, 'utf8').replace(/notify pgrst[^;]*;/g, '');

  const db = new PGlite();
  const ex = (s) => db.exec(s);
  let fallos = 0;
  const ok = (n, c, extra = '') => { if (!c) fallos++; console.log(c ? 'ok  ' : 'MAL ', n, c ? '' : extra); };
  const espera = async (n, f, patron) => {
    try { await f(); console.log('MAL  (no lanzó)', n); fallos++; }
    catch (e) { const b = patron.test(e.message); if (!b) fallos++; console.log(b ? 'ok  ' : 'MAL ', n, '→', e.message); }
  };
  const uno = async (s, p) => (await db.query(s, p)).rows[0];
  const como = (rol, uid = '') => ex(`select set_config('t.rol', '${rol}', false), set_config('t.uid', '${uid}', false)`);
  const U1 = '11111111-1111-1111-1111-111111111111';
  const U2 = '22222222-2222-2222-2222-222222222222';

  await ex(`
  create role anon; create role authenticated;
  create schema auth;
  create table auth.users (id uuid primary key, email text);
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('t.uid', true), '')::uuid $$;
  create function public.rol_en(p text) returns text language sql stable as $$ select nullif(current_setting('t.rol', true), '') $$;
  create function public.avisos_base_url() returns text language sql immutable as $$ select 'https://x'::text $$;
  create function public.loyalty_srv_check() returns void language plpgsql stable as $$ begin end $$;
  create table leads (id text primary key, company_id text, name text, phone text, customer_email text);
  create table companies (id text primary key, name text);
  create table employees (id text primary key, company_id text, name text);
  create table memberships (company_id text, auth_user_id text, role text, employee_id text);
  insert into companies values ('demo', 'Vendemia');
  insert into leads values ('l1', 'demo', 'Gerardo Rosales', '51999', ''), ('l2', 'demo', 'Ana', '51888', 'ana@x.com'), ('l3', 'otro', 'Zoe', '1', '');
  insert into employees values ('e1', 'demo', 'Rosa Pérez');
  insert into auth.users values ('${U1}', 'alvaro@vendemia.pe'), ('${U2}', 'rosa@vendemia.pe');
  insert into memberships values ('demo', '${U1}', 'owner', null), ('demo', '${U2}', 'member', 'e1');
  `);
  await ex(leer('0041_correo_en_bandeja.sql').replace(/select cron\.[\s\S]*$/, ''));
  await ex(leer('0042_correo_servidor.sql'));
  await ex(`
  insert into correo_cuentas (company_id, email, imap_host, smtp_host, usuario, clave_cifrada)
  values ('demo', 'hola@vendemias.com', 'imap.gmail.com', 'smtp.gmail.com', 'hola@vendemias.com', 'v1.x.y.z');
  insert into correos (company_id, direccion, contacto, contacto_nombre, asunto, texto, message_id, fecha) values
   ('demo', 'entrada', 'grosales@bcgroup.com.pe', 'Gerardo', 'Demo', 'Hola', 'm1', now() - interval '2 days'),
   ('demo', 'entrada', 'grosales@bcgroup.com.pe', 'Gerardo', 'Demo', '¿a qué hora?', 'm2', now() - interval '1 hour'),
   ('demo', 'entrada', 'nuevo@cliente.pe', 'Nuevo', 'Cotización', 'Quisiera precio', 'c1', now() - interval '30 minutes'),
   ('demo', 'entrada', 'viejo@cliente.pe', 'Viejo', 'Hola', 'Hola', 'v1', now() - interval '5 days'),
   ('demo', 'salida', 'viejo@cliente.pe', '', 'Re: Hola', 'Hola!', 'v2', now() - interval '4 days');
  `);
  await ex(leer('0043_bandeja_ordenada.sql').replace(/select cron\.[\s\S]*$/, ''));
  await ex(leer('0044_proximo_paso.sql'));
  await ex(leer('0044_proximo_paso.sql')); // idempotente

  await como('dueno', U1);
  let hilos = (await uno(`select correo_hilos('demo') as r`)).r;
  const de = (c) => hilos.find((h) => h.contacto === c);
  console.log('— nuevos por revisar —');
  ok('1a quien escribe por primera vez: sin revisar', de('nuevo@cliente.pe').revisado === false, JSON.stringify(de('nuevo@cliente.pe')));
  ok('1b al que ya le respondimos: revisado', de('viejo@cliente.pe').revisado === true);
  ok('1c trae su primer correo (para «Nuevo»)', new Date(de('grosales@bcgroup.com.pe').primero) < new Date(de('grosales@bcgroup.com.pe').fecha));
  await uno(`select bandeja_marcar('demo', 'correo:viejo@cliente.pe', '{"revisado": true}'::jsonb)`);
  await uno(`select bandeja_marcar('demo', 'correo:nuevo@cliente.pe', '{"etiquetas": ["Cotización"]}'::jsonb)`);
  hilos = (await uno(`select correo_hilos('demo') as r`)).r;
  ok('1d etiquetarlo lo da por revisado', de('nuevo@cliente.pe').revisado === true);

  console.log('— próximo paso y responsable —');
  const vence = new Date(Date.now() + 86400000).toISOString();
  let r = (await uno(`select bandeja_marcar('demo', 'correo:nuevo@cliente.pe', $1::jsonb) as r`, [JSON.stringify({ paso: { texto: '  Enviar   cotización ', vence }, responsable: U2 })])).r;
  ok('2a guarda el paso limpio, su fecha y el responsable', r.paso === 'Enviar cotización' && r.paso_vence && r.responsable === U2, JSON.stringify(r));
  r = (await uno(`select bandeja_marcar('demo', 'correo:nuevo@cliente.pe', '{"hecho": true}'::jsonb) as r`)).r;
  ok('2b otra cosa no borra el paso', r.paso === 'Enviar cotización' && JSON.stringify(r.etiquetas) === '["Cotización"]', JSON.stringify(r));
  await espera('2c sin fecha: no', () => uno(`select bandeja_marcar('demo', 'lead:l1', '{"paso": {"texto": "Llamar"}}'::jsonb)`), /para cuándo/);
  await espera('2d sin texto: no', () => uno(`select bandeja_marcar('demo', 'lead:l1', $1::jsonb)`, [JSON.stringify({ paso: { texto: ' ', vence } })]), /qué toca/);
  await espera('2e responsable de fuera: no', () => uno(`select bandeja_marcar('demo', 'lead:l1', '{"responsable": "33333333-3333-3333-3333-333333333333"}'::jsonb)`), /no es de tu equipo/);
  r = (await uno(`select bandeja_marcar('demo', 'correo:nuevo@cliente.pe', '{"paso": null, "responsable": null}'::jsonb) as r`)).r;
  ok('2f con null se quita', r.paso === null && r.paso_vence === null && r.responsable === null, JSON.stringify(r));
  await uno(`select bandeja_marcar('demo', 'correo:nuevo@cliente.pe', $1::jsonb)`, [JSON.stringify({ paso: { texto: 'Enviar cotización', vence } })]);
  hilos = (await uno(`select correo_hilos('demo') as r`)).r;
  ok('2g el hilo trae el paso', de('nuevo@cliente.pe').paso === 'Enviar cotización');
  const eq = (await uno(`select bandeja_equipo('demo') as r`)).r;
  ok('2h el equipo: el dueño primero, con nombre de ficha o de su correo', eq.length === 2 && eq[0].nombre === 'alvaro' && eq[0].yo === true && eq[1].nombre === 'Rosa Pérez', JSON.stringify(eq));

  console.log('— notas internas —');
  const n1 = (await uno(`select bandeja_nota_poner('demo', 'correo:nuevo@cliente.pe', '  Pidió precio por 3 sedes ') as r`)).r;
  ok('3a pone la nota, firmada', n1.texto === 'Pidió precio por 3 sedes' && n1.autor === 'alvaro', JSON.stringify(n1));
  await espera('3b nota vacía: no', () => uno(`select bandeja_nota_poner('demo', 'lead:l1', '   ')`), /vacía/);
  const n3 = (await uno(`select bandeja_nota_poner('demo', 'lead:l2', 'Es la hermana de Gerardo') as r`)).r;
  await como('empleado', U2);
  const n2 = (await uno(`select bandeja_nota_poner('demo', 'lead:l1', 'Llamó por teléfono') as r`)).r;
  await espera('3c el empleado no borra la nota de otro', () => uno(`select bandeja_nota_borrar('demo', $1)`, [n3.id]), /Solo quien/);
  await uno(`select bandeja_nota_borrar('demo', $1)`, [n2.id]);
  let notas = (await uno(`select bandeja_notas_leer('demo', 'lead:l1') as r`)).r;
  ok('3d pero sí la suya', notas.length === 0);
  await espera('3e ni lee las de un contacto de correo', () => uno(`select bandeja_notas_leer('demo', 'correo:nuevo@cliente.pe')`), /dueño y el administrador/);
  await como('dueno', U1);
  r = (await uno(`select bandeja_contacto('demo', 'correo:nuevo@cliente.pe') as r`)).r;
  ok('3f la ficha cuenta sus notas', Number(r.notas) === 1, JSON.stringify(r));

  console.log('— es el mismo que… —');
  await espera('4a a un contacto que ya tiene otro correo: no', () => uno(`select correo_vincular('demo', 'nuevo@cliente.pe', 'l2')`), /ya tiene otro correo/);
  await espera('4b a uno de otro negocio: no', () => uno(`select correo_vincular('demo', 'nuevo@cliente.pe', 'l3')`), /no es de este negocio/);
  await espera('4c un correo que ya es de otro: no', () => uno(`select correo_vincular('demo', 'ana@x.com', 'l1')`), /ficha de Ana/);
  await uno(`select bandeja_marcar('demo', 'lead:l1', '{"etiquetas": ["Urgente", "cotización"]}'::jsonb)`);
  r = (await uno(`select correo_vincular('demo', 'Nuevo@Cliente.pe', 'l1') as r`)).r;
  ok('4d vincula', r.clave === 'lead:l1');
  const l1 = await uno(`select customer_email from leads where id = 'l1'`);
  ok('4e el correo queda en su ficha', l1.customer_email === 'nuevo@cliente.pe');
  r = (await uno(`select bandeja_contacto('demo', 'lead:l1') as r`)).r;
  ok('4f se muda lo suyo: etiquetas sin repetir, paso y notas', JSON.stringify(r.etiquetas) === '["Urgente","cotización"]' && r.paso === 'Enviar cotización' && Number(r.notas) === 1, JSON.stringify(r));
  hilos = (await uno(`select correo_hilos('demo') as r`)).r;
  ok('4g y su correo ya es la tarjeta del contacto', de('nuevo@cliente.pe').clave === 'lead:l1' && de('nuevo@cliente.pe').lead_id === 'l1' && de('nuevo@cliente.pe').revisado === true);
  await como('empleado', U2);
  await espera('4h el empleado no vincula', () => uno(`select correo_vincular('demo', 'viejo@cliente.pe', 'l1')`), /dueño y el administrador/);
  const vis = (await uno(`select bandeja_contactos_leer('demo') as r`)).r;
  ok('4i en el CRM el empleado ve el paso del contacto de WhatsApp', vis.some((x) => x.clave === 'lead:l1' && x.paso === 'Enviar cotización'), JSON.stringify(vis));
  await como('', '');
  await espera('5a alguien de fuera: nada', () => uno(`select bandeja_equipo('demo')`), /No eres de este negocio/);
  const gr = await uno(`select has_function_privilege('anon', 'correo_vincular(text, text, text)', 'execute') as a`);
  ok('5b sin sesión ni se puede llamar', gr.a === false);

  await ex(leer('0044_proximo_paso_deshacer.sql'));
  await ex(leer('0043_bandeja_ordenada.sql').replace(/select cron\.[\s\S]*$/, ''));
  await como('dueno', U1);
  hilos = (await uno(`select correo_hilos('demo') as r`)).r;
  ok('6a deshacer + 0043: todo como antes', hilos.length === 3 && hilos[0].revisado === undefined);

  console.log(fallos ? `\n${fallos} MAL` : '\nTodo bien');
  process.exit(fallos ? 1 : 0);
}
main();
