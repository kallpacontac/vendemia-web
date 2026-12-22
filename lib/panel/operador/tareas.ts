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
import { finDelDia, marcarContacto } from '@/lib/panel/bandeja';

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
  /** tarea · reunion · llamada · evento. (0009; sin ella, todo es «tarea») */
  tipo: TipoTarea;
  /** Cuánto dura, si tiene hora. (0009) */
  duracionMin: number | null;
  lugar: string | null;
  /** El Meet que creó Google Calendar. (0009) */
  enlace: string | null;
  /** Salió de la rutina («todos los lunes…»). (0009) */
  deRutina: boolean;
  /**
   * No es un post-it: es el PRÓXIMO PASO de un contacto en el CRM (datos 0044),
   * visto en «Mi día». Se guarda allá: moverlo de día cambia su vencimiento y
   * «Hecho» lo quita. Ver lib/panel/dia/crm.ts.
   */
  crm?: DelCrm | null;
}

export interface DelCrm {
  companyId: string;
  /** 'lead:<id>' o 'correo:<dirección>'. */
  clave: string;
  leadId: string | null;
  nombre: string;
  /** El paso tal cual está en el CRM («Enviar cotización»). */
  paso: string;
  /** ISO: cuándo vence en el CRM. */
  vence: string;
  /** «Lo que quedó» en su conversación (datos 0053), si hay. */
  quedo: string | null;
}

export const TIPOS = ['tarea', 'reunion', 'llamada', 'evento'] as const;
export type TipoTarea = (typeof TIPOS)[number];
export const NOMBRE_TIPO: Record<TipoTarea, string> = { tarea: 'Tarea', reunion: 'Reunión', llamada: 'Llamada', evento: 'Evento' };
/** Lo que dura si no se dice: una reunión una hora, una llamada un cuarto de hora. */
export const DURACION_TIPO: Record<TipoTarea, number | null> = { tarea: null, reunion: 60, llamada: 15, evento: 60 };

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
  tipo?: string | null;
  duracion_min?: number | null;
  lugar?: string | null;
  enlace?: string | null;
  rutina_clave?: string | null;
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
    tipo: (TIPOS as readonly string[]).includes(f.tipo ?? '') ? (f.tipo as TipoTarea) : 'tarea',
    duracionMin: typeof f.duracion_min === 'number' ? f.duracion_min : null,
    lugar: f.lugar || null,
    enlace: f.enlace && /^https:\/\//.test(f.enlace) ? f.enlace : null,
    deRutina: !!f.rutina_clave,
  };
};

const BASE = 'id, titulo, detalle, color, cuando, aviso_min, lead_id, invitados, google_evento, hecho_at';
/** Sin la 0008 la tabla no tiene orden, columna ni adjuntos: el tablero va solo por fecha. */
let sinTablero = false;
export const tableroListo = () => !sinTablero;
const faltaColumna = (e: { code?: string; message?: string }) => e.code === '42703' || e.code === 'PGRST204' || /orden|columna|adjuntos/.test(e.message ?? '');
const TABLERO = 'orden, columna, adjuntos';
/** Sin la 0009: no hay tipo, duración, lugar, Meet ni rutina; todo va como tarea. */
let sinEventos = false;
export const eventosListos = () => !sinEventos && !sinTablero;
const EVENTOS = 'tipo, duracion_min, lugar, enlace, rutina_clave';
const faltaEvento = (e: { code?: string; message?: string }) =>
  e.code === '42703' || e.code === 'PGRST204' || /tipo|duracion_min|lugar|enlace|rutina/.test(e.message ?? '');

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
  const campos = () => (sinTablero ? BASE : sinEventos ? `${BASE}, ${TABLERO}` : `${BASE}, ${TABLERO}, ${EVENTOS}`);
  let { data, error } = await pedir(campos());
  if (error && !sinTablero && !sinEventos && faltaEvento(error)) {
    sinEventos = true;
    ({ data, error } = await pedir(campos()));
  }
  if (error && !sinTablero && faltaColumna(error)) {
    sinTablero = true;
    ({ data, error } = await pedir(campos()));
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
  /** Solo con la 0009; si no viene, no se toca. */
  tipo?: TipoTarea;
  duracionMin?: number | null;
  lugar?: string | null;
  enlace?: string | null;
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
  const evento = {
    ...(t.tipo !== undefined ? { tipo: t.tipo } : {}),
    ...(t.duracionMin !== undefined ? { duracion_min: t.fecha && t.hora ? t.duracionMin : null } : {}),
    ...(t.lugar !== undefined ? { lugar: t.lugar?.trim().slice(0, 200) || null } : {}),
    ...(t.enlace !== undefined ? { enlace: t.enlace } : {}),
  };
  if (!fila.titulo) return 'Ponle un título.';
  const sb = supabase();
  const escribir = (f: Record<string, unknown>) =>
    t.id ? sb.from('asistente_tareas').update(f).eq('id', t.id).select().single() : sb.from('asistente_tareas').insert(f).select().single();
  const conEvento = !sinEventos && !sinTablero && Object.keys(evento).length > 0;
  let r = await escribir(conEvento ? { ...fila, ...evento } : fila);
  if (r.error && conEvento && faltaEvento(r.error)) {
    // Sin la 0009: se guarda igual, como tarea, y el lugar no se pierde.
    sinEventos = true;
    const lugar = evento.lugar ? `\nLugar: ${evento.lugar}` : '';
    r = await escribir({ ...fila, detalle: `${fila.detalle}${lugar}`.trim().slice(0, 1500) });
  }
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
  /** Lo que devuelve Google Calendar al crear el evento. */
  googleEvento?: string | null;
  enlace?: string | null;
}

export async function cambiarTarea(t: Tarea, c: CambioTarea): Promise<Tarea | string> {
  if (demoActivo()) return EN_DEMO;
  if (t.crm) return cambiarPasoDelCrm(t, t.crm, c);
  const fila: Record<string, unknown> = {};
  if (c.fecha !== undefined) {
    fila.cuando = c.fecha ? deLima(c.fecha, t.hora || '09:00') : null;
    // Sin fecha no hay aviso; con fecha vuelve el que tenía (o ninguno, si nunca tuvo).
    fila.aviso_min = c.fecha ? t.avisoMin : null;
  }
  if (c.hecha !== undefined) fila.hecho_at = c.hecha ? new Date().toISOString() : null;
  if (c.googleEvento !== undefined) fila.google_evento = c.googleEvento;
  if (c.enlace !== undefined && eventosListos()) fila.enlace = c.enlace;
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

/**
 * Un próximo paso del CRM movido en el tablero: se cambia en el CRM, que es
 * donde vive. Solo tiene día (sin hora, sin columna propia, sin adjuntos).
 */
async function cambiarPasoDelCrm(t: Tarea, crm: DelCrm, c: CambioTarea): Promise<Tarea | string> {
  if (c.columna || c.adjuntos !== undefined) return 'Es un próximo paso del CRM: va por día. Para anotarle más, ábrelo en su conversación.';
  if (c.fecha === null) return 'Un próximo paso del CRM necesita un día. Si ya no va, márcalo hecho.';
  const hoy = new Date(Date.now() - 5 * 3600_000).toISOString().slice(0, 10);
  if (c.hecha === true) {
    const e = await marcarContacto(crm.companyId, crm.clave, { paso: null });
    return e ?? { ...t, hecha: true, hechaEl: hoy, orden: c.orden ?? t.orden };
  }
  const fecha = c.fecha ?? t.fecha ?? hoy;
  if (c.hecha === false || c.fecha !== undefined) {
    const vence = c.fecha !== undefined ? finDelDia(fecha) : crm.vence;
    const e = await marcarContacto(crm.companyId, crm.clave, { paso: { texto: crm.paso, vence } });
    if (e) return e;
    return { ...t, fecha, hecha: false, hechaEl: null, orden: c.orden ?? t.orden, crm: { ...crm, vence } };
  }
  return { ...t, orden: c.orden ?? t.orden };
}

/** El orden de una columna, de arriba abajo. Solo escribe los que cambian. */
export async function ordenarTareas(lista: Tarea[]): Promise<string | null> {
  if (demoActivo() || sinTablero) return null;
  // Los pasos del CRM no tienen fila aquí: su lugar vive solo en la pantalla.
  const cambian = lista
    .filter((t) => !t.crm)
    .map((t, i) => ({ t, orden: (i + 1) * 10 }))
    .filter((x) => x.t.orden !== x.orden);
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

/* ── La rutina: lo que se repite (0009) ───────────────────────────────── */

/** 1 = lunes … 7 = domingo (ISO, como extract(isodow) en la base). */
export type DiaSemana = 1 | 2 | 3 | 4 | 5 | 6 | 7;
export interface ItemRutina {
  id: string;
  titulo: string;
  detalle: string;
  dias: DiaSemana[];
  hora: string | null;
  duracionMin: number | null;
  tipo: TipoTarea;
  color: Color;
  avisoMin: number | null;
}

export const FALTA_RUTINA = 'Para guardar tu rutina falta un paso en la base (modules/avisos/sql/0009). Avísanos y lo activamos.';

const itemSano = (x: unknown): ItemRutina | null => {
  const i = (x ?? {}) as Record<string, unknown>;
  const id = String(i.id ?? '');
  const titulo = String(i.titulo ?? '').replace(/\s+/g, ' ').trim().slice(0, 120);
  const dias = [...new Set((Array.isArray(i.dias) ? i.dias : []).map(Number).filter((d) => Number.isInteger(d) && d >= 1 && d <= 7))].sort() as DiaSemana[];
  if (!/^[a-z0-9-]{1,40}$/.test(id) || !titulo || !dias.length) return null;
  const hora = /^([01]\d|2[0-3]):[0-5]\d$/.test(String(i.hora ?? '')) ? String(i.hora) : null;
  const dur = Number(i.duracionMin ?? i.duracion_min);
  const aviso = Number(i.avisoMin ?? i.aviso_min);
  return {
    id,
    titulo,
    detalle: String(i.detalle ?? '').trim().slice(0, 600),
    dias,
    hora,
    duracionMin: hora && Number.isInteger(dur) && dur >= 5 && dur <= 1440 ? dur : null,
    tipo: (TIPOS as readonly string[]).includes(String(i.tipo)) ? (i.tipo as TipoTarea) : 'tarea',
    color: (COLORES as readonly string[]).includes(String(i.color)) ? (i.color as Color) : 'amarillo',
    avisoMin: hora && Number.isInteger(aviso) && aviso >= 0 && aviso <= 1440 ? aviso : hora ? 10 : null,
  };
};

export async function leerRutina(companyId: string): Promise<ItemRutina[] | string> {
  if (demoActivo()) return [];
  if (sinTablero || sinEventos) return FALTA_RUTINA;
  const { data, error } = await supabase().from('asistente_tablero').select('rutina').eq('company_id', companyId).maybeSingle();
  if (error) {
    if (faltaEvento(error) || faltaSql(error) || /asistente_tablero/.test(error.message)) return FALTA_RUTINA;
    return error.message;
  }
  const crudo = (data as { rutina?: unknown } | null)?.rutina;
  return (Array.isArray(crudo) ? crudo : []).map(itemSano).filter((x): x is ItemRutina => !!x);
}

/**
 * Guarda la rutina entera y rehace lo que sale de ella desde hoy: los post-its de
 * la rutina que aún no hiciste se borran y la base crea los de hoy y mañana con
 * lo nuevo (asistente_rutina_preparar). Los de más adelante, cada noche.
 */
export async function guardarRutina(companyId: string, usuario: string, items: ItemRutina[]): Promise<string | null> {
  if (demoActivo()) return EN_DEMO;
  const sanos = items.map(itemSano).filter((x): x is ItemRutina => !!x).slice(0, 30);
  const sb = supabase();
  const { error } = await sb.from('asistente_tablero').upsert(
    {
      company_id: companyId,
      auth_user_id: usuario,
      rutina: sanos.map((i) => ({ id: i.id, titulo: i.titulo, detalle: i.detalle, dias: i.dias, hora: i.hora, duracion_min: i.duracionMin, tipo: i.tipo, color: i.color, aviso_min: i.avisoMin })),
    },
    { onConflict: 'company_id,auth_user_id' },
  );
  if (error) return faltaEvento(error) || faltaSql(error) || /asistente_tablero/.test(error.message) ? FALTA_RUTINA : error.message;
  const desdeHoy = deLima(new Date(Date.now() - 5 * 3600_000).toISOString().slice(0, 10), '00:00');
  const b = await sb.from('asistente_tareas').delete().eq('company_id', companyId).not('rutina_clave', 'is', null).is('hecho_at', null).gte('cuando', desdeHoy);
  if (b.error) return b.error.message;
  const p = await sb.rpc('asistente_rutina_preparar', { p_company: companyId });
  olvidarCacheMia(companyId);
  return p.error ? (/asistente_rutina_preparar|schema cache|could not find/i.test(p.error.message) ? FALTA_RUTINA : p.error.message) : null;
}

/** Un id corto y legible para la base ('^[a-z0-9-]{1,40}$'). */
export const idRutina = (titulo: string): string =>
  `${titulo
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 28) || 'rutina'}-${Math.random().toString(36).slice(2, 8)}`;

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
