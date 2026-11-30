// npm i @electric-sql/pglite@0.2.17; node pruebas_0005_pglite.mjs <repo>
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PGlite } from '@electric-sql/pglite';

const repo = process.argv[2] ?? process.cwd();
const leer = (ruta) => readFileSync(resolve(repo, ruta), 'utf8').replace(/^notify pgrst.*;$/gm, '');
const base = leer('modules/lector/sql/0004_por_aprobar_y_efectivo.sql');
const aplicar = leer('modules/tu-pagina/sql/0021_adelanto_de_citas.sql');
const inicio = aplicar.indexOf('create or replace function public.v2_comprobante_aplicar');
const migracion = leer('modules/lector/sql/0005_transferencia_del_barbero.sql');
const deshacer = leer('modules/lector/sql/0005_transferencia_del_barbero_deshacer.sql');
const db = new PGlite();

try {
  await db.exec(`
    create role anon;
    create role authenticated;
    create table appointments (id text primary key, company_id text, lead_id text, employee_id text, status text,
      slot_start text, slot_minutes int, created_at bigint, pagado_por text, metodo_pago text);
    create table appointment_services (appointment_id text, price numeric, catalog_item_id text, sort_order int);
    create table pending_payments (id text primary key, company_id text, appointment_id text, amount numeric,
      lead_id text, voucher_path text, operation_id text, image_hash text, verified int, order_id text);
    create table cobro_ajustes (company_id text primary key, efectivo_foto text);
    create table comprobantes_cobro (cita text, metodo text, monto numeric);
    create function v2_empleado_puede_cobrar(text) returns text language sql as $$ select 'e1'::text $$;
    create function v2_adelanto_minimo(text, numeric) returns numeric language sql as $$ select 0::numeric $$;
    create function lector_conectado(text) returns boolean language sql as $$
      select coalesce(nullif(current_setting('t.conectado', true), '')::boolean, false) $$;
    create function v2_foto_pago_validar(text, text, jsonb) returns jsonb language sql as $$ select $3 $$;
    create function v2_foto_pago_guardar(text, text, text, text, text, jsonb, text, numeric)
      returns void language sql as $$ insert into comprobantes_cobro values ($3, $7, $8) $$;
    insert into appointments (id, company_id, lead_id, employee_id, status) values
      ('transfer', 'n1', 'l1', 'e1', 'completed'), ('otro', 'n1', 'l2', 'e2', 'completed'),
      ('pago', 'n1', 'l3', 'e1', 'completed'), ('efectivo', 'n1', 'l4', 'e1', 'completed'),
      ('plin', 'n1', 'l5', 'e1', 'completed'), ('yape', 'n1', 'l6', 'e1', 'completed');
    insert into appointment_services (appointment_id, price) select id, 30 from appointments;
    insert into pending_payments (id, company_id, appointment_id, amount) values ('adelanto', 'n1', 'transfer', 10);
    insert into cobro_ajustes values ('n1', 'opcional');
  `);
  await db.exec(aplicar.slice(inicio, aplicar.indexOf('end $$;', inicio) + 'end $$;'.length));
  await db.exec(base.slice(base.indexOf('create or replace function public.empleado_cobrar_saldo(')));
  await db.exec(migracion);
  await db.exec(migracion);

  const foto = { url: 'https://res.cloudinary.com/test/image/upload/foto.jpg', hash: 'a'.repeat(64) };
  const cobrar = async (id, metodo, evidencia = foto) => (await db.query(
    "select empleado_cobrar_saldo('n1', $1, $2, $3) as cobro", [id, metodo, evidencia],
  )).rows[0].cobro;

  await assert.rejects(cobrar('transfer', 'bank_transfer', null), /necesitas la foto/);
  await assert.rejects(cobrar('otro', 'bank_transfer'), /Esa no es tuya/);
  const resultado = await cobrar('transfer', 'bank_transfer');
  assert.equal(resultado.cobrado, 20);
  assert.equal(resultado.metodo, 'bank_transfer');
  assert.deepEqual((await db.query("select metodo_pago, pagado_por from appointments where id = 'transfer'")).rows,
    [{ metodo_pago: 'bank_transfer', pagado_por: 'panel' }]);
  assert.deepEqual((await db.query("select metodo, monto from comprobantes_cobro where cita = 'transfer'")).rows,
    [{ metodo: 'bank_transfer', monto: '20' }]);
  await assert.rejects(cobrar('transfer', 'bank_transfer'), /Ya está cobrada/);
  assert.equal((await cobrar('plin', 'plin')).metodo, 'plin');
  assert.equal((await cobrar('yape', 'yape')).metodo, 'yape');

  await db.exec("set t.conectado = 'on'");
  for (const metodo of ['yape', 'plin', 'bank_transfer']) {
    await assert.rejects(cobrar('pago', metodo), /elige el pago que llegó/);
  }
  assert.equal((await cobrar('efectivo', 'cash', null)).metodo, 'cash');
  await db.exec("set t.conectado = 'off'");
  await db.exec(deshacer);
  await assert.rejects(cobrar('pago', 'bank_transfer'), /Elige cómo te pagaron/);
  assert.equal((await cobrar('pago', 'plin')).metodo, 'plin');
  console.log('Lector 0005: transferencia, evidencia, permisos, lector conectado y deshacer.');
} finally {
  await db.close();
}
