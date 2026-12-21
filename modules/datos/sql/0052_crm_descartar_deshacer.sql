-- Deshace la 0052: vuelve crm_etapa_poner a la de la 0035 y borra los descartes puestos a mano.
begin;

delete from public.crm_etapas where etapa = 'no_interesa';
alter table public.crm_etapas drop constraint if exists crm_etapas_etapa_check;
alter table public.crm_etapas add constraint crm_etapas_etapa_check
    check (etapa in ('te_toca', 'contactado', 'respondio', 'interesado', 'demo', 'cliente', 'bot'));

create or replace function public.crm_etapa_poner(p_company text, p_lead text, p_etapa text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
    v_regla text;
begin
    if not coalesce(public.puede(p_company, 'clientes.ver'), false) and not public.es_admin_plataforma() then
        raise exception 'No tienes acceso a los clientes de este negocio.' using errcode = '42501';
    end if;
    if not exists (select 1 from public.leads l where l.id = p_lead and l.company_id = p_company) then
        raise exception 'Ese contacto no es de este negocio.';
    end if;
    if p_etapa is null then
        delete from public.crm_etapas where company_id = p_company and lead_id = p_lead;
        return jsonb_build_object('lead_id', p_lead, 'etapa', null);
    end if;
    v_regla := coalesce(public.crm_regla(p_company), 'auto');
    if v_regla = 'auto' then
        raise exception 'Con «Cierra la venta», las columnas las mueve Mia según la conversación.';
    end if;
    if v_regla = 'hibrido' and p_etapa not in ('demo', 'cliente') then
        raise exception 'En el modo híbrido solo mueves tú a «Demo agendada» y a «Cliente»: lo demás lo lleva Mia.';
    end if;
    if p_etapa not in ('te_toca', 'contactado', 'respondio', 'interesado', 'demo', 'cliente', 'bot') then
        raise exception 'Esa columna no existe: %', p_etapa;
    end if;
    insert into public.crm_etapas (company_id, lead_id, etapa, puesta_por, puesta_at)
    values (p_company, p_lead, p_etapa, (select auth.uid()), now())
    on conflict (company_id, lead_id) do update
       set etapa = excluded.etapa, puesta_por = excluded.puesta_por, puesta_at = excluded.puesta_at;
    return jsonb_build_object('lead_id', p_lead, 'etapa', p_etapa);
end $$;

revoke all on function public.crm_etapa_poner(text, text, text) from public, anon;
grant execute on function public.crm_etapa_poner(text, text, text) to authenticated;

commit;

notify pgrst, 'reload schema';
