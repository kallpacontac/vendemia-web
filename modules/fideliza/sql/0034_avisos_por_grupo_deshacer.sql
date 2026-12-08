-- Deshace FIDELIZA 0034: vuelven las reglas de 0014/0017, «¿Te toca volver?» como en 0017 y el
-- guardar de 0022. Los avisos guardados con un grupo nuevo se borran (la 0022 no los entiende).
begin;

drop function if exists public.loyalty_aviso_audiencia(text, text, integer, text);
drop function if exists public.loyalty_aviso_enviar(text, text, integer, text, text, text);
drop function if exists public.loyalty_aviso_miembros(text, text, integer, text);
drop function if exists public.loyalty_aviso_validar(text, integer, text);
drop function if exists public.loyalty_aviso_opciones(text);
-- loyalty_campaign_members cambia de lenguaje: se borra y se vuelve a crear.
drop function if exists public.loyalty_campaign_members(text, text, jsonb);

delete from public.loyalty_avisos_guardados where audiencia not in ('todos', 'inactivos', 'cerca');
alter table public.loyalty_avisos_guardados drop constraint if exists loyalty_avisos_guardados_extra_check;
alter table public.loyalty_avisos_guardados drop column if exists extra;
alter table public.loyalty_avisos_guardados drop constraint if exists loyalty_avisos_guardados_audiencia_check;
alter table public.loyalty_avisos_guardados add constraint loyalty_avisos_guardados_audiencia_check
    check (audiencia in ('todos', 'inactivos', 'cerca'));

create or replace function public.loyalty_aviso_validar(p_audience text, p_valor integer)
returns void language plpgsql immutable as $$
begin
    if p_audience = 'todos'
       or (p_audience = 'inactivos' and p_valor between 7 and 365)
       or (p_audience = 'cerca' and p_valor between 1 and 1000000) then
        return;
    end if;
    perform public.loyalty_err('invalid_audience');
end $$;

create or replace function public.loyalty_aviso_miembros(p_company text, p_audience text, p_valor integer)
returns setof uuid language sql stable as $$
    select m.id from public.loyalty_members m
     where m.company_id = p_company and m.status = 'active' and m.parent_member_id is null
       and case p_audience
           when 'todos' then true
           -- Quien se apuntó y nunca compró también «hace tiempo que no viene».
           when 'inactivos' then coalesce(m.last_op_at, m.created_at) < now() - make_interval(days => p_valor)
           when 'cerca' then exists (
               select 1 from public.loyalty_programs p
                 join public.loyalty_program_versions v on v.id = p.current_version_id
                where p.id = m.program_id and v.reward_threshold - m.balance between 1 and p_valor)
           else false end;
$$;

create or replace function public.loyalty_aviso_audiencia(p_company text, p_audience text, p_valor integer)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
    v_total int;
    v_reach int;
    v_rule text;
begin
    perform public.loyalty_require(p_company, 'campaigns.manage');
    perform public.loyalty_aviso_validar(p_audience, p_valor);
    select count(*), count(*) filter (where public.loyalty_aviso_alcanzable(x.id))
      into v_total, v_reach
      from public.loyalty_aviso_miembros(p_company, p_audience, p_valor) as x(id);
    select v.rule_type into v_rule
      from public.loyalty_programs p
      join public.loyalty_program_versions v on v.id = p.current_version_id
     where p.company_id = p_company and p.status in ('active', 'paused') and p.parent_program_id is null;
    return jsonb_build_object('matching', v_total, 'reachable', v_reach,
                              'ejemplo', public.loyalty_faltan_texto(greatest(p_valor, 1), v_rule));
end $$;

create or replace function public.loyalty_aviso_enviar(
    p_company text, p_audience text, p_valor integer, p_title text, p_body text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
    v_campaign uuid;
    v_title text := btrim(coalesce(p_title, ''));
    v_body text := btrim(coalesce(p_body, ''));
    v_slot timestamptz := public.loyalty_next_send_slot();
    v_clave text;
    n integer;
begin
    perform public.loyalty_require(p_company, 'campaigns.manage');
    perform public.loyalty_aviso_validar(p_audience, p_valor);
    if p_audience <> 'cerca' and position('{faltan}' in v_title || v_body) > 0 then
        perform public.loyalty_err('faltan_sin_audiencia');
    end if;
    begin
        -- La fila agrupa las métricas; el texto de cada envío viaja en la cola.
        insert into public.loyalty_campaigns (company_id, template, status, title, body, config)
        values (p_company, 'manual', 'active', v_title, v_body,
                public.loyalty_campaign_config('manual', '{"max_per_30d":4}'::jsonb))
        on conflict (company_id, template) do update
           set status = 'active', title = excluded.title, body = excluded.body,
               config = excluded.config, updated_at = now()
        returning id into v_campaign;
    exception when check_violation or not_null_violation then perform public.loyalty_err('invalid_campaign', sqlerrm);
    end;

    -- Si la conexión falla y lo reenvía, el mismo aviso no sale dos veces.
    v_clave := 'push:manual:' || md5(concat_ws('|', p_audience, p_valor, v_title, v_body)) || ':';
    with nuevos as (
        insert into public.loyalty_outbox (company_id, kind, payload, dedupe_key, next_attempt_at)
        select p_company, 'push.send',
               jsonb_build_object('member_id', x.id, 'campaign_id', v_campaign, 'template', 'manual',
                                  'audience', p_audience, 'eligible_at', now(),
                                  'title', v_title, 'body', v_body),
               v_clave || x.id, v_slot
          from public.loyalty_aviso_miembros(p_company, p_audience, p_valor) as x(id)
         where public.loyalty_aviso_alcanzable(x.id)
           and not exists (select 1 from public.loyalty_outbox o
                            where o.company_id = p_company and o.kind = 'push.send'
                              and o.dedupe_key = v_clave || x.id
                              and o.created_at > now() - interval '2 minutes')
        on conflict (dedupe_key) where status in ('pending', 'retry') do nothing
        returning (payload ->> 'member_id')::uuid as member_id
    ), eventos as (
        insert into public.loyalty_campaign_events (company_id, campaign_id, member_id, stage)
        select p_company, v_campaign, member_id, 'eligible' from nuevos
        returning 1
    )
    select count(*) into n from nuevos;

    perform public.loyalty_audit(p_company, 'campaign.send', 'loyalty_campaigns', v_campaign::text,
                                 jsonb_build_object('audience', p_audience, 'value', p_valor, 'queued', n));
    return jsonb_build_object('queued', n, 'scheduled_at', v_slot, 'immediate', v_slot <= now());
end $$;

create or replace function public.loyalty_campaign_members(p_company text, p_template text, p_config jsonb)
returns setof uuid language sql stable as $$
    select m.id from public.loyalty_members m
     where m.company_id = p_company and m.status = 'active' and m.parent_member_id is null
       and case p_template
           when 'reward_available' then m.rewards_available > 0
           when 'welcome' then m.created_at > now() - interval '7 days'
           when 'return_reminder' then m.last_op_at between now() - make_interval(days => (p_config ->> 'cycle_days')::int + 7)
                                                     and now() - make_interval(days => (p_config ->> 'cycle_days')::int)
           when 'winback' then m.last_op_at < now() - make_interval(days => (p_config ->> 'inactive_days')::int)
           else false end;
$$;

create or replace function public.loyalty_aviso_guardado_guardar(p_company text, p_datos jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
    d        jsonb := coalesce(p_datos, '{}'::jsonb);
    v_id     uuid := nullif(d->>'id', '')::uuid;
    v_aud    text := coalesce(d->>'audiencia', 'todos');
    v_valor  integer := coalesce(nullif(d->>'valor', '')::integer, 1);
    v_titulo text := btrim(coalesce(d->>'titulo', ''));
    v_texto  text := btrim(coalesce(d->>'texto', ''));
    v_nombre text := left(coalesce(nullif(btrim(d->>'nombre'), ''), btrim(coalesce(d->>'titulo', ''))), 60);
    v_fila   public.loyalty_avisos_guardados;
begin
    perform public.loyalty_require(p_company, 'campaigns.manage');
    -- Las mismas reglas que al enviar (0014): días 7–365, faltan ≥ 1.
    perform public.loyalty_aviso_validar(v_aud, v_valor);
    if v_titulo = '' or v_texto = '' then
        raise exception 'Escribe el título y el texto del aviso.' using errcode = '22023';
    end if;
    if char_length(v_titulo) > 60 or char_length(v_texto) > 160 then
        raise exception 'El título va hasta 60 letras y el texto hasta 160.' using errcode = '22023';
    end if;
    if v_aud <> 'cerca' and position('{faltan}' in v_titulo || v_texto) > 0 then
        raise exception '{faltan} solo sirve en «Les falta poco».' using errcode = '22023';
    end if;
    if v_id is null then
        if (select count(*) from public.loyalty_avisos_guardados where company_id = p_company) >= 20 then
            raise exception 'Ya tienes 20 avisos guardados: borra alguno para crear otro.' using errcode = '22023';
        end if;
        insert into public.loyalty_avisos_guardados (company_id, nombre, audiencia, valor, titulo, texto, creado_por)
        values (p_company, v_nombre, v_aud, v_valor, v_titulo, v_texto, auth.uid())
        returning * into v_fila;
    else
        update public.loyalty_avisos_guardados
           set nombre = v_nombre, audiencia = v_aud, valor = v_valor, titulo = v_titulo, texto = v_texto, actualizado_at = now()
         where id = v_id and company_id = p_company
        returning * into v_fila;
        if not found then raise exception 'Ese aviso ya no existe.' using errcode = '22023'; end if;
    end if;
    return to_jsonb(v_fila) - 'company_id' - 'creado_por';
end $$;

drop function if exists public.loyalty_aviso_visitas(text);

revoke execute on function
    public.loyalty_aviso_validar(text, integer),
    public.loyalty_aviso_miembros(text, text, integer),
    public.loyalty_aviso_audiencia(text, text, integer),
    public.loyalty_aviso_enviar(text, text, integer, text, text),
    public.loyalty_campaign_members(text, text, jsonb)
from public, anon, authenticated;
grant execute on function
    public.loyalty_aviso_audiencia(text, text, integer),
    public.loyalty_aviso_enviar(text, text, integer, text, text)
to authenticated;

commit;

notify pgrst, 'reload schema';
