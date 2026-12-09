-- ═══════════════════════════════════════════════════════════════════════════════
-- Mia de Vendemia (compañía `vendemia`) con los precios de la landing del 8-dic-2026 (b6fa2a3):
--   Seller S/89 + IGV (normal S/149) y Best Seller S/199 + IGV (normal S/229), precio de
--   fundador, sin Starter; el CRM, la verificación de Yape y Plin, el adelanto, el seguimiento y
--   los recordatorios, solo en Best Seller. Y la regla 6 al día: boletas y sedes ya existen.
--   Homologado con lib/planes.ts y la landing (8-dic, noche): Seller hasta 450 conversaciones al mes,
--   Best Seller hasta 1.000; recargas +100 S/19 · +300 S/49 · +1.000 S/129, todo + IGV.
--
-- Qué toca:
--   · companies.custom_rules: reescribe la regla 5. Conserva las promociones que NO son de Mia
--     (MiaTap, Mi página…, si hubiera alguna) y cambia la regla 6 entera.
--   · catalog: Mia · Starter se apaga (borrado lógico, is_active = 0). Seller y Best Seller
--     quedan con su precio normal (149 y 229): el de fundador va en la regla 5, igual que antes.
--     Si su descripción nombra un tope de conversaciones (700, 1000…), queda en 450 y 1.000.
-- La configuración de `vendemia` está en la nube: el bot la baja sola.
--
-- CÓMO CORRERLO: pégalo entero en el SQL Editor de Supabase. Va en una transacción: si no
-- encuentra la regla 5, no cambia nada. Al final enseña cómo quedó.
-- Copia de lo de antes: la primera consulta (guárdala si quieres volver atrás).
-- ═══════════════════════════════════════════════════════════════════════════════

-- 0 · Lo de antes (cópialo si quieres poder volver atrás).
select custom_rules as reglas_antes from public.companies where id = 'vendemia';
select id, name, price, is_active, left(description, 80) as descripcion_antes
  from public.catalog where company_id = 'vendemia' and name ilike '%Mia%' order by name;

begin;

do $$
declare
    r       text;
    bloque  text;
    linea   text;
    otras   text := '';
    nuevo5  text;
    nuevo6  text;
begin
    select custom_rules into r from public.companies where id = 'vendemia' for update;
    if r is null then raise exception 'La compañía vendemia no tiene reglas: no cambio nada.'; end if;

    -- La regla 5 entera: desde «5. » hasta justo antes de «6. ».
    bloque := substring(r from '(?:^|\n)(5\. .*?)\n6\. ');
    if bloque is null then raise exception 'No encontré la regla 5 seguida de la 6: no cambio nada.'; end if;

    -- Se quedan las promociones que no son de Mia (por ejemplo MiaTap o Mi página).
    foreach linea in array string_to_array(bloque, E'\n') loop
        if linea ~ '^\s*·' and linea !~* '(Mia ·|Mia Starter|Mia Seller|Starter|Seller)' then
            otras := otras || E'\n' || linea;
        end if;
    end loop;

    nuevo5 := '5. Precios y promociones vigentes. SOLO estos; no inventes otros:' || E'\n'
        || '   · Mia tiene dos planes, a precio de fundador: Mia · Seller a S/89 + IGV al mes (precio normal S/149) y Mia · Best Seller a S/199 + IGV al mes (precio normal S/229). Sin costo de instalación, sin permanencia y con 30 días de garantía. El plan Starter ya no existe: si lo nombran, ofrece Seller.' || E'\n'
        || '   · Seller: Mia vende, maneja objeciones y agenda 24/7, entiende audios y fotos, tarjeta de sellos, métricas y resumen diario. Best Seller suma el CRM (bandeja de WhatsApp y correo con tablero, sin cobro por usuario), la verificación de pagos de Yape y Plin, el adelanto para reservar, el seguimiento a quien no compró, los recordatorios de mantenimiento, el equipo con comisiones, la caja, varias sedes y las boletas. Si alguien en Seller pide algo de Best Seller, dile que va en Best Seller; no se lo ofrezcas suelto.' || E'\n'
        || '   · Conversaciones al mes (una conversación = un cliente en un día): Seller hasta 450 y Best Seller hasta 1.000. Mia nunca corta una venta a medias. Si se quedan cortos, recargas de +100 por S/19, +300 por S/49 o +1.000 por S/129, más IGV, siempre con su aprobación.' || E'\n'
        || '   · Boletas y facturas electrónicas (plan Best Seller): incluye el proveedor autorizado por SUNAT con hasta 200 comprobantes al mes; si necesitan más, el plan ilimitado del proveedor es S/25 + IGV al mes por RUC, aparte.'
        || otras || E'\n'
        || '   No digas que el precio de fundador sube después ni le pongas fecha de fin. Si piden otra rebaja, di que Álvaro lo revisa con ellos en la demostración.';

    nuevo6 := '6. Promete solo lo que dice el catálogo. Ya están disponibles: boletas y facturas electrónicas, varias sedes en un solo panel, recordatorios de mantenimiento por servicio y el CRM (todo eso en el plan Best Seller). Todavía NO están disponibles: Apple Wallet (en iPhone es una tarjeta web), Instagram y Messenger, cobro con tarjeta por enlace, ruleta de premios y cashback. Si preguntan, dilo claro.';

    r := replace(r, bloque, nuevo5);
    r := regexp_replace(r, '(^|\n)6\. [^\n]*', '\1' || nuevo6);
    update public.companies set custom_rules = r where id = 'vendemia';
end $$;

-- Catálogo: Starter se apaga; Seller y Best Seller con su precio normal y la descripción al día.
update public.catalog
   set is_active = 0, updated_at = extract(epoch from now())::bigint
 where company_id = 'vendemia' and name ilike '%Mia%Starter%';

update public.catalog
   set price = 149,
       description = regexp_replace(regexp_replace(coalesce(description, ''), 'S/ ?[0-9]+([.,][0-9]+)? al mes', 'S/149 + IGV al mes (precio de fundador: S/89 + IGV)', 'g'),
                                     '[0-9]+([.,][0-9]+)? conversaciones', '450 conversaciones', 'g'),
       updated_at = extract(epoch from now())::bigint
 where company_id = 'vendemia' and name ilike '%Mia%Seller%' and name not ilike '%Best%';

update public.catalog
   set price = 229,
       description = regexp_replace(regexp_replace(coalesce(description, ''), 'S/ ?[0-9]+([.,][0-9]+)? al mes', 'S/229 + IGV al mes (precio de fundador: S/199 + IGV)', 'g'),
                                     '[0-9]+([.,][0-9]+)? conversaciones', '1.000 conversaciones', 'g'),
       updated_at = extract(epoch from now())::bigint
 where company_id = 'vendemia' and name ilike '%Mia%Best%Seller%';

-- Cómo quedó.
select custom_rules as reglas_ahora from public.companies where id = 'vendemia';
select id, name, price, is_active, left(description, 120) as descripcion_ahora
  from public.catalog where company_id = 'vendemia' and name ilike '%Mia%' order by name;

commit;
