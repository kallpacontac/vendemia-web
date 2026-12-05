-- ═══════════════════════════════════════════════════════════════════════════════
-- DATOS · 0040: «Datos del cliente» vuelve a guardar
-- ═══════════════════════════════════════════════════════════════════════════════
--
-- 5-dic-2026: al guardar la ficha de un cliente desde Mensajes, el panel decía
-- «malformed array literal: "name"» y no guardaba nada (ni nombre, ni notas).
--
-- Causa, en agenda_lead_actualizar (0004): `v_act := v_act || 'name'`. Con un
-- text[] a la izquierda y un literal SIN tipo a la derecha, Postgres elige
-- text[] || text[] e intenta leer 'name' como arreglo. Falla con el primer
-- campo que llegue, sea cual sea, así que la ficha nunca guardaba nada.
--
-- Arreglo: array_append, que no deja dudas del tipo. Por lo demás es la misma
-- función de la 0004, sin cambios.
--
-- Necesita: datos 0004. Volver a correr la 0004 trae el error de vuelta:
-- después, esta. Idempotente. Prueba: tests/pruebas_0040_pglite.mjs.
-- Deshacer: no hace falta; la versión anterior es la que fallaba.
-- ═══════════════════════════════════════════════════════════════════════════════

begin;

create or replace function public.agenda_lead_actualizar(p_company text, p_datos jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
    v_lead   public.leads;
    v_act    text[] := '{}';
    v_custom jsonb;
    v_claves text[] := '{}';
    k        text;
    v        text;
begin
    perform public.v2_autorizar_agenda(p_company);
    select * into v_lead from public.leads where company_id = p_company and id = p_datos->>'lead_id';
    if not found then raise exception 'Ese cliente no es de este negocio.'; end if;

    if p_datos ? 'name' then
        update public.leads set name = left(btrim(coalesce(p_datos->>'name', '')), 120) where id = v_lead.id;
        v_act := array_append(v_act, 'name');
    end if;
    if p_datos ? 'customer_email' then
        v := lower(btrim(coalesce(p_datos->>'customer_email', '')));
        if v <> '' and v !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'El correo no es válido.'; end if;
        update public.leads set customer_email = left(v, 200) where id = v_lead.id;
        v_act := array_append(v_act, 'customer_email');
    end if;
    if p_datos ? 'customer_address' then
        update public.leads set customer_address = left(btrim(coalesce(p_datos->>'customer_address', '')), 300) where id = v_lead.id;
        v_act := array_append(v_act, 'customer_address');
    end if;
    if p_datos ? 'notas_salon' then
        update public.leads set notas_salon = left(btrim(coalesce(p_datos->>'notas_salon', '')), 4000) where id = v_lead.id;
        v_act := array_append(v_act, 'notas_salon');
    end if;
    if jsonb_typeof(p_datos->'custom_data') = 'object' then
        v_custom := public.v2_json(v_lead.custom_data);
        for k, v in select key, value from jsonb_each_text(p_datos->'custom_data') loop
            if left(k, 1) = '_' then continue; end if;   -- claves del sistema: no llegan de fuera
            v_custom := v_custom || jsonb_build_object(k, left(btrim(coalesce(v, '')), 500));
            v_claves := array_append(v_claves, k);
        end loop;
        if cardinality(v_claves) > 0 then
            update public.leads set custom_data = v_custom::text where id = v_lead.id;
            v_act := array_append(v_act, 'custom_data');
        end if;
    end if;
    return jsonb_build_object('lead_id', v_lead.id, 'actualizados', to_jsonb(v_act))
           || case when cardinality(v_claves) > 0 then jsonb_build_object('claves_custom', to_jsonb(v_claves)) else '{}'::jsonb end;
end $$;

commit;

notify pgrst, 'reload schema';
