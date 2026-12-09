/**
 * Recordatorios de mantenimiento por tratamiento (datos 0046, 8-dic-2026).
 *
 * Un plazo general en Ajustes y, si un servicio lo necesita, uno propio en el catálogo.
 * Con un toque: el CRM lista los de hoy y una persona los manda. Automático: el cron los encola
 * a la hora del negocio.
 *
 * Canales (datos 0049): a cada cliente le llega por UNO, el primero que tenga de estos y esté
 * prendido: su tarjeta de Fideliza (aviso al celular o Google Wallet), su correo y, al final,
 * WhatsApp. Los dos primeros no cuestan; el tope diario solo cuenta los de WhatsApp.
 *
 * Sucesivos (datos 0050): si no reserva, le llega otro cada tantos días, hasta 1, 2, 3 o «hasta
 * que reserve» (techo de 6). Se corta solo al reservar, o con «Omitir» en el CRM.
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
/** Cuántos en total por visita (datos 0050). 0 = hasta que reserve. */
export const REPETIR = [1, 2, 3, 0];
/** Días entre uno y el siguiente. */
export const CADA_DIAS = [3, 7, 14];

export function textoRepetir(n: number, max = 6): string {
  if (n === 0) return `Hasta que reserve (máx. ${max})`;
  return n === 1 ? 'Solo uno' : `Hasta ${n}`;
}

/** 1 → «1.º», 2 → «2.º». */
export const ordinal = (n: number) => `${n}.º`;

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

/** 600 → «10 a. m.», 570 → «9:30 a. m.», 1560 → «2 a. m.» (minutos desde la medianoche; pasa de 1440 si cierra al día siguiente). */
export function textoMinutos(min: number): string {
  const h = Math.floor(min / 60) % 24;
  const m = min % 60;
  if (!m) return textoHora(h);
  const h12 = h === 0 ? 12 : h > 12 ? h - 12 : h;
  return `${h12}:${String(m).padStart(2, '0')} ${h < 12 ? 'a. m.' : 'p. m.'}`;
}

/**
 * ¿La hora fija cae fuera de lo que atiende el negocio? Se puede, pero se avisa con una nota
 * suave (no se impide). Sin horario cargado, se toma de noche lo de antes de las 8 o desde las 19.
 */
export function horaFueraDeAtencion(h: number, abre: number | null | undefined, cierra: number | null | undefined): boolean {
  if (abre == null || cierra == null) return h < 8 || h >= 19;
  const min = h * 60;
  return !((min >= abre && min < cierra) || min + 1440 < cierra);
}

export type CanalRecordatorio = 'tarjeta' | 'correo' | 'whatsapp';

/** En orden: el primero que el cliente tenga es por donde le llega. */
export const CANALES_RECORDATORIO: CanalRecordatorio[] = ['tarjeta', 'correo', 'whatsapp'];

export const TEXTO_CANAL: Record<CanalRecordatorio, { titulo: string; detalle: string; corto: string }> = {
  tarjeta: { titulo: 'Su tarjeta de puntos', detalle: 'Aviso al celular o en Google Wallet, si tiene la tarjeta del club.', corto: 'tarjeta' },
  correo: { titulo: 'Correo', detalle: 'Si dejó su correo al reservar o en la tarjeta.', corto: 'correo' },
  whatsapp: { titulo: 'WhatsApp', detalle: 'Para quien no tiene ninguno de los dos.', corto: 'WhatsApp' },
};

export type CanalesRecordatorio = Record<CanalRecordatorio, boolean>;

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
  /**
   * Hora del envío automático (0 a 23). null = al abrir, según el horario de atención (datos 0048).
   * undefined = falta la 0047 (sale a las 9).
   */
  hora?: number | null;
  /** Lo más temprano que abre y lo más tarde que cierra en la semana, en minutos. null = sin horario; undefined = falta la 0048. */
  abre?: number | null;
  cierra?: number | null;
  puede: boolean;
  /** Cuántos tocan hoy (solo dueño o administrador, y con el modo encendido). */
  pendientes: number;
  /** undefined = falta la 0047. */
  enviados_hoy?: number;
  enviados_7d: number;
  /** undefined = falta la 0049 (todo sale por WhatsApp). */
  canales?: CanalesRecordatorio;
  /** ¿Tiene página de reservas publicada? El aviso y el correo llevan el botón «Reservar». */
  con_reserva?: boolean;
  por_canal_7d?: Partial<Record<CanalRecordatorio, number>>;
  /** Cuántos en total por visita: 1, 2, 3 o 0 = hasta que reserve. undefined = falta la 0050. */
  repetir?: number;
  cada_dias?: number;
  /** El texto del 2.º en adelante; '' = el de serie. */
  mensaje_otra?: string;
  mensaje_otra_serie?: string;
  max_sin_tope?: number;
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
  /** Por dónde le llegaría. null = por ninguno de los prendidos; undefined = falta la 0049. */
  canal?: CanalRecordatorio | null;
  /** 1 = el primero; 2, 3… = sigue sin reservar (datos 0050). */
  intento?: number;
}

/** null = falta la SQL 0046 (o no hay acceso). */
export async function leerAjustesRecordatorio(companyId: string): Promise<AjustesRecordatorio | null> {
  const { data, error } = await supabase().rpc('recordatorios_ajustes_leer', { p_company: companyId });
  if (error || !data) return null;
  return data as AjustesRecordatorio;
}

export async function guardarAjustesRecordatorio(
  companyId: string,
  a: { modo: ModoRecordatorio; dias: number; mensaje: string; tope_diario: number; hora?: number | null },
): Promise<AjustesRecordatorio> {
  const { data, error } = await supabase().rpc('recordatorios_ajustes_guardar', {
    p_company: companyId,
    p_modo: a.modo,
    p_dias: a.dias,
    p_mensaje: a.mensaje,
    p_tope: a.tope_diario,
    // Sin la 0047 la función no tiene p_hora: solo se manda si la base ya la conoce (null = al abrir, 0048).
    ...(a.hora !== undefined ? { p_hora: a.hora } : {}),
  });
  if (error) throw new Error(error.message);
  return data as AjustesRecordatorio;
}

export async function guardarCanalesRecordatorio(companyId: string, c: CanalesRecordatorio): Promise<AjustesRecordatorio> {
  const { data, error } = await supabase().rpc('recordatorios_canales_guardar', {
    p_company: companyId,
    p_tarjeta: c.tarjeta,
    p_correo: c.correo,
    p_whatsapp: c.whatsapp,
  });
  if (error) throw new Error(error.message);
  return data as AjustesRecordatorio;
}

export async function guardarSucesivosRecordatorio(
  companyId: string,
  s: { repetir: number; cada_dias: number; mensaje_otra: string },
): Promise<AjustesRecordatorio> {
  const { data, error } = await supabase().rpc('recordatorios_sucesivos_guardar', {
    p_company: companyId,
    p_repetir: s.repetir,
    p_cada_dias: s.cada_dias,
    p_mensaje: s.mensaje_otra,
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

/**
 * Manda uno de hoy por la tarjeta o el correo (lo encola el servidor y queda marcado).
 * Devuelve 'whatsapp' si a ese cliente solo le llega por ahí: entonces lo manda el panel y marca.
 */
export async function enviarRecordatorio(
  companyId: string,
  r: Pick<RecordatorioDeHoy, 'appointment_id' | 'catalog_id'>,
  texto: string,
): Promise<CanalRecordatorio> {
  const { data, error } = await supabase().rpc('recordatorio_enviar', {
    p_company: companyId,
    p_appointment: r.appointment_id,
    p_catalog: r.catalog_id,
    p_texto: texto,
  });
  if (error) throw new Error(error.message);
  return data as CanalRecordatorio;
}

/** «hace 6 semanas», para la lista de hoy. */
export function haceCuanto(dia: string, hoy = new Date()): string {
  const [y, m, d] = dia.split('-').map(Number);
  const dias = Math.round((Date.UTC(hoy.getFullYear(), hoy.getMonth(), hoy.getDate()) - Date.UTC(y, m - 1, d)) / 86_400_000);
  if (dias < 14) return `hace ${dias} día${dias === 1 ? '' : 's'}`;
  if (dias < 63) return `hace ${Math.round(dias / 7)} semanas`;
  return `hace ${Math.round(dias / 30)} meses`;
}
