/**
 * ══════════════════════════════════════════════════════════════════════════
 * AVISOS POR WHATSAPP · lo que el panel entiende de la cola (sin red)
 * ══════════════════════════════════════════════════════════════════════════
 *
 * El segundo canal del módulo de avisos: el mismo aviso que el push, por WhatsApp, desde un número
 * dedicado que vive en el repo del bot (src/avisos, npm run avisos). En el panel es una tarjeta de
 * Ajustes (components/panel/AvisosWhatsapp.tsx): si el negocio lo usa, a quién avisa, a qué
 * números, y qué salió. Aquí solo tipos, etiquetas y formato; lo que lee y guarda va por RPC
 * (sql/0005_whatsapp.sql).
 */

export type RolAviso = 'dueno' | 'caja' | 'barbero' | 'cliente';
export type TipoAviso =
  | 'reserva' | 'comprobante' | 'pago' | 'agenda' | 'recordatorio'
  | 'confirmacion' | 'cambio' | 'cancelacion' | 'marketing';
export type EstadoAviso = 'pendiente' | 'enviado' | 'error' | 'omitido';

export interface ConfigAvisos {
  activo: boolean;
  al_dueno: boolean;
  al_caja: boolean;
  al_barbero: boolean;
  al_cliente: boolean;
  telefonos_dueno: string[];
  telefonos_caja: string[];
  recordar_cliente_min: number;
}

export interface Servicio {
  numero: string;
  estado: string;
  modo: 'simulando' | 'enviando' | string;
  vivo: boolean;
  latido: string;
}

export interface MiembroEquipo {
  id: string;
  nombre: string;
  telefono: string;
}

export interface AvisoEnviado {
  id: number;
  tipo: TipoAviso;
  rol: RolAviso;
  destino: string;
  texto: string;
  estado: EstadoAviso;
  motivo: string | null;
  creado: string;
  enviado_at: string | null;
  no_antes: string | null;
}

export interface PanelAvisos {
  rol: string;
  config: ConfigAvisos | null;
  dueno_por_defecto: string;
  servicio: Servicio | null;
  equipo: MiembroEquipo[];
  semana: Partial<Record<EstadoAviso, number>>;
  ultimos: AvisoEnviado[];
}

/** Lo que trae un negocio que nunca tocó esta pantalla: apagado, y a todos cuando se encienda. */
export const CONFIG_INICIAL: ConfigAvisos = {
  activo: false,
  al_dueno: true,
  al_caja: true,
  al_barbero: true,
  al_cliente: true,
  telefonos_dueno: [],
  telefonos_caja: [],
  recordar_cliente_min: 120,
};

export const RECORDATORIOS: { min: number; texto: string }[] = [
  { min: 0, texto: 'No recordar' },
  { min: 60, texto: '1 hora antes' },
  { min: 120, texto: '2 horas antes' },
  { min: 180, texto: '3 horas antes' },
  { min: 1440, texto: 'Un día antes' },
];

// ── Teléfonos ─────────────────────────────────────────────────────────────────

/** Igual que wa_avisos_telefono en SQL y normalizarTelefono en el bot: 9 cifras peruanas → 51…. */
export function normalizarTelefono(crudo: string): string | null {
  const d = crudo.replace(/\D/g, '');
  if (/^9\d{8}$/.test(d)) return `51${d}`;
  if (d.length >= 10 && d.length <= 15) return d;
  return null;
}

/** '51914440960' → '914 440 960'; otro país, con su prefijo. */
export function verTelefono(tel: string): string {
  const d = tel.replace(/\D/g, '');
  if (/^519\d{8}$/.test(d)) return `${d.slice(2, 5)} ${d.slice(5, 8)} ${d.slice(8)}`;
  return d ? `+${d}` : '';
}

/** Personas del equipo que comparten celular: el aviso de una le llegaría a la otra. */
export function celularesRepetidos(equipo: MiembroEquipo[]): string[][] {
  const por = new Map<string, string[]>();
  for (const m of equipo) {
    if (!m.telefono) continue;
    por.set(m.telefono, [...(por.get(m.telefono) ?? []), m.nombre]);
  }
  return [...por.values()].filter((ns) => ns.length > 1);
}

// ── Etiquetas ────────────────────────────────────────────────────────────────

export const TIPOS: Record<TipoAviso, string> = {
  reserva: 'Reserva nueva',
  comprobante: 'Comprobante por revisar',
  pago: 'Pago verificado',
  agenda: 'Cambio en su agenda',
  recordatorio: 'Recordatorio',
  confirmacion: 'Confirmación',
  cambio: 'Cambio de hora',
  cancelacion: 'Cancelación',
  marketing: 'Promoción',
};

export const ROLES: Record<RolAviso, string> = {
  dueno: 'Dueño',
  caja: 'Caja',
  barbero: 'Equipo',
  cliente: 'Cliente',
};

const MOTIVOS: Record<string, string> = {
  simulado: 'En prueba: no se envió',
  baja: 'Pidió no recibir avisos',
  sin_whatsapp: 'Ese número no tiene WhatsApp',
  numero_de_prueba: 'Número de prueba',
  tarde: 'Llegó tarde: ya no servía',
};

const horaLima = (iso: string) =>
  new Date(iso).toLocaleTimeString('es-PE', { timeZone: 'America/Lima', hour: 'numeric', minute: '2-digit' });

export function fechaCorta(iso: string): string {
  return new Date(iso).toLocaleString('es-PE', {
    timeZone: 'America/Lima', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit',
  });
}

/** Cómo le fue a un aviso, en palabras del dueño, y el color de la pastilla. */
export function estadoDe(a: Pick<AvisoEnviado, 'estado' | 'motivo' | 'no_antes'>, ahora = Date.now()): { texto: string; tono: 'ok' | 'espera' | 'gris' | 'mal' } {
  switch (a.estado) {
    case 'enviado':
      return { texto: 'Enviado', tono: 'ok' };
    case 'pendiente':
      return a.no_antes && new Date(a.no_antes).getTime() > ahora
        ? { texto: `Sale a las ${horaLima(a.no_antes)}`, tono: 'espera' }
        : { texto: 'En cola', tono: 'espera' };
    case 'error':
      return { texto: 'No se pudo enviar', tono: 'mal' };
    default:
      return { texto: MOTIVOS[a.motivo ?? ''] ?? 'No se envió', tono: 'gris' };
  }
}

/** El estado del número compartido, para la cabecera de la pantalla. */
export function estadoServicio(s: Servicio | null): { texto: string; detalle: string; tono: 'ok' | 'espera' | 'mal' } {
  if (!s) {
    return { texto: 'Aún no conectado', detalle: 'El número de avisos todavía no se ha vinculado. Puedes dejarlo configurado: empezará a avisar cuando se conecte.', tono: 'espera' };
  }
  if (!s.vivo || s.estado !== 'conectado') {
    return { texto: 'Desconectado', detalle: 'Ahora mismo no está saliendo nada. Lo pendiente se guarda y sale al volver.', tono: 'mal' };
  }
  if (s.modo !== 'enviando') {
    return { texto: 'En prueba', detalle: 'Registra lo que mandaría, pero todavía no envía. Abajo ves los mensajes tal como saldrían.', tono: 'espera' };
  }
  return { texto: 'Conectado', detalle: s.numero ? `Los avisos salen del ${verTelefono(s.numero)}.` : 'Enviando avisos.', tono: 'ok' };
}
