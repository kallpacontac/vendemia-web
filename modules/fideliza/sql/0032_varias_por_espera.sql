-- ═══════════════════════════════════════════════════════════════════════════════
-- VENDEMIA FIDELIZA · 0032 · Hasta N registros dentro de la espera, configurable   (03-dic-2026)
--
-- Kallpa: una alumna marcó ayer en la noche y hoy a las 6 a. m. la caja no dejaba registrarla,
-- porque no habían pasado las 12 h de espera. Pidieron «hasta 3 registros y de ahí que se bloquee»
-- y Alvaro, que cada negocio lo elija en el panel.
--
--   · loyalty_programs.cooldown_max: cuántas veces se admite a la misma persona dentro de la
--     espera. De serie 1, o sea, lo de siempre: correr esto NO cambia a ningún negocio.
--   · loyalty_espera_guardar: cambia la espera y las veces AL INSTANTE, sin publicar otra versión
--     (Mi club › Tu tarjeta en los clubes de visitas o puntos).
--   · Al publicar, si el borrador trae `cooldown_max`, se aplica (trigger en loyalty_programs, para
--     no reescribir loyalty_program_publish).
--
-- Se puede correr dos veces. OJO: volver a correr la 0015 repone la regla de antes; después, esta.
-- Para volver atrás: 0032_varias_por_espera_deshacer.sql
-- ═══════════════════════════════════════════════════════════════════════════════

begin;

alter table public.loyalty_programs add column if not exists cooldown_max smallint not null default 1;
alter table public.loyalty_programs drop constraint if exists loyalty_programs_cooldown_max_ck;
alter table public.loyalty_programs add constraint loyalty_programs_cooldown_max_ck check (cooldown_max between 1 and 20);

-- Igual que en 0015; solo cambia el bloque de la espera.
create or replace function public.loyalty_tx_reglas()
returns trigger language plpgsql as $$
declare
    v public.loyalty_program_versions;
    o public.loyalty_transactions;
    v_last timestamptz;
    v_max integer;
begin
    if new.version_id is not null then
        select * into v from public.loyalty_program_versions where id = new.version_id;
    else
        v := public.loyalty_current_version(new.program_id);
    end if;
    if v.id is null then return new; end if;

    if v.period = 'month' then
        -- Una sesión de un mes ya cerrado no se deshace: su saldo ya volvió a 0.
        if new.kind = 'refund' and new.reverses_id is not null then
            select * into o from public.loyalty_transactions where id = new.reverses_id;
            if o.created_at < public.loyalty_month_start_ts() then
                perform public.loyalty_err('period_closed');
            end if;
        end if;
        perform public.loyalty_period_roll(new.member_id, v);
    end if;

    if v.cooldown_hours is not null and new.kind in ('purchase', 'visit') then
        select p.cooldown_max into v_max from public.loyalty_programs p where p.id = new.program_id;
        v_max := coalesce(v_max, 1);
        -- La N.ª más reciente dentro de la espera: si existe, ya se llenó el cupo, y se libera un
        -- lugar cuando ESA cumpla las horas. Con N = 1 es la última, como siempre.
        select t.created_at into v_last from public.loyalty_transactions t
         where t.member_id = new.member_id and t.kind in ('purchase', 'visit')
           and t.created_at > now() - make_interval(hours => v.cooldown_hours)
           and not exists (select 1 from public.loyalty_transactions x
                            where x.reverses_id = t.id and x.kind = 'refund')
         order by t.created_at desc offset v_max - 1 limit 1;
        if v_last is not null then
            perform public.loyalty_err('cooldown',
                to_char((v_last + make_interval(hours => v.cooldown_hours)) at time zone 'America/Lima', 'DD/MM HH24:MI'));
        end if;
    end if;
    return new;
end $$;

-- ── Publicar aplica las veces del borrador ───────────────────────────────────
create or replace function public.loyalty_programs_cooldown_max()
returns trigger language plpgsql as $$
begin
    if coalesce(new.draft ->> 'cooldown_max', '') ~ '^[0-9]{1,3}$' then
        new.cooldown_max := least(20, greatest(1, (new.draft ->> 'cooldown_max')::int));
    end if;
    return new;
end $$;
revoke execute on function public.loyalty_programs_cooldown_max() from public, anon, authenticated;

drop trigger if exists tr_loyalty_programs_cooldown_max on public.loyalty_programs;
create trigger tr_loyalty_programs_cooldown_max
    before update of current_version_id on public.loyalty_programs
    for each row when (new.current_version_id is distinct from old.current_version_id)
    execute function public.loyalty_programs_cooldown_max();

-- ── Cambiarla al instante ────────────────────────────────────────────────────
-- p_hours null = sin espera. Toca la versión vigente y el borrador: así, publicar después otra
-- cosa no devuelve la espera de antes.
create or replace function public.loyalty_espera_guardar(p_company text, p_program uuid, p_hours integer, p_max integer)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
    p public.loyalty_programs;
    v_antes integer;
    v_max integer := case when p_hours is null then 1 else coalesce(p_max, 1) end;
begin
    perform public.loyalty_require(p_company, 'program.edit');
    if p_hours is not null and p_hours not between 1 and 168 then perform public.loyalty_err('invalid_rule', 'cooldown_hours'); end if;
    if v_max not between 1 and 20 then perform public.loyalty_err('invalid_rule', 'cooldown_max'); end if;
    select * into p from public.loyalty_programs where company_id = p_company and id = p_program for update;
    if not found or p.current_version_id is null then perform public.loyalty_err('not_found'); end if;

    select cooldown_hours into v_antes from public.loyalty_program_versions where id = p.current_version_id;
    update public.loyalty_program_versions set cooldown_hours = p_hours where id = p.current_version_id;
    update public.loyalty_programs
       set cooldown_max = v_max,
           draft = case when draft = '{}'::jsonb then draft
                        else draft || jsonb_build_object('cooldown_hours', p_hours, 'cooldown_max', v_max) end,
           updated_at = now()
     where id = p.id;
    perform public.loyalty_audit(p_company, 'program.cooldown', 'loyalty_programs', p.id::text,
        jsonb_build_object('antes', jsonb_build_object('horas', v_antes, 'veces', p.cooldown_max),
                           'ahora', jsonb_build_object('horas', p_hours, 'veces', v_max)));
    return jsonb_build_object('cooldown_hours', p_hours, 'cooldown_max', v_max);
end $$;
revoke execute on function public.loyalty_espera_guardar(text, uuid, integer, integer) from public, anon;
grant execute on function public.loyalty_espera_guardar(text, uuid, integer, integer) to authenticated;

commit;

notify pgrst, 'reload schema';

-- Comprobación: la espera de cada tarjeta publicada y cuántas veces admite dentro (de serie, 1).
select p.company_id, p.name as tarjeta, p.cooldown_max as veces, v.cooldown_hours as en_horas
  from public.loyalty_programs p
  join public.loyalty_program_versions v on v.id = p.current_version_id
 where p.parent_program_id is null and p.status in ('active', 'paused')
 order by p.company_id;
