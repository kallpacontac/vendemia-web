-- ═══════════════════════════════════════════════════════════════════════════════
-- CANALES DE META · 0002 · Bandeja de Instagram y Messenger en el panel
--
-- El dueño ve en Configuración los últimos mensajes que entraron por su página de
-- Facebook y su Instagram, y contesta desde ahí (POST {page}/messages, en la web).
-- Es además lo que Meta quiere ver en el video de pages_messaging e
-- instagram_manage_messages: un mensaje que entra y la respuesta desde la app.
--
-- Solo lee meta_eventos; lo llama el servidor web (anon + x-fideliza-key) después
-- de comprobar con meta_panel que quien pide es dueño o admin del negocio.
-- Idempotente.
-- ═══════════════════════════════════════════════════════════════════════════════
begin;

-- Los últimos p_limite mensajes (entrantes y ecos de lo enviado) de Instagram y
-- Messenger del negocio, del más nuevo al más viejo. Solo lo que hace falta para
-- pintarlos: quién, a quién, texto, tipo de adjuntos.
create or replace function public.meta_srv_mensajes(p_company text, p_limite int default 60)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
    perform public.loyalty_srv_check();
    return coalesce((
        select jsonb_agg(jsonb_build_object(
                   'id', e.id,
                   'canal', e.canal,
                   'cuenta_id', e.cuenta_id,
                   'at', e.recibido_at,
                   'eco', e.campo = 'echo',
                   'de', e.payload #>> '{value,sender,id}',
                   'para', e.payload #>> '{value,recipient,id}',
                   'texto', left(e.payload #>> '{value,message,text}', 2000),
                   'adjuntos', (select jsonb_agg(a->>'type')
                                  from jsonb_array_elements(
                                         case when jsonb_typeof(e.payload #> '{value,message,attachments}') = 'array'
                                              then e.payload #> '{value,message,attachments}' else '[]'::jsonb end) a))
               order by e.recibido_at desc, e.id desc)
          from (select * from public.meta_eventos
                 where company_id = p_company
                   and canal in ('instagram', 'messenger')
                   and campo in ('message', 'echo')
                 order by recibido_at desc, id desc
                 limit least(greatest(coalesce(p_limite, 60), 1), 200)) e
    ), '[]'::jsonb);
end $$;

revoke execute on function public.meta_srv_mensajes(text, int) from public, authenticated;
grant execute on function public.meta_srv_mensajes(text, int) to anon;

commit;
