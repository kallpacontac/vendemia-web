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
  };
};

/** Las vivas, por fecha (las sin fecha al final). Con `hechas`, también las de los últimos 7 días. */
export async function leerTareas(companyId: string, hechas = false): Promise<Tarea[] | string> {
  if (demoActivo()) return [];
  let q = supabase()
    .from('asistente_tareas')
    .select('id, titulo, detalle, color, cuando, aviso_min, lead_id, invitados, google_evento, hecho_at')
    .eq('company_id', companyId)
    .order('cuando', { ascending: true, nullsFirst: false })
    .limit(200);
  q = hechas ? q.or(`hecho_at.is.null,hecho_at.gte.${new Date(Date.now() - 7 * 864e5).toISOString()}`) : q.is('hecho_at', null);
  const { data, error } = await q;
  if (error) return faltaSql(error) ? SIN_SQL : error.message;
  return ((data ?? []) as Fila[]).map(deFila);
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
