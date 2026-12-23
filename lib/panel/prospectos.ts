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
 *
 * OMNICANAL (datos 0043, Alvaro 7-dic-2026: «debe ser orientado a omnicanal… la tabla tipo kanban
 * debe mostrar claro lo que hay que hacer»). El correo entra en el mismo tablero:
 *   · Si el correo es el de la ficha de un contacto de WhatsApp, es LA MISMA tarjeta: si su correo
 *     espera respuesta, pasa a «Te toca a ti» y la tarjeta abre el correo.
 *   · Quien solo escribió por correo (y es una persona, no una promoción) sale con su tarjeta de
 *     correo: «Te toca a ti» si espera, «Respondió» si le contestamos. «Hecho» la saca.
 *   · Las etiquetas son del contacto (bandeja_contactos): las mismas en los dos canales.
 * El correo solo lo ven el dueño y el administrador: al empleado le sale el tablero de WhatsApp.
 *
 * LO DE HIGHLEVEL Y KOMMO (datos 0044, 7-dic: «dale con todas»):
 *   · Próximo paso (Kommo): qué toca y cuándo; vencido sale en rojo.
 *   · Responsable y notas internas, del contacto.
 *   · Avisos solos (las «smart tags» de HighLevel): Nuevo (llegó hace 3 días o menos), Estancado
 *     (14 días sin un mensaje en ningún canal) y En riesgo (30). Solo donde hay venta en curso.
 *     El tablero no los pinta como chips sueltos: «En riesgo» vuelve roja la línea de lo que toca.
 *   · «Hecho» en un chat de WhatsApp: lo último del cliente deja de pedir respuesta.
 *   · Nuevos por revisar (Kommo, «Incoming leads»): quien solo escribió por correo y nadie ha
 *     tocado todavía (ni respondido, ni etiquetado, ni «Agregar»).
 */
import { supabase } from '@/lib/supabase/client';
import { demoActivo } from './demo';
import { contactosDeTodos, equipoBandeja, sigueHecho, type EnCrm, type Paso } from './bandeja';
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
  { id: 'no_interesa', titulo: 'No le interesa', ayuda: 'Dijo que no, lleva mucho sin contestar o lo descartaste', principal: false },
];

/** Tras cuánto silencio, con el último mensaje nuestro, toca escribirle otra vez. */
export const HORAS_SEGUIMIENTO = 48;
/** Las columnas donde un silencio largo pide seguimiento: hubo conversación y no se cerró. */
const CON_SEGUIMIENTO: Etapa[] = ['respondio', 'interesado'];

/** Los avisos solos de la tarjeta, como las «smart tags» de HighLevel. */
export const DIAS_NUEVO = 3;
export const DIAS_ESTANCADO = 14;
export const DIAS_EN_RIESGO = 30;
/** Donde hay una venta en curso: ahí importa que no se enfríe. */
export const EN_CURSO: Etapa[] = ['te_toca', 'respondio', 'interesado', 'demo'];

export type ReglaCrm = 'auto' | 'hibrido' | 'manual';

/** En el híbrido, las columnas que mueve la persona: la llamada y la venta. */
export const ETAPAS_DE_LA_PERSONA: Etapa[] = ['demo', 'cliente'];

/** ¿Se puede soltar a mano en esta columna? La misma regla que crm_etapa_poner.
 *  «No le interesa» no: es un hecho del lead (status 'lost'), y la 0035 no la conoce. */
export const sePuedePoner = (regla: ReglaCrm, etapa: Etapa): boolean =>
  etapa !== 'no_interesa' && (regla === 'manual' || (regla === 'hibrido' && ETAPAS_DE_LA_PERSONA.includes(etapa)));

/**
 * DESCARTAR (datos 0052, Alvaro 21-dic): la persona lo pone en «No le interesa» con cualquier regla.
 * Vale hasta que pase algo que lo contradiga: compra, agenda, pide que le contesten, o el cliente
 * escribe después de descartarlo. Entonces vuelve solo a lo que digan los hechos.
 */
export function descarteVale(etapaAuto: Etapa, puestaAt: number | undefined, ultimoDelClienteAt: number | null): boolean {
  if (etapaAuto === 'cliente' || etapaAuto === 'demo' || etapaAuto === 'te_toca') return false;
  return !(puestaAt && ultimoDelClienteAt && ultimoDelClienteAt > puestaAt);
}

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
  /** De dónde es la tarjeta: un contacto de WhatsApp, o alguien que solo escribió por correo. */
  canal: 'whatsapp' | 'correo';
  /** Su correo, si hay hilo de correo con él. */
  correo: string | null;
  /** Su correo espera respuesta (de una persona, último mensaje suyo, no marcado «Hecho»). */
  correoEspera: boolean;
  /** Las etiquetas puestas a mano (datos 0043), las mismas en WhatsApp y en el correo. */
  etiquetas: string[];
  /** La próxima cita/demo («2026-12-07 18:00», hora local), o la última si ya pasaron todas. */
  demoEn: string | null;
  /** Lo que toca y cuándo (datos 0044). */
  paso: Paso | null;
  /** El nombre de quien lo atiende, o null. */
  responsable: string | null;
  notas: number;
  /** Llegó hace DIAS_NUEVO días o menos. */
  nuevo: boolean;
  /** Solo de correo y nadie lo ha tocado: Agregar · Es el mismo que… · Descartar. */
  porRevisar: boolean;
  /** Días sin un mensaje en ningún canal, si la venta sigue en curso y pasa de DIAS_ESTANCADO. */
  quieto: 'estancado' | 'riesgo' | null;
  /** Dónde está el negocio, «departamento / provincia / distrito» (custom_data.lugar), o ''. */
  lugar: string;
  /** Lima Metropolitana, Callao o provincia; null sin `lugar`. */
  zona: Zona | null;
  /** Cuándo abrió el negocio, si una fuente lo fecha (custom_data.apertura): «negocio nuevo». */
  apertura: string;
  /** Va primero (Alvaro, 23-dic): de provincia o negocio nuevo. */
  prioridad: boolean;
}

export type Zona = 'lima' | 'callao' | 'provincia';
/**
 * La zona de un `lugar`: Huaral («Lima / Huaral / …») es provincia; «Lima» o «Lima / Lima / …», Lima.
 * La misma regla está en el bot (scripts/campana.ts, `esProvincia`).
 */
export function zonaDe(lugar: string): Zona | null {
  const [dep = '', prov = ''] = lugar.split('/').map((s) => s.trim().toLowerCase());
  if (!dep) return null;
  if (dep === 'callao') return 'callao';
  return dep === 'lima' && (!prov || prov === 'lima') ? 'lima' : 'provincia';
}
/** «Cusco / Cusco / Wanchaq» → «Wanchaq, Cusco»; «Lima / Lima» → «Lima». */
export function dondeTexto(lugar: string): string {
  const s = lugar.split('/').map((x) => x.trim()).filter(Boolean);
  if (!s.length) return '';
  const ultimo = s[s.length - 1];
  return ultimo === s[0] ? ultimo : `${ultimo}, ${s[0]}`;
}
/** Por qué va primero, en palabras: «Provincia (Piura) · negocio nuevo, abrió nov 2025»; '' si no va primero. */
export function marcaDe(x: { lugar: string; apertura: string }): string {
  const provincia = zonaDe(x.lugar) === 'provincia';
  return [provincia && `Provincia (${dondeTexto(x.lugar)})`, x.apertura.trim() && `negocio nuevo, abrió ${x.apertura.trim()}`].filter(Boolean).join(' · ');
}
/** Lo que la ficha guarda de dónde está y cuándo abrió (lo pone la campaña al enviar). */
function dondeDe(customData: unknown): Pick<Prospecto, 'lugar' | 'zona' | 'apertura' | 'prioridad'> {
  let cd: Record<string, unknown> = {};
  try {
    // En la réplica es texto; si algún día llega ya como objeto, también vale.
    const v = typeof customData === 'string' ? JSON.parse(customData || '{}') : customData;
    if (v && typeof v === 'object') cd = v as Record<string, unknown>;
  } catch {
    /* ficha rota: sin lugar */
  }
  const lugar = typeof cd.lugar === 'string' ? cd.lugar.trim() : '';
  const apertura = typeof cd.apertura === 'string' ? cd.apertura.trim() : '';
  const zona = zonaDe(lugar);
  return { lugar, zona, apertura, prioridad: zona === 'provincia' || !!apertura };
}

/** Estancado / en riesgo: solo con la venta en curso. */
export function quietoDe(etapa: Etapa, ultimoAt: Date | null, ahora = Date.now()): Prospecto['quieto'] {
  if (!EN_CURSO.includes(etapa) || !ultimoAt) return null;
  const dias = (ahora - ultimoAt.getTime()) / 86400_000;
  return dias >= DIAS_EN_RIESGO ? 'riesgo' : dias >= DIAS_ESTANCADO ? 'estancado' : null;
}
const esNuevo = (d: Date | null, ahora = Date.now()) => !!d && ahora - d.getTime() <= DIAS_NUEVO * 86400_000;

/** Se puede arrastrar: solo los contactos de WhatsApp (el correo suelto no tiene ficha que mover). */
export const esMovible = (p: Prospecto) => p.canal === 'whatsapp';

/** A dónde lleva la tarjeta: al canal donde está lo que hay que contestar. */
export function enlaceDe(p: Prospecto): string {
  if (p.correo && (p.canal === 'correo' || (p.correoEspera && p.ultimoDeQuien !== 'cliente'))) {
    return `/panel/mensajes?correo=${encodeURIComponent(p.correo)}`;
  }
  return `/panel/mensajes?lead=${p.id}`;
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
  custom_data?: unknown;
  status: LeadStatus | null;
  intent: LeadIntent | null;
  bot_active: number | null;
  created_ts?: string | null;
  ultimo?: { role: string; content: string; created_ts: string | null; media_type?: string | null }[];
  suyo?: { id: string }[];
}

export interface TableroCrm {
  prospectos: Prospecto[];
  regla: ReglaCrm;
}

/** Lo puesto a mano y la regla del negocio. Sin la 0035 (o sin respuesta): 'auto', nada a mano. */
async function getAMano(companyId: string): Promise<{ regla: ReglaCrm; etapas: Map<string, Etapa>; desde: Map<string, number> }> {
  const { data, error } = await supabase().rpc('crm_etapas_a_mano', { p_company: companyId });
  if (error || !data) return { regla: 'auto', etapas: new Map(), desde: new Map() };
  const d = data as { regla?: string; etapas?: { lead_id: string; etapa: string; puesta_at?: string | null }[] };
  const regla: ReglaCrm = d.regla === 'manual' || d.regla === 'hibrido' ? d.regla : 'auto';
  const validas = new Set<string>(ETAPAS.map((e) => e.id));
  const filas = (d.etapas ?? []).filter((e) => validas.has(e.etapa));
  return {
    regla,
    etapas: new Map(filas.map((e) => [e.lead_id, e.etapa as Etapa])),
    desde: new Map(filas.filter((e) => e.puesta_at).map((e) => [e.lead_id, Date.parse(e.puesta_at as string)])),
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
  const [leads, escal, citas, aMano, hilosCorreo, aManoContacto, equipo] = await Promise.all([
    sb.from('leads')
      .select('id, phone, name, notas_salon, custom_data, status, intent, bot_active, created_ts, ultimo:messages(role, content, created_ts, media_type), suyo:messages(id)')
      .eq('company_id', companyId)
      .eq('suyo.role', 'user')
      .order('created_at', { referencedTable: 'ultimo', ascending: false })
      .limit(1, { referencedTable: 'ultimo' })
      .limit(1, { referencedTable: 'suyo' })
      .limit(500),
    sb.from('escalations').select('lead_id, kind').eq('company_id', companyId).eq('status', 'pending'),
    sb.from('appointments').select('lead_id, slot_start').eq('company_id', companyId).neq('status', 'cancelled'),
    getAMano(companyId),
    // Solo dueño/administrador y con la 0041: si no, sin correo (el tablero sigue con WhatsApp).
    sb.rpc('correo_hilos', { p_company: companyId }).then((r) => (r.error ? [] : ((r.data ?? []) as HiloCorreo[])), () => [] as HiloCorreo[]),
    contactosDeTodos(companyId).catch(() => new Map<string, EnCrm>()),
    equipoBandeja(companyId),
  ]);
  const nombreEquipo = new Map(equipo.map((e) => [e.id, e.yo ? 'Tú' : e.nombre]));
  const delContacto = (clave: string) => {
    const c = aManoContacto.get(clave);
    return {
      etiquetas: c?.etiquetas ?? [],
      paso: c?.paso ?? null,
      responsable: c?.responsable ? nombreEquipo.get(c.responsable) ?? 'Alguien del equipo' : null,
      notas: c?.notas ?? 0,
    };
  };
  if (leads.error) throw leads.error;

  const escPorLead = new Map<string, Set<string>>();
  for (const e of (escal.data ?? []) as { lead_id: string | null; kind: string }[]) {
    if (!e.lead_id) continue;
    const s = escPorLead.get(e.lead_id) ?? new Set<string>();
    s.add(e.kind);
    escPorLead.set(e.lead_id, s);
  }
  const filasCita = (citas.data ?? []) as { lead_id: string; slot_start: string | null }[];
  const conCita = new Set(filasCita.map((c) => c.lead_id));
  const demoPorLead = proximaCita(filasCita);

  // El correo de personas: el pegado a un contacto de WhatsApp, y el suelto.
  const deGente = hilosCorreo.filter((h) => (h.tipo ?? 'persona') === 'persona');
  const correoDeLead = new Map(deGente.filter((h) => h.lead_id).map((h) => [String(h.lead_id), h]));
  const esperaCorreo = (h: HiloCorreo) => h.espera && !h.hecho;

  const prospectos: Prospecto[] = ((leads.data ?? []) as unknown as FilaLead[])
    // Sin un solo mensaje no hay conversación que seguir: son altas de prueba o
    // contactos creados a mano a los que nadie escribió. Siguen en Clientes.
    .filter((l) => (l.ultimo?.length ?? 0) > 0)
    .map((l) => {
      const ultimo = l.ultimo?.[0];
      // «Hecho» en su chat (datos 0043): lo último del cliente ya no pide respuesta, hasta que escriba otra vez.
      const hechoWa = sigueHecho(aManoContacto.get(`lead:${l.id}`)?.hechoAt, ultimo?.created_ts ? new Date(ultimo.created_ts) : null);
      const delCliente = ultimo?.role === 'user' && !hechoWa;
      const hc = correoDeLead.get(l.id);
      const etapaWa = etapaDe({
        status: l.status,
        intent: l.intent,
        botActivo: l.bot_active !== 0,
        escribio: (l.suyo?.length ?? 0) > 0,
        ultimoDelCliente: delCliente,
        tieneCita: conCita.has(l.id),
        escalaciones: escPorLead.get(l.id) ?? new Set(),
      });
      // Si su correo espera respuesta, le toca a una persona (salvo que ya sea cliente o tenga cita).
      const etapaAuto: Etapa = hc && esperaCorreo(hc) && etapaWa !== 'cliente' && etapaWa !== 'demo' ? 'te_toca' : etapaWa;
      const puesta = aMano.etapas.get(l.id);
      const vale = puesta === 'no_interesa'
        ? descarteVale(etapaAuto, aMano.desde.get(l.id), ultimo?.role === 'user' && ultimo.created_ts ? Date.parse(ultimo.created_ts) : null)
        : puesta !== undefined && sePuedePoner(aMano.regla, puesta);
      const etapa: Etapa = vale && puesta ? puesta : etapaAuto;
      const { nombre, etiqueta } = separarEtiqueta(nombreDe(l.name, l.notas_salon, l.phone));
      let ultimoDeQuien: Prospecto['ultimoDeQuien'] = ultimo ? (ultimo.role === 'user' ? 'cliente' : 'nosotros') : '';
      let ultimoAt = ultimo?.created_ts ? new Date(ultimo.created_ts) : null;
      let ultimoMensaje = ultimo?.content?.trim() || (ultimo?.media_type ? '[adjunto]' : '');
      // Lo último, sea del canal que sea.
      if (hc && (!ultimoAt || new Date(hc.fecha) > ultimoAt)) {
        ultimoAt = new Date(hc.fecha);
        ultimoDeQuien = hc.espera ? 'cliente' : 'nosotros';
        ultimoMensaje = `✉ ${hc.asunto ? `${hc.asunto} · ` : ''}${hc.resumen}`;
      }
      const creado = l.created_ts ? new Date(l.created_ts) : null;
      return {
        id: l.id,
        nombre,
        telefono: l.phone,
        etapa,
        etapaAuto,
        aMano: vale,
        miaEnPausa: l.bot_active === 0,
        ultimoMensaje,
        ultimoDeQuien,
        ultimoAt,
        etiqueta,
        seguimiento: pideSeguimiento(etapa, ultimoDeQuien, ultimoAt),
        canal: 'whatsapp',
        correo: hc?.contacto ?? null,
        correoEspera: !!hc && esperaCorreo(hc),
        demoEn: demoPorLead.get(l.id) ?? null,
        ...delContacto(`lead:${l.id}`),
        nuevo: esNuevo(creado),
        porRevisar: false,
        quieto: quietoDe(etapa, ultimoAt),
        ...dondeDe(l.custom_data),
      } satisfies Prospecto;
    });

  // Quien solo escribió por correo. «Hecho» y sin esperar respuesta: no hay nada que seguir.
  for (const h of deGente) {
    if (h.lead_id || h.hecho) continue;
    const ultimoAt = new Date(h.fecha);
    const etapa: Etapa = h.espera ? 'te_toca' : 'respondio';
    const ultimoDeQuien = h.espera ? 'cliente' : 'nosotros';
    prospectos.push({
      id: `correo:${h.contacto}`,
      nombre: h.nombre || h.contacto,
      telefono: '',
      etapa,
      etapaAuto: etapa,
      aMano: false,
      miaEnPausa: false,
      ultimoMensaje: `${h.asunto ? `${h.asunto} · ` : ''}${h.resumen}`,
      ultimoDeQuien,
      ultimoAt,
      etiqueta: '',
      seguimiento: pideSeguimiento(etapa, ultimoDeQuien, ultimoAt),
      canal: 'correo',
      correo: h.contacto,
      correoEspera: h.espera,
      demoEn: null,
      ...delContacto(`correo:${h.contacto}`),
      ...(h.etiquetas ? { etiquetas: h.etiquetas } : {}),
      nuevo: esNuevo(h.primero ? new Date(h.primero) : null),
      // Sin la 0044 no viene `revisado`: nadie sale «por revisar».
      porRevisar: h.revisado === false,
      quieto: quietoDe(etapa, ultimoAt),
      ...dondeDe(null),
    });
  }
  prospectos.sort((a, b) => (b.ultimoAt?.getTime() ?? 0) - (a.ultimoAt?.getTime() ?? 0));
  return { prospectos, regla: aMano.regla };
}

interface HiloCorreo {
  contacto: string;
  nombre: string;
  lead_id: string | null;
  asunto: string;
  resumen: string;
  espera: boolean;
  fecha: string;
  tipo?: 'persona' | 'promocion' | 'aviso';
  etiquetas?: string[];
  hecho?: boolean;
  /** Desde la 0044. */
  revisado?: boolean;
  primero?: string;
}

/** «2026-12-07 18:00» de ahora, en hora local, para comparar con slot_start (texto local). */
function ahoraLocal(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** Por contacto: la próxima cita; si ya pasaron todas, la última. Las recurrentes («sched:…») no. */
export function proximaCita(filas: { lead_id: string; slot_start: string | null }[], ahora = ahoraLocal()): Map<string, string> {
  const m = new Map<string, string>();
  for (const f of filas) {
    const s = f.slot_start ?? '';
    if (!/^\d{4}-\d{2}-\d{2} \d{1,2}:\d{2}/.test(s)) continue;
    const ya = m.get(f.lead_id);
    if (!ya) { m.set(f.lead_id, s); continue; }
    const yaFutura = ya >= ahora;
    const esFutura = s >= ahora;
    if (esFutura && (!yaFutura || s < ya)) m.set(f.lead_id, s);
    else if (!esFutura && !yaFutura && s > ya) m.set(f.lead_id, s);
  }
  return m;
}
