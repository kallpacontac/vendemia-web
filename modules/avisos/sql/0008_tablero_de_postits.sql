-- ════════════════════════════════════════════════════════════════════════════
-- avisos 0008 · El tablero de post-its (21-dic-2026)
-- ════════════════════════════════════════════════════════════════════════════
--
-- «Una forma creativa de crearlos, moverlos y ordenarlos» (Alvaro, 19-dic):
-- columnas por día que vienen hechas (Hoy, Mañana, Más adelante, Cuando
-- puedas, Hecho) y que cada persona renombra, reordena o completa con las
-- suyas («Ideas», «Compras»…); los post-its se arrastran arriba, abajo y de
-- lado, y llevan fotos o documentos.
--
--   · asistente_tareas.orden     el lugar dentro de su columna (menor = arriba).
--   · asistente_tareas.columna   una columna PROPIA; null = la decide la fecha.
--   · asistente_tareas.adjuntos  [{url, tipo, nombre}] en Cloudinary (tareas/<negocio>).
--   · asistente_tablero          las columnas de cada persona en cada negocio.
--
-- Mover un post-it a «Mañana» cambia `cuando`: el trigger de la 0007 reprograma
-- su aviso solo. Cambiar el orden, la columna o los adjuntos no toca avisos.
--
-- Requiere avisos 0007. Se puede correr más de una vez.
-- Deshacer: 0008_tablero_de_postits_deshacer.sql
begin;

alter table public.asistente_tareas
    add column if not exists orden    double precision,
    add column if not exists columna  text,
    add column if not exists adjuntos jsonb not null default '[]'::jsonb;

alter table public.asistente_tareas drop constraint if exists asistente_tareas_columna_chk;
alter table public.asistente_tareas add constraint asistente_tareas_columna_chk
    check (columna is null or char_length(columna) between 1 and 40);

alter table public.asistente_tareas drop constraint if exists asistente_tareas_adjuntos_chk;
alter table public.asistente_tareas add constraint asistente_tareas_adjuntos_chk
    check (jsonb_typeof(adjuntos) = 'array' and jsonb_array_length(adjuntos) <= 10 and pg_column_size(adjuntos) <= 8000);

-- ── Las columnas de cada persona ──────────────────────────────────────────────
-- [{id, nombre, tipo}] en el orden en que se ven. tipo: hoy · manana · adelante
-- · sin_fecha · hecho · propia. Sin fila = las de siempre.
create table if not exists public.asistente_tablero (
    company_id   text not null references public.companies(id) on delete cascade,
    auth_user_id uuid not null default auth.uid(),
    columnas     jsonb not null default '[]'::jsonb
                 check (jsonb_typeof(columnas) = 'array' and jsonb_array_length(columnas) <= 20 and pg_column_size(columnas) <= 6000),
    updated_at   timestamptz not null default now(),
    primary key (company_id, auth_user_id)
);

alter table public.asistente_tablero enable row level security;
grant select, insert, update, delete on public.asistente_tablero to authenticated;

drop policy if exists p_asistente_tablero_own on public.asistente_tablero;
create policy p_asistente_tablero_own on public.asistente_tablero
    for all to authenticated
    using (auth_user_id = auth.uid() and public.is_member(company_id))
    with check (auth_user_id = auth.uid() and public.is_member(company_id));

drop trigger if exists tg_asistente_tablero_tocar on public.asistente_tablero;
create trigger tg_asistente_tablero_tocar before update on public.asistente_tablero
    for each row execute function public.asistente_tg_tocar();

commit;

-- Comprobar (debe dar 3 filas y 1):
--   select column_name from information_schema.columns
--    where table_name = 'asistente_tareas' and column_name in ('orden', 'columna', 'adjuntos');
--   select count(*) from information_schema.tables where table_name = 'asistente_tablero';
