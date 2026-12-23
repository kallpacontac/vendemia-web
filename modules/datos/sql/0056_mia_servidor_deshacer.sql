-- Deshace datos 0056: «Lo que quedó» en el servidor y R4. Vuelven las funciones de la 0055
-- (corre después la parte 4 de 0055_mia_propuestas.sql si quieres su versión exacta).
begin;

do $$
begin
    if to_regprocedure('cron.unschedule(bigint)') is not null then
        perform cron.unschedule(jobid) from cron.job where jobname = 'vendemia-mia-servidor';
    end if;
end $$;

drop function if exists public.mia_servidor_disparar();
drop function if exists public.mia_srv_r4_proponer(text, text, timestamptz, text, text);
drop function if exists public.mia_srv_r4_candidatos(integer);
drop function if exists public.mia_srv_quedo_guardar(text, text, text, text, jsonb, timestamptz);
drop function if exists public.mia_srv_mensajes(text, text, integer);
drop function if exists public.mia_srv_quedo_por_hacer(integer);

delete from public.mia_propuestas where regla = 'R4' or tipo = 'mensaje';
alter table public.mia_propuestas drop constraint if exists mia_propuestas_regla_check;
alter table public.mia_propuestas add constraint mia_propuestas_regla_check check (regla in ('R1', 'R2', 'R3', 'R5', 'R6'));
alter table public.mia_propuestas drop constraint if exists mia_propuestas_tipo_check;
alter table public.mia_propuestas add constraint mia_propuestas_tipo_check check (tipo in ('postit', 'mover', 'etapa'));

commit;

notify pgrst, 'reload schema';
