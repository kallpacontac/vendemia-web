-- ═══════════════════════════════════════════════════════════════════════════════
-- DATOS · 0052: «Descartar» un contacto en el CRM → «No le interesa» (21-dic-2026)
-- ═══════════════════════════════════════════════════════════════════════════════
--
-- Alvaro (21-dic): «cómo puedo descartar… es necesario descartar o colocarlo en no interesado».
-- Hasta hoy «No le interesa» solo salía de leads.status = 'lost', que pone el bot. Ahora la
-- persona también lo pone, con UN botón, en cualquier modo de Mia (también 'auto' e 'hibrido'):
-- descartar es una decisión del dueño, no algo que Mia pueda deducir.
--
--   crm_etapa_poner(company, lead, 'no_interesa') → descartado
--   crm_etapa_poner(company, lead, null)          → «Que lo decida Mia» (lo devuelve)
--
-- Se guarda en crm_etapas, como lo demás puesto a mano (0035). NO toca leads.status: esa fila es
-- del bot. El panel lo saca solo de «No le interesa» si el contacto vuelve a escribir, agenda o
-- compra (lib/panel/prospectos.ts), y Mia del panel ya no lo pone en «¿Qué hago hoy?».
--
-- Necesita la 0035. Idempotente. Deshacer: 0052_crm_descartar_deshacer.sql.
-- ═══════════════════════════════════════════════════════════════════════════════

begin;

alter table public.crm_etapas drop constraint if exists crm_etapas_etapa_check;
alter table public.crm_etapas add constraint crm_etapas_etapa_check
    check (etapa in ('te_toca', 'contactado', 'respondio', 'interesado', 'demo', 'cliente', 'bot', 'no_interesa'));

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

    -- «Que lo decida Mia»: siempre se puede, con cualquier regla.
    if p_etapa is null then
        delete from public.crm_etapas where company_id = p_company and lead_id = p_lead;
        return jsonb_build_object('lead_id', p_lead, 'etapa', null);
    end if;

    -- Descartar: siempre se puede, con cualquier regla (0052).
    if p_etapa <> 'no_interesa' then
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
