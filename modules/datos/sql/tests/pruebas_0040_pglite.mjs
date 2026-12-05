/**
 * Prueba de modules/datos/sql/0040_editar_cliente.sql contra PGlite.
 * Primero reproduce el fallo con la función de la 0004; luego carga la 0040.
 *
 *   mkdir <tmp> && cd <tmp> && npm i @electric-sql/pglite@0.2.17
 *   cp <repo>/modules/datos/sql/tests/pruebas_0040_pglite.mjs . && node pruebas_0040_pglite.mjs <repo>
 */
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
const repo = process.argv[2];
const leer = (p) => readFileSync(`${repo}/${p}`, 'utf8').replace(/notify pgrst[^;]*;/g, '');

const db = new PGlite();
const ex = (s) => db.exec(s);
let fallos = 0;
const ok = (n, c, extra = '') => { if (!c) fallos++; console.log(c ? 'ok  ' : 'MAL ', n, c ? '' : extra); };
const espera = async (n, f, patron) => {
  try { await f(); console.log('MAL  (no lanzó)', n); fallos++; }
  catch (e) { const b = patron.test(e.message); if (!b) fallos++; console.log(b ? 'ok  ' : 'MAL ', n, '→', e.message); }
};
const uno = async (s, p) => (await db.query(s, p)).rows[0];
const editar = async (c, datos) => (await uno(`select agenda_lead_actualizar($1, $2::jsonb) as r`, [c, JSON.stringify(datos)])).r;
const lead = (id) => uno(`select * from leads where id = $1`, [id]);

await ex(`
create function public.v2_autorizar_agenda(p text, e boolean default false) returns text language plpgsql as $$
begin if p = 'ajeno' then raise exception 'No tienes acceso a este negocio.'; end if; return 'dueno'; end $$;
create function public.v2_json(p text) returns jsonb language plpgsql immutable as $$
begin return coalesce(nullif(btrim(coalesce(p, '')), '')::jsonb, '{}'::jsonb);
exception when others then return '{}'::jsonb; end $$;
create table leads (id text primary key, company_id text, name text, customer_email text,
  customer_address text, notas_salon text, custom_data text);
insert into leads values ('l1', 'demo', '', '', '', '', '{"rubro":"salón","_sistema":"x"}'),
                         ('l2', 'otro', 'Ana', '', '', '', '');
`);

// La función tal como quedó en la 0004 (la que falla en producción).
const sql0004 = leer('modules/datos/sql/0004_agenda_en_nube.sql');
const ini = sql0004.indexOf('create or replace function public.agenda_lead_actualizar');
const fin = sql0004.indexOf('end $$;', ini) + 'end $$;'.length;
await ex(sql0004.slice(ini, fin));
console.log('— la 0004 —');
await espera('0a la 0004 falla al guardar el nombre', () => editar('demo', { lead_id: 'l1', name: 'BC Group' }), /malformed array literal/);

await ex(leer('modules/datos/sql/0040_editar_cliente.sql'));
console.log('— la 0040 —');
let r = await editar('demo', { lead_id: 'l1', name: '  BC Group ', notas_salon: 'Negocio: Saray Hair Style\nRubro: Salón' });
let l = await lead('l1');
ok('1a guarda nombre y notas', l.name === 'BC Group' && l.notas_salon.startsWith('Negocio: Saray'), JSON.stringify(l));
ok('1b dice qué guardó', JSON.stringify(r.actualizados) === '["name","notas_salon"]', JSON.stringify(r));

r = await editar('demo', { lead_id: 'l1', customer_email: 'Clientes@BCGroup.com.pe', customer_address: 'Lima' });
l = await lead('l1');
ok('2a correo en minúsculas y dirección', l.customer_email === 'clientes@bcgroup.com.pe' && l.customer_address === 'Lima', JSON.stringify(l));
ok('2b el nombre no se tocó', l.name === 'BC Group');
await espera('2c correo inválido', () => editar('demo', { lead_id: 'l1', customer_email: 'no-es-correo' }), /no es válido/);

r = await editar('demo', { lead_id: 'l1', custom_data: { rubro: 'Salón de belleza', _sistema: 'pisado' } });
l = await lead('l1');
const cd = JSON.parse(l.custom_data);
ok('3a datos recogidos: cambia el valor', cd.rubro === 'Salón de belleza', l.custom_data);
ok('3b las claves con _ no se pisan', cd._sistema === 'x', l.custom_data);
ok('3c actualizados y claves_custom', JSON.stringify(r.actualizados) === '["custom_data"]' && JSON.stringify(r.claves_custom) === '["rubro"]', JSON.stringify(r));

r = await editar('demo', { lead_id: 'l1', notas_salon: '' });
ok('4a vaciar las notas', (await lead('l1')).notas_salon === '' && JSON.stringify(r.actualizados) === '["notas_salon"]');
r = await editar('demo', { lead_id: 'l1' });
ok('4b sin cambios, nada', JSON.stringify(r.actualizados) === '[]', JSON.stringify(r));

await espera('5a cliente de otro negocio', () => editar('demo', { lead_id: 'l2', name: 'X' }), /no es de este negocio/);
await espera('5b sin acceso', () => editar('ajeno', { lead_id: 'l1', name: 'X' }), /No tienes acceso/);

console.log(fallos ? `\n${fallos} MAL` : '\nTodo bien');
process.exit(fallos ? 1 : 0);
