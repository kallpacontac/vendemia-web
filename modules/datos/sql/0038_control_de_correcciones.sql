-- ═══════════════════════════════════════════════════════════════════════════════
-- ARQUITECTURA v2 · 0038: quién puede corregir cobros, por qué, y que el dueño lo vea
-- ═══════════════════════════════════════════════════════════════════════════════
--
-- 1-dic-2026, Alvaro (The 24/7), sobre la 0037: «le pueden jugar chueco al dueño… si se anula debe
-- ser visible para un cierre de caja o auditoría interna… el admin puede ser otra persona a la que se
-- le delegue: que por defecto lo pueda hacer, pero con una opción para que no».
--
--   · cobro_ajustes.admin_corrige (de serie true): el dueño lo apaga en Configuración › Equipo.
--     Apagado, el administrador no corrige ni quita cobros; el dueño siempre puede.
--   · Toda corrección exige un MOTIVO (3+ letras), que queda en cobros_corregidos.
--   · caja_correcciones_del_dia: lo corregido de un día, con quién y por qué, para el Cierre.
--   · Cada corrección manda un aviso «Cobro corregido» al celular del dueño y del administrador
--     (avisos, tipo 'pago'), si los avisos están instalados. Ningún aviso tumba la corrección.
--   · Si la cita ya entró en un pago de comisión (comision_cierres), la respuesta lo dice: la
--     comisión cuenta al estar ATENDIDA Y COBRADA (desde el 24-nov), así que al quitar el cobro sale
--     de «por pagar»; si ya se le pagó, hay que descontársela a mano o deshacer ese pago.
--
-- caja_corregir_cobro de la 0037 pasa a llamarse v2_corregir_cobro_base (sin acceso desde fuera) y la
-- nueva, con la misma firma, pone estas reglas delante. Necesita 0037. Idempotente.
-- Prueba: tests/pruebas_0038_pglite.mjs. Deshacer: 0038_control_de_correcciones_deshacer.sql
-- ═══════════════════════════════════════════════════════════════════════════════

begin;

alter table public.cobro_ajustes add column if not exists admin_corrige     boolean not null default true;
alter table public.cobro_ajustes add column if not exists admin_corrige_por uuid;
alter table public.cobro_ajustes add column if not exists admin_corrige_at  timestamptz;

-- La de la 0037 queda como base, solo para la nueva.
do $$
begin
    if to_regprocedure('public.v2_corregir_cobro_base(text, text, text, text, text, text)') is null then
        alter function public.caja_corregir_cobro(text, text, text, text, text, text) rename to v2_corregir_cobro_base;
    end if;
end $$;
revoke execute on function public.v2_corregir_cobro_base(text, text, text, text, text, text) from public, anon, authenticated;

create or replace function public.v2_admin_corrige(p_company text)
returns boolean language sql stable security definer set search_path = public as $$
    select coalesce((select admin_corrige from public.cobro_ajustes where company_id = p_company), true);
$$;
revoke execute on function public.v2_admin_corrige(text) from public, anon, authenticated;

-- Nombre de quien hizo algo: su ficha del equipo, o su correo.
create or replace function public.v2_nombre_usuario(p_company text, p_uid uuid)
returns text language sql stable security definer set search_path = public as $$
    select coalesce(
        (select nullif(btrim(e.name), '') from public.memberships m
           join public.employees e on e.id = m.employee_id and e.company_id = m.company_id
          where m.company_id = p_company and m.auth_user_id = p_uid::text limit 1),
        (select u.email from auth.users u where u.id = p_uid),
        'Alguien');
$$;
revoke execute on function public.v2_nombre_usuario(text, uuid) from public, anon, authenticated;

create or replace function public.caja_corregir_cobro(p_company text, p_cita text, p_accion text,
                                                      p_metodo text default null, p_pago text default null,
                                                      p_motivo text default '')
returns jsonb language plpgsql security definer set search_path = public as $$
declare
    v_rol    text := public.v2_autorizar_agenda(p_company);
    v_motivo text := left(btrim(coalesce(p_motivo, '')), 200);
    v_r      jsonb;
    v_cita   public.appointments;
    v_log    public.cobros_corregidos;
    v_cierre jsonb;
    v_quien  text;
begin
    if v_rol = 'admin' and not public.v2_admin_corrige(p_company) then
        raise exception 'El dueño no habilitó que el administrador corrija cobros. Pídeselo a él.' using errcode = '42501';
    end if;
    if char_length(v_motivo) < 3 then raise exception 'Escribe por qué corriges este cobro: lo verá el dueño.'; end if;

    v_r := public.v2_corregir_cobro_base(p_company, p_cita, p_accion, p_metodo, p_pago, v_motivo);
    if p_accion = 'metodo' and not coalesce((v_r->>'cambio')::boolean, false) then return v_r; end if;

    -- ¿Ya se pagó su comisión? Entonces quitar el cobro no la devuelve sola.
    if coalesce((v_r->>'descobrada')::boolean, false) then
        select jsonb_build_object('pagado_at', c.pagado_at,
                                  'empleado', coalesce((select e.name from public.employees e where e.id = c.employee_id and e.company_id = p_company), ''))
          into v_cierre
          from public.comision_cierres c
         where c.company_id = p_company and p_cita = any (c.citas)
         order by c.pagado_at desc limit 1;
        if v_cierre is not null then v_r := v_r || jsonb_build_object('cierre', v_cierre); end if;
    end if;

    -- El aviso al dueño y al administrador. Nunca tumba la corrección.
    begin
        select * into v_log from public.cobros_corregidos
         where company_id = p_company and appointment_id = p_cita order by hecho_at desc limit 1;
        select * into v_cita from public.appointments where id = p_cita;
        v_quien := public.v2_nombre_usuario(p_company, (select auth.uid()));
        if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                    where n.nspname = 'public' and p.proname = 'avisos_apuntar') then
            execute 'select public.avisos_apuntar($1, $2, $3, $4)'
              using p_company, 'pago', 'corregido:' || v_log.id::text,
                    jsonb_build_object('clase', 'corregido', 'accion', p_accion, 'quien', v_quien,
                                       'monto', coalesce(v_log.monto, (v_r->>'monto')::numeric),
                                       'antes', v_log.antes, 'motivo', v_motivo,
                                       'cita', p_cita, 'lead_id', v_cita.lead_id,
                                       'servicio', coalesce(v_cita.service, ''), 'slot', v_cita.slot_start);
        end if;
    exception when others then
        raise warning 'caja_corregir_cobro aviso: %', sqlerrm;
    end;
    return v_r;
end $$;
revoke execute on function public.caja_corregir_cobro(text, text, text, text, text, text) from public, anon;
grant  execute on function public.caja_corregir_cobro(text, text, text, text, text, text) to authenticated;

-- Lo corregido en un día (hora de Lima), para el Cierre. Dueño o administrador.
create or replace function public.caja_correcciones_del_dia(p_company text, p_dia text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
    perform public.v2_autorizar_agenda(p_company);
    if coalesce(p_dia, '') !~ '^\d{4}-\d{2}-\d{2}$' then raise exception 'Día no válido: %', p_dia; end if;
    return coalesce((
        select jsonb_agg(jsonb_build_object(
                   'id', c.id, 'accion', c.accion, 'monto', c.monto, 'antes', c.antes, 'motivo', c.motivo,
                   'hecho_at', c.hecho_at, 'quien', public.v2_nombre_usuario(p_company, c.hecho_por),
                   'cita', c.appointment_id, 'servicio', coalesce(a.service, ''),
                   'cliente', coalesce(nullif(l.name, ''), l.phone, ''))
                 order by c.hecho_at desc)
          from public.cobros_corregidos c
          left join public.appointments a on a.id = c.appointment_id and a.company_id = c.company_id
          left join public.leads l on l.id = a.lead_id and l.company_id = c.company_id
         where c.company_id = p_company
           and (c.hecho_at at time zone 'America/Lima')::date = p_dia::date), '[]'::jsonb);
end $$;
revoke execute on function public.caja_correcciones_del_dia(text, text) from public, anon;
grant  execute on function public.caja_correcciones_del_dia(text, text) to authenticated;

-- Lo que puede el administrador. Leerlo: cualquiera del negocio. Cambiarlo: solo el dueño.
create or replace function public.admin_permisos(p_company text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
    if public.rol_en(p_company) is null then raise exception 'No tienes acceso a este negocio.' using errcode = '42501'; end if;
    return jsonb_build_object('corregir_cobros', public.v2_admin_corrige(p_company));
end $$;

create or replace function public.admin_permisos_guardar(p_company text, p_corregir_cobros boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
    if public.rol_en(p_company) is distinct from 'dueno' then
        raise exception 'Esto solo lo cambia el dueño del negocio.' using errcode = '42501';
    end if;
    if p_corregir_cobros is null then raise exception 'Elige sí o no.'; end if;
    insert into public.cobro_ajustes (company_id, admin_corrige, admin_corrige_por, admin_corrige_at)
    values (p_company, p_corregir_cobros, (select auth.uid()), now())
    on conflict (company_id) do update
       set admin_corrige = excluded.admin_corrige, admin_corrige_por = excluded.admin_corrige_por,
           admin_corrige_at = excluded.admin_corrige_at;
    return jsonb_build_object('corregir_cobros', p_corregir_cobros);
end $$;
revoke execute on function public.admin_permisos(text) from public, anon;
grant  execute on function public.admin_permisos(text) to authenticated;
revoke execute on function public.admin_permisos_guardar(text, boolean) from public, anon;
grant  execute on function public.admin_permisos_guardar(text, boolean) to authenticated;

commit;

notify pgrst, 'reload schema';

-- Comprobación: debe decir true, true, true.
select to_regprocedure('public.v2_corregir_cobro_base(text, text, text, text, text, text)') is not null as base,
       to_regprocedure('public.caja_correcciones_del_dia(text, text)') is not null as del_dia,
       exists (select 1 from information_schema.columns where table_name = 'cobro_ajustes' and column_name = 'admin_corrige') as ajuste;
