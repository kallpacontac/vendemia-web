-- Deshace la 0032: vuelve la regla de la 0015 (una visita por espera, para todos).
-- Las horas de espera de cada tarjeta se quedan como estén.
begin;

create or replace function public.loyalty_tx_reglas()
returns trigger language plpgsql as $$
declare
    v public.loyalty_program_versions;
    o public.loyalty_transactions;
    v_last timestamptz;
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
        select t.created_at into v_last from public.loyalty_transactions t
         where t.member_id = new.member_id and t.kind in ('purchase', 'visit')
           and t.created_at > now() - make_interval(hours => v.cooldown_hours)
           and not exists (select 1 from public.loyalty_transactions x
                            where x.reverses_id = t.id and x.kind = 'refund')
         order by t.created_at desc limit 1;
        if v_last is not null then
            perform public.loyalty_err('cooldown',
                to_char((v_last + make_interval(hours => v.cooldown_hours)) at time zone 'America/Lima', 'DD/MM HH24:MI'));
        end if;
    end if;
    return new;
end $$;

drop function if exists public.loyalty_espera_guardar(text, uuid, integer, integer);
drop trigger if exists tr_loyalty_programs_cooldown_max on public.loyalty_programs;
drop function if exists public.loyalty_programs_cooldown_max();
alter table public.loyalty_programs drop constraint if exists loyalty_programs_cooldown_max_ck;
alter table public.loyalty_programs drop column if exists cooldown_max;

commit;

notify pgrst, 'reload schema';
