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
 */
import { supabase } from '@/lib/supabase/client';
import { demoActivo } from './demo';

export type TipoCorreo = 'persona' | 'promocion' | 'aviso';

/** Lo más común en un negocio pequeño, y «Otro…» para escribir la suya (regla 3-dic). */
export const ETIQUETAS_COMUNES = ['Cotización', 'Pago', 'Reclamo', 'Urgente', 'Proveedor', 'Postulante'];

export const claveLead = (leadId: string) => `lead:${leadId}`;
export const claveCorreo = (email: string) => `correo:${email.trim().toLowerCase()}`;

const SIN_SQL = 'Falta preparar la base para las etiquetas (datos 0043). Avísanos y lo activamos.';
const EN_DEMO = 'Estás en modo demo: no se guarda nada.';

const faltaSql = (e: { code?: string; message?: string }, fn: string) =>
  e.code === 'PGRST202' || new RegExp(fn).test(e.message ?? '');

export interface DelContacto {
  etiquetas: string[];
  hechoAt: string | null;
  /** Las que ya usa el negocio, de más a menos. */
  usadas: string[];
}

export async function leerContacto(companyId: string, clave: string): Promise<DelContacto | null> {
  const { data, error } = await supabase().rpc('bandeja_contacto', { p_company: companyId, p_clave: clave });
  if (error || !data) return null;
  const d = data as { etiquetas?: string[]; hecho_at?: string | null; usadas?: string[] };
  return { etiquetas: d.etiquetas ?? [], hechoAt: d.hecho_at ?? null, usadas: d.usadas ?? [] };
}

/** Guarda etiquetas y/o «hecho». Devuelve el error en palabras, o null. */
export async function marcarContacto(
  companyId: string,
  clave: string,
  cambios: { etiquetas?: string[]; hecho?: boolean },
): Promise<string | null> {
  if (demoActivo()) return EN_DEMO;
  const { error } = await supabase().rpc('bandeja_marcar', { p_company: companyId, p_clave: clave, p: cambios });
  if (!error) return null;
  return faltaSql(error, 'bandeja_marcar') ? SIN_SQL : error.message;
}

/** «Es una persona» / «Es promoción» para un remitente, para siempre. null = que decida la clasificación. */
export async function ponerTipoCorreo(companyId: string, email: string, tipo: TipoCorreo | null): Promise<string | null> {
  if (demoActivo()) return EN_DEMO;
  const { error } = await supabase().rpc('correo_tipo_poner', { p_company: companyId, p_contacto: email, p_tipo: tipo });
  if (!error) return null;
  return faltaSql(error, 'correo_tipo_poner') ? SIN_SQL : error.message;
}

/** Para el CRM: clave → etiquetas. Sin la 0043 (o sin permiso), vacío. */
export async function etiquetasDeTodos(companyId: string): Promise<Map<string, string[]>> {
  const { data, error } = await supabase().rpc('bandeja_contactos_leer', { p_company: companyId });
  if (error || !data) return new Map();
  return new Map(((data ?? []) as { clave: string; etiquetas: string[] }[]).map((x) => [x.clave, x.etiquetas ?? []]));
}
