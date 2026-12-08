/**
 * Recordatorios de mantenimiento por tratamiento (datos 0046, 8-dic-2026).
 *
 * Un plazo general en Ajustes y, si un servicio lo necesita, uno propio en el catálogo.
 * Con un toque: el CRM lista los de hoy y una persona los manda. Automático: el cron de
 * las 9:00 los encola a nombre de quien lo activó, con tope diario.
 */
import { supabase } from '@/lib/supabase/client';

export type ModoRecordatorio = 'apagado' | 'toque' | 'automatico';

export const MODOS_RECORDATORIO: ModoRecordatorio[] = ['apagado', 'toque', 'automatico'];

export const TEXTO_MODO_RECORDATORIO: Record<ModoRecordatorio, { titulo: string; detalle: string }> = {
  apagado: { titulo: 'Apagado', detalle: 'No se recuerda a nadie.' },
  toque: { titulo: 'Con un toque', detalle: 'En el CRM ves a quién le toca hoy y lo mandas tú, revisando el mensaje.' },
  automatico: { titulo: 'Automático', detalle: 'Salen solos cada día a la hora que elijas, sin que tengas que hacer nada.' },
};

/** Plazos comunes del ajuste general (regla «opciones comunes + Otro»). */
export const DIAS_GENERALES = [30, 45, 60, 90];
/** Plazos comunes de un servicio. */
export const DIAS_SERVICIO = [15, 30, 42, 60];
/** Topes diarios comunes del modo automático. */
export const TOPES = [20, 30, 50];
/** Horas comunes del envío automático (datos 0047). «Otra…» deja elegir cualquiera, de 0 a 23. */
export const HORAS = [9, 11, 15];
export const HORAS_POSIBLES = Array.from({ length: 24 }, (_, i) => i);

/** 9 → «9 a. m.», 15 → «3 p. m.» (como se dice en Perú). */
export function textoHora(h: number): string {
  if (h === 0) return '12 a. m.';
  if (h === 12) return '12 m.';
  return h < 12 ? `${h} a. m.` : `${h - 12} p. m.`;
}

/** Fuera de 8 a. m.–7 p. m.: se puede, pero se avisa con una nota suave (no se impide). */
export function esHoraDeNoche(h: number): boolean {
  return h < 8 || h >= 19;
}

export const MARCAS_MENSAJE = ['{nombre}', '{servicio}', '{negocio}'];

export function textoDias(dias: number): string {
  if (dias % 7 === 0 && dias <= 84) {
    const s = dias / 7;
    return `${s} semana${s === 1 ? '' : 's'}`;
  }
  return `${dias} días`;
}

export interface AjustesRecordatorio {
  modo: ModoRecordatorio;
  dias: number;
  /** '' = el de serie. */
  mensaje: string;
  mensaje_serie: string;
  tope_diario: number;
  /** Hora del envío automático (0 a 23). undefined = falta la 0047 (sale a las 9). */
  hora?: number;
  puede: boolean;
  /** Cuántos tocan hoy (solo dueño o administrador, y con el modo encendido). */
  pendientes: number;
  /** undefined = falta la 0047. */
  enviados_hoy?: number;
  enviados_7d: number;
}

export interface PlazoServicio {
  /** null = usa el general. */
  dias: number | null;
  apagado: boolean;
  general_dias: number;
  modo: ModoRecordatorio;
  puede: boolean;
}

export interface RecordatorioDeHoy {
  lead_id: string;
  nombre: string;
  telefono: string;
  catalog_id: string;
  servicio: string;
  appointment_id: string;
  /** 'YYYY-MM-DD' */
  visita: string;
  vence: string;
  texto: string;
}

/** null = falta la SQL 0046 (o no hay acceso). */
export async function leerAjustesRecordatorio(companyId: string): Promise<AjustesRecordatorio | null> {
  const { data, error } = await supabase().rpc('recordatorios_ajustes_leer', { p_company: companyId });
  if (error || !data) return null;
  return data as AjustesRecordatorio;
}

export async function guardarAjustesRecordatorio(
  companyId: string,
  a: { modo: ModoRecordatorio; dias: number; mensaje: string; tope_diario: number; hora?: number },
): Promise<AjustesRecordatorio> {
  const { data, error } = await supabase().rpc('recordatorios_ajustes_guardar', {
    p_company: companyId,
    p_modo: a.modo,
    p_dias: a.dias,
    p_mensaje: a.mensaje,
    p_tope: a.tope_diario,
    // Sin la 0047 la función no tiene p_hora: solo se manda si la base ya la conoce.
    ...(a.hora != null ? { p_hora: a.hora } : {}),
  });
  if (error) throw new Error(error.message);
  return data as AjustesRecordatorio;
}

export async function leerPlazoServicio(companyId: string, catalogId: string): Promise<PlazoServicio | null> {
  const { data, error } = await supabase().rpc('recordatorio_servicio_leer', { p_company: companyId, p_catalog: catalogId });
  if (error || !data) return null;
  return data as PlazoServicio;
}

export async function guardarPlazoServicio(
  companyId: string,
  catalogId: string,
  dias: number | null,
  apagado: boolean,
): Promise<PlazoServicio> {
  const { data, error } = await supabase().rpc('recordatorio_servicio_guardar', {
    p_company: companyId,
    p_catalog: catalogId,
    p_dias: dias,
    p_apagado: apagado,
  });
  if (error) throw new Error(error.message);
  return data as PlazoServicio;
}

export async function recordatoriosDeHoy(companyId: string): Promise<RecordatorioDeHoy[]> {
  const { data, error } = await supabase().rpc('recordatorios_de_hoy', { p_company: companyId });
  if (error) throw new Error(error.message);
  return Array.isArray(data) ? (data as RecordatorioDeHoy[]) : [];
}

export async function marcarRecordatorio(
  companyId: string,
  r: Pick<RecordatorioDeHoy, 'appointment_id' | 'catalog_id'>,
  estado: 'enviado' | 'omitido',
  texto = '',
): Promise<void> {
  const { error } = await supabase().rpc('recordatorio_marcar', {
    p_company: companyId,
    p_appointment: r.appointment_id,
    p_catalog: r.catalog_id,
    p_estado: estado,
    p_texto: texto,
  });
  if (error) throw new Error(error.message);
}

/** «hace 6 semanas», para la lista de hoy. */
export function haceCuanto(dia: string, hoy = new Date()): string {
  const [y, m, d] = dia.split('-').map(Number);
  const dias = Math.round((Date.UTC(hoy.getFullYear(), hoy.getMonth(), hoy.getDate()) - Date.UTC(y, m - 1, d)) / 86_400_000);
  if (dias < 14) return `hace ${dias} día${dias === 1 ? '' : 's'}`;
  if (dias < 63) return `hace ${Math.round(dias / 7)} semanas`;
  return `hace ${Math.round(dias / 30)} meses`;
}
