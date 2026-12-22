-- ═══════════════════════════════════════════════════════════════════════════════
-- DATOS · 0053: «Lo que quedó» en cada conversación, ya masticado (21-dic-2026)
-- ═══════════════════════════════════════════════════════════════════════════════
--
-- Alvaro (21-dic): «es importante tener claro lo que se quedó en la conversación y que Mia
-- también lo tenga en cuenta. OJO: Mia debe recibirlo masticado, no ponerse a analizar todo el
-- chat… con el fin de no recomendar algo que no debería». Pasó con la Dra. Kubinska: Mia dio por
-- quedada una demo que solo se había OFRECIDO.
--
-- Una fila por contacto: el resumen (1-2 frases, fechas absolutas, lo acordado separado de lo
-- solo ofrecido), quién tiene que mover y hasta qué mensaje cubre. Lo escribe la ruta
-- /api/crm/quedo (lib/panel/quedo/servidor.ts) con la sesión de quien mira, solo cuando llegó un
-- mensaje después de `hasta_ts`. Lo leen el chat en Mensajes y Mia del panel.
--
--   crm_quedo_leer(company, leads[])                              → [{ lead_id, quedo, … }]
--   crm_quedo_guardar(company, lead, quedo, pendiente_de, acordado, hasta_ts)
--
-- Quien ve los clientes (clientes.ver) lee y guarda. Guardar nunca pisa un resumen más nuevo.
-- Necesita la 0041 (puede). Idempotente. Deshacer: 0053_lo_que_quedo_deshacer.sql.
-- ═══════════════════════════════════════════════════════════════════════════════

begin;

create table if not exists public.crm_quedo (
    company_id     text not null references public.companies(id) on delete cascade,
    lead_id        text not null,
    quedo          text not null check (char_length(quedo) between 1 and 400),
    pendiente_de   text not null default 'nadie' check (pendiente_de in ('cliente', 'nosotros', 'nadie')),
    -- Lo que las DOS partes aceptaron, con fecha: { que, fecha 'YYYY-MM-DD', hora 'HH:MM' }, o null.
    acordado       jsonb,
    hasta_ts       timestamptz not null,
    actualizado_at timestamptz not null default now(),
    primary key (company_id, lead_id)
);
-- Sin políticas: solo a través de las dos funciones de abajo.
alter table public.crm_quedo enable row level security;
revoke all on table public.crm_quedo from public, anon, authenticated;

create or replace function public.crm_quedo_leer(p_company text, p_leads text[])
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
    if not coalesce(public.puede(p_company, 'clientes.ver'), false) and not public.es_admin_plataforma() then
        raise exception 'No tienes acceso a los clientes de este negocio.' using errcode = '42501';
    end if;
    return coalesce((
        select jsonb_agg(jsonb_build_object(
                   'lead_id', q.lead_id, 'quedo', q.quedo, 'pendiente_de', q.pendiente_de,
                   'acordado', q.acordado, 'hasta_ts', q.hasta_ts))
          from public.crm_quedo q
         where q.company_id = p_company and q.lead_id = any(coalesce(p_leads, '{}'))
    ), '[]'::jsonb);
end $$;

create or replace function public.crm_quedo_guardar(
    p_company text, p_lead text, p_quedo text, p_pendiente_de text, p_acordado jsonb, p_hasta timestamptz)
returns boolean language plpgsql security definer set search_path = public as $$
begin
    if not coalesce(public.puede(p_company, 'clientes.ver'), false) and not public.es_admin_plataforma() then
        raise exception 'No tienes acceso a los clientes de este negocio.' using errcode = '42501';
    end if;
    if not exists (select 1 from public.leads l where l.id = p_lead and l.company_id = p_company) then
        raise exception 'Ese contacto no es de este negocio.';
    end if;
    if p_hasta is null then
        raise exception 'Falta hasta qué mensaje cubre el resumen.';
    end if;
    insert into public.crm_quedo (company_id, lead_id, quedo, pendiente_de, acordado, hasta_ts, actualizado_at)
    values (p_company, p_lead, left(btrim(p_quedo), 400), coalesce(p_pendiente_de, 'nadie'), p_acordado, p_hasta, now())
    on conflict (company_id, lead_id) do update
       set quedo = excluded.quedo, pendiente_de = excluded.pendiente_de, acordado = excluded.acordado,
           hasta_ts = excluded.hasta_ts, actualizado_at = now()
     -- Dos pestañas a la vez: gana el resumen que cubre más conversación.
     where public.crm_quedo.hasta_ts <= excluded.hasta_ts;
    return found;
end $$;

revoke all on function public.crm_quedo_leer(text, text[]) from public, anon;
revoke all on function public.crm_quedo_guardar(text, text, text, text, jsonb, timestamptz) from public, anon;
grant execute on function public.crm_quedo_leer(text, text[]) to authenticated;
grant execute on function public.crm_quedo_guardar(text, text, text, text, jsonb, timestamptz) to authenticated;

commit;

notify pgrst, 'reload schema';
