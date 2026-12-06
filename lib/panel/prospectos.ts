/**
 * ══════════════════════════════════════════════════════════════════════════
 * TABLERO DE CLIENTES · el embudo como un CRM, sacado de HECHOS
 * ══════════════════════════════════════════════════════════════════════════
 *
 * Cada contacto cae en UNA columna, y la columna se deduce de lo que consta en
 * las tablas, nunca de lo que «parece» la conversación:
 *
 *   Cliente         leads.status = 'customer' (cerró al menos una vez)
 *   Demo agendada   tiene una cita que no está cancelada
 *   Atiende un bot  escalación pendiente `parece_bot` (bot: services/parece-bot)
 *   Te toca a ti    escalación pendiente `por_contestar`, o Mia en pausa y el
 *                   último mensaje es del cliente: nadie le ha contestado
 *   No le interesa  leads.status = 'lost': dijo que no (lo decide el portero del
 *                   bot, services/portero) o lleva mucho sin contestar. Si vuelve
 *                   a escribir, el bot abre `por_contestar` y pasa a «Te toca a ti»
 *   Interesado      el bot lo marcó evaluando / listo, o con intención de compra
 *   Respondió       escribió al menos una vez
 *   Contactado      solo le hemos escrito nosotros
 *
 * Un contacto sin ningún mensaje no sale: no hay conversación que seguir.
 *
 * El orden de arriba es la prioridad: quien tiene la demo agendada está en
 * «Demo agendada» aunque también esté interesado.
 *
 * A MANO (datos 0035, Alvaro 25-nov-2026): arrastrar depende de cómo atiende
 * el negocio, y lo decide la base (`crm_regla`), no esta pantalla:
 *
 *   'auto'     Mia cierra sola: las columnas son hechos y no se arrastran.
 *   'hibrido'  Mia te deja la llamada agendada: a mano, solo a lo que es de la
 *              persona, «Demo agendada» y «Cliente». Lo demás lo lleva Mia.
 *   'manual'   Sin bot (o «Lo contestas tú»): la mano manda siempre.
 *
 * Lo puesto a mano gana a lo deducido mientras la regla lo permita; con
 * «Que lo decida Mia» se borra. Sin la 0035 en la base, todo es 'auto'.
 */
import { supabase } from '@/lib/supabase/client';
import { demoActivo } from './demo';
import type { LeadIntent, LeadStatus } from '@/lib/supabase/types';

export type Etapa = 'te_toca' | 'contactado' | 'respondio' | 'interesado' | 'demo' | 'cliente' | 'bot' | 'no_interesa';

/**
 * `principal`: se ve siempre, es el embudo de trabajo. Las otras (nadie contestó, contesta un
 * bot, dijo que no) son donde NO hay nada que hacer, y van plegadas al final del tablero
 * (Alvaro, 5-dic-2026: «hay muchas columnas… debe darse cuenta rápido qué tiene que hacer»).
 */
export const ETAPAS: { id: Etapa; titulo: string; ayuda: string; principal: boolean }[] = [
  { id: 'te_toca', titulo: 'Te toca a ti', ayuda: 'Te escribió y nadie le ha contestado', principal: true },
  { id: 'respondio', titulo: 'Respondió', ayuda: 'Contestó; Mia sigue la conversación', principal: true },
  { id: 'interesado', titulo: 'Interesado', ayuda: 'Mia lo ve con ganas de avanzar', principal: true },
  { id: 'demo', titulo: 'Demo agendada', ayuda: 'Tiene la llamada o la cita reservada', principal: true },
  { id: 'cliente', titulo: 'Cliente', ayuda: 'Ya compró o contrató', principal: true },
  { id: 'contactado', titulo: 'Sin respuesta', ayuda: 'Le escribimos y aún no contesta', principal: false },
  { id: 'bot', titulo: 'Atiende un bot', ayuda: 'Contesta un bot del negocio, no una persona', principal: false },
  { id: 'no_interesa', titulo: 'No le interesa', ayuda: 'Dijo que no, o lleva mucho sin contestar. Mia no le insiste', principal: false },
];

/** Tras cuánto silencio, con el último mensaje nuestro, toca escribirle otra vez. */
export const HORAS_SEGUIMIENTO = 48;
/** Las columnas donde un silencio largo pide seguimiento: hubo conversación y no se cerró. */
const CON_SEGUIMIENTO: Etapa[] = ['respondio', 'interesado'];

export type ReglaCrm = 'auto' | 'hibrido' | 'manual';

/** En el híbrido, las columnas que mueve la persona: la llamada y la venta. */
export const ETAPAS_DE_LA_PERSONA: Etapa[] = ['demo', 'cliente'];

/** ¿Se puede soltar a mano en esta columna? La misma regla que crm_etapa_poner.
 *  «No le interesa» no: es un hecho del lead (status 'lost'), y la 0035 no la conoce. */
export const sePuedePoner = (regla: ReglaCrm, etapa: Etapa): boolean =>
  etapa !== 'no_interesa' && (regla === 'manual' || (regla === 'hibrido' && ETAPAS_DE_LA_PERSONA.includes(etapa)));

export interface Prospecto {
  id: string;
  nombre: string;
  telefono: string;
  /** La columna en la que sale: la puesta a mano si vale con la regla de hoy; si no, la deducida. */
  etapa: Etapa;
  /** La que dicen los hechos, sin lo puesto a mano. */
  etapaAuto: Etapa;
  /** Está donde está porque alguien la movió. */
  aMano: boolean;
  miaEnPausa: boolean;
  ultimoMensaje: string;
  ultimoDeQuien: 'cliente' | 'nosotros' | '';
  ultimoAt: Date | null;
  /** Lo que iba entre paréntesis al final del nombre, «(campaña de diciembre)»: sale como etiqueta. */
  etiqueta: string;
  /** Le escribimos nosotros lo último, hace más de HORAS_SEGUIMIENTO, y la conversación no se cerró. */
  seguimiento: boolean;
}

/** «Star Cosmetic's (campaña de diciembre)» → nombre «Star Cosmetic's» y etiqueta «Campaña de diciembre». */
export function separarEtiqueta(nombre: string): { nombre: string; etiqueta: string } {
  const m = /^(.+?)\s*\(([^()]{2,40})\)\s*$/.exec(nombre);
  if (!m) return { nombre, etiqueta: '' };
  const e = m[2].trim();
  return { nombre: m[1].trim(), etiqueta: e.charAt(0).toUpperCase() + e.slice(1) };
}

/** ¿Toca escribirle otra vez? Solo donde hubo conversación, y si el último mensaje es nuestro y ya es viejo. */
export function pideSeguimiento(etapa: Etapa, ultimoDeQuien: Prospecto['ultimoDeQuien'], ultimoAt: Date | null, ahora = Date.now()): boolean {
  return CON_SEGUIMIENTO.includes(etapa) && ultimoDeQuien === 'nosotros' && !!ultimoAt
    && ahora - ultimoAt.getTime() > HORAS_SEGUIMIENTO * 3600_000;
}

interface Hechos {
  status: LeadStatus | null;
  intent: LeadIntent | null;
  botActivo: boolean;
  escribio: boolean;
  ultimoDelCliente: boolean;
  tieneCita: boolean;
  escalaciones: Set<string>;
}

/** La regla, sola y sin red: es lo que prueba el test. */
export function etapaDe(h: Hechos): Etapa {
  if (h.status === 'customer') return 'cliente';
  if (h.tieneCita) return 'demo';
  if (h.escalaciones.has('parece_bot')) return 'bot';
  // Solo si lo último sigue siendo del cliente: si alguien ya le contestó (desde el teléfono, por
  // ejemplo) la escalación puede seguir abierta, y sin esto la tarjeta decía «Te toca a ti» con un
  // «Tú: …» debajo.
  if (h.escalaciones.has('por_contestar') && h.ultimoDelCliente) return 'te_toca';
  // Antes que «Mia en pausa y habló el último»: su «no» es justo eso, y no espera respuesta.
  if (h.status === 'lost') return 'no_interesa';
  if (!h.botActivo && h.ultimoDelCliente) return 'te_toca';
  if (h.status === 'evaluating' || h.status === 'ready' || h.intent === 'purchase_ready') return 'interesado';
  if (h.escribio) return 'respondio';
  return 'contactado';
}

/** El nombre de la tarjeta: el de la persona, si no la primera línea de las notas del negocio, si no el teléfono. */
export function nombreDe(name: string | null, notas: string | null | undefined, phone: string): string {
  if (name?.trim()) return name.trim();
  const primera = (notas ?? '').split('\n')[0].replace(/^Negocio:\s*/i, '').trim();
  return primera || `+${phone}`;
}

interface FilaLead {
  id: string;
  phone: string;
  name: string | null;
  notas_salon?: string | null;
  status: LeadStatus | null;
  intent: LeadIntent | null;
  bot_active: number | null;
  ultimo?: { role: string; content: string; created_ts: string | null; media_type?: string | null }[];
  suyo?: { id: string }[];
}

export interface TableroCrm {
  prospectos: Prospecto[];
  regla: ReglaCrm;
}

/** Lo puesto a mano y la regla del negocio. Sin la 0035 (o sin respuesta): 'auto', nada a mano. */
async function getAMano(companyId: string): Promise<{ regla: ReglaCrm; etapas: Map<string, Etapa> }> {
  const { data, error } = await supabase().rpc('crm_etapas_a_mano', { p_company: companyId });
  if (error || !data) return { regla: 'auto', etapas: new Map() };
  const d = data as { regla?: string; etapas?: { lead_id: string; etapa: string }[] };
  const regla: ReglaCrm = d.regla === 'manual' || d.regla === 'hibrido' ? d.regla : 'auto';
  const validas = new Set<string>(ETAPAS.map((e) => e.id));
  return {
    regla,
    etapas: new Map((d.etapas ?? []).filter((e) => validas.has(e.etapa)).map((e) => [e.lead_id, e.etapa as Etapa])),
  };
}

/**
 * Mueve a un contacto de columna. Con `null`, «que lo decida Mia».
 * Devuelve el error en palabras del panel, o null si quedó.
 */
export async function ponerEtapa(companyId: string, leadId: string, etapa: Etapa | null): Promise<string | null> {
  if (demoActivo()) return 'Estás en modo demo: no se guarda nada. Sal del modo demo para cambiar algo de verdad.';
  const { error } = await supabase().rpc('crm_etapa_poner', { p_company: companyId, p_lead: leadId, p_etapa: etapa });
  if (!error) return null;
  if (error.code === 'PGRST202' || /crm_etapa_poner/.test(error.message ?? '')) {
    return 'Falta preparar la base para esto (datos 0035). Avísanos y lo activamos.';
  }
  return error.message;
}

export async function getProspectos(companyId: string): Promise<TableroCrm> {
  if (demoActivo()) return { prospectos: [], regla: 'auto' };
  const sb = supabase();
  const [leads, escal, citas, aMano] = await Promise.all([
    sb.from('leads')
      .select('id, phone, name, notas_salon, status, intent, bot_active, ultimo:messages(role, content, created_ts, media_type), suyo:messages(id)')
      .eq('company_id', companyId)
      .eq('suyo.role', 'user')
      .order('created_at', { referencedTable: 'ultimo', ascending: false })
      .limit(1, { referencedTable: 'ultimo' })
      .limit(1, { referencedTable: 'suyo' })
      .limit(500),
    sb.from('escalations').select('lead_id, kind').eq('company_id', companyId).eq('status', 'pending'),
    sb.from('appointments').select('lead_id').eq('company_id', companyId).neq('status', 'cancelled'),
    getAMano(companyId),
  ]);
  if (leads.error) throw leads.error;

  const escPorLead = new Map<string, Set<string>>();
  for (const e of (escal.data ?? []) as { lead_id: string | null; kind: string }[]) {
    if (!e.lead_id) continue;
    const s = escPorLead.get(e.lead_id) ?? new Set<string>();
    s.add(e.kind);
    escPorLead.set(e.lead_id, s);
  }
  const conCita = new Set(((citas.data ?? []) as { lead_id: string }[]).map((c) => c.lead_id));

  const prospectos = ((leads.data ?? []) as unknown as FilaLead[])
    // Sin un solo mensaje no hay conversación que seguir: son altas de prueba o
    // contactos creados a mano a los que nadie escribió. Siguen en Clientes.
    .filter((l) => (l.ultimo?.length ?? 0) > 0)
    .map((l) => {
      const ultimo = l.ultimo?.[0];
      const delCliente = ultimo?.role === 'user';
      const etapaAuto = etapaDe({
        status: l.status,
        intent: l.intent,
        botActivo: l.bot_active !== 0,
        escribio: (l.suyo?.length ?? 0) > 0,
        ultimoDelCliente: delCliente,
        tieneCita: conCita.has(l.id),
        escalaciones: escPorLead.get(l.id) ?? new Set(),
      });
      const puesta = aMano.etapas.get(l.id);
      const vale = puesta !== undefined && sePuedePoner(aMano.regla, puesta);
      const etapa = vale ? puesta : etapaAuto;
      const { nombre, etiqueta } = separarEtiqueta(nombreDe(l.name, l.notas_salon, l.phone));
      const ultimoDeQuien: Prospecto['ultimoDeQuien'] = ultimo ? (delCliente ? 'cliente' : 'nosotros') : '';
      const ultimoAt = ultimo?.created_ts ? new Date(ultimo.created_ts) : null;
      return {
        id: l.id,
        nombre,
        telefono: l.phone,
        etapa,
        etapaAuto,
        aMano: vale,
        miaEnPausa: l.bot_active === 0,
        ultimoMensaje: ultimo?.content?.trim() || (ultimo?.media_type ? '[adjunto]' : ''),
        ultimoDeQuien,
        ultimoAt,
        etiqueta,
        seguimiento: pideSeguimiento(etapa, ultimoDeQuien, ultimoAt),
      } satisfies Prospecto;
    })
    .sort((a, b) => (b.ultimoAt?.getTime() ?? 0) - (a.ultimoAt?.getTime() ?? 0));
  return { prospectos, regla: aMano.regla };
}
