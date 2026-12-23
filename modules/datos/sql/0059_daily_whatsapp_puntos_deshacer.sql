-- Deshace datos 0059: el WhatsApp de la daily vuelve a una sola línea (versiones de la 0054 y la 0057).
begin;

create or replace function public.mia_daily_texto(
    p_momento text, p_vez integer, p_nombre text, p_variante integer, p_resumen text, p_vence timestamptz)
returns jsonb language plpgsql immutable set search_path = public as $$
declare
    n  text := case when coalesce(btrim(p_nombre), '') = '' then '' else ', ' || btrim(p_nombre) end;
    r  text := coalesce(nullif(btrim(p_resumen), ''), '');
    rm text := upper(left(r, 1)) || substr(r, 2);
    lv timestamp := p_vence at time zone 'America/Lima';
    v  text := to_char(lv, 'FMHH12:MI') || case when extract(hour from lv) < 12 then ' a. m.' else ' p. m.' end;
    k  integer := abs(coalesce(p_variante, 0)) % 4;
    t  text;
    c  text;
begin
    if p_vez >= 2 then
        if p_momento = 'inicio' then
            t := 'Sigo por aquí' || n;
            c := 'Cuando tengas 3 minutos vemos el plan. Si hoy no se puede, lo dejo a las ' || v || '.';
        else
            t := '¿Lo vemos antes de terminar' || n || '?';
            c := 'Si hoy no da, no pasa nada: lo dejo a las ' || v || ' y mañana seguimos.';
        end if;
    elsif p_momento = 'inicio' then
        case k
            when 0 then t := '¿Tienes 5 minutos' || n || '?';                c := 'Armemos el día: ' || r || '. Te espero en Mi día.';
            when 1 then t := 'Buenos días' || n || '. ¿Vemos el plan?';      c := rm || '. Elegimos lo de hoy y arrancas.';
            when 2 then t := 'Antes de arrancar, ¿lo revisamos juntos?';     c := 'Ya ordené lo de hoy: ' || r || '.';
            else        t := 'Juntémonos un toque para ordenar el día';      c := rm || '. Son 3 minutos.';
        end case;
    else
        case k
            when 0 then t := '¿Tienes unos minutos? Hay que revisar cómo quedaron las tareas'; c := rm || ' Cuéntame si algo te trabó.';
            when 1 then t := '¿Cerramos el día' || n || '?';                  c := rm || ' Lo que quede lo paso a mañana con un toque.';
            when 2 then t := 'Antes de irte' || n || ', ¿cómo te fue hoy?';       c := rm || ' Son 3 minutos.';
            else        t := 'Hagamos el corte del día';                       c := 'Qué salió, qué falta y si algo te trabó. ' || rm;
        end case;
    end if;
    return jsonb_build_object('titulo', left(t, 120), 'cuerpo', left(btrim(c), 300));
end $$;
revoke execute on function public.mia_daily_texto(text, integer, text, integer, text, timestamptz) from public, anon, authenticated;

create or replace function public.mia_daily_enviar(
    j public.mia_jornada, p_momento text, p_fecha date, p_vez integer, p_vence timestamptz, p_ahora timestamptz, p_push boolean, p_wa boolean)
returns void language plpgsql security definer set search_path = public as $$
declare
    v_txt jsonb;
    v_ref text := 'daily:' || j.auth_user_id::text || ':' || p_fecha || ':' || p_momento || ':' || p_vez;
    v_url text := '/panel/dia/daily?m=' || p_momento;
begin
    v_txt := public.mia_daily_texto(p_momento, p_vez, public.mia_daily_nombre(j.auth_user_id),
                                    extract(doy from p_fecha)::int + case when p_momento = 'cierre' then 2 else 0 end,
                                    public.mia_daily_resumen(j.company_id, j.auth_user_id, p_momento, p_ahora), p_vence);
    if p_push then
        insert into public.panel_push_events (company_id, tipo, ref, datos, not_before, estado)
        values (j.company_id, 'dia', v_ref,
                jsonb_build_object('para', j.auth_user_id::text, 'clase', 'daily', 'momento', p_momento, 'vez', p_vez,
                                   'titulo', v_txt ->> 'titulo', 'cuerpo', v_txt ->> 'cuerpo', 'url', v_url),
                p_ahora, 'pendiente')
        on conflict (company_id, tipo, ref) do nothing;
    end if;
    -- Por el número de avisos de Vendemia (la cola del bot). Sin la tabla, solo push.
    if p_wa and j.whatsapp is not null and to_regclass('public.wa_avisos') is not null then
        execute 'insert into public.wa_avisos (company_id, clave, tipo, rol, destino, texto, no_antes)
                 values ($1, $2, ''recordatorio'', $6, $3, $4, $5) on conflict (clave) do nothing'
          using j.company_id, v_ref, j.whatsapp,
                '*' || (v_txt ->> 'titulo') || E'*\n' || (v_txt ->> 'cuerpo') || E'\n\nhttps://vendemias.com' || v_url || E'\n— Mia',
                p_ahora,
                case when public.avisos_recibe(j.auth_user_id, j.company_id) then 'dueno' else 'barbero' end;
    end if;
exception when others then
    -- Un aviso que falla no tumba el reloj de los demás.
    raise warning 'mia_daily_enviar: %', sqlerrm;
end $$;
revoke execute on function public.mia_daily_enviar(public.mia_jornada, text, date, integer, timestamptz, timestamptz, boolean, boolean) from public, anon, authenticated;

drop function if exists public.mia_daily_puntos(text, uuid, text, timestamptz);
drop function if exists public.mia_daily_varios(text[], integer);
drop function if exists public.mia_hora_texto(time);

commit;

notify pgrst, 'reload schema';
