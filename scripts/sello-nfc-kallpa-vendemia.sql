-- ═══════════════════════════════════════════════════════════════════════════════
-- SELLO NFC + RACHA · Kallpa y Vendemia (para probar) · 30-nov-2026
-- ═══════════════════════════════════════════════════════════════════════════════
--
-- ANTES: correr modules/fideliza/sql/0031_sello_nfc_y_racha.sql.
--
-- KALLPA (`kallpa`): «Fotocheck del profe», suma en Asistencia (la línea principal), de 5:00 a
--   22:00, de lunes a sábado. Racha de 3 por semana y «Cerca de su nivel» PRENDIDOS.
-- VENDEMIA (`vendemia`): «Sello de prueba», todos los días a toda hora y SIN ESPERA (cada toque
--   suma), para probar. Kallpa: 60 min de espera del sello (igual manda la de su tarjeta, 12 h).
--   Racha de 3 por semana prendida (su tarjeta no tiene niveles del mes).
--
-- ENLACES FIJOS (para grabar el chip YA, antes de correr esto):
--   Kallpa   → https://fideliza.vendemias.com/s/DbcBGJRmwh2kLvBtEMfu
--   Vendemia → https://fideliza.vendemias.com/s/m4VlSkQ2emtqfiRFSlhk
-- Empiezan a funcionar cuando corre este script (y el código está en producción). Si el
-- fotocheck se pierde, «Se perdió: cambiar enlace» en el panel pone uno nuevo y este deja de servir.
--
-- Se puede volver a correr: si el negocio ya tiene un sello con ese nombre, le pone el enlace fijo
-- y el horario de aquí; si no, lo crea. Al final salen los enlaces.
-- Todo se cambia después en el panel: Mi club › QR y placas (sellos) y Promociones (racha).
-- ═══════════════════════════════════════════════════════════════════════════════

do $$
declare
    r record;
begin
    if to_regclass('public.loyalty_nfc_sellos') is null then
        raise exception 'Falta correr modules/fideliza/sql/0031_sello_nfc_y_racha.sql.';
    end if;
    for r in select * from (values
        ('kallpa',   'Fotocheck del profe', 'DbcBGJRmwh2kLvBtEMfu', 60, time '05:00', time '22:00', '{1,2,3,4,5,6}'::smallint[],
                     '{"racha": true, "por_semana": 3, "nivel": true, "dias": [1,2,3,4,5,6]}'::jsonb),
        ('vendemia', 'Sello de prueba',     'm4VlSkQ2emtqfiRFSlhk', 0,  time '00:00', time '23:59', '{1,2,3,4,5,6,7}'::smallint[],
                     '{"racha": true, "por_semana": 3, "nivel": false, "dias": [1,2,3,4,5,6,7]}'::jsonb)
    ) x(company_id, nombre, codigo, espera, desde, hasta, dias, constancia)
    loop
        if (public.loyalty_live_program(r.company_id)).id is null then
            raise notice '%: no tiene una tarjeta publicada; se salta.', r.company_id;
            continue;
        end if;
        if exists (select 1 from public.loyalty_nfc_sellos where codigo = r.codigo and company_id <> r.company_id) then
            raise exception 'El enlace % ya es de otro negocio.', r.codigo;
        end if;
        if not exists (select 1 from public.loyalty_nfc_sellos where company_id = r.company_id and (nombre = r.nombre or codigo = r.codigo)) then
            insert into public.loyalty_nfc_sellos (company_id, codigo, nombre, program_id, activo, desde, hasta, dias, espera_min)
            values (r.company_id, r.codigo, r.nombre, null, true, r.desde, r.hasta, r.dias, r.espera);
            raise notice '%: creado «%».', r.company_id, r.nombre;
        else
            update public.loyalty_nfc_sellos
               set codigo = r.codigo, desde = r.desde, hasta = r.hasta, dias = r.dias, espera_min = r.espera, activo = true, updated_at = now()
             where id = (select id from public.loyalty_nfc_sellos where company_id = r.company_id and (codigo = r.codigo or nombre = r.nombre)
                          order by (codigo = r.codigo) desc limit 1);
            raise notice '%: «%» puesto al día con el enlace fijo.', r.company_id, r.nombre;
        end if;
        update public.loyalty_settings set constancia = constancia || r.constancia, updated_at = now()
         where company_id = r.company_id;
    end loop;
end $$;

-- Los enlaces para grabar (cópialos en NFC Tools › Escribir › URL).
select s.company_id as negocio, s.nombre as sello, 'https://fideliza.vendemias.com/s/' || s.codigo as enlace_para_el_chip,
       to_char(s.desde, 'HH24:MI') || '–' || to_char(s.hasta, 'HH24:MI') as horario,
       case when s.espera_min = 0 then 'sin espera' else s.espera_min || ' min' end as espera, st.constancia
  from public.loyalty_nfc_sellos s
  join public.loyalty_settings st on st.company_id = s.company_id
 where s.company_id in ('kallpa', 'vendemia')
 order by s.company_id, s.created_at;
