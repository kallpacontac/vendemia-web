-- Deshace datos 0054 (la daily de Mia). Se pierden las jornadas y los partes guardados.
begin;

do $$
begin
    if to_regprocedure('cron.unschedule(bigint)') is not null then
        perform cron.unschedule(jobid) from cron.job where jobname = 'vendemia-mia-daily';
    end if;
end $$;

drop function if exists public.mia_daily_terminar(text, text, jsonb);
drop function if exists public.mia_daily_abrir(text, text);
drop function if exists public.mia_daily_tic(timestamptz);
drop function if exists public.mia_daily_enviar(public.mia_jornada, text, date, integer, timestamptz, timestamptz, boolean, boolean);
drop function if exists public.mia_daily_nombre(uuid);
drop function if exists public.mia_daily_resumen(text, uuid, text, timestamptz);
drop function if exists public.mia_daily_juntar(text[]);
drop function if exists public.mia_daily_texto(text, integer, text, integer, text, timestamptz);
drop table if exists public.mia_daily;
drop table if exists public.mia_jornada;
drop function if exists public.mia_jornada_tg_tocar();

commit;

notify pgrst, 'reload schema';
