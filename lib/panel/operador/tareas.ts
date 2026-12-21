/**
 * ══════════════════════════════════════════════════════════════════════════
 * LOS POST-ITS DEL ASISTENTE (avisos 0007)
 * ══════════════════════════════════════════════════════════════════════════
 *
 * Un pendiente de UNA persona en UN negocio: el RLS solo deja ver y tocar los
 * propios. El aviso (1 h antes por defecto) y el resumen de las 8:00 los
 * programa Postgres solo, con un trigger: aquí no hay que acordarse de nada.
 *
 * Las horas: se escriben y se leen en hora de Lima ('YYYY-MM-DD' + 'HH:MM');
 * en la base es un timestamptz.
 */
import { supabase } from '@/lib/supabase/client';
import { demoActivo } from '@/lib/panel/demo';
import { olvidarCacheMia } from './cache';

export const COLORES = ['amarillo', 'rojo', 'azul', 'verde', 'morado', 'gris'] as const;
export type Color = (typeof COLORES)[number];

/** Lo que significa cada color, el mismo para todos (la plantilla del 19-dic). */
export const SIGNIFICADO: Record<Color, string> = {
  rojo: 'Urgente',
  amarillo: 'Casa',
  azul: 'Trabajo',
  verde: 'Los dos',
  morado: 'Salud',
  gris: 'Otro',
};

export interface Tarea {
  id: string;
  titulo: string;
  detalle: string;
  color: Color;
  /** Lima, 'YYYY-MM-DD', o null si no tiene fecha. */
  fecha: string | null;
  /** Lima, 'HH:MM'. */
  hora: string | null;
  avisoMin: number | null;
  leadId: string | null;
  invitados: string[];
  googleEvento: string | null;
  hecha: boolean;
  /** Lima, 'YYYY-MM-DD': el día en que se marcó hecha. Para «Lo que hiciste hoy». */
  hechaEl: string | null;
  /** El lugar dentro de su columna del tablero (menor = arriba); null = por hora. (0008) */
  orden: number | null;
  /** Una columna propia del tablero; null = la decide la fecha. (0008) */
  columna: string | null;
  /** Fotos y documentos. (0008) */
  adjuntos: AdjuntoTarea[];
}

export interface AdjuntoTarea {
  url: string;
  tipo: 'image' | 'video' | 'audio' | 'document';
  nombre: string;
}

interface Fila {
  id: string;
  titulo: string;
  detalle: string;
  color: string;
  cuando: string | null;
  aviso_min: number | null;
  lead_id: string | null;
  invitados: string[] | null;
  google_evento: string | null;
  hecho_at: string | null;
  orden?: number | null;
  columna?: string | null;
  adjuntos?: unknown;
}

const SIN_SQL = 'Falta preparar la base para los pendientes (modules/avisos/sql/0007). Avísanos y lo activamos.';
const EN_DEMO = 'Estás en modo demo: no se guarda nada.';
const faltaSql = (e: { code?: string; message?: string }) => e.code === '42P01' || e.code === 'PGRST205' || /asistente_tareas/.test(e.message ?? '');

/** Un instante → fecha y hora de Lima (UTC−5, sin cambio de hora). */
function aLima(iso: string): { fecha: string; hora: string } {
  const d = new Date(Date.parse(iso) - 5 * 3600_000).toISOString();
  return { fecha: d.slice(0, 10), hora: d.slice(11, 16) };
}
export const deLima = (fecha: string, hora: string) => `${fecha}T${hora}:00-05:00`;

const deFila = (f: Fila): Tarea => {
  const l = f.cuando ? aLima(f.cuando) : null;
  return {
    id: f.id,
    titulo: f.titulo,
    detalle: f.detalle ?? '',
    color: (COLORES as readonly string[]).includes(f.color) ? (f.color as Color) : 'amarillo',
    fecha: l?.fecha ?? null,
    hora: l?.hora ?? null,
    avisoMin: f.aviso_min,
    leadId: f.lead_id,
    invitados: f.invitados ?? [],
    googleEvento: f.google_evento,
    hecha: !!f.hecho_at,
    hechaEl: f.hecho_at ? aLima(f.hecho_at).fecha : null,
    orden: typeof f.orden === 'number' ? f.orden : null,
    columna: f.columna ?? null,
    adjuntos: Array.isArray(f.adjuntos) ? (f.adjuntos as AdjuntoTarea[]).filter((a) => a && typeof a.url === 'string' && /^https:\/\//.test(a.url)) : [],
  };
};

const BASE = 'id, titulo, detalle, color, cuando, aviso_min, lead_id, invitados, google_evento, hecho_at';
/** Sin la 0008 la tabla no tiene orden, columna ni adjuntos: el tablero va solo por fecha. */
let sinTablero = false;
export const tableroListo = () => !sinTablero;
const faltaColumna = (e: { code?: string; message?: string }) => e.code === '42703' || e.code === 'PGRST204' || /orden|columna|adjuntos/.test(e.message ?? '');

/** Las vivas, por fecha (las sin fecha al final). Con `hechas`, también las de los últimos 7 días. */
export async function leerTareas(companyId: string, hechas = false): Promise<Tarea[] | string> {
  if (demoActivo()) return [];
  const pedir = (campos: string) => {
    const q = supabase()
      .from('asistente_tareas')
      .select(campos)
      .eq('company_id', companyId)
      .order('cuando', { ascending: true, nullsFirst: false })
      .limit(200);
    return hechas ? q.or(`hecho_at.is.null,hecho_at.gte.${new Date(Date.now() - 7 * 864e5).toISOString()}`) : q.is('hecho_at', null);
  };
  let { data, error } = await pedir(sinTablero ? BASE : `${BASE}, orden, columna, adjuntos`);
  if (error && !sinTablero && faltaColumna(error)) {
    sinTablero = true;
    ({ data, error } = await pedir(BASE));
  }
  if (error) return faltaSql(error) ? SIN_SQL : error.message;
  return ((data ?? []) as unknown as Fila[]).map(deFila);
}

export interface NuevaTarea {
  titulo: string;
  detalle: string;
  color: Color;
  fecha: string | null;
  hora: string | null;
  avisoMin: number | null;
  leadId?: string | null;
  invitados?: string[];
  /** Solo con la 0008: el tablero los manda al crear desde una columna. */
  columna?: string | null;
  orden?: number | null;
}

/** Crea (sin id) o cambia (con id). Devuelve la tarea guardada o el error en palabras. */
export async function guardarTarea(companyId: string, t: NuevaTarea & { id?: string; googleEvento?: string | null }): Promise<Tarea | string> {
  if (demoActivo()) return EN_DEMO;
  const fila = {
    company_id: companyId,
    titulo: t.titulo.trim().slice(0, 120),
    detalle: t.detalle.trim().slice(0, 1500),
    color: t.color,
    cuando: t.fecha ? deLima(t.fecha, t.hora || '09:00') : null,
    aviso_min: t.fecha ? t.avisoMin : null,
    lead_id: t.leadId ?? null,
    invitados: (t.invitados ?? []).slice(0, 20),
    ...(t.googleEvento !== undefined ? { google_evento: t.googleEvento } : {}),
    ...(!sinTablero && t.columna !== undefined ? { columna: t.columna } : {}),
    ...(!sinTablero && t.orden !== undefined ? { orden: t.orden } : {}),
  };
  if (!fila.titulo) return 'Ponle un título.';
  const sb = supabase();
  const r = t.id
    ? await sb.from('asistente_tareas').update(fila).eq('id', t.id).select().single()
    : await sb.from('asistente_tareas').insert(fila).select().single();
  if (r.error) return faltaSql(r.error) ? SIN_SQL : r.error.message;
  // Cambió un post-it: «¿qué hago hoy?» guardado ya no es verdad (lib/panel/operador/cache.ts).
  olvidarCacheMia(companyId);
  return deFila(r.data as Fila);
}

export async function marcarHecha(id: string, hecha = true): Promise<string | null> {
  if (demoActivo()) return EN_DEMO;
  const { error } = await supabase().from('asistente_tareas').update({ hecho_at: hecha ? new Date().toISOString() : null }).eq('id', id);
  if (!error) olvidarCacheMia();
  return error ? (faltaSql(error) ? SIN_SQL : error.message) : null;
}

/**
 * Lo que cambia el tablero al soltar un post-it: la fecha (y con ella el aviso,
 * que reprograma el trigger de la 0007), si está hecho, su columna, su lugar y
 * sus adjuntos. Solo se manda lo que viene.
 */
export interface CambioTarea {
  fecha?: string | null;
  hecha?: boolean;
  columna?: string | null;
  orden?: number | null;
  adjuntos?: AdjuntoTarea[];
}

export async function cambiarTarea(t: Tarea, c: CambioTarea): Promise<Tarea | string> {
  if (demoActivo()) return EN_DEMO;
  const fila: Record<string, unknown> = {};
  if (c.fecha !== undefined) {
    fila.cuando = c.fecha ? deLima(c.fecha, t.hora || '09:00') : null;
    // Sin fecha no hay aviso; con fecha vuelve el que tenía (o ninguno, si nunca tuvo).
    fila.aviso_min = c.fecha ? t.avisoMin : null;
  }
  if (c.hecha !== undefined) fila.hecho_at = c.hecha ? new Date().toISOString() : null;
  if (!sinTablero) {
    if (c.columna !== undefined) fila.columna = c.columna;
    if (c.orden !== undefined) fila.orden = c.orden;
    if (c.adjuntos !== undefined) fila.adjuntos = c.adjuntos.slice(0, 10);
  } else if (c.adjuntos !== undefined || c.columna) {
    return FALTA_TABLERO;
  }
  if (!Object.keys(fila).length) return t;
  const r = await supabase().from('asistente_tareas').update(fila).eq('id', t.id).select().single();
  if (r.error) return faltaSql(r.error) ? SIN_SQL : faltaColumna(r.error) ? FALTA_TABLERO : r.error.message;
  olvidarCacheMia();
  return deFila(r.data as Fila);
}

/** El orden de una columna, de arriba abajo. Solo escribe los que cambian. */
export async function ordenarTareas(lista: Tarea[]): Promise<string | null> {
  if (demoActivo() || sinTablero) return null;
  const cambian = lista.map((t, i) => ({ t, orden: (i + 1) * 10 })).filter((x) => x.t.orden !== x.orden);
  const r = await Promise.all(cambian.map((x) => supabase().from('asistente_tareas').update({ orden: x.orden }).eq('id', x.t.id)));
  const e = r.find((x) => x.error)?.error;
  return e ? e.message : null;
}

export const FALTA_TABLERO =
  'Para ordenar a tu gusto, crear tus columnas y adjuntar fotos falta un paso en la base (modules/avisos/sql/0008). Mientras, se ordenan por fecha.';

/* ── Las columnas del tablero ──────────────────────────────────────────── */

export type TipoColumna = 'hoy' | 'manana' | 'adelante' | 'sin_fecha' | 'hecho' | 'propia';
export interface Columna {
  id: string;
  nombre: string;
  tipo: TipoColumna;
}

/** Las que vienen hechas: por día. Se renombran y se mueven; no se borran (sus post-its no tendrían dónde ir). */
export const COLUMNAS_BASE: readonly Columna[] = [
  { id: 'hoy', nombre: 'Hoy', tipo: 'hoy' },
  { id: 'manana', nombre: 'Mañana', tipo: 'manana' },
  { id: 'adelante', nombre: 'Más adelante', tipo: 'adelante' },
  { id: 'sin_fecha', nombre: 'Cuando puedas', tipo: 'sin_fecha' },
  { id: 'hecho', nombre: 'Hecho', tipo: 'hecho' },
];

/** Lo que llega de la base o del navegador, sano: las de siempre siempre están, una vez cada una. */
function columnasSanas(crudas: unknown): Columna[] {
  const vistas = new Set<string>();
  const out: Columna[] = [];
  for (const c of Array.isArray(crudas) ? crudas : []) {
    const x = c as Partial<Columna>;
    const base = COLUMNAS_BASE.find((b) => b.id === x.id);
    const tipo = base ? base.tipo : x.tipo === 'propia' ? 'propia' : null;
    if (!tipo || typeof x.id !== 'string' || vistas.has(x.id) || x.id.length > 40) continue;
    const nombre = String(x.nombre ?? '').trim().slice(0, 30) || base?.nombre;
    if (!nombre) continue;
    vistas.add(x.id);
    out.push({ id: x.id, nombre, tipo });
  }
  COLUMNAS_BASE.forEach((b, i) => {
    if (!vistas.has(b.id)) out.splice(Math.min(i, out.length), 0, { ...b });
  });
  return out.slice(0, 20);
}

const claveColumnas = (companyId: string) => `mia:tablero:${companyId}`;
function columnasDelNavegador(companyId: string): Columna[] {
  try {
    return columnasSanas(JSON.parse(localStorage.getItem(claveColumnas(companyId)) ?? '[]'));
  } catch {
    return columnasSanas([]);
  }
}

export async function leerColumnas(companyId: string): Promise<Columna[]> {
  if (demoActivo() || sinTablero) return columnasDelNavegador(companyId);
  const { data, error } = await supabase().from('asistente_tablero').select('columnas').eq('company_id', companyId).maybeSingle();
  if (error) return columnasDelNavegador(companyId);
  return data ? columnasSanas((data as { columnas: unknown }).columnas) : columnasDelNavegador(companyId);
}

/** Guarda en la base (si está la 0008) y, siempre, en el navegador. */
export async function guardarColumnas(companyId: string, usuario: string, columnas: Columna[]): Promise<string | null> {
  const sanas = columnasSanas(columnas);
  try {
    localStorage.setItem(claveColumnas(companyId), JSON.stringify(sanas));
  } catch {
    /* sin almacenamiento: queda en la base */
  }
  if (demoActivo() || sinTablero || !usuario) return null;
  const { error } = await supabase()
    .from('asistente_tablero')
    .upsert({ company_id: companyId, auth_user_id: usuario, columnas: sanas }, { onConflict: 'company_id,auth_user_id' });
  return error && !faltaSql(error) && !/asistente_tablero/.test(error.message) ? error.message : null;
}

export async function borrarTarea(id: string): Promise<string | null> {
  if (demoActivo()) return EN_DEMO;
  const { error } = await supabase().from('asistente_tareas').delete().eq('id', id);
  if (!error) olvidarCacheMia();
  return error ? (faltaSql(error) ? SIN_SQL : error.message) : null;
}

/**
 * El detalle de la plantilla: para qué, qué necesito, siguiente paso y, si es
 * una reunión, lo que conviene llevar sabido (sacado de su conversación y sus
 * notas). Las vacías no salen.
 */
export function detalleDe(p: { paraQue?: string; necesito?: string; siguiente?: string; prepara?: string; extra?: string }): string {
  return [
    p.paraQue && `Para qué: ${p.paraQue}`,
    p.necesito && `Necesito: ${p.necesito}`,
    p.siguiente && `Siguiente paso: ${p.siguiente}`,
    p.prepara && `Para la reunión:\n${p.prepara}`,
    p.extra,
  ]
    .filter(Boolean)
    .join('\n');
}
