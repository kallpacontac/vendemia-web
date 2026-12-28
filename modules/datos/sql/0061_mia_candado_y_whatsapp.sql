-- ════════════════════════════════════════════════════════════════════════════
-- DATOS 0061 · El dueño tiene la última palabra, y Mia también avisa por WhatsApp
-- ════════════════════════════════════════════════════════════════════════════
--
-- Dos cosas, las dos pedidas por Alvaro el 28-dic-2026:
--
--   · El candado. Con la 0060, si el dueño apagaba la daily de alguien, esa persona la volvía
--     a encender. Ahora, cuando el dueño o un admin apaga la de OTRO, queda `bloqueada`: solo
--     el dueño o un admin la vuelve a encender. Quien se la apaga a sí mismo no queda bloqueado.
--     Lo cumple un disparador, así que vale por cualquier camino (el interruptor, guardar los
--     ajustes de la daily, borrar la fila). Desde el SQL Editor (sin sesión) manda la base:
--         update public.mia_jornada set activa = false, bloqueada = true
--          where company_id = '…' and auth_user_id = '…';
--
--   · WhatsApp por negocio, encendido por base. Tabla `mia_whatsapp`: el negocio que está ahí
--     (con activo) recibe por WhatsApp la daily y los avisos de Mia (propuestas, tareas que te
--     dejan, «me trabó…»). El que no está, solo push. Salen por el número de avisos de Vendemia
--     (la cola wa_avisos del bot, `npm run avisos`) al número que cada persona tenga en su
--     jornada (mia_jornada.whatsapp); sin número, nada. Se encienden Vendemia y FUNDEXA.
--         insert into public.mia_whatsapp (company_id) values ('…');          -- encender otro
--         update public.mia_whatsapp set activo = false where company_id = '…'; -- apagar
--     Los avisos de Mia llevan un tope: 8 por persona y día (la daily no cuenta).
--
-- No toca ninguna función de la daily: el filtro y la copia a WhatsApp son disparadores sobre
-- wa_avisos y panel_push_events, así que vale con la 0057 o con la 0059 de la daily en puntos.
-- Requiere la 0060. Deshacer: 0061_mia_candado_y_whatsapp_deshacer.sql.
-- Prueba: tests/pruebas_0061_pglite.mjs.

do $$
begin
    if to_regprocedure('public.mia_jornada_poner_activa(text, uuid, boolean)') is null then
        raise exception 'Falta la datos 0060 (mia_jornada_poner_activa): aplícala antes.';
    end if;
    if to_regclass('public.wa_avisos') is null then
        raise exception 'Falta la cola wa_avisos (supabase/migrations/0048 del bot): aplícala antes.';
    end if;
end $$;

begin;

-- ── 1 · El candado ───────────────────────────────────────────────────────────
alter table public.mia_jornada add column if not exists bloqueada boolean not null default false;
comment on column public.mia_jornada.bloqueada is
    'La apagó el dueño o un admin: solo ellos la vuelven a encender (datos 0061).';

create or replace function public.mia_jornada_tg_candado() returns trigger
language plpgsql security definer set search_path = public as $$
declare
    v_uid uuid := auth.uid();
begin
    -- Sin sesión (SQL Editor, el reloj, el servidor) o el dueño o un admin: manda quien escribe.
    if v_uid is null or public.avisos_recibe(v_uid, coalesce(new.company_id, old.company_id)) then
        return coalesce(new, old);
    end if;
    if tg_op = 'DELETE' then
        if old.bloqueada then raise exception 'bloqueada' using errcode = '42501'; end if;
        return old;
    end if;
    if tg_op = 'INSERT' then
        new.bloqueada := false;
        return new;
    end if;
    -- Alguien del equipo: no se quita el candado ni se enciende si lo tiene. El resto de sus
    -- ajustes (horas, días, número) sí se guarda.
    new.bloqueada := old.bloqueada;
    if old.bloqueada then new.activa := old.activa; end if;
    return new;
end $$;
drop trigger if exists tg_mia_jornada_candado on public.mia_jornada;
create trigger tg_mia_jornada_candado before insert or update or delete on public.mia_jornada
    for each row execute function public.mia_jornada_tg_candado();

-- Copia de la 0060, con el cambio marcado.
create or replace function public.mia_jornada_poner_activa(p_company text, p_user uuid, p_activa boolean) returns boolean
language plpgsql security definer set search_path = public as $$
declare
    v_uid uuid := auth.uid();
    v_jefe boolean;
begin
    if v_uid is null or not public.is_member(p_company)
       or not (p_user = v_uid or public.avisos_recibe(v_uid, p_company)) then
        raise exception 'sin_permiso' using errcode = '42501';
    end if;
    if p_user is null or not public.mia_es_del_equipo(p_user, p_company) then
        raise exception 'Esa persona no es de tu equipo.' using errcode = '22023';
    end if;
    -- datos 0061: el dueño o un admin que apaga a otro le pone el candado; al encenderla, lo quita.
    v_jefe := public.avisos_recibe(v_uid, p_company);
    if not v_jefe and coalesce(p_activa, true) and exists (
        select 1 from public.mia_jornada where company_id = p_company and auth_user_id = p_user and bloqueada) then
        raise exception 'bloqueada' using errcode = '42501';
    end if;
    insert into public.mia_jornada (company_id, auth_user_id, activa, bloqueada)
    values (p_company, p_user, coalesce(p_activa, true), v_jefe and p_user <> v_uid and not coalesce(p_activa, true))
    on conflict (company_id, auth_user_id) do update
       set activa = excluded.activa,
           bloqueada = case when v_jefe and p_user <> v_uid then excluded.bloqueada
                            when v_jefe then false
                            else public.mia_jornada.bloqueada end;
    -- fin del cambio
    return coalesce(p_activa, true);
end $$;
revoke execute on function public.mia_jornada_poner_activa(text, uuid, boolean) from public, anon;
grant execute on function public.mia_jornada_poner_activa(text, uuid, boolean) to authenticated;

-- ── 2 · WhatsApp por negocio ─────────────────────────────────────────────────
create table if not exists public.mia_whatsapp (
    company_id  text primary key references public.companies(id) on delete cascade,
    activo      boolean not null default true,
    actualizado timestamptz not null default now()
);
-- Solo la base: sin políticas, el panel no la toca (la lee por mia_whatsapp_activo).
alter table public.mia_whatsapp enable row level security;

insert into public.mia_whatsapp (company_id)
select id from public.companies where id in ('vendemia', 'fundexa')
on conflict (company_id) do nothing;

create or replace function public.mia_whatsapp_activo(p_company text) returns boolean
language sql stable security definer set search_path = public as $$
    select public.is_member(p_company)
       and exists (select 1 from public.mia_whatsapp w where w.company_id = p_company and w.activo);
$$;
revoke execute on function public.mia_whatsapp_activo(text) from public, anon;
grant execute on function public.mia_whatsapp_activo(text) to authenticated;

-- La daily ya escribe en wa_avisos a quien tiene número: solo pasa si su negocio está encendido.
create or replace function public.mia_tg_wa_solo_encendidos() returns trigger
language plpgsql security definer set search_path = public as $$
begin
    if new.clave like 'daily:%' and not exists (
        select 1 from public.mia_whatsapp w where w.company_id = new.company_id and w.activo) then
        return null;
    end if;
    return new;
end $$;
drop trigger if exists tg_mia_wa_solo_encendidos on public.wa_avisos;
create trigger tg_mia_wa_solo_encendidos before insert on public.wa_avisos
    for each row execute function public.mia_tg_wa_solo_encendidos();

-- Cada aviso de Mia (push clase «mia») también por WhatsApp, a la persona a quien va.
create or replace function public.mia_tg_push_a_whatsapp() returns trigger
language plpgsql security definer set search_path = public as $$
declare
    j    public.mia_jornada;
    v_n  integer;
    v_tx text;
begin
    if new.tipo <> 'dia' or coalesce(new.datos ->> 'clase', '') <> 'mia' then return null; end if;
    if not exists (select 1 from public.mia_whatsapp w where w.company_id = new.company_id and w.activo) then
        return null;
    end if;
    select * into j from public.mia_jornada
     where company_id = new.company_id and auth_user_id::text = new.datos ->> 'para';
    if not found or not j.activa or j.whatsapp is null then return null; end if;

    -- Tope: 8 al día por persona. Lo demás queda en el push y en la daily.
    select count(*) into v_n from public.wa_avisos a
     where a.company_id = new.company_id and a.destino = j.whatsapp and a.clave like 'mia:%'
       and a.creado >= ((now() at time zone 'America/Lima')::date)::timestamp at time zone 'America/Lima';
    if v_n >= 8 then return null; end if;

    v_tx := '*' || coalesce(new.datos ->> 'titulo', 'Mia') || E'*\n'
         || coalesce(new.datos ->> 'cuerpo', '')
         || E'\n\nhttps://vendemias.com' || coalesce(nullif(new.datos ->> 'url', ''), '/panel/dia/daily')
         || E'\n— Mia';
    insert into public.wa_avisos (company_id, clave, tipo, rol, destino, texto, no_antes)
    values (new.company_id, 'mia:' || new.id, 'recordatorio',
            case when public.avisos_recibe(j.auth_user_id, j.company_id) then 'dueno' else 'barbero' end,
            j.whatsapp, left(v_tx, 1500), greatest(now(), coalesce(new.not_before, now())))
    on conflict (clave) do nothing;
    return null;
exception when others then
    -- Un WhatsApp que no se pudo encolar no tumba el aviso: el push sale igual.
    raise warning 'mia_tg_push_a_whatsapp: %', sqlerrm;
    return null;
end $$;
drop trigger if exists tg_mia_push_a_whatsapp on public.panel_push_events;
create trigger tg_mia_push_a_whatsapp after insert on public.panel_push_events
    for each row execute function public.mia_tg_push_a_whatsapp();

commit;

notify pgrst, 'reload schema';
