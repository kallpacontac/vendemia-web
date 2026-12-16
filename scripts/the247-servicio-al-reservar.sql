-- The 24/7 · el servicio que sale elegido al abrir «Reservar» (16-dic-2026).
--
-- Hoy sale el primero del catálogo, «24/7 Premium…», de nombre muy largo. Alvaro: «mejor un corte
-- clásico o pack con barba». Esto guarda lo mismo que Mi página › «Servicio que sale elegido al
-- reservar» (secciones.apariencia.servicioAlReservar). El Premium sigue de destacado en la portada.
--
-- Para el pack con barba en vez del corte clásico, cambia v_servicio por
-- '738cbafa-d852-4a03-9056-48afdc1743cb' («cortes clasico + barba · S/ 25»).
-- Se ve en la página en menos de un minuto (caché de 60 s).
-- Deshacer: al final.

do $$
declare
  v_servicio text := 't247-corte';  -- «Corte clásico · S/ 15»
  v_nombre text;
begin
  select name into v_nombre from public.catalog
   where company_id = 'the247barbershop' and id = v_servicio and coalesce(is_active, 1) <> 0;
  if v_nombre is null then
    raise exception 'El servicio % no existe o está apagado en el catálogo del 24/7', v_servicio;
  end if;

  update public.tu_pagina
     set secciones = jsonb_set(secciones, '{apariencia}',
           coalesce(secciones->'apariencia', '{}'::jsonb) || jsonb_build_object('servicioAlReservar', v_servicio)),
         cambiada_at = now()
   where company_id = 'the247barbershop';
  if not found then
    raise exception 'El 24/7 no tiene página (tu_pagina)';
  end if;

  raise notice 'Listo: al reservar sale «%»', v_nombre;
end $$;

-- Comprobar:
select slug, secciones->'apariencia'->>'servicioAlReservar' as servicio_al_reservar
  from public.tu_pagina where company_id = 'the247barbershop';

-- Deshacer (vuelve a salir el primero del catálogo):
-- update public.tu_pagina set secciones = secciones #- '{apariencia,servicioAlReservar}', cambiada_at = now()
--  where company_id = 'the247barbershop';
