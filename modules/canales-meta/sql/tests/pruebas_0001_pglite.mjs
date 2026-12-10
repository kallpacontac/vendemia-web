/**
 * Prueba de modules/canales-meta/sql/0001_canales_meta.sql contra PGlite.
 * tu_pagina_autorizar y loyalty_srv_check simulados con ajustes de la sesión.
 *
 *   mkdir <tmp> && cd <tmp> && npm i @electric-sql/pglite@0.2.17
 *   cp <repo>/modules/canales-meta/sql/tests/pruebas_0001_pglite.mjs . && node pruebas_0001_pglite.mjs <repo>
 */
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';

async function main() {
  const repo = process.argv[2];
  const sql = readFileSync(`${repo}/modules/canales-meta/sql/0001_canales_meta.sql`, 'utf8');
  const db = new PGlite();
  const ex = (s) => db.exec(s);
  let fallos = 0;
  const ok = (n, c, extra = '') => { if (!c) fallos++; console.log(c ? 'ok  ' : 'MAL ', n, c ? '' : extra); };
  const espera = async (n, f, patron) => {
    try { await f(); console.log('MAL  (no lanzó)', n); fallos++; }
    catch (e) { const b = patron.test(e.message); if (!b) fallos++; console.log(b ? 'ok  ' : 'MAL ', n, '→', e.message); }
  };
  const uno = async (s, p) => (await db.query(s, p)).rows[0];
  const ajustar = (k, v) => ex(`select set_config('t.${k}', '${v}', false)`);

  await ex(`
  create role anon; create role authenticated;
  create table companies (id text primary key);
  insert into companies values ('saray'), ('otro');
  create function public.tu_pagina_autorizar(p text) returns text language plpgsql stable as $$
  begin
    if current_setting('t.rol', true) not in ('dueno', 'admin') then
      raise exception 'Eso lo hace el dueño o el administrador del negocio.' using errcode = '42501';
    end if;
    return current_setting('t.rol', true);
  end $$;
  create function public.loyalty_srv_check() returns void language plpgsql as $$
  begin
    if current_setting('t.srv', true) is distinct from 'si' then raise exception 'loyalty:forbidden'; end if;
  end $$;
  `);
  await ex(sql);
  await ex(sql); // idempotente

  const guardar = (company, canal, cuenta, waba = null, page = null) =>
    uno(`select public.meta_srv_guardar($1, null, $2, $3, $4, $5, 'Nombre', true, 'v1.a.b.c', null, '{"x":1}'::jsonb) as r`, [company, canal, cuenta, waba, page]);
  const eventos = (objeto, trozos) => uno(`select public.meta_srv_eventos($1, $2::jsonb) as n`, [objeto, JSON.stringify(trozos)]);

  await ajustar('srv', 'no');
  await espera('1  sin clave de servidor no guarda', () => guardar('saray', 'whatsapp', '111'), /forbidden/);
  await ajustar('srv', 'si');

  ok('2  guarda WhatsApp', (await guardar('saray', 'whatsapp', '111', '999')).r.status === 'ok');
  ok('2b compañía que no existe', (await guardar('nadie', 'whatsapp', '222')).r.status === 'not_found');
  ok('3  el mismo número en otro negocio se rechaza', (await guardar('otro', 'whatsapp', '111', '999')).r.status === 'de_otro');
  ok('3b reconectar el mismo número en el mismo negocio', (await guardar('saray', 'whatsapp', '111', '999')).r.status === 'ok');

  // Un número nuevo reemplaza al anterior del mismo negocio.
  ok('4  otro número en el mismo negocio', (await guardar('saray', 'whatsapp', '112', '998')).r.status === 'ok');
  const est = await uno(`select string_agg(cuenta_id || ':' || estado, ',' order by cuenta_id) as e from canales_meta where company_id = 'saray' and canal = 'whatsapp'`);
  ok('4b el anterior queda desconectado', est.e === '111:desconectado,112:conectado', est.e);
  ok('4c el liberado lo puede tomar otro negocio', (await guardar('otro', 'whatsapp', '111', '999')).r.status === 'ok');

  ok('5  Messenger e Instagram', (await guardar('saray', 'messenger', 'P1', null, 'P1')).r.status === 'ok' && (await guardar('saray', 'instagram', 'IG1', null, 'P1')).r.status === 'ok');

  // Eventos
  const n1 = await eventos('whatsapp_business_account', [
    { canal: 'whatsapp', cuenta_id: '112', campo: 'messages', clave: 'k1', payload: { a: 1 } },
    { canal: 'whatsapp', cuenta_id: '998', campo: 'message_template_status_update', clave: 'k2', payload: { b: 1 } },
    { canal: 'whatsapp', cuenta_id: '555', campo: 'messages', clave: 'k3', payload: { c: 1 } },
  ]);
  ok('6  tres eventos', n1.n === 3, JSON.stringify(n1));
  const n2 = await eventos('whatsapp_business_account', [{ canal: 'whatsapp', cuenta_id: '112', campo: 'messages', clave: 'k1', payload: { a: 1 } }]);
  ok('6b el reintento de Meta no duplica', n2.n === 0);
  const res = await uno(`select string_agg(clave || '=' || coalesce(company_id, '∅'), ',' order by clave) as e from meta_eventos`);
  ok('7  por número, por WABA (plantillas) y huérfano', res.e === 'k1=saray,k2=saray,k3=∅', res.e);
  await eventos('instagram', [{ canal: 'instagram', cuenta_id: 'IG1', campo: 'message', clave: 'k4', payload: {} }]);
  ok('7b Instagram', (await uno(`select company_id from meta_eventos where clave = 'k4'`)).company_id === 'saray');
  await espera('7c más de 200 trozos', () => eventos('page', Array.from({ length: 201 }, (_, i) => ({ canal: 'messenger', cuenta_id: 'P1', clave: 'x' + i, payload: {} }))), /meta:trozos/);

  // Limpieza
  await ex(`update meta_eventos set procesado_at = now() - interval '8 days' where clave = 'k1'`);
  await ex(`update meta_eventos set recibido_at = now() - interval '31 days' where clave = 'k3'`);
  await eventos('page', [{ canal: 'messenger', cuenta_id: 'P1', campo: 'message', clave: 'k5', payload: {} }]);
  const quedan = await uno(`select string_agg(clave, ',' order by clave) as e from meta_eventos`);
  ok('8  se borra lo procesado viejo y lo huérfano viejo', quedan.e === 'k2,k4,k5', quedan.e);

  await eventos('whatsapp_business_account', [{ canal: 'whatsapp', cuenta_id: '112', campo: 'messages', clave: 'k7', payload: {} }]);
  // Panel
  await ajustar('rol', 'empleado');
  await espera('9  un empleado no ve los canales', () => uno(`select public.meta_panel('saray')`), /dueño o el administrador/);
  await ajustar('rol', 'dueno');
  const p = (await uno(`select public.meta_panel('saray') as p`)).p;
  ok('9b el dueño ve 3 canales', p.canales.length === 3, JSON.stringify(p));
  ok('9c sin token en el panel', !JSON.stringify(p).includes('v1.a.b.c'));
  ok('9d último evento del WhatsApp', p.canales.find((c) => c.canal === 'whatsapp').ultimo_evento !== null);

  // Detalle, canal y desconectar
  await uno(`select public.meta_srv_detalle('saray', 'whatsapp', '{"plantillas":{"a":"APPROVED"}}'::jsonb, null)`);
  const c = (await uno(`select public.meta_srv_canal('saray', 'whatsapp') as c`)).c;
  ok('10 canal con token y detalle combinado', c.token === 'v1.a.b.c' && c.waba_id === '998' && c.detalle.x === 1 && c.detalle.plantillas.a === 'APPROVED', JSON.stringify(c));
  await uno(`select public.meta_srv_detalle('saray', 'whatsapp', null, 'Token revocado')`);
  ok('10b error marca estado error', (await uno(`select estado from canales_meta where company_id='saray' and canal='whatsapp' and cuenta_id='112'`)).estado === 'error');
  await uno(`select public.meta_srv_desconectar('saray', 'whatsapp')`);
  const d = await uno(`select estado, token_cifrado from canales_meta where cuenta_id = '112'`);
  ok('11 desconectar borra el token', d.estado === 'desconectado' && d.token_cifrado === 'borrado');
  ok('11b ya no hay canal', (await uno(`select public.meta_srv_canal('saray', 'whatsapp') as c`)).c.status === 'no');
  await eventos('whatsapp_business_account', [{ canal: 'whatsapp', cuenta_id: '112', campo: 'messages', clave: 'k6', payload: {} }]);
  ok('11c lo que llega tras desconectar no es de nadie', (await uno(`select company_id from meta_eventos where clave = 'k6'`)).company_id === null);

  // Permisos
  const g = await uno(`select has_function_privilege('authenticated', 'public.meta_srv_eventos(text, jsonb)', 'execute') as a,
                              has_function_privilege('anon', 'public.meta_panel(text)', 'execute') as b,
                              has_table_privilege('authenticated', 'public.canales_meta', 'select') as c`);
  ok('12 permisos: srv no a authenticated, panel no a anon, tabla cerrada', !g.a && !g.b && !g.c, JSON.stringify(g));

  console.log(fallos ? `\n${fallos} FALLOS` : '\nTodo bien');
  process.exit(fallos ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
