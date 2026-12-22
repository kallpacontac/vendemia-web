-- Deshace datos 0055 (las reglas y propuestas de Mia). Los post-its que ya creó se quedan.
begin;

do $$
begin
    if to_regprocedure('cron.unschedule(bigint)') is not null then
        perform cron.unschedule(jobid) from cron.job where jobname = 'vendemia-mia-reglas';
    end if;
end $$;

drop function if exists public.mia_propuesta_decidir(uuid, text);
drop function if exists public.mia_propuestas_leer(text);
drop function if exists public.mia_reglas_tic(timestamptz);
drop function if exists public.mia_prop_crear(public.mia_jornada, text, text, text, text, text, text, jsonb, boolean, timestamptz, timestamptz, boolean);
drop function if exists public.mia_prop_ejecutar(uuid);
drop function if exists public.mia_cuando_texto(date, time);
drop table if exists public.mia_reglas_dia;
drop table if exists public.mia_propuestas;

commit;

notify pgrst, 'reload schema';
