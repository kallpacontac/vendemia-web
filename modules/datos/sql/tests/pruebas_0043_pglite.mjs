/**
 * Prueba de modules/datos/sql/0043_bandeja_ordenada.sql (sobre la 0041 y la 0042) contra PGlite.
 * rol_en y loyalty_srv_check simulados con ajustes de la sesión.
 *
 *   mkdir <tmp> && cd <tmp> && npm i @electric-sql/pglite@0.2.17
 *   cp <repo>/modules/datos/sql/tests/pruebas_0043_pglite.mjs . && node pruebas_0043_pglite.mjs <repo>
 */
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';

async function main() {
  const repo = process.argv[2];
  const leer = (f) => readFileSync(`${repo}/modules/datos/sql/${f}`, 'utf8').replace(/notify pgrst[^;]*;/g, '').replace(/select cron\.[\s\S]*$/, '');

  const db = new PGlite();
  const ex = (s) => db.exec(s);
  let fallos = 0;
  const ok = (n, c, extra = '') => { if (!c) fallos++; console.log(c ? 'ok  ' : 'MAL ', n, c ? '' : extra); };
  const espera = async (n, f, patron) => {
    try { await f(); console.log('MAL  (no lanzó)', n); fallos++; }
    catch (e) { const b = patron.test(e.message); if (!b) fallos++; console.log(b ? 'ok  ' : 'MAL ', n, '→', e.message); }
  };
  const uno = async (s, p) => (await db.query(s, p)).rows[0];
  const como = (rol) => ex(`select set_config('t.rol', '${rol}', false)`);
  const clave = (k) => ex(`select set_config('request.headers', '${JSON.stringify({ 'x-fideliza-key': k })}', false)`);

  await ex(`
  create role anon; create role authenticated;
  create function public.rol_en(p text) returns text language sql stable as $$ select nullif(current_setting('t.rol', true), '') $$;
  create function public.avisos_base_url() returns text language sql immutable as $$ select 'https://x'::text $$;
  create function public.loyalty_srv_check() returns void language plpgsql stable as $$
  begin
    if coalesce(nullif(current_setting('request.headers', true), '')::json ->> 'x-fideliza-key', '') <> 'clave-buena' then
      raise exception 'loyalty:server_key' using errcode = '42501';
    end if;
  end $$;
  create table leads (id text primary key, company_id text, name text, customer_email text);
  create table companies (id text primary key, name text);
  insert into companies values ('demo', 'Vendemia');
  insert into leads values ('l1', 'demo', 'Gerardo Rosales', 'grosales@bcgroup.com.pe'), ('l2', 'otro', 'Ana', 'ana@x.com');
  `);
  await ex(leer('0041_correo_en_bandeja.sql'));
  await ex(leer('0042_correo_servidor.sql'));
  // Correos de antes de la 0043: sin tipo.
  await ex(`
  insert into correo_cuentas (company_id, email, imap_host, smtp_host, usuario, clave_cifrada, ultimo_uid, uidvalidity)
  values ('demo', 'hola@vendemias.com', 'imap.gmail.com', 'smtp.gmail.com', 'hola@vendemias.com', 'v1.x.y.z', 500, 3);
  insert into correos (company_id, direccion, contacto, contacto_nombre, asunto, texto, message_id, fecha) values
   ('demo', 'entrada', 'ofertas@tienda.pe', 'Tienda', '50% hoy', 'Compra ya. Si no deseas recibir más correos, darte de baja aquí', 'p1', now() - interval '3 hours'),
   ('demo', 'entrada', 'no-reply@banco.pe', 'Banco', 'Tu estado de cuenta', 'Adjunto', 'a1', now() - interval '2 hours'),
   ('demo', 'entrada', 'grosales@bcgroup.com.pe', 'Gerardo', 'Demo', 'Hola, ¿a qué hora es?', 'm1', now() - interval '1 hour'),
   ('demo', 'entrada', 'info@cliente.pe', 'Cliente', 'Cotización', 'Quisiera una cotización', 'c1', now() - interval '30 minutes');
  `);
  await ex(leer('0043_bandeja_ordenada.sql'));
  await ex(leer('0043_bandeja_ordenada.sql')); // idempotente

  console.log('— lo de antes, clasificado —');
  const tipos = Object.fromEntries((await db.query(`select message_id, tipo from correos`)).rows.map((r) => [r.message_id, r.tipo]));
  ok('1a el boletín con «darte de baja» → promoción', tipos.p1 === 'promocion', JSON.stringify(tipos));
  ok('1b no-reply → aviso', tipos.a1 === 'aviso', JSON.stringify(tipos));
  ok('1c una persona sigue siendo persona (info@ incluido)', tipos.m1 === 'persona' && tipos.c1 === 'persona', JSON.stringify(tipos));
  const cu = await uno(`select ultimo_uid, uidvalidity from correo_cuentas`);
  ok('1d la cuenta vuelve a leer sus 14 días', Number(cu.ultimo_uid) === 0 && cu.uidvalidity === null, JSON.stringify(cu));

  console.log('— los hilos —');
  await como('dueno');
  let hilos = (await uno(`select correo_hilos('demo') as r`)).r;
  const de = (c) => hilos.find((h) => h.contacto === c);
  ok('2a cada hilo trae su tipo', de('ofertas@tienda.pe').tipo === 'promocion' && de('no-reply@banco.pe').tipo === 'aviso' && de('info@cliente.pe').tipo === 'persona');
  ok('2b el de un contacto de WhatsApp usa su clave lead:', de('grosales@bcgroup.com.pe').clave === 'lead:l1', JSON.stringify(de('grosales@bcgroup.com.pe')));
  ok('2c el que solo escribió por correo, correo:', de('info@cliente.pe').clave === 'correo:info@cliente.pe');
  ok('2d nada hecho ni etiquetado aún', hilos.every((h) => h.hecho === false && Array.isArray(h.etiquetas) && h.etiquetas.length === 0));

  console.log('— etiquetas y hecho —');
  let r = (await uno(`select bandeja_marcar('demo', 'lead:l1', $1::jsonb) as r`, [JSON.stringify({ etiquetas: ['  Cotización ', 'cotización', 'Urgente', '', 'una etiqueta larguísima que no cabe en treinta letras'] })])).r;
  ok('3a limpia: sin repetidas ni vacías, cortadas a 30', JSON.stringify(r.etiquetas) === JSON.stringify(['Cotización', 'Urgente', 'una etiqueta larguísima que no']), JSON.stringify(r));
  await uno(`select bandeja_marcar('demo', 'correo:info@cliente.pe', '{"hecho": true}'::jsonb)`);
  hilos = (await uno(`select correo_hilos('demo') as r`)).r;
  ok('3b el hilo de WhatsApp+correo enseña las etiquetas (omnicanal)', JSON.stringify(de('grosales@bcgroup.com.pe').etiquetas) === '["Cotización","Urgente","una etiqueta larguísima que no"]');
  ok('3c «Hecho» sale como hecho', de('info@cliente.pe').hecho === true);
  await uno(`select bandeja_marcar('demo', 'lead:l1', '{"hecho": true}'::jsonb)`);
  r = (await uno(`select bandeja_contacto('demo', 'lead:l1') as r`)).r;
  ok('3d marcar hecho no borra las etiquetas', r.etiquetas.length === 3 && r.hecho_at, JSON.stringify(r));
  ok('3e ofrece las etiquetas que ya usa el negocio', r.usadas.includes('Cotización') && r.usadas.includes('Urgente'), JSON.stringify(r.usadas));

  console.log('— si vuelve a escribir, se reabre —');
  await clave('clave-buena');
  await ex(`select pg_sleep(0.01)`);
  const n = (await uno(`select correo_srv_guardar('demo', $1::jsonb) as r`, [JSON.stringify([
    { contacto: 'info@cliente.pe', asunto: 'Re: Cotización', texto: '¿Me respondes?', message_id: 'c2', fecha: new Date(Date.now() - 86400000).toISOString() },
  ])])).r;
  hilos = (await uno(`select correo_hilos('demo') as r`)).r;
  ok('4a un correo nuevo reabre el hilo (aunque su fecha sea vieja)', n === 1 && hilos.find((h) => h.contacto === 'info@cliente.pe').hecho === false, JSON.stringify(hilos.find((h) => h.contacto === 'info@cliente.pe')));

  console.log('— guardar con tipo —');
  let m = (await uno(`select correo_srv_guardar('demo', $1::jsonb) as r`, [JSON.stringify([
    { contacto: 'promo@ripley.pe', asunto: 'Cyber', texto: '', message_id: 'g1', tipo: 'promocion' },
    { contacto: 'x@y.pe', message_id: 'g2', tipo: 'raro' },
  ])])).r;
  const g = Object.fromEntries((await db.query(`select message_id, tipo from correos where message_id in ('g1','g2')`)).rows.map((x) => [x.message_id, x.tipo]));
  ok('5a guarda el tipo que manda la web (uno raro → persona)', m === 2 && g.g1 === 'promocion' && g.g2 === 'persona', JSON.stringify(g));
  m = (await uno(`select correo_srv_guardar('demo', $1::jsonb) as r`, [JSON.stringify([{ contacto: 'x@y.pe', message_id: 'g2', tipo: 'aviso', texto: 'ahora con texto' }])])).r;
  const g2 = await uno(`select tipo, texto from correos where message_id = 'g2'`);
  ok('5b al releer corrige el tipo y no cuenta como nuevo', m === 0 && g2.tipo === 'aviso' && g2.texto === 'ahora con texto', JSON.stringify({ m, g2 }));
  await clave('otra');
  await espera('5c sin la clave del servidor no guarda', () => uno(`select correo_srv_guardar('demo', '[]'::jsonb)`), /server_key/);

  console.log('— «es una persona» / «es promoción» —');
  await uno(`select correo_tipo_poner('demo', 'Ofertas@Tienda.pe', 'persona')`);
  await uno(`select correo_tipo_poner('demo', 'info@cliente.pe', 'promocion')`);
  hilos = (await uno(`select correo_hilos('demo') as r`)).r;
  ok('6a lo que dice el dueño gana a la clasificación', de('ofertas@tienda.pe').tipo === 'persona' && de('info@cliente.pe').tipo === 'promocion');
  ok('6b y no le borra el «hecho» ni las etiquetas a nadie', de('grosales@bcgroup.com.pe').etiquetas.length === 3);
  await uno(`select correo_tipo_poner('demo', 'ofertas@tienda.pe', null)`);
  hilos = (await uno(`select correo_hilos('demo') as r`)).r;
  ok('6c con null vuelve a decidirlo la clasificación', de('ofertas@tienda.pe').tipo === 'promocion');
  await espera('6d tipo inventado: no', () => uno(`select correo_tipo_poner('demo', 'a@b.pe', 'spam')`), /no válido/);

  console.log('— quién —');
  await como('empleado');
  await espera('7a el empleado no toca lo de un correo', () => uno(`select bandeja_marcar('demo', 'correo:info@cliente.pe', '{"hecho": false}'::jsonb)`), /dueño y el administrador/);
  r = (await uno(`select bandeja_marcar('demo', 'lead:l1', '{"etiquetas": ["Cliente fiel"]}'::jsonb) as r`)).r;
  ok('7b pero sí etiqueta a un contacto de WhatsApp', JSON.stringify(r.etiquetas) === '["Cliente fiel"]');
  await espera('7c ni a un contacto de otro negocio', () => uno(`select bandeja_marcar('demo', 'lead:l2', '{"hecho": true}'::jsonb)`), /no es de este negocio/);
  await espera('7d clave rara: no', () => uno(`select bandeja_marcar('demo', 'cualquiera', '{}'::jsonb)`), /no válido/);
  const vis = (await uno(`select bandeja_contactos_leer('demo') as r`)).r;
  ok('7e en el CRM, el empleado ve solo las de WhatsApp', vis.length > 0 && vis.every((x) => x.clave.startsWith('lead:')), JSON.stringify(vis));
  await como('dueno');
  const todas = (await uno(`select bandeja_contactos_leer('demo') as r`)).r;
  ok('7f el dueño ve también las del correo', todas.some((x) => x.clave.startsWith('correo:')), JSON.stringify(todas));
  await como('');
  await espera('7g alguien de fuera: nada', () => uno(`select bandeja_contactos_leer('demo')`), /No eres de este negocio/);
  const gr = await uno(`select has_function_privilege('anon', 'bandeja_marcar(text, text, jsonb)', 'execute') as a`);
  ok('7h sin sesión ni se puede llamar', gr.a === false);

  console.log(fallos ? `\n${fallos} MAL` : '\nTodo bien');
  process.exit(fallos ? 1 : 0);
}
main();
