/**
 * ══════════════════════════════════════════════════════════════════════════
 * LA BANDEJA ORDENADA · etiquetas, «hecho» y tipo de correo, por CONTACTO (datos 0043)
 * ══════════════════════════════════════════════════════════════════════════
 *
 * 7-dic-2026, Alvaro: «cómo clasificamos de forma ordenada la atención… cómo las etiquetamos…
 * debe ser orientado a omnicanal».
 *
 * La clave de un contacto es la misma en todos los canales: 'lead:<id>' (el de WhatsApp; si su
 * correo está en la ficha, su correo usa esa) o 'correo:<dirección>' (solo escribió por correo).
 * Así una etiqueta puesta en el correo se ve en WhatsApp y en el CRM, y al revés.
 *
 * DATOS 0044 (7-dic, «dale con todas»: lo de HighLevel y Kommo que nos faltaba). En la misma clave:
 *   · Próximo paso, como en Kommo: qué toca y para cuándo («Enviar cotización · jueves»).
 *   · Responsable: quién del equipo lo atiende.
 *   · Notas internas: lo que el cliente no ve.
 *   · Vincular: «es el mismo que…» pasa su correo a la ficha del contacto de WhatsApp.
 */
import { supabase } from '@/lib/supabase/client';
import { demoActivo } from './demo';
import { diaMes, isoLocal } from './format';

export type TipoCorreo = 'persona' | 'promocion' | 'aviso';

/** Lo más común en un negocio pequeño, y «Otro…» para escribir la suya (regla 3-dic). */
export const ETIQUETAS_COMUNES = ['Cotización', 'Pago', 'Reclamo', 'Urgente', 'Proveedor', 'Postulante'];

export const claveLead = (leadId: string) => `lead:${leadId}`;
export const claveCorreo = (email: string) => `correo:${email.trim().toLowerCase()}`;

/** Lo que más se hace con un cliente, y «Otro…» para escribirlo (regla 3-dic). */
export const PASOS_COMUNES = ['Llamar', 'Enviar cotización', 'Reunión', 'Escribirle'];

const SIN_SQL = 'Falta preparar la base para las etiquetas (datos 0043). Avísanos y lo activamos.';
const SIN_SQL_44 = 'Falta preparar la base para esto (datos 0044). Avísanos y lo activamos.';
const EN_DEMO = 'Estás en modo demo: no se guarda nada.';

const faltaSql = (e: { code?: string; message?: string }, fn: string) =>
  e.code === 'PGRST202' || new RegExp(fn).test(e.message ?? '');

export interface Paso {
  texto: string;
  /** ISO. Se guarda al final del día elegido: vence cuando ese día ya pasó. */
  vence: string;
}

export interface DelContacto {
  etiquetas: string[];
  hechoAt: string | null;
  /** Las que ya usa el negocio, de más a menos. */
  usadas: string[];
  /** Desde la 0044; sin ella, null / 0. */
  paso: Paso | null;
  responsable: string | null;
  notas: number;
}

interface FilaContacto {
  etiquetas?: string[];
  hecho_at?: string | null;
  usadas?: string[];
  paso?: string | null;
  paso_vence?: string | null;
  responsable?: string | null;
  notas?: number | string;
}
const pasoDe = (d: FilaContacto): Paso | null => (d.paso && d.paso_vence ? { texto: d.paso, vence: d.paso_vence } : null);

export async function leerContacto(companyId: string, clave: string): Promise<DelContacto | null> {
  const { data, error } = await supabase().rpc('bandeja_contacto', { p_company: companyId, p_clave: clave });
  if (error || !data) return null;
  const d = data as FilaContacto;
  return {
    etiquetas: d.etiquetas ?? [],
    hechoAt: d.hecho_at ?? null,
    usadas: d.usadas ?? [],
    paso: pasoDe(d),
    responsable: d.responsable ?? null,
    notas: Number(d.notas ?? 0),
  };
}

export interface Cambios {
  etiquetas?: string[];
  hecho?: boolean;
  /** null = quitarlo («Hecho» del paso, o «Quitar»). */
  paso?: Paso | null;
  /** auth_user_id de alguien del equipo; null = nadie. */
  responsable?: string | null;
  /** «Agregar»: un contacto nuevo de correo queda como cliente. */
  revisado?: true;
}

/** Guarda lo que venga. Devuelve el error en palabras, o null. */
export async function marcarContacto(companyId: string, clave: string, cambios: Cambios): Promise<string | null> {
  if (demoActivo()) return EN_DEMO;
  const { data, error } = await supabase().rpc('bandeja_marcar', { p_company: companyId, p_clave: clave, p: cambios });
  if (error) return faltaSql(error, 'bandeja_marcar') ? SIN_SQL : error.message;
  // Con la 0043 sola, paso / responsable / revisado no se guardan, pero tampoco falla: se avisa.
  const nuevo = 'paso' in cambios || 'responsable' in cambios || 'revisado' in cambios;
  if (nuevo && !(data && typeof data === 'object' && 'paso' in (data as object))) return SIN_SQL_44;
  return null;
}

/** El paso, para ver: «hoy», «mañana», «jue 10 dic», «ayer»; y si venció. */
export function cuandoPaso(vence: string, ahora = new Date()): { texto: string; tono: 'vencido' | 'hoy' | 'futuro' } {
  const d = new Date(vence);
  const dia = isoLocal(d);
  const hoy = isoLocal(ahora);
  const man = new Date(ahora);
  man.setDate(man.getDate() + 1);
  const ayer = new Date(ahora);
  ayer.setDate(ayer.getDate() - 1);
  const nombre = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'][d.getDay()];
  if (dia === hoy) return { texto: 'hoy', tono: 'hoy' };
  if (dia < hoy) return { texto: dia === isoLocal(ayer) ? 'desde ayer' : `desde el ${nombre} ${diaMes(d)}`, tono: 'vencido' };
  return { texto: dia === isoLocal(man) ? 'mañana' : `${nombre} ${diaMes(d)}`, tono: 'futuro' };
}

/** El final de un día local («2026-12-10») en ISO: el paso vence cuando ese día termina. */
export function finDelDia(dia: string): string {
  return new Date(`${dia}T23:59:00`).toISOString();
}

/** ¿Está marcado «Hecho» y no ha llegado nada después? */
export const sigueHecho = (hechoAt: string | null | undefined, ultimoAt: Date | null) =>
  !!hechoAt && (!ultimoAt || new Date(hechoAt).getTime() >= ultimoAt.getTime());

/* ── El equipo, para «Responsable» ─────────────────────────────────────── */

export interface DelEquipo {
  id: string;
  nombre: string;
  yo: boolean;
}
const equipoCache = new Map<string, Promise<DelEquipo[]>>();
/** Una vez por negocio y visita: el equipo no cambia mientras se atiende. Sin la 0044, []. */
export function equipoBandeja(companyId: string): Promise<DelEquipo[]> {
  let p = equipoCache.get(companyId);
  if (!p) {
    p = Promise.resolve(supabase().rpc('bandeja_equipo', { p_company: companyId }))
      .then(({ data, error }) => (error ? [] : ((data ?? []) as DelEquipo[])))
      .catch(() => []);
    equipoCache.set(companyId, p);
  }
  return p;
}

/* ── Notas internas ───────────────────────────────────────────────────── */

export interface Nota {
  id: number;
  texto: string;
  creado_at: string;
  autor: string;
  mia: boolean;
}

export async function leerNotas(companyId: string, clave: string): Promise<Nota[]> {
  const { data, error } = await supabase().rpc('bandeja_notas_leer', { p_company: companyId, p_clave: clave });
  return error ? [] : ((data ?? []) as Nota[]);
}

export async function ponerNota(companyId: string, clave: string, texto: string): Promise<Nota | string> {
  if (demoActivo()) return EN_DEMO;
  const { data, error } = await supabase().rpc('bandeja_nota_poner', { p_company: companyId, p_clave: clave, p_texto: texto });
  if (error) return faltaSql(error, 'bandeja_nota_poner') ? SIN_SQL_44 : error.message;
  return data as Nota;
}

export async function borrarNota(companyId: string, id: number): Promise<string | null> {
  if (demoActivo()) return EN_DEMO;
  const { error } = await supabase().rpc('bandeja_nota_borrar', { p_company: companyId, p_id: id });
  return error ? (faltaSql(error, 'bandeja_nota_borrar') ? SIN_SQL_44 : error.message) : null;
}

/* ── Nuevos por revisar: «Es el mismo que…» ───────────────────────────── */

/** Pasa el correo a la ficha del contacto de WhatsApp: desde ahí son la misma tarjeta. */
export async function vincularCorreo(companyId: string, correo: string, leadId: string): Promise<string | null> {
  if (demoActivo()) return EN_DEMO;
  const { error } = await supabase().rpc('correo_vincular', { p_company: companyId, p_contacto: correo, p_lead: leadId });
  return error ? (faltaSql(error, 'correo_vincular') ? SIN_SQL_44 : error.message) : null;
}

/** «Es una persona» / «Es promoción» para un remitente, para siempre. null = que decida la clasificación. */
export async function ponerTipoCorreo(companyId: string, email: string, tipo: TipoCorreo | null): Promise<string | null> {
  if (demoActivo()) return EN_DEMO;
  const { error } = await supabase().rpc('correo_tipo_poner', { p_company: companyId, p_contacto: email, p_tipo: tipo });
  if (!error) return null;
  return faltaSql(error, 'correo_tipo_poner') ? SIN_SQL : error.message;
}

export interface EnCrm {
  etiquetas: string[];
  /** «Hecho»: vale mientras no llegue nada después. */
  hechoAt: string | null;
  paso: Paso | null;
  responsable: string | null;
  notas: number;
}

/** Para el CRM: clave → lo puesto a mano. Sin la 0043 (o sin permiso), vacío. */
export async function contactosDeTodos(companyId: string): Promise<Map<string, EnCrm>> {
  const { data, error } = await supabase().rpc('bandeja_contactos_leer', { p_company: companyId });
  if (error || !data) return new Map();
  return new Map(
    ((data ?? []) as (FilaContacto & { clave: string })[]).map((x) => [
      x.clave,
      { etiquetas: x.etiquetas ?? [], hechoAt: x.hecho_at ?? null, paso: pasoDe(x), responsable: x.responsable ?? null, notas: Number(x.notas ?? 0) },
    ]),
  );
}
