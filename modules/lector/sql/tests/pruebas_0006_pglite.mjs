import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PGlite } from '@electric-sql/pglite';

const repo = process.argv[2] ?? process.cwd();
const leer = (ruta) => readFileSync(resolve(repo, ruta), 'utf8').replace(/^notify pgrst.*;$/gm, '');
const aplicar = leer('modules/tu-pagina/sql/0021_adelanto_de_citas.sql');
const inicio = aplicar.indexOf('create or replace function public.v2_comprobante_aplicar');
const db = new PGlite();
const ex = (s) => db.exec(s);
const q = (s, p) => db.query(s, p);
const uno = async (s, p) => (await q(s, p)).rows[0];
const espera = (consulta, params, code = '42501') => assert.rejects(q(consulta, params), { code });

try {
await ex(`
create role anon; create role authenticated;
create schema auth; create function auth.uid() returns uuid language sql as $$ select '11111111-1111-1111-1111-111111111111'::uuid $$;
create schema cron; create table cron.job (jobname text);
create function cron.schedule(a text, b text, c text) returns int language sql as $$ insert into cron.job values (a); select 1 $$;
create function cron.unschedule(a text) returns boolean language sql as $$ delete from cron.job where jobname = a; select true $$;
create table public.companies (id text primary key, name text);
insert into companies values ('neg', 'Barbería Uno');
-- El rol y la ficha de quien llama, por prueba.
create function public.rol_en(p text) returns text language sql as $$ select case when p = 'neg' then coalesce(nullif(current_setting('t.rol', true), ''), 'dueno') end $$;
create function public.agenda_en_nube(text) returns boolean language sql as $$
  select coalesce(current_setting('t.nube', true), 'on') = 'on' $$;
create function public.v2_empleado_cobra(text) returns boolean language sql as $$
  select coalesce(current_setting('t.puede', true), 'on') = 'on' $$;
create function public.v2_empleado_puede_cobrar(p text) returns text language plpgsql as $$
begin
    if not public.v2_empleado_cobra(p) or not public.agenda_en_nube(p) then
        raise exception 'El equipo no tiene permiso para cobrar.' using errcode = '42501';
    end if;
    return 'e1';
end $$;
create function public.loyalty_srv_check() returns void language sql as $$ select $$;
create function public.v2_es_cancha(c text, i text) returns boolean language sql as $$ select false $$;
create table avisos (n serial, company text, tipo text, ref text, datos jsonb);
create function public.avisos_apuntar(p_company text, p_tipo text, p_ref text, p_datos jsonb,
    p_fila_creada timestamptz default now(), p_retraso interval default interval '0') returns void language sql as $$
    insert into avisos (company, tipo, ref, datos) values (p_company, p_tipo, p_ref, p_datos) $$;
create table leads (id text, company_id text, name text, phone text);
create table appointments (id text primary key, company_id text, lead_id text, service text, slot_start text, slot_end text,
  slot_minutes int, employee_id text, status text, created_at bigint, pagado_por text default '', metodo_pago text default '',
  beneficiario text default '', sede text not null default '');
create table appointment_services (id text primary key, appointment_id text, price double precision);
create table pending_payments (id text primary key, lead_id text, company_id text, amount numeric, voucher_path text, operation_id text,
  image_hash text, verified int, order_id text, appointment_id text, created_at bigint default extract(epoch from now())::bigint);
create table comprobantes_web (id uuid primary key default gen_random_uuid(), company_id text, appointment_id text, lead_id text,
  url text default '', image_hash text default '', estado text, revisado_por text default '', revisado_at timestamptz, monto numeric,
  motivo text default '', cotejo text default '', cotejado_at timestamptz, creado_at timestamptz default now(),
  fecha_pago text not null default '', codigo_seguridad text not null default '');
create table tu_pagina (company_id text, slug text, publicada boolean, secciones jsonb);
insert into tu_pagina values ('neg', 'uno', true, '{"citas":{"sedes":[{"nombre":"Centro"},{"nombre":"Norte"}]}}');
create table memberships (company_id text, auth_user_id text, employee_id text);
create table employees (id text, company_id text, name text);
insert into memberships values ('neg', '11111111-1111-1111-1111-111111111111', 'e1');
insert into employees values ('e1', 'neg', 'Carlos'), ('e2', 'neg', 'Pedro');
-- datos 0010, lo justo: foto subida por el servidor y no repetida.
create table comprobantes_cobro (id serial, company_id text, ref_tipo text, ref_id text, pago_id text, via text, url text,
  image_hash text, operacion text, metodo text, monto numeric, subido_por uuid);
create table cobro_ajustes (company_id text primary key, foto_pago text default 'apagada', actualizado_por uuid, actualizado_at timestamptz default now());
create table ticket_fotos (appointment_id text primary key, company_id text not null, url text not null check (url ~ '^https://res\\.cloudinary\\.com/[A-Za-z0-9_-]+/image/upload/'), hash text not null default '', subida_por text not null default '', created_at timestamptz not null default now());
create function public.v2_foto_pago_validar(p_company text, p_metodo text, p_foto jsonb) returns jsonb language plpgsql as $$
begin
    if exists (select 1 from comprobantes_cobro where company_id = p_company and image_hash = p_foto->>'hash')
       or exists (select 1 from pending_payments where company_id = p_company and image_hash = p_foto->>'hash') then
        raise exception 'Esta misma foto ya se usó para registrar otro pago.';
    end if;
    return jsonb_build_object('url', p_foto->>'url', 'hash', p_foto->>'hash', 'op', '');
end $$;
create function public.v2_foto_pago_guardar(p_company text, p_tipo text, p_ref text, p_pago text, p_via text,
    p_foto jsonb, p_metodo text, p_monto numeric) returns void language sql as $$
    insert into comprobantes_cobro (company_id, ref_tipo, ref_id, pago_id, via, url, image_hash, operacion, metodo, monto, subido_por)
    values (p_company, p_tipo, p_ref, coalesce(p_pago, ''), p_via, p_foto->>'url', p_foto->>'hash', '', p_metodo, p_monto, auth.uid()) $$;
create function public.v2_adelanto_minimo(c text, t numeric) returns numeric language sql as $$ select round(t / 2, 2) $$;
create function public.v2_canchas_cfg(c text) returns jsonb language sql as $$ select null::jsonb $$;
create function public.v2_hueco(c text, s text, m int, e text, i text) returns text language sql as $$ select null::text $$;
create function public.v2_comprobante_cita(p_slug text, p_codigo text, p_telefono text) returns public.appointments
  language sql as $$ select * from public.appointments where id = p_codigo $$;
`);
  await ex(aplicar.slice(inicio, aplicar.indexOf('end $$;', inicio) + 'end $$;'.length));
  for (const nombre of ['0001_lector_de_pagos', '0002_emparejar', '0003_el_barbero_elige',
    '0004_por_aprobar_y_efectivo', '0005_transferencia_del_barbero', '0006_equipo_solo_con_lector_activo',
    '0006_equipo_solo_con_lector_activo']) {
    await ex(leer(`modules/lector/sql/${nombre}.sql`));
  }
  await ex(`
    insert into leads values ('l1', 'neg', 'Ada', '999999999'), ('l2', 'neg', 'Rosa', '999999998');
    insert into appointments (id, company_id, lead_id, service, slot_start, slot_end, slot_minutes, employee_id, status)
    select id, 'neg', cliente, 'Corte', to_char((now() - interval '15 min') at time zone 'America/Lima', 'YYYY-MM-DD HH24:MI'),
      to_char(now() at time zone 'America/Lima', 'YYYY-MM-DD HH24:MI'), 15, 'e1', 'completed'
      from (values ('a1', 'l1'), ('a2', 'l2')) as fila(id, cliente);
    insert into appointment_services values ('s1', 'a1', 30), ('s2', 'a2', 35);
    insert into lector_dispositivos (id, company_id, clave, modelo, vinculado_at)
    values ('33333333-3333-3333-3333-333333333333', 'neg', repeat('x', 32), 'Prueba', now() - interval '1 hour');
    insert into lector_ajustes (company_id, foto) values ('neg', 'opcional');
    set t.rol = 'empleado';
    set role authenticated;
  `);
  const vinculado = () => uno("select lector_equipo_habilitado('neg') activo");
  const elegir = "select lector_cobrar_con('neg', 'a1', $1, null) resultado";
  const manual = "select empleado_cobrar_saldo('neg', 'a1', $1, null)";
  assert.equal((await vinculado()).activo, false);
  assert.equal((await uno("select lector_equipo_habilitado('otro') activo")).activo, false);
  await espera(elegir, [1]);
  for (const metodo of ['cash', 'yape', 'plin', 'bank_transfer']) await espera(manual, [metodo]);
  await ex(`
    reset role;
    update lector_dispositivos set ultimo_latido = now() - interval '31 minutes';
    set role authenticated;
  `);
  assert.equal((await vinculado()).activo, false);
  await espera(elegir, [1]);
  await ex(`
    reset role;
    update lector_dispositivos set ultimo_latido = now();
    set role authenticated;
    set t.puede = 'off';
  `);
  assert.equal((await vinculado()).activo, false);
  await espera(elegir, [1]);
  await ex("set t.puede = 'on'; set t.nube = 'off'");
  assert.equal((await vinculado()).activo, false);
  await ex("set t.nube = 'on'");
  assert.equal((await vinculado()).activo, true);
  await espera(manual, ['bank_transfer']);
  await assert.rejects(q(elegir, [999]), /ya no está en la lista/);

  // La foto se conserva, pero sin una notificación no marca el pago.
  const foto = { url: 'https://res.cloudinary.com/test/image/upload/foto.jpg', hash: '0'.repeat(64) };
  const pendiente = await uno("select lector_dejar_por_aprobar('neg', 'a2', $1) r", [foto]);
  assert.equal(pendiente.r.resultado, 'por_aprobar');
  await espera("select lector_aprobar_sin_yape('neg', 'a2', 'bank_transfer')");
  await ex(`
    reset role;
    insert into lector_avisos (dispositivo_id, company_id, huella, centimos, nombre, origen, cuando)
    values ('33333333-3333-3333-3333-333333333333', 'neg', 'transfer-prueba', 3000, 'Ada', 'Transferencia', now());
  `);
  assert.equal((await uno("select count(*)::int n from pending_payments where appointment_id = 'a2'")).n, 0);
  const aviso = (await uno("select id from lector_avisos where huella = 'transfer-prueba'")).id;
  await ex('set role authenticated');
  assert.equal((await uno(elegir, [aviso])).resultado.resultado, 'cobrada');
  await assert.rejects(q(elegir, [aviso]), /ya se asignó/);
  await ex(`
    reset role;
    update lector_dispositivos set revocado_at = now();
    set role authenticated;
  `);
  assert.equal((await vinculado()).activo, false);
  await espera(elegir, [aviso]);
  await ex("set t.rol = 'admin'");
  assert.equal((await uno("select lector_aprobar_sin_yape('neg', 'a2', 'bank_transfer') r")).r.resultado, 'cobrada');
  await ex('reset role');
  assert.deepEqual((await q('select distinct metodo_pago from appointments')).rows, [{ metodo_pago: 'bank_transfer' }]);
  await ex(leer('modules/lector/sql/0006_equipo_solo_con_lector_activo_deshacer.sql'));
  assert.equal((await uno("select has_function_privilege('authenticated', 'empleado_cobrar_saldo(text,text,text,jsonb)', 'execute') ok")).ok, true);
  console.log('Lector 0006: permisos, señal, pago del lector, evidencia pendiente, aprobación de Caja y reversión.');
} finally {
  await db.close();
}
