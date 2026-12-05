/**
 * Formato y etiquetas del panel.
 *
 * Los colores y las etiquetas de intención/estado vienen tal cual del panel
 * anterior (public/assets/data.js): el diseño ya estaba decidido, esto solo lo
 * mueve a un sitio donde TypeScript lo puede comprobar.
 */
import type { LeadIntent, LeadStatus, AppointmentStatus } from '@/lib/supabase/types';
import { ESTADO, ESTADOS } from './retargeting';

export const INTENT: Record<LeadIntent, { label: string; cls: string; color: string; short: string }> = {
  purchase_ready: { label: 'Listo p/ comprar', cls: 'b-hot', color: '#FF4757', short: 'Caliente' },
  quote: { label: 'Cotizando', cls: 'b-warm', color: '#FFA502', short: 'Tibio' },
  inquiry: { label: 'Consulta', cls: 'b-info', color: '#3B82F6', short: 'Consulta' },
  support: { label: 'Soporte', cls: 'b-mute', color: '#8B93A7', short: 'Soporte' },
  other: { label: 'Otro', cls: 'b-mute', color: '#A0AEC0', short: 'Otro' },
};

/**
 * El embudo del lead. Los rótulos son LOS MISMOS que los de la pantalla de
 * Retargeting, importados y no copiados: el mismo lead no puede llamarse
 * «Comparando» en una pantalla y otra cosa en la de al lado.
 */
export const STATUS = Object.fromEntries(ESTADOS.map((k) => [k, ESTADO[k]])) as Record<
  LeadStatus,
  { label: string; color: string }
>;

/** Lo que el bot ya no escribe (`contacted`, `paid`, `closed`) o no conocemos. */
const SIN_CLASIFICAR = { label: 'Sin clasificar', color: '#A0AEC0' };

export const ESTADO_CITA: Record<AppointmentStatus, { label: string; color: string }> = {
  // 25-nov-2026: las frases únicas (lib/panel/estadoCita.ts). Con el dinero, usar estadoDeCita.
  pending_payment: { label: 'Esperando adelanto', color: '#FFA502' },
  confirmed: { label: 'Agendada', color: '#3D5AF1' },
  cancelled: { label: 'Cancelada', color: '#A0AEC0' },
  completed: { label: 'Atendido', color: '#0FA968' },
  no_show: { label: 'No vino', color: '#FF5B79' },
};

/** Intención segura: el espejo puede traer null o algo que no está en el enum. */
export const intent = (v: string | null | undefined) => INTENT[(v as LeadIntent) ?? 'other'] ?? INTENT.other;
/**
 * ⚠️ Un valor desconocido NO cae en «Escribió». Antes caía en «Nuevo», y un
 * lead viejo con `paid` —un cliente que pagó— se pintaba como si acabara de
 * escribir. `null` sí es `new`: es lo que el bot pone al crear el lead.
 */
export const status = (v: string | null | undefined) =>
  v == null ? STATUS.new : (STATUS[v as LeadStatus] ?? SIN_CLASIFICAR);

export const soles = (n: number | null | undefined) =>
  'S/ ' + Number(n || 0).toLocaleString('es-PE', { maximumFractionDigits: 0 });

const PALETA = ['#F58220', '#FF4757', '#00C48C', '#3B82F6', '#A78BFA', '#FFA502', '#2DD4BF', '#EC4899'];

/** Color estable por id: el mismo lead sale siempre del mismo color, sin guardarlo. */
export function colorDe(id: string): string {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return PALETA[h % PALETA.length];
}

/** El nombre de la persona y, si es un prospecto sin nombre, el de su negocio («Negocio: Lizzi spa (campaña…)»). */
export function nombreEnLista(l: { name?: string | null; notas_salon?: string | null }): string {
  return l.name || (/^Negocio:\s*([^(\r\n]+)/i.exec(l.notas_salon ?? '')?.[1].trim() ?? '');
}

/**
 * Buscador de contactos: por número (con o sin espacios ni «+») o por texto en el nombre, las notas
 * (ahí va el negocio de los prospectos) y lo que se le pase de más (el último mensaje).
 */
export function coincideContacto(
  l: { name?: string | null; notas_salon?: string | null; phone: string },
  busqueda: string,
  ...mas: (string | null | undefined)[]
): boolean {
  const q = busqueda.trim().toLowerCase();
  if (!q) return true;
  const digitos = q.replace(/[\s+()-]/g, '');
  if (/^\d{3,}$/.test(digitos) && l.phone.includes(digitos)) return true;
  return [l.name, l.notas_salon, ...mas].some((t) => (t ?? '').toLowerCase().includes(q));
}

export function iniciales(nombre: string | null | undefined, telefono = ''): string {
  const n = (nombre || '').trim();
  if (!n) return telefono.slice(-2) || '··';
  return n
    .split(/\s+/)
    .map((w) => w[0])
    .slice(0, 2)
    .join('')
    .toUpperCase();
}

/** Teléfono del espejo (51987654321) → "+51 987 654 321". */
export function telefono(raw: string | null | undefined): string {
  const d = (raw || '').replace(/\D/g, '');
  if (d.length === 11 && d.startsWith('51')) return `+51 ${d.slice(2, 5)} ${d.slice(5, 8)} ${d.slice(8)}`;
  return raw || '—';
}

const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

export const diaMes = (d: Date) => `${d.getDate()} ${MESES[d.getMonth()]}`;

/**
 * «18:30» → «6:30 pm». En formato de 12 horas, como se dice en Perú (Alvaro, 17-nov: «en lugar de 18
 * horas, 6pm»). Lo que no sea HH:MM se devuelve igual. Solo para ENSEÑAR: lo que se guarda o se
 * compara sigue en 24 h («2026-11-17 18:30»).
 */
export function hora12(hhmm: string): string {
  const m = /^(\d{1,2}):(\d{2})/.exec(hhmm ?? '');
  if (!m) return hhmm;
  const h = Number(m[1]);
  return `${h % 12 || 12}:${m[2]} ${h < 12 ? 'am' : 'pm'}`;
}

export const hora = (d: Date) =>
  hora12(`${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`);

/** "hace 5 min", "14:20", "12 ago" — lo justo para una lista de conversaciones. */
export function cuando(d: Date | null): string {
  if (!d) return '—';
  const min = (Date.now() - d.getTime()) / 60000;
  if (min < 1) return 'ahora';
  if (min < 60) return `hace ${Math.floor(min)} min`;
  if (min < 60 * 24 && d.getDate() === new Date().getDate()) return hora(d);
  if (min < 60 * 48) return 'ayer';
  return diaMes(d);
}

/** Fecha local en formato YYYY-MM-DD (NO toISOString: eso pasa a UTC y se va un día). */
export function isoLocal(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function hace(dias: number): Date {
  const d = new Date();
  d.setDate(d.getDate() - dias);
  return d;
}
