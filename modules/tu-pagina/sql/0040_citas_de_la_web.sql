-- Origen de las citas para «Por cobrar en caja». Usa el registro de reservas de datos 0004.

begin;

create index if not exists pagina_idem_citas_web_idx
    on public.pagina_idem (company_id, ref_id) where codigo like 'R-%';

create or replace function public.citas_de_la_web(p_company text, p_ids text[])
returns text[] language plpgsql stable security definer set search_path = public as $$
begin
    perform public.v2_autorizar_agenda(p_company);
    if cardinality(p_ids) > 500 then raise exception 'Demasiadas citas de una vez.'; end if;
    return array(
        select a.id
          from public.appointments a
         where a.company_id = p_company and a.id = any(p_ids)
           and exists (
               select 1 from public.pagina_idem i
                where i.company_id = a.company_id and i.ref_id = a.id and i.codigo like 'R-%'
           )
    );
end $$;

revoke execute on function public.citas_de_la_web(text, text[]) from public, anon;
grant execute on function public.citas_de_la_web(text, text[]) to authenticated;

commit;

notify pgrst, 'reload schema';
