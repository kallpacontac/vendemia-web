/**
 * Prueba de modules/datos/sql/0045_importar_clientes.sql contra PGlite.
 * rol_en simulado con un ajuste de la sesión; v2_telefono y v2_lead copiados de la 0004.
 *
 *   mkdir <tmp> && cd <tmp> && npm i @electric-sql/pglite@0.2.17
 *   cp <repo>/modules/datos/sql/tests/pruebas_0045_pglite.mjs . && node pruebas_0045_pglite.mjs <repo>
 */
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';

async function main() {
  const repo = process.argv[2];
  const leer = (f) => readFileSync(`${repo}/modules/datos/sql/${f}`, 'utf8');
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
  const importar = async (filas) => (await uno(`select public.clientes_importar('demo', $1::jsonb) as r`, [JSON.stringify(filas)])).r;

  // Lo que la 0045 usa de otras migraciones, igual que allí.
  const v0004 = leer('0004_agenda_en_nube.sql');
  const sacar = (nombre) => {
    const i = v0004.indexOf(`create or replace function public.${nombre}(`);
    return v0004.slice(i, v0004.indexOf('$$;', i) + 3);
  };
  await ex(`
  create role anon; create role authenticated;
  create function public.rol_en(p text) returns text language sql stable as $$ select nullif(current_setting('t.rol', true), '') $$;
  create table leads (id text primary key, company_id text, phone text, name text, source text, customer_email text,
                      cumple text, notas_salon text, created_at timestamptz default now());
  create table bandeja_contactos (company_id text not null, clave text not null, etiquetas text[] not null default '{}',
                      hecho_at timestamptz, tipo text, actualizado_at timestamptz not null default now(), primary key (company_id, clave));
  insert into leads (id, company_id, phone, name, customer_email, cumple, notas_salon) values
    ('l1', 'demo', '51999111222', 'Ana Ruiz', null, null, null),
    ('l2', 'demo', '51988777666', '', 'beto@x.pe', '03-15', 'cliente antiguo'),
    ('l3', 'otro', '51977000111', 'Zoe', null, null, null);
  insert into bandeja_contactos (company_id, clave, etiquetas) values ('demo', 'lead:l1', '{VIP}');
  `);
  await ex(sacar('v2_telefono'));
  await ex(sacar('v2_lead'));
  await ex(leer('0045_importar_clientes.sql'));
  await ex(leer('0045_importar_clientes.sql')); // idempotente

  como('empleado');
  await espera('1  un empleado no importa', () => importar([]), /Solo el dueño/);
  como('');
  await espera('1b alguien de fuera no importa', () => importar([]), /Solo el dueño/);
  como('admin');
  await espera('1c sin array', () => uno(`select public.clientes_importar('demo', '{}'::jsonb)`), /Faltan las filas/);
  await espera('1d más de 1000', () => importar(Array.from({ length: 1001 }, (_, i) => ({ fila: i, nombre: 'x', telefono: '9' + String(i).padStart(8, '0') }))), /1\.000/);

  como('dueno');
  const r = await importar([
    { fila: 2, nombre: '  Carla   Díaz ', telefono: '987 654 321', correo: 'CARLA@X.PE', cumple: '12-24', etiquetas: ['Postulante', ' estilista '], notas: 'Viene de Instagram' },
    { fila: 3, nombre: 'Ana R. (nuevo nombre)', telefono: '+51 999 111 222', correo: 'ana@x.pe', etiquetas: ['vip', 'Frecuente'] },
    { fila: 4, nombre: 'Beto', telefono: '988777666', correo: 'otro@x.pe', cumple: '01-01', notas: 'no debe pisar' },
    { fila: 5, nombre: 'Sin cel', telefono: '12' },
    { fila: 6, nombre: '', telefono: '966555444' },
    { fila: 7, nombre: 'Dani', telefono: '955444333', correo: 'beto@x.pe', cumple: '31-12' },
    { fila: 8, nombre: 'Eva', telefono: '944333222', correo: 'no-es-correo' },
  ]);
  ok('2  cuenta nuevos', r.nuevos === 3, JSON.stringify(r));
  ok('2b cuenta actualizados', r.actualizados === 2, JSON.stringify(r));
  ok('2c errores con su fila', JSON.stringify(r.errores) === JSON.stringify([{ fila: 5, motivo: 'Celular no válido' }, { fila: 6, motivo: 'Cliente nuevo sin nombre' }]), JSON.stringify(r.errores));

  const carla = await uno(`select * from leads where phone = '51987654321'`);
  ok('3  nuevo: nombre limpio, 51 delante, origen', carla?.name === 'Carla Díaz' && carla.company_id === 'demo' && carla.source === 'importado', JSON.stringify(carla));
  ok('3b nuevo: correo en minúsculas, cumple y notas', carla.customer_email === 'carla@x.pe' && carla.cumple === '12-24' && carla.notas_salon === 'Viene de Instagram', JSON.stringify(carla));
  const etqC = await uno(`select etiquetas from bandeja_contactos where clave = $1`, ['lead:' + carla.id]);
  ok('3c nuevo: etiquetas limpias', JSON.stringify(etqC?.etiquetas) === JSON.stringify(['estilista', 'Postulante'].sort()) || JSON.stringify(etqC?.etiquetas) === JSON.stringify(['Postulante', 'estilista']), JSON.stringify(etqC));

  const ana = await uno(`select * from leads where id = 'l1'`);
  ok('4  existente: el nombre NO se pisa', ana.name === 'Ana Ruiz', ana.name);
  ok('4b existente: rellena el correo vacío', ana.customer_email === 'ana@x.pe', ana.customer_email);
  const etqA = await uno(`select etiquetas from bandeja_contactos where clave = 'lead:l1'`);
  ok('4c etiquetas se suman sin repetir (vip = VIP)', JSON.stringify(etqA.etiquetas) === JSON.stringify(['VIP', 'Frecuente']), JSON.stringify(etqA.etiquetas));

  const beto = await uno(`select * from leads where id = 'l2'`);
  ok('5  sin nombre: lo rellena', beto.name === 'Beto', beto.name);
  ok('5b correo, cumple y notas existentes no se pisan', beto.customer_email === 'beto@x.pe' && beto.cumple === '03-15' && beto.notas_salon === 'cliente antiguo', JSON.stringify(beto));

  const dani = await uno(`select * from leads where phone = '51955444333'`);
  ok('6  correo de otro cliente: no se pone; cumple inválido: tampoco', dani && dani.customer_email === null && dani.cumple === null, JSON.stringify(dani));
  const eva = await uno(`select * from leads where phone = '51944333222'`);
  ok('6b correo mal escrito: el cliente igual entra', eva && eva.customer_email === null, JSON.stringify(eva));
  ok('6c no toca otro negocio', (await uno(`select count(*)::int n from leads where company_id = 'otro'`)).n === 1);

  const r2 = await importar([{ fila: 2, nombre: 'Carla Díaz', telefono: '987654321', etiquetas: ['postulante'] }]);
  ok('7  repetir: ni nuevo ni actualizado', r2.nuevos === 0 && r2.actualizados === 0 && r2.errores.length === 0, JSON.stringify(r2));
  ok('7b sin duplicar el cliente', (await uno(`select count(*)::int n from leads where phone = '51987654321'`)).n === 1);

  const muchas = Array.from({ length: 12 }, (_, i) => `E${i}`);
  await importar([{ fila: 9, nombre: 'Fede', telefono: '933222111', etiquetas: muchas }]);
  const fede = await uno(`select b.etiquetas from leads l join bandeja_contactos b on b.clave = 'lead:' || l.id where l.phone = '51933222111'`);
  ok('8  como mucho 8 etiquetas', fede.etiquetas.length === 8, JSON.stringify(fede));

  console.log(fallos ? `\n${fallos} FALLOS` : '\nTodo bien');
  process.exit(fallos ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
