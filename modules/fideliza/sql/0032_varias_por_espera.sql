-- ═══════════════════════════════════════════════════════════════════════════════
-- VENDEMIA FIDELIZA · 0032 · Hasta N registros dentro de la espera   (03-dic-2026)
--
-- Kallpa: una alumna marcó ayer en la noche y hoy a las 6 a. m. la caja no dejaba registrarla,
-- porque no habían pasado las 12 h de espera. El dueño pide «hasta 3 registros y de ahí que se
-- bloquee».
--
--   · loyalty_programs.cooldown_max: cuántas visitas se admiten dentro de la espera. De serie 1,
--     o sea, lo de siempre: NINGÚN otro negocio cambia.
--   · Kallpa, línea Asistencia: 3. Con su espera de 12 h: hasta 3 en 12 h; la 4.ª se bloquea y el
--     aviso dice desde cuándo puede. La línea Compra no tiene espera y no se toca.
--   · Los sellos de Kallpa (fotocheck y QR) quedan en 60 min entre dos toques de la misma persona:
--     es lo que evita que alguien se sume 3 seguidas con su propio celular. En la Caja no aplica.
--
-- No depende de la versión publicada: vale al instante y volver a publicar la tarjeta no lo quita.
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

-- ── Kallpa ───────────────────────────────────────────────────────────────────
update public.loyalty_programs
   set cooldown_max = 3, updated_at = now()
 where company_id = 'kallpa' and parent_program_id is null and status in ('active', 'paused');

do $$
begin
    if to_regclass('public.loyalty_nfc_sellos') is not null then
        update public.loyalty_nfc_sellos set espera_min = 60, updated_at = now()
         where company_id = 'kallpa' and espera_min <> 60;
    end if;
end $$;

commit;

notify pgrst, 'reload schema';

-- Comprobación: Kallpa, su tarjeta principal con 3 y sus horas de espera (12).
select p.company_id, p.name as tarjeta, p.status, p.cooldown_max as hasta, v.cooldown_hours as en_horas
  from public.loyalty_programs p
  left join public.loyalty_program_versions v on v.id = p.current_version_id
 where p.company_id = 'kallpa'
 order by p.parent_program_id nulls first;
