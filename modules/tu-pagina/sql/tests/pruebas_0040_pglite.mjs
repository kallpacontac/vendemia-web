// npm i @electric-sql/pglite@0.2.17; node pruebas_0040_pglite.mjs <repo>
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PGlite } from '@electric-sql/pglite';

const repo = process.argv[2] ?? process.cwd();
const leer = (ruta) => readFileSync(resolve(repo, ruta), 'utf8').replace(/^notify pgrst.*;$/gm, '');
const base = leer('modules/datos/sql/0004_agenda_en_nube.sql');
const inicio = base.indexOf('create or replace function public.v2_autorizar_agenda');
const migracion = leer('modules/tu-pagina/sql/0040_citas_de_la_web.sql');
const deshacer = leer('modules/tu-pagina/sql/0040_citas_de_la_web_deshacer.sql');
const db = new PGlite();

try {
  await db.exec(`
    create role anon;
    create role authenticated;
    create schema auth;
    create function auth.role() returns text language sql as $$ select current_user::text $$;
    create function public.rol_en(text) returns text language sql as $$
      select case when $1 = 'n1' then coalesce(current_setting('t.rol', true), 'admin') end $$;
    create function public.agenda_en_nube(text) returns boolean language sql as $$ select true $$;
    create table public.appointments (id text primary key, company_id text);
    create table public.pagina_idem (company_id text, idem text, codigo text, ref_id text);
    revoke all on public.pagina_idem from anon, authenticated;
    insert into public.appointments values ('web', 'n1'), ('local', 'n1'), ('pedido', 'n1'), ('otra', 'n2');
    insert into public.pagina_idem values
      ('n1', '1', 'R-2345', 'web'), ('n1', '2', 'R-4567', 'web'),
      ('n1', '3', 'P-2345', 'pedido'), ('n1', '4', 'R-6789', 'borrada'),
      ('n2', '5', 'R-3456', 'otra'), ('n2', '6', 'R-5678', 'local');
  `);
  await db.exec(base.slice(inicio, base.indexOf('end $$;', inicio) + 'end $$;'.length));
  await db.exec(migracion);
  await db.exec(migracion);

  const origen = async (empresa, ids) => (await db.query(
    'select citas_de_la_web($1, $2) as ids', [empresa, ids],
  )).rows[0].ids;
  const ids = ['web', 'local', 'pedido', 'otra', 'borrada', 'web'];

  await db.exec('set role anon');
  await assert.rejects(origen('n1', ids), /permission denied/);
  await db.exec('set role authenticated');
  await assert.rejects(db.query('select * from pagina_idem'), /permission denied/);
  assert.deepEqual(await origen('n1', ids), ['web']);
  assert.deepEqual(await origen('n1', ['local']), []);
  assert.deepEqual(await origen('n1', []), []);
  assert.deepEqual(await origen('n1', null), []);
  await assert.rejects(origen('n1', Array(501).fill('web')), /Demasiadas citas/);
  await assert.rejects(origen('n2', ids), /No tienes acceso/);
  await db.exec("set t.rol = 'empleado'");
  await assert.rejects(origen('n1', ids), /dueño o el administrador/);
  await db.exec('reset role');
  await db.exec(deshacer);
  await assert.rejects(origen('n1', ids), /does not exist/);
  assert.equal((await db.query('select count(*)::int as total from pagina_idem')).rows[0].total, 6);
  console.log('Tu página 0040: origen histórico, aislamiento por negocio, permisos y deshacer.');
} finally {
  await db.close();
}
