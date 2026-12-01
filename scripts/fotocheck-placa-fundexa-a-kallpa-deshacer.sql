-- ═══════════════════════════════════════════════════════════════════════════════
-- DEJARLO COMO ANTES · deshace el script de desvío del 01-dic (ya retirado: el desvío ahora va
-- en el código, servidor/rutas/placa.ts, sin tocar la base). Córrelo SOLO si llegaste a correr
-- scripts/fotocheck-placa-fundexa-a-kallpa.sql; si no, dice «nada que deshacer».
--
-- Deja todo como estaba:
--   · la placa vuelve a Fundexa: dueño, perfil de enlaces, sede, nombre y estado;
--   · el sello «Fotocheck del profe» vuelve a su «prendido» y «Solo con el QR que cambia»;
--   · se borra el perfil «Directo · Sello de asistencia» de Kallpa (si ninguna otra placa lo usa);
--   · se borra la tabla del respaldo si queda vacía.
-- NO toca ninguna página de enlaces: la de Fundexa nunca se cambió (solo a dónde apuntaba la
-- placa), y la de Kallpa tampoco. Se puede correr dos veces.
-- ═══════════════════════════════════════════════════════════════════════════════

begin;

do $$
declare
    c_token constant text := 'wKwUvpi5k4KZeCTVpk3ewiHN';
    d public.loyalty_devices;
    r record;
    v_prof uuid;
begin
    if to_regclass('public.loyalty_desvios_placa') is null then
        raise notice 'No hay desvío guardado: nada que deshacer.';
        return;
    end if;
    select * into d from public.loyalty_devices where public_token = c_token for update;
    if not found then raise notice 'No existe la placa %.', c_token; return; end if;
    execute 'select * from public.loyalty_desvios_placa where device_id = $1' into r using d.id;
    if r.device_id is null then
        raise notice 'Esa placa no está desviada: nada que deshacer.';
    else
        v_prof := d.profile_id;
        update public.loyalty_devices
           set company_id = r.company_id, profile_id = r.profile_id, location_id = r.location_id,
               label = r.label, status = r.status, updated_at = now()
         where id = d.id;
        if r.sello_id is not null then
            update public.loyalty_nfc_sellos
               set activo = coalesce(r.sello_activo, activo), solo_qr = coalesce(r.sello_solo_qr, solo_qr)
             where id = r.sello_id;
        end if;
        execute 'delete from public.loyalty_desvios_placa where device_id = $1' using d.id;
        raise notice 'La placa volvió a % («%»).', r.company_id, r.label;
    end if;

    -- El perfil que creó el desvío, solo si ya no lo usa ninguna placa (borra sus enlaces y versiones).
    for v_prof in
        select p.id from public.loyalty_link_profiles p
         where p.company_id = 'kallpa' and p.name in ('Directo · Sello de asistencia', 'Fotocheck → sello')
           and not exists (select 1 from public.loyalty_devices x where x.profile_id = p.id)
           and not exists (select 1 from public.loyalty_settings st where st.default_profile_id = p.id)
    loop
        update public.loyalty_link_profiles set published_version_id = null where id = v_prof;
        delete from public.loyalty_link_profiles where id = v_prof;
        raise notice 'Perfil del desvío borrado en Kallpa.';
    end loop;

    if not exists (select 1 from public.loyalty_desvios_placa) then
        drop table public.loyalty_desvios_placa;
    end if;
end $$;

commit;

notify pgrst, 'reload schema';

-- Comprobación: debe salir el dueño de antes (fundexa) y su destino de siempre.
select d.public_token, d.company_id, d.status, d.label, p.name as perfil,
       jsonb_array_length(v.links) as enlaces
  from public.loyalty_devices d
  left join public.loyalty_link_profiles p on p.id = d.profile_id
  left join public.loyalty_published_link_versions v on v.id = p.published_version_id
 where d.public_token = 'wKwUvpi5k4KZeCTVpk3ewiHN';
