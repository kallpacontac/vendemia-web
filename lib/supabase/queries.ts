/**
 * ══════════════════════════════════════════════════════════════════════════
 * LECTURA · todo lo que el panel enseña sale de aquí
 * ══════════════════════════════════════════════════════════════════════════
 *
 * PostgREST normal sobre las tablas espejadas y las vistas ya calculadas. El
 * RLS filtra por membresía, así que un company_id ajeno no devuelve filas: la
 * consulta sale VACÍA, no da error. No hace falta comprobar permisos aquí.
 *
 * Cada función devuelve el dato ya masticado (JSON parseado, 0/1 a boolean,
 * fechas como Date) para que las pantallas no repitan esa faena.
 */
import { supabase } from './client';
import { bool, json, fecha } from './parse';
/**
 * ⚠️ MODO DEMO. Cada `if (demoActivo()) return …` de este fichero corta la
 * consulta ANTES de llegar a Supabase y devuelve datos inventados.
 *
 * Está aquí, en la capa de lectura, y no en cada pantalla, porque es el único
 * sitio por el que pasan todas: una pantalla que se olvidara de mirar el
 * interruptor enseñaría cifras reales mezcladas con las de mentira, que es el
 * fallo que no te puedes permitir delante de un cliente.
 *
 * No hay riesgo de escribir nada: `useComando()` rechaza todos los comandos
 * mientras el modo está activo. Ver lib/panel/demo.ts.
 */
import {
  actividadDemo,
  bloqueosDemo,
  catalogoDemo,
  citasDemo,
  consumoDemo,
  demoActivo,
  horarioDemo,
  huecosDemo,
  ingresosPorDiaDemo,
  intencionPorDiaDemo,
  leadsDemo,
  leadsPorDiaDemo,
  mediosDemo,
  mensajesDemo,
  metricasDemo,
  pedidosDemo,
  pedidosPorDiaDemo,
  productosDemo,
  retargetingDemo,
  seguimientosDemo,
  serieDemo,
  trabajadoresDemo,
} from '@/lib/panel/demo';
import type {
  AppointmentRow,
  AppointmentServiceRow,
  ComisionCongeladaRow,
  GastoRow,
  PendingPaymentRow,
  ConsumoMensualRow,
  RecargaRow,
  BusinessMode,
  CatalogMediaRow,
  CatalogRow,
  CompanyRow,
  DailyMetricRow,
  EmployeeBlockRow,
  EmployeeRow,
  EscalationRow,
  GranoSerie,
  Horario,
  InstanceHealthRow,
  ItemPedido,
  LeadRow,
  MembershipRow,
  MessageRow,
  MetodoPago,
  MovimientoRow,
  OrderRow,
  PreguntaObligatoria,
  ProductoIngreso,
  PuntoDia,
  PuntoIntencion,
  PuntoIngreso,
  PuntoPedidos,
  PuntoSerie,
  RetargetingRow,
  Rol,
  SeguimientoRow,
  TipoFechaSerie,
} from './types';
import { esPlan, PLAN_POR_DEFECTO } from '@/lib/planes';
import type { Consumo } from '@/lib/panel/consumo';
import { esInscripcionViva, ventasPorLead, type Saldo, type VentaLead } from '@/lib/panel/saldo';
import { esPuntual, pagosDeCitas } from '@/lib/panel/adelantos';
import { leerModoAtencion, type ModoAtencion } from '@/lib/panel/modoAtencion';
import { contactosPorLead, escalacionesPorLead, motivoContacto, motivoParaAtender, ultimoDe, type ContactoPasado } from '@/lib/panel/atender';
import { nombreEnLista, telefono as telefonoLegible } from '@/lib/panel/format';

/* ── Compañías del usuario ──────────────────────────────────────────────── */

export interface CompaniaAccesible {
  id: string;
  nombre: string;
  rol: Rol;
  /**
   * Para poder ocultar/mostrar por tipo de negocio (la Sidebar, sobre todo)
   * sin una consulta aparte. Ver lib/panel/modo.ts.
   */
  business_mode: BusinessMode | null;
}

/**
 * Las compañías del usuario. Sale de `memberships`, que por RLS solo devuelve
 * las suyas — un usuario puede pertenecer a varias.
 */
export async function misCompanias(): Promise<CompaniaAccesible[]> {
  const { data, error } = await supabase()
    .from('memberships')
    .select('company_id, role, companies(name, business_mode)');
  if (error) throw error;

  return Promise.all(
    ((data ?? []) as MembershipRow[]).map(async (m) => {
      let c: { name?: string | null; business_mode?: BusinessMode | null } | null | undefined = Array.isArray(m.companies)
        ? m.companies[0]
        : m.companies;
      /**
       * ⚠️ Tras el corte de roles, el empleado NO lee `companies` (lleva los
       * métodos de pago y los teléfonos), así que el `companies(…)` de arriba
       * le llega vacío. Sin esto entraría a un negocio sin nombre y, peor, sin
       * `business_mode`: una academia se le pintaría como una barbería.
       *
       * `mi_negocio` es lo que la base le da en su lugar (migración 0041 del
       * bot). Solo se llama si hace falta: al dueño y al administrador no les
       * cuesta una consulta de más.
       */
      if (!c) {
        const { data: negocio } = await supabase().rpc('mi_negocio', { p_company: m.company_id });
        if (negocio) c = negocio as { name?: string | null; business_mode?: BusinessMode | null };
      }
      return {
        id: m.company_id,
        nombre: c?.name ?? 'Mi negocio',
        rol: m.role,
        business_mode: c?.business_mode ?? null,
      };
    }),
  );
}

/**
 * ¿Esta cuenta es admin de la plataforma?
 *
 * Es una condición ORTOGONAL a las membresías, no un rol por encima de ellas: el
 * admin de la plataforma normalmente NO es miembro de ninguna empresa —ver el
 * razonamiento de la migración 0020— y por eso `misCompanias()` le devuelve una
 * lista vacía. Sin esta consulta, la guardia del panel lo lee como «cuenta sin
 * negocio asignado» y no le deja pasar a la pantalla global, que es justo la
 * única que existe para él.
 *
 * `es_admin_plataforma()` es SECURITY DEFINER: la tabla `platform_admins` no es
 * legible desde el panel, solo esta función lo es. Un fallo se trata como `false`
 * —no como error— porque lo correcto ante la duda es enseñar menos, no romper el
 * panel de quien sí tiene membresías.
 */
export async function soyAdminPlataforma(): Promise<boolean> {
  const { data, error } = await supabase().rpc('es_admin_plataforma');
  if (error) {
    /**
     * Se sigue devolviendo `false` —ante la duda, enseñar menos— pero NO en
     * silencio, que es como estaba y no había forma de distinguir «no eres
     * admin» de «la llamada ni siquiera llegó».
     *
     * Los dos errores que salen de verdad aquí:
     *
     *   · PGRST202 «Could not find the function public.es_admin_plataforma…»
     *     → la función existe en la base pero PostgREST no la ha visto todavía.
     *       Se arregla recargando su caché de esquema:
     *       `notify pgrst, 'reload schema';`
     *   · 42501 permission denied → falta el `grant execute … to authenticated`
     *     de la migración 0020.
     */
    console.error('[sesion] es_admin_plataforma() falló:', error);
    return false;
  }
  return data === true;
}

/* ── El equipo ──────────────────────────────────────────────────────────── */

export interface Miembro {
  auth_user_id: string;
  /** null si la cuenta ya no existe. */
  email: string | null;
  /** `owner` | `admin` | `member` | `agent`. Qué es cada uno: lib/panel/roles.ts. */
  role: string;
  /** Su ficha de `employees`, o null. Antes de la migración 0041 del bot no viene. */
  employee_id?: string | null;
  desde: string;
  eres_tu: boolean;
}

/**
 * Quién tiene acceso a un negocio: el dueño primero, después por correo.
 *
 * Sale de `equipo_listar`, una función y no la tabla: por RLS cada uno lee solo
 * SU fila de `memberships`, y el correo vive en `auth.users`. Funciona con el
 * bot apagado.
 *
 * ⚠️ La reciben el dueño, el administrador (desde la migración 0042 del bot) y
 * un admin de la plataforma. Al empleado le llega `[]`, SIN error: no hay que
 * distinguir «no puedes» de «no hay nadie», y con `[]` la lista no se pinta.
 *
 * Al administrador le llega ENTERA —también el dueño y los demás
 * administradores—: que la lista venga no dice qué botones pintar. Eso lo
 * decide el rol de quien mira (components/panel/Equipo.tsx).
 *
 * `null` es otra cosa: la función todavía no existe (falta la migración 0040
 * del bot). La pantalla sigue con lo que tenía —dar acceso— en vez de romperse.
 *
 * En demo tampoco hay lista: son correos de personas reales, y el modo demo
 * existe para no enseñar nada real delante de un cliente.
 */
export async function getEquipo(companyId: string): Promise<Miembro[] | null> {
  if (demoActivo()) return null;
  const { data, error } = await supabase().rpc('equipo_listar', { p_company: companyId });
  if (error) {
    if (error.code === 'PGRST202' || error.code === '42883') return null;
    throw error;
  }
  return (data ?? []) as Miembro[];
}

/* ── Lo que lee el empleado ─────────────────────────────────────────────── */

/**
 * El RLS filtra FILAS, no columnas: quien lee una fila de `leads` se lleva el
 * teléfono, y quien lee `companies`, los métodos de pago. Por eso el empleado
 * no lee esas tablas: lee estas cuatro funciones (migración 0041 del bot), que
 * devuelven solo lo que le toca. Tras el corte son su único camino.
 *
 * En demo no devuelven nada: el modo demo es una herramienta del dueño.
 */
export interface MiNegocio {
  id: string;
  name: string;
  business_mode: BusinessMode | null;
  /** La ficha de `employees` de quien pregunta, o null. */
  tu_ficha: string | null;
  /** Las preguntas propias marcadas «Lo ve el empleado», para rotular sus respuestas. */
  campos_visibles: { field_key: string; question: string }[];
}

export async function getMiNegocio(companyId: string): Promise<MiNegocio | null> {
  if (demoActivo()) return null;
  const { data, error } = await supabase().rpc('mi_negocio', { p_company: companyId });
  if (error) throw error;
  if (!data) return null;
  const n = data as Partial<MiNegocio>;
  return {
    id: n.id ?? companyId,
    name: n.name ?? '',
    business_mode: n.business_mode ?? null,
    tu_ficha: n.tu_ficha ?? null,
    campos_visibles: Array.isArray(n.campos_visibles) ? n.campos_visibles : [],
  };
}

/** Un cliente tal como lo ve quien lo atiende: sin teléfono, correo ni dirección. */
export interface ClienteDelEquipo {
  lead_id: string;
  name: string | null;
  notas_salon: string | null;
  /** Las notas de Mia. */
  customer_notes: string | null;
  /** Solo las claves de las preguntas marcadas «Lo ve el empleado». */
  custom_data: Record<string, unknown> | null;
}

export async function getMisClientes(companyId: string): Promise<ClienteDelEquipo[]> {
  if (demoActivo()) return [];
  const { data, error } = await supabase().rpc('mis_clientes', { p_company: companyId });
  if (error) throw error;
  return (data ?? []) as ClienteDelEquipo[];
}

/** Una ficha del equipo. `comision_pct` viene con valor solo en la propia. */
export interface FichaDelEquipo {
  id: string;
  name: string;
  comision_pct: number | null;
  es_la_tuya: boolean;
}

export async function getEquipoFichas(companyId: string): Promise<FichaDelEquipo[]> {
  if (demoActivo()) return [];
  const { data, error } = await supabase().rpc('equipo_fichas', { p_company: companyId });
  if (error) throw error;
  return (data ?? []) as FichaDelEquipo[];
}

/** El catálogo como lo recibe el equipo: las filas de `catalog`, ya recortadas para el empleado. */
export async function getCatalogoDelEquipo(companyId: string): Promise<CatalogRow[]> {
  if (demoActivo()) return [];
  const { data, error } = await supabase().rpc('catalogo_del_equipo', { p_company: companyId });
  if (error) throw error;
  return (data ?? []) as CatalogRow[];
}

/**
 * Las plazas en grupos semanales (academia). Sin fechas: una inscripción no es
 * de un día, es de un periodo. Tras el corte el RLS le da al empleado las
 * suyas y las «sin asignar», que en una academia hoy son todas.
 */
export async function getInscripcionesVivas(companyId: string): Promise<AppointmentRow[]> {
  if (demoActivo()) return [];
  const { data, error } = await supabase()
    .from('appointments')
    .select('*')
    .eq('company_id', companyId)
    .like('slot_start', 'sched:%')
    .in('status', ['confirmed', 'pending_payment'])
    .limit(2000);
  if (error) throw error;
  return (data ?? []) as AppointmentRow[];
}

/* ── La compañía ────────────────────────────────────────────────────────── */

export interface Compania extends CompanyRow {
  horario: Horario;
  pagos: MetodoPago[];
  /** `qualifying_questions` ya parseado. Ver PreguntaObligatoria en types.ts. */
  preguntas: PreguntaObligatoria[];
  /** `ask_employee` como boolean. Solo significa algo en modo appointment. */
  pideEmpleado: boolean;
}

export async function getCompania(companyId: string): Promise<Compania | null> {
  const { data, error } = await supabase()
    .from('companies')
    .select('*')
    .eq('id', companyId)
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;

  const row = data as CompanyRow;
  return {
    ...row,
    /**
     * ⚠️ En demo se impone un horario, y el resto de la compañía se deja REAL.
     *
     * El nombre y el `business_mode` tienen que ser los suyos: la demo es de su
     * negocio, no de uno inventado. Pero el horario sí se sustituye —siempre, no
     * solo si está vacío— porque la rejilla de la agenda se construye a partir de
     * él, y una demo con la rejilla vacía porque el negocio real cierra los
     * martes no enseña nada.
     *
     * Es seguro precisamente porque en demo no se puede guardar: si alguien abre
     * Ajustes y le da a Guardar, `useComando()` lo rechaza.
     */
    horario: demoActivo() ? horarioDemo() : json<Horario>(row.schedule, {}),
    pagos: json<MetodoPago[]>(row.payment_methods, []),
    /**
     * Si el texto viene corrupto, json() devuelve []. Es lo correcto aquí: una
     * lista vacía es "sin filtros", que es el estado por defecto de un negocio
     * recién dado de alta. Lo que NO se puede hacer es dejar la pantalla en
     * blanco por un JSON que el panel no escribió.
     */
    preguntas: json<PreguntaObligatoria[]>(row.qualifying_questions, []),
    pideEmpleado: bool(row.ask_employee),
  };
}

/* ── Leads ──────────────────────────────────────────────────────────────── */

export interface Lead extends LeadRow {
  botActivo: boolean;
  enManual: boolean;
  creado: Date | null;
  /**
   * `custom_data` ya parseado: lo que el bot fue recogiendo por el camino.
   *
   * Las claves las decide quien configura las preguntas obligatorias
   * (`field_key` de cada PreguntaObligatoria), así que aquí no se pueden
   * conocer de antemano ni traducir: se enseñan tal cual las escribió el dueño.
   */
  datos: Record<string, string>;
}

export async function getLeads(companyId: string, limite = 500): Promise<Lead[]> {
  if (demoActivo()) return leadsDemo(companyId).slice(0, limite);
  const { data, error } = await supabase()
    .from('leads')
    .select('*')
    .eq('company_id', companyId)
    .order('created_at', { ascending: false })
    .limit(limite);
  if (error) throw error;

  return ((data ?? []) as LeadRow[]).map(aLead);
}

function aLead(l: LeadRow): Lead {
  return {
    ...l,
    // Por defecto true: un lead recién espejado sin el campo lo atiende el bot.
    botActivo: bool(l.bot_active, true),
    enManual: !bool(l.bot_active, true),
    creado: fecha(l.created_ts),
    // Se normaliza a string: el bot guarda números y booleanos tal cual salen
    // de la conversación, y una tabla no puede pintar un objeto.
    //
    // ⚠️ Las claves que empiezan por «_» son memoria interna del bot
    // (`_grupos_ofrecidos`, `_alumnos`): JSON para el modelo, no datos del
    // cliente. Salían en crudo en la ficha y en la columna «Datos». No se
    // borran —editar la ficha solo envía lo que cambió—, solo no se enseñan.
    datos: Object.fromEntries(
      Object.entries(json<Record<string, unknown>>(l.custom_data, {}))
        .filter(([k]) => !k.startsWith('_'))
        .map(([k, v]) => [
        k,
        typeof v === 'string' ? v : JSON.stringify(v),
      ]),
    ),
  };
}

/** Una conversación de la bandeja: el lead y lo último que se dijo en ella. */
export interface Conversacion extends Lead {
  /** Texto del último mensaje, de quien sea. Con un adjunto sin texto, qué se mandó. */
  ultimoMensaje: string;
  /** Cuándo. Sin mensajes, cuándo se creó el lead. Es lo que ordena la bandeja. */
  ultimoAt: Date | null;
  /** Quién escribió ese último mensaje: 'user' (el cliente), 'assistant' (Mia) u 'owner' (el negocio). */
  ultimoRol: string | null;
}

const RESUMEN_ADJUNTO: Record<string, string> = {
  image: '📷 Foto',
  video: '🎥 Vídeo',
  audio: '🎤 Audio',
  document: '📄 Documento',
  sticker: 'Sticker',
};

/**
 * La bandeja de Mensajes: los leads con su último mensaje, lo más reciente
 * arriba.
 *
 * ⚠️ `leads.last_message` NO EXISTE EN SUPABASE. El bot lo calcula al vuelo en
 * su propia API, y el espejo sube la tabla tal cual, sin él: la vista previa
 * de cada conversación salía siempre vacía, y la lista iba ordenada por el día
 * en que se creó el lead, no por quién escribió último. Una conversación de
 * hace un año que acaba de recibir un mensaje se quedaba abajo del todo.
 *
 * El último mensaje sale EMBEBIDO en la misma consulta (una fila de
 * `messages` por lead, la más reciente), así que es una ida y vuelta, no una
 * por conversación. `messages(*)` y no una lista de columnas: las del adjunto
 * llegan con una migración del bot, y nombrarlas antes tumbaría la consulta.
 */
export async function getConversaciones(companyId: string, limite = 500): Promise<Conversacion[]> {
  if (demoActivo()) {
    return leadsDemo(companyId)
      .slice(0, limite)
      .map((l) => ({ ...l, ultimoMensaje: l.last_message ?? '', ultimoAt: l.creado, ultimoRol: null }));
  }
  const { data, error } = await supabase()
    .from('leads')
    .select('*, messages(*)')
    .eq('company_id', companyId)
    .order('created_at', { ascending: false })
    .order('created_at', { referencedTable: 'messages', ascending: false })
    // Dos y no uno: el mensaje del cliente y la respuesta de Mia llevan el mismo segundo (ultimoDe).
    .limit(2, { referencedTable: 'messages' })
    .limit(limite);
  if (error) throw error;

  return ((data ?? []) as (LeadRow & { messages?: MessageRow[] })[])
    .map(({ messages, ...fila }) => {
      const lead = aLead(fila);
      const ultimo = ultimoDe(messages);
      const texto =
        ultimo?.content?.trim() || (ultimo?.media_type ? RESUMEN_ADJUNTO[ultimo.media_type] ?? '' : '');
      return {
        ...lead,
        ultimoMensaje: texto,
        ultimoAt: ultimo ? fecha(ultimo.created_ts) : lead.creado,
        ultimoRol: ultimo?.role ?? null,
      };
    })
    .sort((a, b) => (b.ultimoAt?.getTime() ?? 0) - (a.ultimoAt?.getTime() ?? 0));
}

export interface ChatPorAtender {
  id: string;
  nombre: string;
  phone: string;
  motivo: string;
  ultimoMensaje: string;
  ultimoAt: Date | null;
  /** Nos pasaron el contacto de otra persona (el dueño) y falta escribirle (lib/panel/atender). */
  contacto?: ContactoPasado;
}

/**
 * Los chats que esperan respuesta de una persona (lib/panel/atender), el que más lleva esperando
 * primero. Para el aviso de «Lo que necesita atención» y la tarjeta del inicio: solo las columnas
 * que hacen falta y el último mensaje de cada lead, en una ida y vuelta más la de escalaciones.
 */
export async function getPorAtender(companyId: string): Promise<ChatPorAtender[]> {
  if (demoActivo()) return [];
  const sb = supabase();
  const [leads, esc] = await Promise.all([
    sb.from('leads')
      .select('id, name, phone, notas_salon, bot_active, messages(role, content, media_type, created_at, created_ts)')
      .eq('company_id', companyId)
      .order('created_at', { referencedTable: 'messages', ascending: false })
      .limit(2, { referencedTable: 'messages' })
      .limit(1000),
    sb.from('escalations').select('id, lead_id, kind, status, detail').eq('company_id', companyId).eq('status', 'pending'),
  ]);
  if (leads.error) throw leads.error;
  const pendientes = (esc.data ?? []) as { id: string; lead_id: string | null; kind: string; status: string; detail: string }[];
  const porLead = escalacionesPorLead(pendientes);
  const contactos = contactosPorLead(pendientes);
  const ahora = Date.now();
  type Fila = Pick<LeadRow, 'id' | 'name' | 'phone' | 'notas_salon' | 'bot_active'> & {
    messages?: Pick<MessageRow, 'role' | 'content' | 'media_type' | 'created_at' | 'created_ts'>[];
  };
  const salida: ChatPorAtender[] = [];
  for (const l of (leads.data ?? []) as unknown as Fila[]) {
    const ultimo = ultimoDe(l.messages);
    const ultimoAt = ultimo ? fecha(ultimo.created_ts) : null;
    const contacto = contactos.get(l.id)?.[0];
    const motivo = contacto
      ? motivoContacto(contacto, telefonoLegible)
      : motivoParaAtender(
          { ultimoRol: ultimo?.role ?? null, ultimoAt, botActivo: bool(l.bot_active, true) },
          porLead.get(l.id) ?? [],
          ahora,
        );
    if (!motivo) continue;
    salida.push({
      id: l.id,
      nombre: nombreEnLista(l) || telefonoLegible(l.phone),
      phone: l.phone,
      motivo,
      ultimoMensaje: ultimo?.content?.trim() || (ultimo?.media_type ? RESUMEN_ADJUNTO[ultimo.media_type] ?? '' : ''),
      ultimoAt,
      contacto,
    });
  }
  return salida.sort((a, b) => (a.ultimoAt?.getTime() ?? 0) - (b.ultimoAt?.getTime() ?? 0));
}

/* ── Mensajes ───────────────────────────────────────────────────────────── */

export interface Mensaje extends MessageRow {
  cuando: Date | null;
}

/**
 * El chat de un lead.
 *
 * ⚠️ `messages` NO tiene company_id: su política resuelve el permiso a través
 * de `leads`. Se puede leer igual, pero no se puede filtrar por compañía
 * directamente — hay que ir siempre por el lead.
 */
export async function getMensajes(leadId: string): Promise<Mensaje[]> {
  if (demoActivo()) return mensajesDemo(leadId);
  const { data, error } = await supabase()
    .from('messages')
    // `*` a propósito: las columnas del adjunto (media_url…) llegan con una
    // migración del bot. Pedirlas por nombre antes de que existan tumba la
    // consulta entera con un 42703, y el chat se quedaría vacío.
    .select('*')
    .eq('lead_id', leadId)
    .order('created_at', { ascending: true });
  if (error) throw error;

  return ((data ?? []) as MessageRow[]).map((m) => ({ ...m, cuando: fecha(m.created_ts) }));
}

/**
 * Lo que ha llegado a un chat desde `desde` (epoch en segundos), para el
 * sondeo de la bandeja.
 *
 * `gte` y no `gt`: `created_at` va en segundos, y dos mensajes del mismo
 * segundo —el del cliente y la respuesta de Mia, que el bot guarda seguidos—
 * se perderían con `gt` si el primero ya estaba. Lo repetido se descarta al
 * juntar, por id.
 */
export async function getMensajesDesde(leadId: string, desde: number): Promise<Mensaje[]> {
  if (demoActivo()) return [];
  const { data, error } = await supabase()
    .from('messages')
    .select('*')
    .eq('lead_id', leadId)
    .gte('created_at', desde)
    .order('created_at', { ascending: true });
  if (error) throw error;
  return ((data ?? []) as MessageRow[]).map((m) => ({ ...m, cuando: fecha(m.created_ts) }));
}

/**
 * Mensajes nuevos en vivo. Devuelve la función para darse de baja.
 *
 * ⚠️ SOLO FUNCIONA SI `messages` ESTÁ EN LA PUBLICACIÓN `supabase_realtime`, y
 * según las migraciones no lo está (solo commands, sync_state e instances). El
 * canal se suscribe sin error y no llega ningún evento. Por eso la bandeja
 * además sondea (ver mensajes/page.tsx), y scripts/realtime-mensajes.sql es lo
 * que hay que ejecutar para que esto funcione de verdad.
 */
export function escucharMensajes(leadId: string, alLlegar: (m: Mensaje) => void): () => void {
  const sb = supabase();
  const canal = sb
    .channel(`chat-${leadId}`)
    .on(
      'postgres_changes',
      { event: 'INSERT', schema: 'public', table: 'messages', filter: `lead_id=eq.${leadId}` },
      ({ new: fila }: { new: Record<string, unknown> }) => {
        const m = fila as unknown as MessageRow;
        alLlegar({ ...m, cuando: fecha(m.created_ts) });
      },
    )
    .subscribe();

  return () => {
    void sb.removeChannel(canal);
  };
}

/* ── Catálogo ───────────────────────────────────────────────────────────── */

export interface ItemCatalogo extends CatalogRow {
  activo: boolean;
  paquete: string[];
}

export async function getCatalogo(companyId: string): Promise<ItemCatalogo[]> {
  if (demoActivo()) return catalogoDemo(companyId);
  const { data, error } = await supabase()
    .from('catalog')
    .select('*')
    .eq('company_id', companyId)
    .order('sort_order', { ascending: true });
  if (error) throw error;

  return ((data ?? []) as CatalogRow[]).map((c) => ({
    ...c,
    activo: bool(c.is_active, true),
    paquete: json<string[]>(c.package_services, []),
  }));
}

/**
 * Las fotos y vídeos de un producto, en el orden en que el bot los usaría.
 *
 * ⚠️ LOS DOS `order` HACEN FALTA, Y EN ESTE ORDEN. La marcada manda; entre las
 * demás decide el orden de subida. Si el panel ordenara solo por `sort_order`,
 * enseñaría una lista que no es la que el bot recorre y el dueño volvería a
 * creer que sale una foto distinta de la que sale — que es el bug que trajo
 * todo esto: en una tienda de ropa se estaba mandando la ESPALDA de la
 * camiseta porque se subió primero.
 *
 * ⚠️ Se filtra por `catalog_id`, no por `product_name`: esa columna es una
 * etiqueta heredada que se queda obsoleta en cuanto se renombra el producto.
 */
export async function getMediosCatalogo(catalogId: string): Promise<CatalogMediaRow[]> {
  const { data, error } = await supabase()
    .from('catalog_media')
    .select('*')
    .eq('catalog_id', catalogId)
    .order('is_primary', { ascending: false })
    .order('sort_order', { ascending: true });
  if (error) throw error;
  return (data ?? []) as CatalogMediaRow[];
}

/**
 * Lo mismo para VARIOS productos de una vez, que es lo que necesita la lista.
 *
 * Una consulta y no una por ítem: con treinta productos serían treinta viajes,
 * y la pantalla tardaría un segundo largo en pintar las miniaturas.
 */
export async function getMediosDeVarios(
  catalogIds: string[],
): Promise<Record<string, CatalogMediaRow[]>> {
  if (demoActivo()) return mediosDemo();
  if (!catalogIds.length) return {};
  const { data, error } = await supabase()
    .from('catalog_media')
    .select('*')
    .in('catalog_id', catalogIds)
    .order('is_primary', { ascending: false })
    .order('sort_order', { ascending: true });
  if (error) throw error;

  const porItem: Record<string, CatalogMediaRow[]> = {};
  for (const m of (data ?? []) as CatalogMediaRow[]) {
    (porItem[m.catalog_id] ??= []).push(m);
  }
  return porItem;
}

/* ── Citas ──────────────────────────────────────────────────────────────── */

export interface Cita extends AppointmentRow {
  /** `slot_start` parseado. null en recurrentes ("sched:manana") o si viene raro. */
  inicio: Date | null;
  /** true si es una plaza de un grupo semanal, no una hora concreta. */
  recurrente: boolean;
}

/**
 * `slot_start` NO es un timestamp: es texto local "2026-08-20 16:00", y en los
 * negocios recurrentes es "sched:<id>". Se parsea a mano y en hora local — con
 * `new Date("2026-08-20 16:00")` algunos navegadores lo leen como UTC y la cita
 * de las 4 de la tarde aparece a las 11 de la mañana.
 */
export function parseSlot(slot: string | null | undefined): Date | null {
  if (!slot || slot.startsWith('sched:')) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/.exec(slot);
  if (!m) return null;
  return new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
}

/**
 * Las citas puntuales y las inscripciones recurrentes, en DOS consultas.
 *
 * ⚠️ En una sola, con `order('slot_start')` y un tope, las inscripciones se
 * perdían enteras: "sched:…" ordena DESPUÉS de "2026-…" por orden ASCII, así
 * que en un negocio con más citas puntuales que el tope no llegaba ni una. Y
 * las puntuales se cortaban por el lado equivocado — con orden ascendente, el
 * tope se quedaba con las MÁS VIEJAS y dejaba fuera las de esta semana.
 *
 * Por eso: las puntuales, las más recientes (descendente) hasta el tope; las
 * recurrentes aparte, con su propio tope. Luego se devuelven en el orden de
 * siempre —puntuales de antigua a nueva, recurrentes al final—, que es del que
 * dependen las pantallas (el dashboard coge las 4 primeras futuras).
 */
export async function getCitas(companyId: string, limite = 500): Promise<Cita[]> {
  if (demoActivo()) return citasDemo(companyId).slice(0, limite);
  const sb = supabase();
  const [puntuales, recurrentes] = await Promise.all([
    sb
      .from('appointments')
      .select('*')
      .eq('company_id', companyId)
      .not('slot_start', 'like', 'sched:%')
      .order('slot_start', { ascending: false })
      .limit(limite),
    sb
      .from('appointments')
      .select('*')
      .eq('company_id', companyId)
      .like('slot_start', 'sched:%')
      .order('created_at', { ascending: false })
      .limit(limite),
  ]);
  if (puntuales.error) throw puntuales.error;
  if (recurrentes.error) throw recurrentes.error;

  const filas = [
    ...((puntuales.data ?? []) as AppointmentRow[]).reverse(),
    ...((recurrentes.data ?? []) as AppointmentRow[]),
  ];
  return filas.map((a) => ({
    ...a,
    inicio: parseSlot(a.slot_start),
    recurrente: Boolean(a.slot_start?.startsWith('sched:')),
  }));
}

/**
 * Las citas PUNTUALES cuya hora cae en [desde, hasta] (fechas 'YYYY-MM-DD',
 * ambas incluidas), para comisiones y caja.
 *
 * Aparte de `getCitas` porque aquella trae las 500 más recientes: en una
 * barbería con movimiento, una quincena entera puede no caber, y una comisión
 * calculada sobre citas que faltan sale baja sin que nada lo diga. Aquí se
 * acota por fecha y se pagina hasta el final.
 *
 * `slot_start` es texto "YYYY-MM-DD HH:MM" y se compara como texto: ordena
 * igual que como fecha. Las recurrentes ("sched:…") quedan fuera solas, porque
 * "s" va después de cualquier dígito y el `lte` las corta.
 */
export async function getCitasDelPeriodo(companyId: string, desde: string, hasta: string): Promise<Cita[]> {
  if (demoActivo()) return [];
  const sb = supabase();
  const filas: AppointmentRow[] = [];
  const PAGINA = 1000;
  for (let desdeFila = 0; ; desdeFila += PAGINA) {
    const { data, error } = await sb
      .from('appointments')
      .select('*')
      .eq('company_id', companyId)
      .gte('slot_start', desde)
      .lte('slot_start', `${hasta} 23:59`)
      .order('slot_start', { ascending: true })
      .range(desdeFila, desdeFila + PAGINA - 1);
    if (error) throw error;
    filas.push(...((data ?? []) as AppointmentRow[]));
    if ((data ?? []).length < PAGINA) break;
  }
  return filas.map((a) => ({ ...a, inicio: parseSlot(a.slot_start), recurrente: false }));
}

/**
 * Las citas puntuales de UN día, para «Agenda de hoy» del inicio (21-nov-2026).
 *
 * El inicio usaba `getCitas` (las 500 más recientes, con todas sus columnas) cada minuto para
 * enseñar las de hoy: unas mil filas por minuto en un negocio con movimiento. Esto trae solo
 * las de ese día. En la demo, las de la demo de ese día.
 */
export async function getCitasDeHoy(companyId: string, dia: string): Promise<Cita[]> {
  if (demoActivo()) return citasDemo(companyId).filter((c) => c.slot_start?.startsWith(dia));
  return getCitasDelPeriodo(companyId, dia, dia);
}

/**
 * Nombre (o teléfono) de unos leads, por id: solo los que hacen falta en pantalla.
 * En tandas de 100, por el largo de la URL (ver getServiciosDeCitas).
 */
export async function getNombresDeLeads(companyId: string, ids: string[]): Promise<Map<string, string>> {
  const unicos = [...new Set(ids.filter(Boolean))];
  if (demoActivo()) {
    const quiero = new Set(unicos);
    return new Map(leadsDemo(companyId).filter((l) => quiero.has(l.id)).map((l) => [l.id, l.name || l.phone]));
  }
  const nombres = new Map<string, string>();
  if (!unicos.length) return nombres;
  const sb = supabase();
  for (let i = 0; i < unicos.length; i += 100) {
    const { data, error } = await sb.from('leads').select('id, name, phone').eq('company_id', companyId).in('id', unicos.slice(i, i + 100));
    if (error) throw error;
    for (const l of (data ?? []) as { id: string; name: string | null; phone: string | null }[]) {
      nombres.set(l.id, l.name || l.phone || '');
    }
  }
  return nombres;
}

/**
 * Las líneas de servicio de unas citas: qué se hizo en cada una y a qué precio.
 * Es de donde sale la comisión, línea a línea (ver lib/panel/comisiones.ts).
 *
 * En tandas de 100 ids: un `in` con cientos de ids no cabe en la URL de la
 * petición y falla entero.
 */
export async function getServiciosDeCitas(ids: string[]): Promise<AppointmentServiceRow[]> {
  if (demoActivo() || ids.length === 0) return [];
  const sb = supabase();
  const tandas: string[][] = [];
  for (let i = 0; i < ids.length; i += 100) tandas.push(ids.slice(i, i + 100));
  const respuestas = await Promise.all(
    tandas.map((t) => sb.from('appointment_services').select('*').in('appointment_id', t)),
  );
  const lineas: AppointmentServiceRow[] = [];
  for (const r of respuestas) {
    if (r.error) throw r.error;
    lineas.push(
      ...((r.data ?? []) as AppointmentServiceRow[]).map((l) => ({ ...l, price: Number(l.price ?? 0) })),
    );
  }
  return lineas;
}

/**
 * La tarifa con la que se congeló cada línea al completarse su cita (0011). Solo
 * la piden las dos pantallas de comisiones.
 *
 * Si la 0011 aún no está aplicada, la tabla no existe: devuelve vacío y la
 * comisión sale con la tarifa de hoy, como antes. Mismas tandas de 100 que arriba.
 */
export async function getComisionesCongeladas(ids: string[]): Promise<ComisionCongeladaRow[]> {
  if (demoActivo() || ids.length === 0) return [];
  const sb = supabase();
  const tandas: string[][] = [];
  for (let i = 0; i < ids.length; i += 100) tandas.push(ids.slice(i, i + 100));
  const respuestas = await Promise.all(
    tandas.map((t) =>
      sb
        .from('comisiones_congeladas')
        .select('linea_id, appointment_id, employee_id, regla, valor')
        .in('appointment_id', t),
    ),
  );
  const filas: ComisionCongeladaRow[] = [];
  for (const r of respuestas) {
    if (r.error) {
      // 42P01 (Postgres) / PGRST205 (PostgREST): la tabla todavía no existe.
      if (r.error.code === '42P01' || r.error.code === 'PGRST205') return [];
      throw r.error;
    }
    filas.push(
      ...((r.data ?? []) as ComisionCongeladaRow[]).map((f) => ({
        ...f,
        valor: f.valor === null ? null : Number(f.valor),
      })),
    );
  }
  return filas;
}

/**
 * Las ventas de inscripciones con su saldo, por lead. Junta las tres piezas que
 * hacen falta —inscripciones vivas, su precio congelado y los pagos— y deja la
 * cuenta a lib/panel/saldo.ts, que es copia de la del bot.
 *
 * Recibe las citas ya cargadas (Agenda, Caja y Mensajes las tienen) para no
 * pedirlas dos veces. Los pagos de pedidos se descartan aquí mismo.
 */
export async function getVentas(
  companyId: string,
  citas: Pick<AppointmentRow, 'id' | 'lead_id' | 'status' | 'slot_start' | 'created_at' | 'service' | 'beneficiario'>[],
): Promise<Map<string, VentaLead>> {
  const vivas = citas.filter(esInscripcionViva);
  if (demoActivo() || vivas.length === 0) return new Map();
  const [lineas, pagos] = await Promise.all([
    getServiciosDeCitas(vivas.map((c) => c.id)),
    supabase()
      .from('pending_payments')
      .select('id, lead_id, company_id, amount, operation_id, verified, created_at, order_id, appointment_id')
      .eq('company_id', companyId)
      .in('lead_id', [...new Set(vivas.map((c) => c.lead_id))])
      .or('order_id.is.null,order_id.eq.')
      .limit(2000),
  ]);
  if (pagos.error) throw pagos.error;
  const filas = ((pagos.data ?? []) as PendingPaymentRow[]).map((p) => ({ ...p, amount: Number(p.amount ?? 0) }));
  return ventasPorLead(vivas, lineas, filas);
}

/**
 * Lo pagado de cada cita PUNTUAL con pagos asociados, contra el total de sus
 * líneas: lo pagado a cuenta («Por cobrar · S/ 30 de S/ 80»). Ver lib/panel/adelantos.ts.
 *
 * Una consulta por los pagos con cita del negocio (pocos: son vouchers y
 * cobros con importe) y las líneas solo de las citas que tienen alguno.
 */
export async function getPagosDeCitas(
  companyId: string,
  citas: Pick<AppointmentRow, 'id' | 'slot_start'>[],
): Promise<Map<string, Saldo>> {
  if (demoActivo()) return new Map();
  const { data, error } = await supabase()
    .from('pending_payments')
    .select('appointment_id, amount')
    .eq('company_id', companyId)
    .neq('appointment_id', '')
    .limit(5000);
  if (error) throw error;
  const pagos = (data ?? []) as { appointment_id: string; amount: number | string | null }[];
  const conPago = new Set(pagos.map((p) => p.appointment_id));
  const suyas = citas.filter((c) => conPago.has(c.id) && esPuntual(c.slot_start));
  if (suyas.length === 0) return new Map();
  const lineas = await getServiciosDeCitas(suyas.map((c) => c.id));
  return pagosDeCitas(suyas, lineas, pagos.map((p) => ({ appointment_id: p.appointment_id, amount: Number(p.amount ?? 0) })));
}

/**
 * El dinero con importe de un día para la Caja (ver entradasDelDia en
 * lib/panel/dinero.ts): los pagos hechos ESE día (hora de Lima), cuáles de las
 * citas/pedidos del día tienen algún pago con importe —de cualquier día, para
 * no sumar también su precio— y el método de cada pago.
 *
 * `pending_payments` no guarda método: se toma de la cita (`metodo_pago`) o del
 * pedido (`payment_method`) al que va enganchado.
 *
 * Para separar lo que entra A CUENTA (lib/panel/dinero.ts) trae además, de cada
 * cita con pagos, si es puntual y quién la dio por cobrada (`citaDePago`), cuánto
 * lleva pagado cada cita del día (`pagadoPorCita`) y, de cada pago del día, el
 * saldo de lo que paga (`saldoDePago`): su cita puntual, o la VENTA de
 * inscripciones del lead (saldo.ts). Saldo > 0 = sigue por cobrar.
 */
export async function getPagosCaja(
  companyId: string,
  dia: string,
  movimientos: Pick<MovimientoRow, 'fuente' | 'movimiento_id'>[],
): Promise<{
  pagosDelDia: PendingPaymentRow[];
  conPagoConImporte: Set<string>;
  metodoCita: Map<string, string>;
  metodoPedido: Map<string, string>;
  citaDePago: Map<string, { slot_start: string; pagado_por: string; service: string }>;
  pagadoPorCita: Map<string, number>;
  saldoDePago: Map<string, Saldo>;
}> {
  const vacio = {
    pagosDelDia: [],
    conPagoConImporte: new Set<string>(),
    metodoCita: new Map(),
    metodoPedido: new Map(),
    citaDePago: new Map(),
    pagadoPorCita: new Map(),
    saldoDePago: new Map(),
  };
  if (demoActivo()) return vacio;
  const sb = supabase();
  // El día en hora de Lima (UTC-5, sin horario de verano), en epoch segundos.
  const desde = Math.floor(new Date(`${dia}T00:00:00-05:00`).getTime() / 1000);
  const hasta = desde + 86400;
  const citas = movimientos.filter((m) => m.fuente === 'appointment').map((m) => m.movimiento_id);
  const pedidos = movimientos.filter((m) => m.fuente === 'order').map((m) => m.movimiento_id);
  const columnas = 'id, lead_id, company_id, amount, operation_id, verified, created_at, order_id, appointment_id';

  const [delDia, deCitas, dePedidos] = await Promise.all([
    sb.from('pending_payments').select(columnas).eq('company_id', companyId).gte('created_at', desde).lt('created_at', hasta),
    citas.length
      ? sb.from('pending_payments').select('appointment_id, amount').eq('company_id', companyId).in('appointment_id', citas.slice(0, 300))
      : Promise.resolve({ data: [], error: null }),
    pedidos.length
      ? sb.from('pending_payments').select('order_id').eq('company_id', companyId).in('order_id', pedidos.slice(0, 300))
      : Promise.resolve({ data: [], error: null }),
  ]);
  for (const r of [delDia, deCitas, dePedidos]) if (r.error) throw r.error;

  const pagosDelDia = ((delDia.data ?? []) as PendingPaymentRow[]).map((p) => ({ ...p, amount: Number(p.amount ?? 0) }));
  const pagosCitasDelDia = (deCitas.data ?? []) as { appointment_id: string; amount: number | string | null }[];
  const pagadoPorCita = new Map<string, number>();
  for (const p of pagosCitasDelDia) pagadoPorCita.set(p.appointment_id, (pagadoPorCita.get(p.appointment_id) ?? 0) + Number(p.amount ?? 0));
  const conPagoConImporte = new Set<string>([
    ...pagosCitasDelDia.map((p) => `appointment:${p.appointment_id}`),
    ...((dePedidos.data ?? []) as { order_id: string }[]).map((p) => `order:${p.order_id}`),
  ]);

  // El método de cada pago del día, de su cita o su pedido.
  const idsCita = [...new Set(pagosDelDia.map((p) => p.appointment_id).filter((x): x is string => !!x))];
  const idsPedido = [...new Set(pagosDelDia.map((p) => p.order_id).filter((x): x is string => !!x))];
  const [mc, mp] = await Promise.all([
    idsCita.length
      ? sb.from('appointments').select('id, metodo_pago, slot_start, pagado_por, service').in('id', idsCita)
      : Promise.resolve({ data: [], error: null }),
    idsPedido.length
      ? sb.from('orders').select('id, payment_method').in('id', idsPedido)
      : Promise.resolve({ data: [], error: null }),
  ]);
  if (mc.error) throw mc.error;
  const citasDePagos = (mc.data ?? []) as { id: string; metodo_pago: string | null; slot_start: string; pagado_por: string | null; service: string | null }[];

  // Cuánto falta de lo que paga cada pago del día: su cita puntual, o la venta de inscripciones del lead.
  const puntuales = citasDePagos.filter((c) => esPuntual(c.slot_start));
  const idsPuntuales = new Set(puntuales.map((c) => c.id));
  const leadsVenta = [
    ...new Set(pagosDelDia.filter((p) => !p.order_id && !idsPuntuales.has(p.appointment_id ?? '')).map((p) => p.lead_id)),
  ];
  const [lineasP, pagosP, ins] = await Promise.all([
    getServiciosDeCitas([...idsPuntuales]),
    idsPuntuales.size
      ? sb.from('pending_payments').select('appointment_id, amount').eq('company_id', companyId).in('appointment_id', [...idsPuntuales])
      : Promise.resolve({ data: [], error: null }),
    leadsVenta.length
      ? sb
          .from('appointments')
          .select('id, lead_id, status, slot_start, created_at, service, beneficiario')
          .eq('company_id', companyId)
          .in('lead_id', leadsVenta.slice(0, 200))
          .like('slot_start', 'sched:%')
      : Promise.resolve({ data: [], error: null }),
  ]);
  if (pagosP.error) throw pagosP.error;
  if (ins.error) throw ins.error;
  const saldoPuntual = pagosDeCitas(
    puntuales,
    lineasP,
    ((pagosP.data ?? []) as { appointment_id: string; amount: number | string | null }[]).map((p) => ({
      appointment_id: p.appointment_id,
      amount: Number(p.amount ?? 0),
    })),
  );
  const inscripciones = (ins.data ?? []) as AppointmentRow[];
  const ventas = inscripciones.length ? await getVentas(companyId, inscripciones) : new Map<string, VentaLead>();
  const saldoDePago = new Map<string, Saldo>();
  for (const p of pagosDelDia) {
    const deCita = p.appointment_id ? saldoPuntual.get(p.appointment_id) : undefined;
    if (deCita) {
      saldoDePago.set(p.id, deCita);
      continue;
    }
    const venta = ventas.get(p.lead_id);
    if (venta?.pagos.some((x) => x.id === p.id)) saldoDePago.set(p.id, venta.saldo);
  }

  return {
    saldoDePago,
    pagosDelDia,
    conPagoConImporte,
    citaDePago: new Map(citasDePagos.map((c) => [c.id, { slot_start: c.slot_start, pagado_por: c.pagado_por ?? '', service: c.service ?? '' }])),
    pagadoPorCita,
    metodoCita: new Map(citasDePagos.map((c) => [c.id, c.metodo_pago ?? ''])),
    metodoPedido: new Map(((mp.data ?? []) as { id: string; payment_method: string | null }[]).map((o) => [o.id, o.payment_method ?? ''])),
  };
}

/** Los gastos apuntados un día, para la caja. `importe` pasa por Number(): puede llegar como texto. */
export async function getGastos(companyId: string, fecha: string): Promise<GastoRow[]> {
  if (demoActivo()) return [];
  const { data, error } = await supabase()
    .from('gastos')
    .select('*')
    .eq('company_id', companyId)
    .eq('fecha', fecha)
    .order('created_at', { ascending: true });
  if (error) throw error;
  return ((data ?? []) as GastoRow[]).map((g) => ({ ...g, importe: Number(g.importe ?? 0) }));
}

/* ── Pedidos ────────────────────────────────────────────────────────────── */

export interface Pedido extends OrderRow {
  articulos: ItemPedido[];
  creado: Date | null;
}

/** Conteo completo para el dashboard; no depende del límite de las listas. */
export async function getPendientesDePago(companyId: string, conCitas: boolean): Promise<number> {
  if (demoActivo()) {
    return conCitas
      ? citasDemo(companyId).filter((c) => c.status === 'pending_payment').length
      : pedidosDemo(companyId).filter((p) => p.status === 'pending').length;
  }
  const { count, error } = await supabase()
    .from(conCitas ? 'appointments' : 'orders')
    .select('id', { count: 'exact', head: true })
    .eq('company_id', companyId)
    .eq('status', conCitas ? 'pending_payment' : 'pending');
  if (error) throw error;
  return count ?? 0;
}

export async function getPedidos(companyId: string, limite = 500): Promise<Pedido[]> {
  if (demoActivo()) return pedidosDemo(companyId).slice(0, limite);
  const { data, error } = await supabase()
    .from('orders')
    .select('*')
    .eq('company_id', companyId)
    .order('created_at', { ascending: false })
    .limit(limite);
  if (error) throw error;

  return ((data ?? []) as OrderRow[]).map((o) => ({
    ...o,
    articulos: json<ItemPedido[]>(o.items, []),
    creado: fecha(o.created_ts),
  }));
}

/* ── Escalaciones ───────────────────────────────────────────────────────── */

export interface Escalacion extends EscalationRow {
  detalle: Record<string, unknown>;
  creada: Date | null;
}

export async function getEscalaciones(companyId: string): Promise<Escalacion[]> {
  const { data, error } = await supabase()
    .from('escalations')
    .select('*')
    .eq('company_id', companyId)
    .order('created_at', { ascending: false });
  if (error) throw error;

  return ((data ?? []) as EscalationRow[]).map((e) => ({
    ...e,
    detalle: json<Record<string, unknown>>(e.detail, {}),
    creada: fecha(e.created_ts),
  }));
}

/**
 * Cómo atiende Mia en este negocio (bot 0049). Lo usa Mensajes: con «Lo
 * contestas tú» Mia no responde aunque el lead tenga el bot encendido, así que
 * el cuadro de escribir no se bloquea. Sin la columna (espejo anterior a la
 * 0049) o sin respuesta, 'cierra': lo de siempre.
 */
export async function getModoAtencion(companyId: string): Promise<ModoAtencion> {
  const { data, error } = await supabase()
    .from('companies')
    .select('modo_atencion')
    .eq('id', companyId)
    .maybeSingle();
  if (error) return 'cierra';
  return leerModoAtencion((data as { modo_atencion?: string | null } | null)?.modo_atencion);
}

/* ── Huecos de conocimiento: lo que Mia no supo contestar ───────────────── */

export interface Hueco {
  id: string;
  /** Lo que escribió el cliente, tal cual, recortado a 300 caracteres. */
  pregunta: string;
  /** '' = pregunta del negocio en general, no de una ficha del catálogo. */
  producto: string;
  creado: Date | null;
}

/**
 * Cada vez que Mia admite que no tiene un dato en vez de inventárselo, escribe
 * un evento `KNOWLEDGE_GAP` en `conversation_events`. Aquí se leen y se
 * parsean; el agrupado por producto y por parecido entre preguntas vive en
 * lib/panel/huecos.ts, que es quien decide qué se enseña.
 */
export async function getHuecos(companyId: string, desde: string): Promise<Hueco[]> {
  if (demoActivo()) return huecosDemo(desde);
  const { data, error } = await supabase()
    .from('conversation_events')
    .select('id, payload, created_ts')
    .eq('company_id', companyId)
    .eq('event_type', 'KNOWLEDGE_GAP')
    .gte('created_ts', desde)
    .order('created_at', { ascending: false })
    .limit(3000);
  if (error) throw error;

  return ((data ?? []) as { id: string; payload: string | null; created_ts: string | null }[])
    .map((e) => {
      const p = json<{ pregunta?: string; producto?: string }>(e.payload, {});
      return {
        id: e.id,
        pregunta: (p.pregunta ?? '').trim(),
        producto: (p.producto ?? '').trim(),
        creado: fecha(e.created_ts),
      };
    })
    // Un evento sin pregunta no dice nada — no debería pasar, pero no es
    // motivo para que la pantalla enseñe una fila en blanco.
    .filter((h) => h.pregunta);
}

/* ── Trabajadores ───────────────────────────────────────────────────────── */

export interface Trabajador extends EmployeeRow {
  activo: boolean;
  horario: Horario;
}

export async function getTrabajadores(companyId: string): Promise<Trabajador[]> {
  if (demoActivo()) return trabajadoresDemo(companyId);
  const { data, error } = await supabase()
    .from('employees')
    .select('*')
    .eq('company_id', companyId)
    .order('name', { ascending: true });
  if (error) throw error;

  return ((data ?? []) as EmployeeRow[]).map((e) => ({
    ...e,
    activo: bool(e.is_active, true),
    horario: json<Horario>(e.schedule, {}),
  }));
}

export async function getBloqueos(companyId: string): Promise<EmployeeBlockRow[]> {
  if (demoActivo()) return bloqueosDemo();
  const { data, error } = await supabase()
    .from('employee_blocks')
    .select('*')
    .eq('company_id', companyId);
  if (error) throw error;
  return (data ?? []) as EmployeeBlockRow[];
}

/* ── Estado de la instancia ─────────────────────────────────────────────── */

/**
 * ¿Está funcionando el bot de este cliente? El diagnóstico viene ya masticado.
 *
 * `vivo` y `wa_connected` son cosas DISTINTAS: el proceso puede estar
 * perfectamente vivo con la sesión de WhatsApp caída.
 *
 * ⚠️ `null` significa DESCONOCIDO, no "caído". Se devuelve cuando la compañía
 * todavía no tiene instancia registrada — y ahí lo correcto es no enseñar
 * nada, no encender una alarma que se quedaría puesta para siempre. Quien
 * llama tiene que distinguir los dos casos; ver components/panel/Salud.tsx.
 *
 * Por eso `maybeSingle()` y no `single()`: sin fila, `single()` devuelve error
 * PGRST116 y el caso normal de una compañía recién dada de alta se leería como
 * un fallo.
 */
export async function getSalud(companyId: string): Promise<InstanceHealthRow | null> {
  const { data, error } = await supabase()
    .from('v_instance_health')
    .select('*')
    .eq('company_id', companyId)
    .maybeSingle();
  if (error) return null;
  return (data as InstanceHealthRow) ?? null;
}

/* ── Métricas · vistas ya calculadas ────────────────────────────────────── */

/**
 * ⚠️ Todo esto se agrupa en HORA DE LIMA, no UTC. Es deliberado: una venta de
 * las 19:00 caía en el día siguiente. Las cifras no cuadran al dedillo con las
 * del bot en la franja 19:00–23:59.
 */
export async function getMetricasDiarias(
  companyId: string,
  desde: string,
  hasta: string,
): Promise<DailyMetricRow[]> {
  if (demoActivo()) return metricasDemo(companyId, desde, hasta);
  const { data, error } = await supabase()
    .from('v_daily_metrics')
    .select('*')
    .eq('company_id', companyId)
    .gte('date', desde)
    .lte('date', hasta)
    .order('date');
  if (error) throw error;
  return (data ?? []) as DailyMetricRow[];
}

export async function getLeadsPorDia(companyId: string, desde: string): Promise<PuntoDia[]> {
  if (demoActivo()) return leadsPorDiaDemo(companyId, desde);
  const { data, error } = await supabase()
    .from('v_leads_by_day')
    .select('*')
    .eq('company_id', companyId)
    .gte('date', desde)
    .order('date');
  if (error) throw error;
  return (data ?? []) as PuntoDia[];
}

/**
 * Ingresos por día de las DOS fuentes: pedidos cobrados y citas con servicios.
 *
 * ⚠️ Esto y `getPedidosPorDia` NO son lo mismo, y usar el segundo para pintar
 * "ingresos" fue el fallo que dejaba la tarjeta del dashboard en S/0 para
 * cualquier negocio de citas. Una barbería no crea pedidos: crea citas, y su
 * dinero está en `appointment_services`. Comprobado contra la base real —
 * barberia-01 tiene CERO pedidos y 447 citas por S/9205.
 *
 * Para "cuántos pedidos hubo" sigue valiendo `getPedidosPorDia`. Para dinero,
 * esta.
 */
export async function getIngresosPorDia(companyId: string, desde: string): Promise<PuntoIngreso[]> {
  if (demoActivo()) return ingresosPorDiaDemo(companyId, desde);
  const { data, error } = await supabase()
    .from('v_revenue_by_day')
    .select('*')
    .eq('company_id', companyId)
    .gte('date', desde)
    .order('date');
  if (error) throw error;
  return (data ?? []) as PuntoIngreso[];
}

export async function getPedidosPorDia(companyId: string, desde: string): Promise<PuntoPedidos[]> {
  if (demoActivo()) return pedidosPorDiaDemo(companyId, desde);
  const { data, error } = await supabase()
    .from('v_orders_by_day')
    .select('*')
    .eq('company_id', companyId)
    .gte('date', desde)
    .order('date');
  if (error) throw error;
  return (data ?? []) as PuntoPedidos[];
}

export async function getIntencionPorDia(companyId: string, desde: string): Promise<PuntoIntencion[]> {
  if (demoActivo()) return intencionPorDiaDemo(companyId, desde);
  const { data, error } = await supabase()
    .from('v_intent_by_day')
    .select('*')
    .eq('company_id', companyId)
    .gte('date', desde);
  if (error) throw error;
  return (data ?? []) as PuntoIntencion[];
}

/** Ingresos por producto. Es una RPC, no una vista. */
export async function getIngresosPorProducto(
  companyId: string,
  desde: string,
  hasta: string,
): Promise<ProductoIngreso[]> {
  if (demoActivo()) return productosDemo(companyId);
  const { data, error } = await supabase().rpc('analytics_products', {
    p_company: companyId,
    p_from: desde,
    p_to: hasta,
  });
  if (error) throw error;
  return (data ?? []) as ProductoIngreso[];
}

/* ── Movimientos · pedidos y citas en la misma forma ────────────────────── */

/**
 * Las filas de `v_movimientos` de un periodo. De aquí cuelgan comisiones, caja
 * y la ficha del cliente: una sola consulta y tres lecturas distintas de las
 * mismas filas (ver lib/panel/dinero.ts).
 *
 * Se filtra por `fecha_servicio` —cuándo se presta, no cuándo se creó— porque
 * es lo que responde a «cuánto trabajó Ana en septiembre» y a «cuánto entró
 * hoy». Las filas sin fecha de servicio caen por `fecha_creacion`, que es lo
 * único que se sabe de ellas; sin ese respaldo, una inscripción antigua sin
 * periodo calculado desaparecería de todas las cuentas sin decir nada.
 *
 * ⚠️ `importe` y `unidades` se pasan por Number() aquí: son `numeric` de
 * Postgres y el driver los puede entregar como texto. Sumar texto en
 * JavaScript concatena, y el error no se ve — solo sale un total absurdo.
 */
export async function getMovimientos(
  companyId: string,
  desde: string,
  hasta: string,
): Promise<MovimientoRow[]> {
  // Vacío en demo, no inventado: va por el company_id REAL, así que sin este
  // corte una demo enseñaría el dinero de verdad del negocio mezclado con el
  // de mentira. Ver la cabecera de este fichero.
  if (demoActivo()) return [];
  const { data, error } = await supabase()
    .from('v_movimientos')
    .select('*')
    .eq('company_id', companyId)
    .or(
      `and(fecha_servicio.gte.${desde},fecha_servicio.lte.${hasta}),` +
        `and(fecha_servicio.is.null,fecha_creacion.gte.${desde},fecha_creacion.lte.${hasta})`,
    )
    .limit(5000);
  if (error) throw error;

  return ((data ?? []) as Record<string, unknown>[]).map((m) => ({
    ...(m as unknown as MovimientoRow),
    importe: Number(m.importe ?? 0),
    unidades: Number(m.unidades ?? 0),
  }));
}

/**
 * Los movimientos de UN cliente, para su ficha. Sin ventana de fechas: lo que
 * se quiere saber ahí es qué ha dejado en total desde que existe.
 */
export async function getMovimientosDeLead(leadId: string): Promise<MovimientoRow[]> {
  if (demoActivo()) return [];
  const { data, error } = await supabase()
    .from('v_movimientos')
    .select('*')
    .eq('lead_id', leadId)
    .limit(500);
  if (error) throw error;

  return ((data ?? []) as Record<string, unknown>[]).map((m) => ({
    ...(m as unknown as MovimientoRow),
    importe: Number(m.importe ?? 0),
    unidades: Number(m.unidades ?? 0),
  }));
}

/* ── La serie temporal, con el grano que pida la pantalla ───────────────── */

/**
 * Leads, cerrados e ingresos por día, semana o mes — con los cubos VACÍOS ya
 * incluidos (`analytics_serie`, migración 0026).
 *
 * ⚠️ Es la única forma correcta de pedir una serie. Las vistas por día solo
 * traen los días con actividad y obligaban a rellenar los huecos en cada
 * pantalla; de ahí salieron dos pantallas del mismo panel con cifras distintas
 * para el mismo día.
 *
 * `cerrados` ≠ `ingresos`, y la diferencia es real: una inscripción sin pagar
 * es algo que Mia cerró y todavía no es dinero.
 */
export async function getSerie(
  companyId: string,
  desde: string,
  hasta: string,
  grano: GranoSerie,
  fecha: TipoFechaSerie = 'creacion',
): Promise<PuntoSerie[]> {
  if (demoActivo()) return serieDemo(companyId, desde, hasta, grano);
  const { data, error } = await supabase().rpc('analytics_serie', {
    p_company: companyId,
    p_from: desde,
    p_to: hasta,
    p_grain: grano,
    p_fecha: fecha,
  });
  if (error) throw error;
  // Los bigint/numeric de Postgres pueden llegar como texto según el driver.
  return ((data ?? []) as Record<string, unknown>[]).map((f) => ({
    periodo: String(f.periodo),
    fin: String(f.fin),
    parcial: Boolean(f.parcial),
    leads: Number(f.leads ?? 0),
    cerrados: Number(f.cerrados ?? 0),
    ingresos: Number(f.ingresos ?? 0),
    citas: Number(f.citas ?? 0),
    pedidos: Number(f.pedidos ?? 0),
  }));
}

/* ── Seguimientos: a quién se le escribió y en qué acabó ────────────────── */

/**
 * Los «ya le escribí» del retargeting (migración 0025).
 *
 * ⚠️ Para medir la tasa NO valen todos: solo los que ya tienen la ventana de 7
 * días cerrada. Contar los de esta semana —que todavía pueden convertir— como
 * fallos hunde la cifra sin motivo. Eso lo resuelve lib/panel/seguimientos.ts,
 * que es quien hace las cuentas.
 */
export async function getSeguimientos(companyId: string, limite = 500): Promise<SeguimientoRow[]> {
  if (demoActivo()) return seguimientosDemo(companyId);
  const { data, error } = await supabase()
    .from('seguimientos')
    .select('*')
    .eq('company_id', companyId)
    .order('enviado_at', { ascending: false })
    .limit(limite);
  if (error) throw error;
  return (data ?? []) as SeguimientoRow[];
}

/* ── Actividad por hora y día ───────────────────────────────────────────── */

/**
 * El mapa de calor del panel: 7 días × 24 horas de mensajes.
 *
 * No hay vista para esto, así que se cuenta a mano sobre `messages`. Como esa
 * tabla no tiene company_id (ver getMensajes), hay que ir por los leads, y la
 * consulta se acota a los últimos `dias` con un tope de filas: en una cuenta
 * con mucho tráfico, traerse el historial entero para pintar un heatmap sería
 * descargar megas para nada.
 */
export async function getActividad(companyId: string, dias = 7): Promise<number[][]> {
  if (demoActivo()) return actividadDemo();
  const rejilla: number[][] = Array.from({ length: 7 }, () => Array.from({ length: 24 }, () => 0));

  const { data: leads, error: e1 } = await supabase()
    .from('leads')
    .select('id')
    .eq('company_id', companyId)
    .limit(1000);
  if (e1 || !leads?.length) return rejilla;

  const desde = new Date();
  desde.setDate(desde.getDate() - dias);

  const { data, error } = await supabase()
    .from('messages')
    .select('created_ts')
    .in(
      'lead_id',
      (leads as { id: string }[]).map((l) => l.id),
    )
    .gte('created_ts', desde.toISOString())
    .limit(5000);
  if (error) return rejilla;

  for (const m of (data ?? []) as { created_ts: string | null }[]) {
    const d = fecha(m.created_ts);
    if (!d) continue;
    // Lunes primero, como en la cabecera del heatmap.
    const dia = (d.getDay() + 6) % 7;
    rejilla[dia][d.getHours()] += 1;
  }
  return rejilla;
}

/* ── Retargeting ────────────────────────────────────────────────────────── */

/**
 * ══════════════════════════════════════════════════════════════════════════
 * A QUIÉN HAY QUE ESCRIBIRLE, DE TODOS LOS NEGOCIOS A LA VEZ
 * ══════════════════════════════════════════════════════════════════════════
 *
 * ⚠️ SIN `.eq('company_id', …)`, y no es un olvido.
 *
 * Esta pantalla es GLOBAL: una sola lista ordenada por urgencia con los
 * clientes de todas las cuentas. Quien la usa lleva varias y lo que pregunta
 * es «¿a quién le escribo ahora?», no «¿cómo va la barbería?».
 *
 * El recorte lo hace el RLS de la migración 0020: un dueño ve su negocio
 * (`is_member`), y el admin de la plataforma los ve todos
 * (`es_admin_plataforma()`). Filtrar por compañía aquí solo serviría para
 * romper la vista global.
 *
 * ⚠️ SI FALTA UN NEGOCIO ENTERO, casi seguro falta la fila de
 * `platform_admins` que la 0020 deja escrita al final y que hay que insertar
 * A MANO con el UID de Supabase Auth. El RLS recorta EN SILENCIO: no hay
 * error, solo filas de menos. Es el primer sitio donde mirar antes de buscar
 * el fallo en el panel.
 *
 * El orden es el de la tabla, no uno inventado aquí: `prioridad` la calcula el
 * bot con el ranking de motivos (0 = voucher sin verificar … 99 = sin motivo).
 * A igualdad de urgencia manda el dinero, y luego lo reciente.
 */
export async function getRetargeting(): Promise<RetargetingRow[]> {
  if (demoActivo()) return retargetingDemo("demo", "Barbería Demo");
  const { data, error } = await supabase()
    .from('retargeting')
    .select('*')
    .order('prioridad')
    .order('monto', { ascending: false })
    .order('ultima_actividad', { ascending: false });
  if (error) throw error;
  return (data ?? []) as RetargetingRow[];
}

/* ── Cambios de catálogo que siguen en la cola ──────────────────────────── */

/**
 * Una fila de `commands` de las que tocan el catálogo.
 *
 * Se leen para PINTARLAS ENCIMA de lo que hay en la base (ver
 * lib/panel/pendientes.ts): el catálogo se guarda sin esperar al bot, y sin
 * esto un cambio encolado desaparecería de la pantalla al recargar la página
 * hasta que el bot lo aplicase. La cola vive en Supabase, así que sobrevive a
 * recargas, y se retira sola en cuanto el cambio llega de verdad.
 */
export interface ComandoCatalogo {
  id: string;
  type: string;
  payload: Record<string, unknown>;
  status: 'pending' | 'processing' | 'done' | 'error';
  error: string | null;
  created_at: string;
  done_at: string | null;
}

const TIPOS_CATALOGO = [
  'upsert_catalog_item',
  'delete_catalog_item',
  'upsert_catalog_media',
  'delete_catalog_media',
  'set_primary_media',
];

/**
 * Cuánto se sigue pintando encima un comando que el bot YA aplicó.
 *
 * Parece que sobra y no sobra: entre que el bot marca el comando `done` y el
 * espejo publica la fila de `catalog` pasan de 0,2 a 2,4 s (medido), a veces
 * más. Si el comando dejara de pintarse al pasar a `done`, en ese hueco la
 * pantalla volvería al valor viejo — el cambio "se deshace" delante del dueño
 * y reaparece al rato. Aplicar un comando ya aplicado es inofensivo: los
 * valores coinciden.
 */
export const VENTANA_ESPEJO_MS = 3 * 60 * 1000;

export async function getComandosCatalogo(companyId: string): Promise<ComandoCatalogo[]> {
  if (demoActivo()) return [];
  const desde = new Date(Date.now() - VENTANA_ESPEJO_MS).toISOString();
  const { data, error } = await supabase()
    .from('commands')
    .select('id, type, payload, status, error, created_at, done_at')
    .eq('company_id', companyId)
    .in('type', TIPOS_CATALOGO)
    // Lo que sigue en cola, y lo que terminó hace poco — bien o mal.
    .or(
      `status.in.(pending,processing),and(status.in.(done,error),done_at.gte."${desde}")`,
    )
    .order('created_at', { ascending: true })
    .limit(200);
  // Ante la duda, no pintar nada encima: se ve lo que hay en la base, que es
  // lo mismo que se veía antes de existir esto.
  if (error) {
    console.error('[catalogo] no se pudo leer la cola de comandos:', error);
    return [];
  }
  return (data ?? []) as ComandoCatalogo[];
}

/* ── Consumo del plan ───────────────────────────────────────────────────── */

/**
 * ¿El error es "esa tabla no existe"? Pasa mientras el bot no aplique la
 * migración 0036: PostgREST responde PGRST205 (no está en su caché de esquema)
 * y Postgres, 42P01.
 */
const faltaTabla = (e: { code?: string } | null) =>
  !!e && (e.code === 'PGRST205' || e.code === '42P01');

/**
 * El consumo de ESTE mes (hora de Lima) y el saldo de recargas vigentes.
 *
 * Devuelve `null` si las tablas aún no existen: el dashboard esconde la
 * tarjeta en vez de enseñar "0 de 300", que diría que Mia no ha atendido a
 * nadie. Un mes sin fila sí es 0 de verdad: el bot la crea con la primera
 * conversación del mes.
 */
export async function getConsumo(companyId: string): Promise<Consumo | null> {
  if (demoActivo()) return consumoDemo();

  const ahora = new Date();
  const mes = `${ahora.getFullYear()}-${String(ahora.getMonth() + 1).padStart(2, '0')}`;

  const [empresa, consumo, recargas] = await Promise.all([
    // `*` y no `plan`: pedir una columna que aún no existe da error, y pedir
    // todas simplemente no la trae.
    supabase().from('companies').select('*').eq('id', companyId).maybeSingle(),
    supabase()
      .from('consumo_mensual')
      .select('*')
      .eq('company_id', companyId)
      .eq('mes', mes)
      .maybeSingle(),
    supabase()
      .from('recargas')
      .select('conversaciones, usadas, vence_at')
      .eq('company_id', companyId)
      .gt('vence_at', ahora.toISOString()),
  ]);
  if (faltaTabla(consumo.error) || faltaTabla(recargas.error)) return null;
  if (empresa.error) throw empresa.error;
  if (consumo.error) throw consumo.error;
  if (recargas.error) throw recargas.error;

  const fila = consumo.data as ConsumoMensualRow | null;
  const saldoRecargas = ((recargas.data ?? []) as Pick<RecargaRow, 'conversaciones' | 'usadas'>[])
    .reduce((t, r) => t + Math.max(0, (r.conversaciones ?? 0) - (r.usadas ?? 0)), 0);

  const plan = (empresa.data as CompanyRow | null)?.plan;
  return {
    plan: esPlan(plan) ? plan : PLAN_POR_DEFECTO,
    mes,
    conversaciones: fila?.conversaciones ?? 0,
    deRecarga: fila?.de_recarga ?? 0,
    deGracia: fila?.de_gracia ?? 0,
    derivadas: fila?.derivadas ?? 0,
    saldoRecargas,
  };
}
