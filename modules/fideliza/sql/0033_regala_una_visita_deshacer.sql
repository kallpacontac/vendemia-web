-- Deshace la 0033. DESPUÉS de este fichero, vuelve a correr 0028_amigos_y_google.sql (es idempotente):
-- devuelve las funciones de «Trae a un amigo» como estaban.
-- Los premios de regalo ya dados se quedan como premios normales. Las columnas nuevas de
-- loyalty_amigos se quedan: no molestan y guardan quién ya usó su regalo.
begin;

drop trigger if exists tr_loyalty_celular_unico on public.loyalty_contacts;
drop function if exists public.loyalty_tg_celular_unico();
drop function if exists public.loyalty_member_liberar_celular(text, uuid);
drop function if exists public.loyalty_amigo_anotar_panel(text, uuid, uuid);

-- La de 0003: solo cambia el enlace.
create or replace function public.loyalty_member_rotate_card(p_company text, p_member uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_token text := public.loyalty_b64url(public.loyalty_random_bytes(24));
begin
    perform public.loyalty_require(p_company, 'members.create');
    update public.loyalty_members set card_token_hash = public.loyalty_hash(v_token), updated_at = now()
     where company_id = p_company and id = p_member and status = 'active';
    if not found then perform public.loyalty_err('member_inactive'); end if;
    perform public.loyalty_audit(p_company, 'member.rotate_card', 'loyalty_members', p_member::text, null);
    return jsonb_build_object('card_token', v_token);
end $$;

drop function if exists public.loyalty_require_acceso(text);

-- La matriz de la 0002: solo el dueño borra tarjetas.
create or replace function public.loyalty_role_can(p_role text, p_perm text)
returns boolean language sql immutable as $$
    select case p_role
        when 'platform_admin' then true
        when 'owner' then true
        when 'manager' then p_perm = any (array[
            'program.read', 'program.edit', 'members.read', 'members.create', 'members.manage',
            'contacts.read', 'ops.record', 'ops.redeem', 'ops.refund', 'devices.manage',
            'links.manage', 'campaigns.manage', 'metrics.read', 'wallet.manage'])
        when 'cashier' then p_perm = any (array[
            'program.read', 'members.read', 'members.create', 'ops.record', 'ops.redeem'])
        when 'analyst' then p_perm = any (array['program.read', 'metrics.read'])
        else false
    end;
$$;
update public.loyalty_rewards set origen = null where origen = 'regalo';

commit;

notify pgrst, 'reload schema';
