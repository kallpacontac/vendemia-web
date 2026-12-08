-- Saray Hair Style (BC Group): recordatorios de mantenimiento en automático, «Al abrir».
-- 8-dic-2026. Necesita datos 0046–0049. Se puede correr más de una vez.
--
-- Hace lo mismo que Ajustes al guardar: modo automático, hora null (= al abrir, según su
-- horario de atención), y los envíos a nombre del dueño (o un administrador) del negocio.
-- No cambia los días, el mensaje, el tope ni los canales si ya estaban puestos; si es nuevo,
-- quedan los de serie (45 días, 30 por WhatsApp al día, tarjeta → correo → WhatsApp).
--
-- Si el nombre no es «Saray…», cambia el patrón de abajo (v_patron).

do $$
declare
    v_patron  text := '%saray%';
    v_company text;
    v_n       integer;
    v_autor   uuid;
begin
    select count(*), min(c.id) into v_n, v_company from public.companies c where c.name ilike v_patron;
    if v_n = 0 then
        raise exception 'No hay ningún negocio con nombre como «%». Cambia v_patron.', v_patron;
    elsif v_n > 1 then
        raise exception 'Hay % negocios con nombre como «%»: afina v_patron.', v_n, v_patron;
    end if;

    select m.auth_user_id::uuid into v_autor
      from public.memberships m
     where m.company_id = v_company and m.role in ('owner', 'admin') and m.auth_user_id is not null
     order by (m.role = 'owner') desc
     limit 1;
    if v_autor is null then
        raise exception 'El negocio % no tiene dueño ni administrador: sin eso el automático no sale.', v_company;
    end if;

    insert into public.recordatorios_ajustes (company_id, modo, hora, autor, updated_at, updated_by)
    values (v_company, 'automatico', null, v_autor, now(), v_autor)
    on conflict (company_id) do update set
        modo = 'automatico', hora = null,
        autor = coalesce(public.recordatorios_ajustes.autor, excluded.autor),
        updated_at = now(), updated_by = excluded.updated_by;

    raise notice 'Listo: % en automático, al abrir.', v_company;
end $$;

-- Cómo quedó (abre / cierra en minutos: 600 = 10 a. m.; null = sin horario cargado, sale a las 9).
select c.id, c.name, r.modo, r.hora, r.dias, r.tope_diario,
       r.canal_tarjeta, r.canal_correo, r.canal_whatsapp,
       public.recordatorio_horario_semana(c.id) as horario
  from public.companies c
  join public.recordatorios_ajustes r on r.company_id = c.id
 where c.name ilike '%saray%';
