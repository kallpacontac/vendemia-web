/**
 * «Por atender» (5-dic-2026): a quién le toca contestar a una persona del negocio, y por qué.
 *
 * Alvaro: «en mi dashboard no veo claramente cuál tengo que atender». El aviso contaba escalaciones
 * pendientes, y de 23 había 20 «parece un bot»; en 14 de ellas lo último lo había escrito él (la
 * campaña): no había nada que contestar. Y los 8 chats que esperaban porque el bot estaba apagado no
 * salían en ningún sitio.
 *
 * La regla es un HECHO, no una lectura del texto: hay que atender cuando lo último lo escribió el
 * cliente y nadie le ha contestado. El motivo sale de cómo está el chat (escalación, Mia en pausa o
 * Mia callada). Si lo último lo escribió el negocio, la pelota está en el otro lado y no sale.
 */

/** Mia contesta en segundos: si en este rato no lo hizo, algo pasa (bot apagado, en pausa…). */
const MIA_TARDA_MS = 10 * 60_000;
/** Un chat sin escalación donde el cliente escribió hace más de esto ya no es «por atender». */
const VIGENTE_MS = 7 * 86_400_000;

export interface ChatParaAtender {
  ultimoRol: string | null;
  ultimoAt: Date | null;
  botActivo: boolean;
}

/**
 * Por qué hay que atender este chat, o null si no hace falta. `escalaciones`: los `kind` de las
 * escalaciones PENDIENTES de este lead. `botEncendido`: el `botPendiente` de Mensajes, si se acaba
 * de tocar el interruptor y el espejo aún no lo trae.
 */
export function motivoParaAtender(
  c: ChatParaAtender,
  escalaciones: string[],
  ahora = Date.now(),
  botEncendido = c.botActivo,
): string | null {
  if (c.ultimoRol !== 'user') return null;
  // El contacto que nos pasaron va con su propio motivo (motivoContacto), pase lo que pase en el chat.
  escalaciones = escalaciones.filter((k) => k !== CONTACTO);
  if (escalaciones.includes('parece_bot')) return 'Mia se pausó: mira si es una persona y contéstale';
  if (escalaciones.includes('por_contestar')) return 'Te escribió y espera tu respuesta';
  if (escalaciones.length) return 'Mia te pasó la conversación';
  const espera = ahora - (c.ultimoAt?.getTime() ?? ahora);
  if (espera > VIGENTE_MS) return null;
  if (!botEncendido) return 'Mia está en pausa en este chat: contéstale tú';
  if (espera > MIA_TARDA_MS) return 'Mia no le contestó: ¿el bot está encendido?';
  return null;
}

/**
 * El último mensaje de verdad, de los más recientes ordenados del más nuevo al más viejo.
 *
 * ⚠️ El bot guarda el mensaje del cliente y la respuesta de Mia JUNTOS, al contestar: llevan el mismo
 * segundo en `created_at`, y el id es un uuid, así que «ordenar y tomar el primero» devuelve uno de
 * los dos al azar. Con Jossestudio salía «el cliente escribió último» aunque Mia ya le había
 * contestado. En un empate, el que no es del cliente es la respuesta: va después.
 */
export function ultimoDe<M extends { role: string; created_at?: number | null }>(recientes: M[] | undefined): M | undefined {
  const [primero, ...resto] = recientes ?? [];
  if (!primero || primero.role !== 'user') return primero;
  return resto.find((m) => m.created_at != null && m.created_at === primero.created_at && m.role !== 'user') ?? primero;
}

/** Los `kind` de las escalaciones pendientes, por lead. */
export function escalacionesPorLead(
  escalaciones: { lead_id: string | null; kind: string; status: string; id?: string }[] | undefined,
  resueltas: Set<string> = new Set(),
): Map<string, string[]> {
  const m = new Map<string, string[]>();
  for (const e of escalaciones ?? []) {
    if (e.status !== 'pending' || !e.lead_id || (e.id && resueltas.has(e.id))) continue;
    m.set(e.lead_id, [...(m.get(e.lead_id) ?? []), e.kind]);
  }
  return m;
}

/**
 * «Te pasaron el contacto del dueño» (5-dic-2026). Vanidozza contestó «comunícate al 990134661 con el
 * Sr. Ibañez» y el número se quedó escrito en el chat diez días. El bot lo deja ahora como escalación
 * `contacto_referido` con `{ nombre, telefono, porque }` (bot, services/contacto-referido). Va a «Por
 * atender» aunque lo último lo haya escrito Mia: lo que falta no es contestar ese chat, es escribirle a
 * otra persona.
 */
export const CONTACTO = 'contacto_referido';

export interface ContactoPasado {
  escalacionId: string;
  nombre: string;
  telefono: string;
  porque: string;
}

export function leerContacto(id: string, detalle: unknown): ContactoPasado | null {
  let d: unknown = detalle;
  if (typeof d === 'string') {
    try { d = JSON.parse(d); } catch { return null; }
  }
  if (!d || typeof d !== 'object') return null;
  const o = d as Record<string, unknown>;
  if (typeof o.telefono !== 'string' || !o.telefono) return null;
  return {
    escalacionId: id,
    nombre: typeof o.nombre === 'string' && o.nombre && o.nombre !== 'sin nombre' ? o.nombre : '',
    telefono: o.telefono,
    porque: typeof o.porque === 'string' ? o.porque : '',
  };
}

/** Los contactos pendientes de escribir, por lead. */
export function contactosPorLead(
  escalaciones: { id: string; lead_id: string | null; kind: string; status: string; detalle?: unknown; detail?: unknown }[] | undefined,
  resueltas: Set<string> = new Set(),
): Map<string, ContactoPasado[]> {
  const m = new Map<string, ContactoPasado[]>();
  for (const e of escalaciones ?? []) {
    if (e.kind !== CONTACTO || e.status !== 'pending' || !e.lead_id || resueltas.has(e.id)) continue;
    const c = leerContacto(e.id, e.detalle ?? e.detail);
    if (c) m.set(e.lead_id, [...(m.get(e.lead_id) ?? []), c]);
  }
  return m;
}

export function motivoContacto(c: ContactoPasado, legible: (tel: string) => string): string {
  return `Te pasaron un contacto para escribirle: ${c.nombre ? `${c.nombre}, ` : ''}${legible(c.telefono)}`;
}

/** El primer mensaje que se le propone, para que solo haya que completarlo. */
export function saludoAlContacto(c: ContactoPasado, negocio: string): string {
  const hola = c.nombre ? `Hola, ¿hablo con ${c.nombre}?` : 'Hola, ¿qué tal?';
  return `${hola} ${negocio ? `En ${negocio} me pasaron tu número` : 'Me pasaron tu número'} para contarte algo directamente. `;
}
