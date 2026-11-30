begin;

drop function if exists public.citas_de_la_web(text, text[]);
drop index if exists public.pagina_idem_citas_web_idx;

commit;

notify pgrst, 'reload schema';
