-- Deshace la 0047: vuelve al envío de las 9:00 de la 0046 (vuelve a correr la 0046 después).
do $$ begin
    perform cron.unschedule(jobid) from cron.job where jobname = 'vendemia-recordatorios';
exception when invalid_schema_name or undefined_table or undefined_function then null; end $$;
drop function if exists public.recordatorios_encolar_cron();
drop function if exists public.recordatorios_srv_encolar();
drop function if exists public.recordatorios_encolar(date, integer);
drop function if exists public.recordatorios_ajustes_guardar(text, text, integer, text, integer, integer);
alter table public.recordatorios_ajustes drop constraint if exists recordatorios_hora_chk;
alter table public.recordatorios_ajustes drop column if exists hora;
