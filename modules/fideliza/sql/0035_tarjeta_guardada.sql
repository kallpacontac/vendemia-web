-- ═══════════════════════════════════════════════════════════════════════════════
-- FIDELIZA · 0035: la tarjeta GUARDADA (Wallet o app), su sello de regalo y a cuántos puedes avisar
-- ═══════════════════════════════════════════════════════════════════════════════
--
-- 15-dic-2026, Alvaro: «es crítico que instalen la app o la guarden en Google Wallet… el valor de
-- mi tarjeta es ese: marketing, analítica y recompensar». Tres piezas:
--
-- 1 · loyalty_tarjeta_guardada: qué tarjetas están guardadas y cómo.
--       · 'wallet' = Google confirmó que el pase tiene usuarios (hasUsers). Lo anota el servidor
--         de Fideliza al comprobarlo; nunca lo dice el teléfono.
--       · 'app'    = la tarjeta se abrió desde el icono (display-mode standalone). Esto lo dice el
--         teléfono: no hay forma de comprobarlo desde fuera. Por eso el regalo es UN sello, una
--         vez por tarjeta y por celular.
--     Antes no se sabía: Google se consultaba cada vez y no quedaba anotado.
--
-- 2 · El sello de regalo por guardarla (loyalty_settings.page_style.regalo_guardar = true,
--     se prende en Mi club; APAGADO de fábrica, como todos los extras).
--       · Solo en clubes de sellos o visitas sin niveles del mes (como el regalo de 0028/0033).
--       · Uno por tarjeta y uno por celular en el negocio (huella del número, como 0033): borrar
--         la tarjeta y sacar otra con el mismo número no da otro.
--       · Es un `adjust` con created_by 'guardar': no es una visita, no cuenta para la espera
--         entre sellos ni para «Trae a un amigo» (el trigger de 0033 solo mira earn/reverse
--         para contar al amigo).
--       · Si con él completa la tarjeta, gana su premio como con cualquier sello.
--
-- 3 · loyalty_alcance: para «Números» del panel. De las tarjetas activas, cuántas tienen los
--     avisos activos (consentimiento + un teléfono suscrito), cuántas están en Wallet, cuántas
--     instaladas, y a cuántas puedes avisar (avisos o Wallet: los recordatorios salen por los dos).
--     El panel no puede leer las suscripciones (RLS sin política): por eso es una función.
--
-- Necesita 0033 (loyalty_amigos_mover usa created_by 'amigos'; aquí se escribe el ledger a mano).
-- Idempotente. Deshacer: 0035_tarjeta_guardada_deshacer.sql
-- ═══════════════════════════════════════════════════════════════════════════════

begin;

create table if not exists public.loyalty_tarjeta_guardada (
    member_id   uuid not null,
    company_id  text not null,
    via         text not null check (via in ('wallet', 'app')),
    primera_at  timestamptz not null default now(),
    ultima_at   timestamptz not null default now(),
    primary key (member_id, via),
    foreign key (company_id, member_id) references public.loyalty_members (company_id, id) on delete cascade
);
create index if not exists ix_loyalty_tarjeta_guardada_company on public.loyalty_tarjeta_guardada (company_id, via);
alter table public.loyalty_tarjeta_guardada enable row level security;

-- Un celular, un regalo por negocio. Sin FK: sobrevive a borrar la tarjeta (es la idea).
create table if not exists public.loyalty_regalo_guardar (
    company_id  text not null,
    huella      text not null,
    member_id   uuid not null,
    via         text not null,
    created_at  timestamptz not null default now(),
    primary key (company_id, huella)
);
create index if not exists ix_loyalty_regalo_guardar_member on public.loyalty_regalo_guardar (member_id);
alter table public.loyalty_regalo_guardar enable row level security;

-- ¿Regala un sello por guardarla? Prendido en Mi club y con un club de sellos o visitas.
create or replace function public.loyalty_regalo_guardar_vivo(p_company text)
returns boolean language sql stable security definer set search_path = public as $$
    select coalesce((select (s.page_style ->> 'regalo_guardar') = 'true'
                       from public.loyalty_settings s where s.company_id = p_company), false)
       and public.loyalty_amigos_sello_posible(p_company);
$$;

-- La huella del regalo: el celular si lo tiene; si no (tarjeta del panel sin número), la tarjeta.
create or replace function public.loyalty_regalo_guardar_huella(m public.loyalty_members)
returns text language sql stable security definer set search_path = public as $$
    select coalesce(
        (select encode(public.loyalty_hash('guardar:' || m.company_id || ':' || c.value), 'hex')
           from public.loyalty_contacts c where c.member_id = m.id and c.kind = 'phone' limit 1),
        'tarjeta:' || m.id::text);
$$;

-- ── La tarjeta del cliente ────────────────────────────────────────────────────
-- Lo que la tarjeta necesita para el paso «Guarda tu tarjeta»: si hay regalo y si ya lo recibió.
create or replace function public.loyalty_srv_guardar_estado(p_card_token text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
    m public.loyalty_members;
begin
    perform public.loyalty_srv_check();
    select * into m from public.loyalty_members
     where card_token_hash = public.loyalty_hash(p_card_token) and status = 'active' and parent_member_id is null;
    if not found then return jsonb_build_object('status', 'not_found'); end if;
    return jsonb_build_object(
        'status', 'ok',
        'regalo', public.loyalty_regalo_guardar_vivo(m.company_id),
        'regalo_dado', exists (select 1 from public.loyalty_regalo_guardar r
                                where r.company_id = m.company_id
                                  and (r.member_id = m.id or r.huella = public.loyalty_regalo_guardar_huella(m))),
        'guardada', coalesce((select jsonb_agg(g.via order by g.via) from public.loyalty_tarjeta_guardada g
                               where g.member_id = m.id), '[]'::jsonb));
end $$;

-- La anota como guardada y, si toca, le da su sello. `p_via` 'wallet' solo lo pasa el servidor
-- de Fideliza tras preguntarle a Google; 'app' llega cuando se abre desde el icono.
create or replace function public.loyalty_srv_tarjeta_guardada(p_card_token text, p_via text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
    m public.loyalty_members;
    v public.loyalty_program_versions;
    v_huella text;
    v_regalo boolean := false;
begin
    perform public.loyalty_srv_check();
    if p_via is null or p_via not in ('wallet', 'app') then
        return jsonb_build_object('status', 'invalido');
    end if;
    select * into m from public.loyalty_members
     where card_token_hash = public.loyalty_hash(p_card_token) and status = 'active' and parent_member_id is null
     for update;
    if not found then return jsonb_build_object('status', 'not_found'); end if;

    insert into public.loyalty_tarjeta_guardada (member_id, company_id, via)
    values (m.id, m.company_id, p_via)
    on conflict (member_id, via) do update set ultima_at = now();

    if public.loyalty_regalo_guardar_vivo(m.company_id) then
        v_huella := public.loyalty_regalo_guardar_huella(m);
        v := public.loyalty_current_version(m.program_id);
        if v.id is not null and v.rule_type in ('stamps', 'visits') and coalesce(v.period, 'none') = 'none'
           and not exists (select 1 from public.loyalty_regalo_guardar r
                            where r.company_id = m.company_id and (r.member_id = m.id or r.huella = v_huella)) then
            begin
                insert into public.loyalty_regalo_guardar (company_id, huella, member_id, via)
                values (m.company_id, v_huella, m.id, p_via);
                update public.loyalty_members set balance = balance + 1, updated_at = now()
                 where id = m.id returning * into m;
                insert into public.loyalty_ledger (company_id, member_id, program_id, kind, units, balance_after, created_by)
                values (m.company_id, m.id, m.program_id, 'adjust', 1, m.balance, 'guardar');
                perform public.loyalty_issue_rewards(m.id, v, null);
                perform public.loyalty_enqueue_wallet(m.id);
                perform public.loyalty_audit(m.company_id, 'guardar.regalo', 'loyalty_members', m.id::text,
                                             jsonb_build_object('via', p_via), 'public');
                v_regalo := true;
            exception when unique_violation then
                v_regalo := false; -- otra petición a la vez ya lo dio
            end;
        end if;
    end if;
    return jsonb_build_object('status', 'ok', 'regalo', v_regalo,
                              'balance', (select balance from public.loyalty_members where id = m.id));
end $$;

-- ── El panel: a cuántos puedes avisar ─────────────────────────────────────────
create or replace function public.loyalty_alcance(p_company text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
    r jsonb;
begin
    perform public.loyalty_require(p_company, 'metrics.read');
    with t as (
        select m.id,
               public.loyalty_consents_now(m.id, 'push')
                 and exists (select 1 from public.loyalty_push_subscriptions s
                              where s.member_id = m.id and s.revoked_at is null) as avisos,
               exists (select 1 from public.loyalty_tarjeta_guardada g where g.member_id = m.id and g.via = 'wallet') as wallet,
               exists (select 1 from public.loyalty_tarjeta_guardada g where g.member_id = m.id and g.via = 'app') as app
          from public.loyalty_members m
         where m.company_id = p_company and m.status = 'active' and m.parent_member_id is null)
    select jsonb_build_object(
        'total', count(*),
        'avisos', count(*) filter (where avisos),
        'wallet', count(*) filter (where wallet),
        'app', count(*) filter (where app),
        'guardada', count(*) filter (where wallet or app),
        'alcanzables', count(*) filter (where avisos or wallet),
        'regalo', public.loyalty_regalo_guardar_vivo(p_company),
        'regalos_dados', (select count(*) from public.loyalty_regalo_guardar g where g.company_id = p_company))
      into r from t;
    return r;
end $$;

-- ── Permisos ──────────────────────────────────────────────────────────────────
revoke all on public.loyalty_tarjeta_guardada, public.loyalty_regalo_guardar from public, anon, authenticated;
revoke execute on function public.loyalty_regalo_guardar_vivo(text) from public, anon, authenticated;
revoke execute on function public.loyalty_regalo_guardar_huella(public.loyalty_members) from public, anon, authenticated;
-- El servidor de Fideliza llama con la clave anon + x-fideliza-key (loyalty_srv_check).
revoke execute on function public.loyalty_srv_guardar_estado(text) from public, authenticated;
grant execute on function public.loyalty_srv_guardar_estado(text) to anon;
revoke execute on function public.loyalty_srv_tarjeta_guardada(text, text) from public, authenticated;
grant execute on function public.loyalty_srv_tarjeta_guardada(text, text) to anon;
revoke execute on function public.loyalty_alcance(text) from public, anon;
grant execute on function public.loyalty_alcance(text) to authenticated;

commit;

notify pgrst, 'reload schema';
