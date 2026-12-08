-- ════════════════════════════════════════════════════════════════════════════
-- DATOS · 0045: importar clientes desde un Excel
-- ════════════════════════════════════════════════════════════════════════════
--
-- 7-dic-2026, BC Group: «subir su Excel de clientes». El panel lee el archivo,
-- el dueño revisa qué columna es cada dato, y esto los guarda de a tandas.
--
--   clientes_importar(company, filas jsonb) → { nuevos, actualizados, errores: [{fila, motivo}] }
--
-- Cada fila: { fila, nombre, telefono, correo?, cumple?, etiquetas?: text[], notas? }
--   · El cliente se busca por celular (v2_telefono: 9 dígitos → 51…). Si no existe, se crea con
--     v2_lead, como una cita nueva; si existe, NUNCA se pisa lo que ya tiene: solo se rellena lo
--     vacío (nombre, correo, cumpleaños, notas). Las etiquetas se SUMAN, hasta 8.
--   · Un correo que ya es de otro cliente no se pone (correo_vincular tiene la misma regla).
--   · Una fila con error no frena las demás: se devuelve con su número de fila del Excel.
--   · Solo dueño o administrador. Como mucho 1.000 filas por llamada.
--
-- Deshacer: drop function public.clientes_importar(text, jsonb);
-- ════════════════════════════════════════════════════════════════════════════

create or replace function public.clientes_importar(p_company text, p_filas jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
    f         jsonb;
    v_fila    integer;
    v_tel     text;
    v_nombre  text;
    v_correo  text;
    v_cumple  text;
    v_notas   text;
    v_etq     text[];
    v_antes   text[];
    v_despues text[];
    v_lead    public.leads;
    v_id      text;
    v_nuevo   boolean;
    v_cambio  boolean;
    n_nuevos  integer := 0;
    n_act     integer := 0;
    errores   jsonb := '[]'::jsonb;
begin
    if coalesce(public.rol_en(p_company), '') not in ('dueno', 'admin') then
        raise exception 'Solo el dueño o un administrador pueden importar clientes.' using errcode = '42501';
    end if;
    if jsonb_typeof(p_filas) is distinct from 'array' then
        raise exception 'Faltan las filas.' using errcode = '22023';
    end if;
    if jsonb_array_length(p_filas) > 1000 then
        raise exception 'Como mucho 1.000 clientes por tanda.' using errcode = '22023';
    end if;

    for f in select * from jsonb_array_elements(p_filas) loop
        v_fila   := coalesce(nullif(f->>'fila', '')::integer, 0);
        v_tel    := public.v2_telefono(f->>'telefono');
        v_nombre := left(btrim(regexp_replace(coalesce(f->>'nombre', ''), '\s+', ' ', 'g')), 120);
        v_correo := lower(btrim(coalesce(f->>'correo', '')));
        v_cumple := btrim(coalesce(f->>'cumple', ''));
        v_notas  := left(btrim(coalesce(f->>'notas', '')), 1000);
        select coalesce(array_agg(distinct e), '{}') into v_etq
          from (select left(btrim(regexp_replace(x, '\s+', ' ', 'g')), 30) as e
                  from jsonb_array_elements_text(case when jsonb_typeof(f->'etiquetas') = 'array' then f->'etiquetas' else '[]'::jsonb end) x) y
         where e <> '';

        if v_tel !~ '^\d{8,15}$' then
            errores := errores || jsonb_build_object('fila', v_fila, 'motivo', 'Celular no válido');
            continue;
        end if;
        if v_correo <> '' and v_correo !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
            v_correo := '';  -- un correo mal escrito no frena al cliente
        end if;
        if v_cumple <> '' and v_cumple !~ '^(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$' then
            v_cumple := '';
        end if;

        begin
            select * into v_lead from public.leads where company_id = p_company and phone = v_tel order by created_at limit 1;
            if not found then
                if v_nombre = '' then
                    errores := errores || jsonb_build_object('fila', v_fila, 'motivo', 'Cliente nuevo sin nombre');
                    continue;
                end if;
                select l.lead_id, l.nuevo into v_id, v_nuevo from public.v2_lead(p_company, v_tel, v_nombre, 'importado') l;
                select * into v_lead from public.leads where id = v_id;
            else
                v_nuevo := false;
            end if;

            v_cambio := false;
            if coalesce(v_lead.name, '') = '' and v_nombre <> '' then
                update public.leads set name = v_nombre where id = v_lead.id;
                v_cambio := true;
            end if;
            if v_correo <> '' and coalesce(btrim(v_lead.customer_email), '') = ''
               and not exists (select 1 from public.leads
                                where company_id = p_company and id <> v_lead.id
                                  and lower(btrim(coalesce(customer_email, ''))) = v_correo) then
                update public.leads set customer_email = v_correo where id = v_lead.id;
                v_cambio := true;
            end if;
            if v_cumple <> '' and coalesce(v_lead.cumple, '') = '' then
                update public.leads set cumple = v_cumple where id = v_lead.id;
                v_cambio := true;
            end if;
            if v_notas <> '' and coalesce(btrim(v_lead.notas_salon), '') = '' then
                update public.leads set notas_salon = v_notas where id = v_lead.id;
                v_cambio := true;
            end if;
            if cardinality(v_etq) > 0 then
                select etiquetas into v_antes from public.bandeja_contactos where company_id = p_company and clave = 'lead:' || v_lead.id;
                insert into public.bandeja_contactos (company_id, clave, etiquetas)
                values (p_company, 'lead:' || v_lead.id, v_etq[1:8])
                on conflict (company_id, clave) do update
                   set etiquetas = (select coalesce(array_agg(e order by o), '{}')
                                      from (select distinct on (lower(e)) e, o
                                              from unnest(bandeja_contactos.etiquetas || excluded.etiquetas) with ordinality as t(e, o)
                                             order by lower(e), o) z)[1:8],
                       actualizado_at = now()
                returning etiquetas into v_despues;
                if v_antes is distinct from v_despues then v_cambio := true; end if;
            end if;

            if v_nuevo then n_nuevos := n_nuevos + 1;
            elsif v_cambio then n_act := n_act + 1;
            end if;
        exception when others then
            errores := errores || jsonb_build_object('fila', v_fila, 'motivo', left(sqlerrm, 120));
        end;
    end loop;

    return jsonb_build_object('nuevos', n_nuevos, 'actualizados', n_act, 'errores', errores);
end $$;

revoke all on function public.clientes_importar(text, jsonb) from public, anon;
grant execute on function public.clientes_importar(text, jsonb) to authenticated;
