-- ═══════════════════════════════════════════════════════════════════════════════
-- Deshace scripts/fotocheck-placa-fundexa-a-kallpa.sql: la placa vuelve a Fundexa tal como
-- estaba (dueño, perfil de enlaces, sede, nombre y estado). Correrlo cuando los fotochecks
-- de Kallpa estén reimpresos con su propio enlace (/s/DbcBGJRmwh2kLvBtEMfu).
-- El perfil «Fotocheck → sello» de Kallpa se queda (sin placa); se puede borrar en el panel.
-- ═══════════════════════════════════════════════════════════════════════════════

begin;

do $$
declare
    r public.loyalty_desvios_placa;
begin
    select x.* into r from public.loyalty_desvios_placa x
      join public.loyalty_devices d on d.id = x.device_id
     where d.public_token = 'wKwUvpi5k4KZeCTVpk3ewiHN';
    if not found then raise notice 'No hay desvío guardado para esa placa: nada que deshacer.'; return; end if;
    update public.loyalty_devices
       set company_id = r.company_id, profile_id = r.profile_id, location_id = r.location_id,
           label = r.label, status = r.status, updated_at = now()
     where id = r.device_id;
    delete from public.loyalty_desvios_placa where device_id = r.device_id;
    raise notice 'La placa volvió a %.', r.company_id;
end $$;

commit;

select public_token, company_id, status, label from public.loyalty_devices where public_token = 'wKwUvpi5k4KZeCTVpk3ewiHN';
