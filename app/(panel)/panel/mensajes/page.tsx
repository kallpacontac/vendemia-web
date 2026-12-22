'use client';

/**
 * ══════════════════════════════════════════════════════════════════════════
 * MENSAJES · el buzón
 * ══════════════════════════════════════════════════════════════════════════
 *
 * Es la única pantalla del panel que escribe de verdad en la conversación, y
 * las tres escrituras pasan por la cola de comandos:
 *
 *   toggle_bot         · pausar o reactivar a Mia en ESTE lead
 *   send_message       · escribirle tú al cliente por WhatsApp — en su chat
 *                        (con Mia en pausa) o, con «Nuevo», abrirle tú la
 *                        conversación a un número (Mia sigue activa y retoma
 *                        cuando conteste; ver components/panel/NuevoMensaje)
 *   resolve_escalation · cerrar algo que el bot no supo resolver
 *
 * Ninguna de las tres se pinta como hecha antes de tiempo. Lo que se ve en el
 * chat son las filas que el bot escribió y el espejo subió: si el mensaje no
 * llegó a WhatsApp, aquí tampoco aparece.
 *
 * Cómo llega lo nuevo: por Realtime al instante SI `messages` está en la
 * publicación (scripts/realtime-mensajes.sql), y en cualquier caso por sondeo
 * —el chat abierto cada 4 s, la lista cada 15 s, solo con la pestaña a la
 * vista—. Antes solo había Realtime, y como la tabla no está publicada, la
 * bandeja no se movía hasta recargar la página.
 *
 * ⚠️ `messages` no tiene company_id: su política resuelve el permiso a través
 * de `leads`, así que siempre se consulta por lead_id.
 */
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { AlertTriangle, Check, CheckCheck, ChevronLeft, Mail, MessageCircle, MessageSquarePlus, Pencil, Search, Send, Sparkles } from 'lucide-react';
import { useSesion } from '@/components/panel/Sesion';
import { useAvisar, useComando } from '@/components/panel/Avisos';
import { supabase } from '@/lib/supabase/client';
import { useCargar } from '@/components/panel/useCargar';
import { NuevoMensaje } from '@/components/panel/NuevoMensaje';
import BandejaCorreo, { porResponder, porRevisar, usePendientesCorreo, type ContactoWa, type HiloCorreo } from '@/components/panel/BandejaCorreo';
import BarraContacto from '@/components/panel/BarraContacto';
import LoQueQuedo from '@/components/panel/LoQueQuedo';
import { claveLead, contactosDeTodos, marcarContacto, sigueHecho } from '@/lib/panel/bandeja';
import { EditarLead } from '@/components/panel/EditarLead';
import { Burbuja } from '@/components/panel/Burbuja';
import { BotonAdjunto, ChipAdjunto, useAdjunto } from '@/components/panel/SelectorAdjunto';
import { useEnviarMensaje } from '@/components/panel/useEnviarMensaje';
import { useSondeo } from '@/components/panel/useSondeo';
import { TarjetaBorrador } from '@/components/panel/TarjetaBorrador';
import { getBorradores, nombreParaFirmar, porCliente } from '@/lib/panel/borradores';
import {
  escucharMensajes,
  getCitas,
  getVentas,
  getConversaciones,
  getEscalaciones,
  getMensajes,
  getMensajesDesde,
  getModoAtencion,
  getMovimientosDeLead,
  getTrabajadores,
  type Cita,
  type Conversacion,
  type Mensaje,
} from '@/lib/supabase/queries';
import { coincideContacto, colorDe, cuando, diaMes, hora, iniciales, intent, nombreEnLista, soles, telefono } from '@/lib/panel/format';
import { selloCumplido } from '@/lib/panel/confirmacion';
import {
  CONTACTO, contactosPorLead, escalacionesPorLead, leerContacto, motivoContacto, motivoParaAtender, saludoAlContacto,
  type ContactoPasado,
} from '@/lib/panel/atender';
import { esIngreso, suma } from '@/lib/panel/dinero';
import { haceCuanto, paraQuien, personasDe, separar } from '@/lib/panel/ficha';
import type { VentaLead } from '@/lib/panel/saldo';
import { SaldoDeFicha } from '@/components/panel/Saldos';
import { esAppointmentFamily } from '@/lib/panel/modo';
import { cap, vocabulario, type Vocabulario } from '@/lib/panel/vocabulario';
import type { MovimientoRow } from '@/lib/supabase/types';

type Filtro = 'atender' | 'all' | 'hot' | 'new' | 'manual' | 'por_aprobar';

/**
 * Cada cuánto se mira si hay algo nuevo, con la pestaña a la vista (ver
 * useSondeo). El chat abierto más a menudo que la lista: es donde alguien está
 * esperando una respuesta. La consulta del chat solo trae lo posterior al
 * último mensaje, así que casi siempre vuelve vacía y no pesa.
 */
const SONDEO_CHAT_MS = 4000;
const SONDEO_BANDEJA_MS = 15000;

/**
 * Añade al chat lo que falte, sin repetir y en orden. Devuelve el MISMO array
 * si no había nada nuevo, para que React no repinte ni baje el scroll por un
 * sondeo vacío.
 */
function juntar(prev: Mensaje[], nuevos: Mensaje[]): Mensaje[] {
  const ya = new Set(prev.map((m) => m.id));
  const faltan = nuevos.filter((m) => !ya.has(m.id));
  if (!faltan.length) return prev;
  // sort es estable: dos del mismo segundo conservan el orden en que llegaron.
  return [...prev, ...faltan].sort((a, b) => (a.created_at ?? 0) - (b.created_at ?? 0));
}

/** Qué pide cada escalación, dicho con las palabras de este negocio. */
function etiquetaEscalacion(kind: string, detalle: Record<string, unknown>, v: Vocabulario): string {
  /* El bot la abre cuando llega un pago y ya no hay sitio. Con `slot` "sched:…"
     es una inscripción a un grupo lleno; con "YYYY-MM-DD HH:MM", una cita
     apartada que pagó tarde y su hora ya es de otro (bot, 19-oct-2026). */
  if (kind === 'paid_slot_full') {
    return String(detalle.slot ?? '').startsWith('sched:')
      ? 'Pagó, pero el grupo se llenó: dale otro grupo o devuélvele el dinero'
      : 'Pagó, pero su hora se ocupó: dale otra o devuélvele el dinero';
  }
  if (kind === 'paid_removal') return `Quitar ${v.reserva} (pagad${v.a})`;
  if (kind === 'paid_reschedule') return `Reprogramar ${v.reserva} (pagad${v.a})`;
  if (kind === 'paid_order_cancel') return 'Cancelar pedido (pagado)';
  /* Mia le mandó una oferta con rebaja y el cliente la aceptó. Un precio
     pactado de un servicio o un plan todavía no llega al cobro, así que Mia no
     lo cierra: se lo pasa a una persona (bot, tools/oferta.ts). */
  if (kind === 'oferta_por_confirmar') return 'Aceptó la oferta que le mandaste: confírmale el precio';
  /* El freno de bucle (bot, services/parece-bot.ts, 24-nov-2026): por tiempos y repeticiones, nunca
     leyendo el texto, el bot cree que al otro lado hay otro bot y deja a Mia en pausa SIN hora de
     vuelta. Por eso la escalación trae su propio «reactivar a Mia». */
  if (kind === 'parece_bot') return 'Parece que te contesta un bot: Mia dejó de responder';
  /* Modo «Lo contestas tú» (services/modo-atencion): Mia no contesta y deja una por conversación. */
  if (kind === 'por_contestar') return 'Te escribió y espera tu respuesta';
  /* Nos pasaron el contacto de otra persona, casi siempre el dueño (bot, services/contacto-referido). */
  if (kind === CONTACTO) return 'Te pasaron un contacto para escribirle';
  return kind;
}

export default function MensajesPage() {
  return (
    <Suspense
      fallback={
        <main className="main main--inbox">
          <div className="cargando">
            <div className="spin" />
            Cargando conversaciones…
          </div>
        </main>
      }
    >
      <Mensajes />
    </Suspense>
  );
}

function Mensajes() {
  const { companyId, compania, session, canchas } = useSesion();
  const conCitas = esAppointmentFamily(compania?.business_mode);
  /** «cita» en una barbería, «reserva»/«clase»/«alumno» en una academia. Ver lib/panel/vocabulario. */
  const v = vocabulario(compania?.business_mode, { canchas });
  const comando = useComando();
  const params = useSearchParams();
  const leadDeLaUrl = params.get('lead');

  // «?filtro=por_aprobar»: el aviso al celular de «Mia preparó 3 mensajes».
  const [filtro, setFiltro] = useState<Filtro>(
    params.get('filtro') === 'por_aprobar' ? 'por_aprobar' : params.get('filtro') === 'atender' ? 'atender' : 'all',
  );
  const [busqueda, setBusqueda] = useState('');
  const [activoId, setActivoId] = useState<string | null>(null);
  /**
   * SOLO MÓVIL: ¿se ve el chat (true) o la lista (false)?
   *
   * En escritorio lista y chat van lado a lado y esto no pinta nada. En el
   * teléfono no caben los dos, y la lista estaba con display:none: el dueño
   * veía el chat que se abría solo y no tenía forma de ir a otro, ni de pulsar
   * «Nuevo». Ahora el móvil funciona como WhatsApp: lista, tocas, chat, atrás.
   * `activoId` se sigue eligiendo solo, para que el escritorio no cambie.
   */
  const [enChat, setEnChat] = useState(false);
  /**
   * Todo · WhatsApp · Correo (datos 0041; «Todo» desde el 7-dic, como la bandeja única de HighLevel
   * y Kommo): en «Todo», los chats de WhatsApp y los correos de personas en UNA lista, por fecha, con
   * el icono del canal. Al tocar un correo, su hilo se abre al lado (BandejaCorreo con `soloHilo`).
   * Sin correo conectado (o sin permiso), «Todo» es WhatsApp y el selector no sale.
   */
  // «?correo=<dirección>»: el CRM abre ese hilo de correo.
  const correoDeLaUrl = params.get('correo');
  const [canal, setCanal] = useState<'todo' | 'whatsapp' | 'correo'>('todo');
  /** En «Todo», el correo abierto (null = el chat de WhatsApp). */
  const [correoSel, setCorreoSel] = useState<string | null>(correoDeLaUrl ? correoDeLaUrl.trim().toLowerCase() : null);
  const correo = usePendientesCorreo(companyId);
  const [mensajes, setMensajes] = useState<Mensaje[]>([]);
  /** El chat abierto AHORA, para que una respuesta que llega tarde no se pinte en otro. */
  const activoIdRef = useRef<string | null>(null);
  activoIdRef.current = activoId;
  /**
   * Pedidos y citas de este cliente, para la ficha. Ver el efecto de abajo.
   *
   * ⚠️ Con el lead al que PERTENECEN, no solo las filas. Al cambiar de
   * conversación, las filas viejas siguen puestas hasta que llegan las nuevas,
   * y durante ese instante la ficha de un cliente enseñaría lo que dejó otro.
   */
  const [cargados, setCargados] = useState<{ lead: string | null; filas: MovimientoRow[] }>({
    lead: null,
    filas: [],
  });
  const movimientosListos = cargados.lead === activoId;
  const movimientos = movimientosListos ? cargados.filas : [];
  const [cargandoChat, setCargandoChat] = useState(false);
  const [borrador, setBorrador] = useState('');
  const { enviar: enviarMensaje, enviando } = useEnviarMensaje();
  const avisar = useAvisar();
  /** El lead para el que se está pidiendo una sugerencia (si cambias de chat, la respuesta no se pega en otro). */
  const [sugiriendo, setSugiriendo] = useState<string | null>(null);
  const campoRef = useRef<HTMLInputElement>(null);
  const {
    adjunto,
    subiendo: subiendoAdjunto,
    elegir: elegirAdjunto,
    quitar: quitarAdjunto,
  } = useAdjunto(companyId);
  /** Lo que el usuario acaba de pulsar en el interruptor, hasta que el espejo confirme. */
  const [botPendiente, setBotPendiente] = useState<Record<string, boolean>>({});
  const [resueltas, setResueltas] = useState<Set<string>>(new Set());
  const [nuevoAbierto, setNuevoAbierto] = useState(false);
  const [editando, setEditando] = useState(false);
  /**
   * El número al que acabas de escribir, hasta que su lead llega por el espejo.
   * Hace falta si el bot no devuelve `lead_id`: entonces la conversación se
   * abre en cuanto aparece un lead con ese teléfono.
   */
  const [telPendiente, setTelPendiente] = useState<string | null>(null);
  /** El contacto que nos pasaron en un chat y al que se le va a escribir (lib/panel/atender). */
  const [escribirA, setEscribirA] = useState<{ c: ContactoPasado; leadId: string } | null>(null);

  const cajaMsgs = useRef<HTMLDivElement>(null);

  const { datos, recargar } = useCargar(async () => {
    if (!companyId) return null;
    const [citas, escalaciones, trabajadores, modoAtencion] = await Promise.all([
      getCitas(companyId),
      getEscalaciones(companyId),
      // Para poner nombre a quien atendió cada cita. Si falla, la ficha sale
      // sin nombres de profesional, pero la bandeja no se cae por eso.
      getTrabajadores(companyId).catch(() => []),
      getModoAtencion(companyId),
    ]);
    // Lo que debe cada cliente por sus inscripciones (la seña reserva el
    // cupo). Si falla, la ficha sale sin el bloque de pagos y nada más.
    const ventas = await getVentas(companyId, citas).catch(() => new Map<string, VentaLead>());
    return { citas, escalaciones, trabajadores, ventas, modoAtencion };
  }, [companyId]);

  /**
   * La bandeja va aparte del resto porque es lo único que se sondea: se relee
   * sola cada SONDEO_BANDEJA_MS (ver useSondeo). Juntas, cada tic se traería
   * también todas las citas, escalaciones y trabajadores de la empresa, que
   * no cambian a ese ritmo.
   */
  const {
    datos: bandeja,
    recargar: recargarBandeja,
    releer: releerBandeja,
  } = useCargar(async () => (companyId ? getConversaciones(companyId) : null), [companyId]);
  useSondeo(releerBandeja, SONDEO_BANDEJA_MS, !!companyId);

  /**
   * Los mensajes que Mia redactó y esperan aprobación (lib/panel/borradores).
   * Al ritmo de la bandeja: cambian cuando Mia propone uno o cuando el bot
   * termina de enviar el aprobado. Un empleado recibe la lista vacía (RLS).
   */
  const { datos: borradores, releer: releerBorradores } = useCargar(
    async () => (companyId ? getBorradores(companyId) : null),
    [companyId],
  );
  useSondeo(releerBorradores, SONDEO_BANDEJA_MS, !!companyId);
  const borradorDe = useMemo(() => porCliente(borradores ?? []), [borradores]);
  const porAprobar = useMemo(
    () => (borradores ?? []).filter((b) => b.estado === 'por_aprobar').length,
    [borradores],
  );

  const leads = useMemo(() => bandeja ?? [], [bandeja]);

  // «Escribirle» desde el panel principal: `?contacto=<id de la escalación>` abre ese chat y el mensaje nuevo
  // ya rellenado. Una sola vez por id, para que al cerrarlo no vuelva a abrirse.
  const contactoUrl = params.get('contacto');
  const contactoAbierto = useRef<string | null>(null);
  useEffect(() => {
    if (!contactoUrl || contactoAbierto.current === contactoUrl) return;
    const e = (datos?.escalaciones ?? []).find((x) => x.id === contactoUrl && x.status === 'pending');
    const c = e && e.lead_id ? leerContacto(e.id, e.detalle) : null;
    if (!e?.lead_id || !c) return;
    contactoAbierto.current = contactoUrl;
    setActivoId(e.lead_id);
    setEscribirA({ c, leadId: e.lead_id });
  }, [contactoUrl, datos]);

  // La campana lleva a «?filtro=atender» también estando ya en Mensajes: el filtro sigue a la URL.
  const filtroUrl = params.get('filtro');
  useEffect(() => {
    if (filtroUrl === 'atender' || filtroUrl === 'por_aprobar') setFiltro(filtroUrl);
  }, [filtroUrl]);

  /**
   * «Hecho» en WhatsApp, como en el correo (datos 0043, 7-dic: «pendiente, hecho… no abrumar»): un chat
   * marcado sale de Pendientes hasta que el cliente vuelva a escribir. Se guarda por contacto.
   */
  const { datos: delContactos } = useCargar(
    async () => (companyId ? contactosDeTodos(companyId).catch(() => null) : null),
    [companyId],
  );
  /** Lo marcado aquí: manda sobre lo leído (undefined = lo de la base). */
  const [hechoAqui, setHechoAqui] = useState<Record<string, string | null>>({});
  /** Etiquetas puestas o quitadas aquí: mandan sobre lo leído, para buscar por ellas sin releer. */
  const [etqAqui, setEtqAqui] = useState<Record<string, string[]>>({});
  const etiquetasDe = useCallback(
    (leadId: string) => etqAqui[leadId] ?? delContactos?.get(claveLead(leadId))?.etiquetas ?? [],
    [etqAqui, delContactos],
  );
  const hechoDe = (leadId: string) =>
    leadId in hechoAqui ? hechoAqui[leadId] : delContactos?.get(claveLead(leadId))?.hechoAt ?? null;

  /** Por qué hay que contestarle a cada chat (lib/panel/atender): el filtro «Pendientes» y su etiqueta. */
  const motivoDe = useMemo(() => {
    const esc = escalacionesPorLead(datos?.escalaciones, resueltas);
    const pasados = contactosPorLead(datos?.escalaciones, resueltas);
    const ahora = Date.now();
    const m = new Map<string, string>();
    for (const l of leads) {
      const marcado = l.id in hechoAqui ? hechoAqui[l.id] : delContactos?.get(claveLead(l.id))?.hechoAt;
      if (sigueHecho(marcado, l.ultimoAt)) continue;
      const c = pasados.get(l.id)?.[0];
      const r = c
        ? motivoContacto(c, telefono)
        : motivoParaAtender(l, esc.get(l.id) ?? [], ahora, botPendiente[l.id] ?? l.botActivo);
      if (r) m.set(l.id, r);
    }
    return m;
  }, [leads, datos, resueltas, botPendiente, delContactos, hechoAqui]);

  // Primera conversación: la de la URL si vino de Leads, si no la más reciente.
  useEffect(() => {
    if (activoId || !leads.length) return;
    setActivoId(leads.find((l) => l.id === leadDeLaUrl)?.id ?? leads[0].id);
    // Si vino desde Leads con «Ver chat», quería ESE chat, no la lista.
    if (leadDeLaUrl && leads.some((l) => l.id === leadDeLaUrl)) setEnChat(true);
  }, [leads, leadDeLaUrl, activoId]);

  useEffect(() => {
    if (!telPendiente) return;
    const l = leads.find((x) => x.phone.replace(/\D/g, '') === telPendiente);
    if (l) {
      setActivoId(l.id);
      setTelPendiente(null);
    }
  }, [leads, telPendiente]);

  /** Tras escribirle a alguien nuevo, su conversación queda abierta y a la vista. */
  function trasNuevoMensaje(phone: string, leadId: string | null) {
    setNuevoAbierto(false);
    setFiltro('all');
    setBusqueda('');
    if (leadId) setActivoId(leadId);
    else setTelPendiente(phone);
    setEnChat(true);
    recargarBandeja();
  }

  const activo: Conversacion | null = leads.find((l) => l.id === activoId) ?? null;

  const botActivo = activo ? (botPendiente[activo.id] ?? activo.botActivo) : true;
  /**
   * ¿Contesta Mia en ESTE chat? Con «Lo contestas tú» (Ajustes → Asistente) no,
   * aunque el lead tenga el bot encendido: el bot guarda el mensaje y abre un
   * `por_contestar`. Ahí el cuadro de escribir no se bloquea — obligar a pausar a
   * Mia para contestar a alguien a quien Mia no contesta no tendría sentido. El
   * bot manda el `send_message` igual con el bot encendido o apagado.
   */
  const loContestasTu = datos?.modoAtencion === 'dueno';
  const miaContesta = botActivo && !loContestasTu;

  /* ── El chat ────────────────────────────────────────────────────────── */
  useEffect(() => {
    if (!activoId) return;
    let vivo = true;
    setCargandoChat(true);

    void getMensajes(activoId)
      .then((m) => {
        if (vivo) setMensajes(m);
      })
      .finally(() => {
        if (vivo) setCargandoChat(false);
      });

    // Los mensajes nuevos llegan por Realtime: los del cliente, los de Mia y
    // los que mandes tú desde aquí. Todos por el mismo camino, porque todos
    // pasan por el bot antes de existir. Solo si `messages` está en la
    // publicación de Realtime (scripts/realtime-mensajes.sql); si no, los trae
    // el sondeo de abajo.
    const parar = escucharMensajes(activoId, (m) => setMensajes((prev) => juntar(prev, [m])));

    return () => {
      vivo = false;
      parar();
    };
  }, [activoId]);

  /**
   * El sondeo del chat abierto: lo que ha llegado desde el último mensaje que
   * ya tenemos. Una consulta pequeña cada SONDEO_CHAT_MS, solo con la pestaña
   * a la vista. Si trae algo, se relee también la bandeja para que la vista
   * previa y el orden de la lista no esperen a su propio tic.
   */
  const ultimoCreado = mensajes.length ? mensajes[mensajes.length - 1].created_at ?? 0 : 0;
  useSondeo(
    () => {
      const lead = activoId;
      if (!lead || cargandoChat) return;
      void getMensajesDesde(lead, ultimoCreado)
        .then((nuevos) => {
          // Si mientras tanto se cambió de conversación, esto es de otra.
          if (lead !== activoIdRef.current) return;
          const ya = new Set(mensajes.map((m) => m.id));
          if (!nuevos.some((n) => !ya.has(n.id))) return;
          setMensajes((prev) => juntar(prev, nuevos));
          releerBandeja();
        })
        .catch(() => {
          /* Un tic fallido no importa: el siguiente lo vuelve a intentar. */
        });
    },
    SONDEO_CHAT_MS,
    !!activoId,
  );

  /**
   * Bajar al último mensaje cuando llega uno… salvo si estás leyendo más
   * arriba. Con el chat refrescándose solo, arrastrar a quien repasa el
   * historial hasta el final cada vez que escribe el cliente hace imposible
   * leer. Al abrir otra conversación, siempre abajo.
   */
  const pegadoAbajo = useRef(true);
  useEffect(() => {
    pegadoAbajo.current = true;
  }, [activoId]);
  // También cuando aparece o cambia la tarjeta del borrador: va al final.
  const borradorActivo = activoId ? borradorDe.get(activoId) : undefined;
  const claveBorrador = borradorActivo ? `${borradorActivo.id}:${borradorActivo.estado}` : '';
  useEffect(() => {
    const c = cajaMsgs.current;
    if (c && pegadoAbajo.current) c.scrollTop = c.scrollHeight;
  }, [mensajes, claveBorrador]);

  /* ── Lo que ha dejado este cliente ──────────────────────────────────────
     Se pide por lead y no de una vez para toda la empresa: esto es una
     bandeja, y traerse los movimientos de todos los clientes para enseñar el
     total de uno es descargar de más en cada carga. Un fallo aquí no rompe la
     conversación —se queda la ficha sin cifras— porque `v_movimientos` es una
     vista y el panel no controla si existe en la base de ese cliente. */
  useEffect(() => {
    if (!activoId) return;
    let vivo = true;
    void getMovimientosDeLead(activoId)
      .then((m) => {
        if (vivo) setCargados({ lead: activoId, filas: m });
      })
      .catch(() => {
        if (vivo) setCargados({ lead: activoId, filas: [] });
      });
    return () => {
      vivo = false;
    };
  }, [activoId]);

  /* ── «Todo»: WhatsApp y correo en una lista ──────────────────────────── */
  const contactosWa: ContactoWa[] = useMemo(
    () => leads.map((l) => ({ id: l.id, nombre: nombreEnLista(l) || telefono(l.phone), telefono: l.phone.replace(/\D/g, '') })),
    [leads],
  );
  /** Los correos de personas que entran en «Todo», con el mismo filtro de arriba. */
  const correosTodo = useMemo(() => {
    const q = busqueda.trim().toLowerCase();
    return correo.hilos.filter((h: HiloCorreo) => {
      if ((h.tipo ?? 'persona') !== 'persona') return false;
      // Por atender: espera respuesta. Nuevos: por revisar. Todos: lo no marcado «Hecho».
      // Listos, Manual y Por aprobar son cosas de WhatsApp: ahí no sale el correo.
      const entra = filtro === 'atender' ? porResponder(h) : filtro === 'new' ? porRevisar(h) : filtro === 'all' ? !h.hecho : false;
      if (!entra) return false;
      return !q || h.nombre.toLowerCase().includes(q) || h.contacto.includes(q) || h.asunto.toLowerCase().includes(q)
        || (h.etiquetas ?? []).some((e) => e.toLowerCase().includes(q));
    });
  }, [correo.hilos, filtro, busqueda]);
  const porAtenderTodo = motivoDe.size + correo.pendientes;

  /* ── Lista ──────────────────────────────────────────────────────────── */
  const lista = useMemo(() => {
    return leads.filter((l) => {
      if (filtro === 'atender' && !motivoDe.has(l.id)) return false;
      if (filtro === 'hot' && l.intent !== 'purchase_ready') return false;
      if (filtro === 'new' && l.status !== 'new') return false;
      if (filtro === 'manual' && (botPendiente[l.id] ?? l.botActivo)) return false;
      if (filtro === 'por_aprobar' && borradorDe.get(l.id)?.estado !== 'por_aprobar') return false;
      // Un prospecto no tiene nombre: se le busca por el negocio (va en las notas), el número o sus etiquetas.
      if (!coincideContacto(l, busqueda, l.ultimoMensaje, ...etiquetasDe(l.id))) return false;
      return true;
    });
  }, [leads, filtro, busqueda, botPendiente, borradorDe, motivoDe, etiquetasDe]);

  /** Tocar una etiqueta en el chat: la lista muestra todos los que la llevan, en Todos. */
  function verEtiqueta(etiqueta: string) {
    setBusqueda(etiqueta);
    setFiltro('all');
    setEnChat(false); // en el teléfono, vuelve a la lista
  }

  const citasDelLead = useMemo(
    () => (datos?.citas ?? []).filter((c) => c.lead_id === activoId),
    [datos, activoId],
  );
  /**
   * Lo que este cliente ha dejado, y en qué.
   *
   * `esIngreso` y no «todo lo que hay»: una cita cancelada o un pedido sin
   * pagar no es dinero de nadie, y sumarlo aquí inflaría al cliente delante de
   * quien está decidiendo cuánto mimarlo. Es el MISMO criterio que Métricas
   * —ver lib/panel/dinero.ts—, así que las dos cifras se pueden comparar.
   */
  const gastado = suma((movimientos ?? []).filter(esIngreso));
  const pedidosDelLead = (movimientos ?? []).filter((m) => m.fuente === 'order');

  /* ── La ficha: qué tiene por delante, qué se le hizo, y a quién ─────────
     Ver lib/panel/ficha.ts — sobre todo por qué «a quién» no es el cliente. */
  const historial = useMemo(() => separar(citasDelLead), [citasDelLead]);
  const personas = useMemo(() => personasDe(citasDelLead), [citasDelLead]);
  const nombreEmpleado = useMemo(
    () => new Map((datos?.trabajadores ?? []).map((t) => [t.id, t.name])),
    [datos],
  );
  /** El importe de cada cita sale de `v_movimientos`, no se recalcula aquí. */
  const importeCita = useMemo(
    () =>
      new Map(
        (movimientos ?? [])
          .filter((m) => m.fuente === 'appointment')
          .map((m) => [m.movimiento_id, m.importe]),
      ),
    [movimientos],
  );
  /**
   * El historial crece con cada visita, y en un lateral estrecho diez citas ya
   * empujan las escalaciones fuera de la vista. Se enseñan las últimas y se
   * dice cuántas hay — cortar sin decirlo sería esconderlas.
   */
  const [historialEntero, setHistorialEntero] = useState(false);
  // Al abrir otra conversación, plegado otra vez: si no, la siguiente clienta
  // aparece con todo su historial desplegado sin haberlo pedido nadie.
  useEffect(() => setHistorialEntero(false), [activoId]);
  // El archivo elegido es para ESA conversación: al cambiar de cliente se
  // descarta, o saldría hacia quien no era con un clic distraído.
  useEffect(() => quitarAdjunto(), [activoId, quitarAdjunto]);
  const VISIBLES_HISTORIAL = 5;
  const escalacionesDelLead = (datos?.escalaciones ?? []).filter(
    (e) => e.lead_id === activoId && e.status === 'pending' && !resueltas.has(e.id),
  );

  /* ── Acciones ───────────────────────────────────────────────────────── */
  async function alternarBot() {
    if (!activo) return;
    const nuevo = !botActivo;
    setBotPendiente((p) => ({ ...p, [activo.id]: nuevo }));

    const r = await comando<{ lead_id: string; bot_active: number }>(
      'toggle_bot',
      { lead_id: activo.id, active: nuevo },
      nuevo ? 'Mia vuelve a responder a este cliente' : 'Mia queda en pausa: respondes tú',
    );
    // Si el bot no aplicó el cambio, el interruptor vuelve a donde estaba: es
    // preferible a enseñar "manual" mientras Mia sigue contestando sola.
    if (!r) setBotPendiente((p) => ({ ...p, [activo.id]: activo.botActivo }));
    else recargarBandeja();
  }

  async function enviar() {
    const texto = borrador.trim();
    if (!activo || (!texto && !adjunto) || miaContesta || subiendoAdjunto) return;
    // Doble clic, Enter repetido y reenvíos tras un «se está aplicando»: todo
    // eso lo resuelve useEnviarMensaje. Aquí solo se decide qué mandar.
    const r = await enviarMensaje({ lead_id: activo.id }, texto, adjunto);
    // El mensaje NO se pinta a mano: llega por Realtime cuando el bot lo mandó
    // de verdad. Así lo que se ve en el chat es lo que el cliente recibió.
    if (r) {
      setBorrador('');
      quitarAdjunto();
      // Contestado: el «espera tu respuesta» de este chat se cierra solo. El bot abre uno por
      // conversación pendiente, así que dejarlo abierto taparía el siguiente mensaje del cliente.
      void cerrarPorContestar(activo.id);
    }
  }

  /**
   * ✨ Sugerir respuesta: la IA lee el chat y los datos del negocio y deja un texto en el cuadro.
   * No se envía: lo revisas y lo mandas tú. Si ya habías escrito algo, se toma como la idea a
   * pulir. Ver lib/panel/sugerirRespuesta.ts.
   */
  async function sugerirRespuesta() {
    if (!activo || !companyId || sugiriendo || miaContesta) return;
    const leadId = activo.id;
    setSugiriendo(leadId);
    try {
      const { data } = await supabase().auth.getSession();
      const res = await fetch('/api/mensajes/sugerir', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${data.session?.access_token ?? ''}` },
        body: JSON.stringify({ company_id: companyId, lead_id: leadId, idea: borrador.trim() }),
      });
      const j = (await res.json().catch(() => ({}))) as { status?: string; texto?: string };
      if (j.status === 'ok' && j.texto) {
        // Si mientras tanto cambiaste de chat, no se pega en la conversación equivocada.
        if (activoIdRef.current !== leadId) return;
        setBorrador(j.texto);
        requestAnimationFrame(() => campoRef.current?.focus());
      } else {
        avisar(
          j.status === 'sin_mensajes'
            ? 'Todavía no hay mensajes en este chat para sugerir una respuesta.'
            : j.status === 'demasiados'
              ? 'Pediste muchas sugerencias seguidas. Espera un rato.'
              : 'No se pudo sugerir una respuesta. Prueba otra vez.',
          'error',
        );
      }
    } catch {
      avisar('No se pudo sugerir una respuesta. Revisa la conexión.', 'error');
    } finally {
      setSugiriendo(null);
    }
  }

  /** «Hecho» en un chat de WhatsApp: sale de Pendientes y se abre el siguiente pendiente. */
  async function marcarHechoWa(l: Conversacion) {
    if (!companyId) return;
    setHechoAqui((h) => ({ ...h, [l.id]: new Date().toISOString() }));
    const error = await marcarContacto(companyId, claveLead(l.id), { hecho: true });
    if (error) {
      setHechoAqui((h) => {
        const n = { ...h };
        delete n[l.id];
        return n;
      });
      avisar(error, 'error');
      return;
    }
    void cerrarPorContestar(l.id);
    avisar(`${nombreEnLista(l) || telefono(l.phone)}: hecho. Vuelve a Pendientes si te escribe otra vez.`, 'ok');
    const siguiente = filas.find((f) => (f.k === 'wa' ? f.l.id !== l.id && motivoDe.has(f.l.id) : porResponder(f.h)));
    if (!siguiente) setEnChat(false);
    else if (siguiente.k === 'wa') setActivoId(siguiente.l.id);
    else setCorreoSel(siguiente.h.contacto);
  }

  async function cerrarPorContestar(leadId: string) {
    const abiertas = (datos?.escalaciones ?? []).filter(
      (e) => e.lead_id === leadId && e.kind === 'por_contestar' && e.status === 'pending' && !resueltas.has(e.id),
    );
    if (!abiertas.length) return;
    for (const e of abiertas) {
      // Sin aviso de «resuelta»: el que importa es el del mensaje enviado.
      const ok = await comando('resolve_escalation', { escalation_id: e.id });
      if (ok) setResueltas((s) => new Set(s).add(e.id));
    }
    recargar();
  }

  /**
   * `parece_bot`: el dueño miró el chat y es una persona. Reactiva a Mia en esta
   * conversación (que el freno dejó en pausa sin hora de vuelta) y cierra la
   * escalación. Si el bot no reactiva, la escalación sigue abierta.
   */
  async function esUnaPersona(escalacionId: string) {
    if (!activo) return;
    setBotPendiente((p) => ({ ...p, [activo.id]: true }));
    const r = await comando<{ lead_id: string; bot_active: number }>(
      'toggle_bot',
      { lead_id: activo.id, active: true },
      'Mia vuelve a responder a este cliente',
    );
    if (!r) {
      setBotPendiente((p) => ({ ...p, [activo.id]: activo.botActivo }));
      return;
    }
    recargarBandeja();
    await resolver(escalacionId);
  }

  async function resolver(id: string) {
    const r = await comando('resolve_escalation', { escalation_id: id }, 'Escalación resuelta');
    if (r) {
      setResueltas((s) => new Set(s).add(id));
      recargar();
    }
  }

  const it = activo ? intent(activo.intent) : null;

  /* Todo | WhatsApp | Correo: solo sale si el correo se puede usar aquí (dueño o administrador). */
  const conmutador = correo.disponible ? (
    <div className="canal canal--tres" role="group" aria-label="Canal">
      {(['todo', 'whatsapp', 'correo'] as const).map((c) => (
        <button key={c} type="button" aria-pressed={canal === c}
          onClick={() => {
            setCanal(c);
            setEnChat(false);
            // Listos y Manual son de WhatsApp: fuera de esa pestaña no salen.
            if (c !== 'whatsapp' && (filtro === 'hot' || filtro === 'manual')) setFiltro('atender');
          }}>
          {c === 'todo' ? 'Todo' : c === 'whatsapp' ? 'WhatsApp' : 'Correo'}
          {c === 'todo' && canal !== 'todo' && porAtenderTodo > 0 && <span className="canal__n">{porAtenderTodo}</span>}
          {c === 'whatsapp' && canal === 'correo' && motivoDe.size > 0 && <span className="canal__n">{motivoDe.size}</span>}
          {c === 'correo' && canal !== 'todo' && correo.pendientes > 0 && <span className="canal__n">{correo.pendientes}</span>}
        </button>
      ))}
    </div>
  ) : null;

  const enTodo = canal === 'todo';
  const correoAbierto = enTodo && !!correoSel && correo.disponible;
  /** En «Todo»: los chats y los correos, lo más reciente arriba. */
  const filas: ({ k: 'wa'; l: (typeof lista)[number]; t: number } | { k: 'correo'; h: HiloCorreo; t: number })[] = enTodo
    ? [
        ...lista.map((l) => ({ k: 'wa' as const, l, t: l.ultimoAt?.getTime() ?? 0 })),
        ...correosTodo.map((h) => ({ k: 'correo' as const, h, t: new Date(h.fecha).getTime() })),
      ].sort((a, b) => b.t - a.t)
    : lista.map((l) => ({ k: 'wa' as const, l, t: 0 }));
  const nAtender = enTodo ? porAtenderTodo : motivoDe.size;
  /** Sin el selector (correo no disponible) o en la pestaña WhatsApp: los filtros propios de WhatsApp. */
  const soloWa = canal === 'whatsapp' || !correo.disponible;

  return (
    <main className="main main--inbox">
      <div className={`inbox ${enChat ? 'inbox--chat' : ''} ${canal === 'correo' ? 'inbox--correo' : ''} ${correoAbierto ? 'inbox--todo-correo' : ''}`}>
        {canal === 'correo' && companyId && (
          <BandejaCorreo companyId={companyId} conmutador={conmutador} enChat={enChat} setEnChat={setEnChat} abrir={correoSel}
            contactosWa={contactosWa} alCambiar={correo.releer} />
        )}
        {correoAbierto && companyId && (
          <BandejaCorreo companyId={companyId} conmutador={null} enChat={enChat} setEnChat={setEnChat} abrir={correoSel}
            soloHilo contactosWa={contactosWa} alCambiar={correo.releer} />
        )}
        {/* ── LISTA ── */}
        <div className="list wa">
          <div className="list__head">
            <div className="t">
              <h2>Mensajes</h2>
              <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  title="Escribirle tú primero a un cliente"
                  onClick={() => setNuevoAbierto(true)}
                >
                  <MessageSquarePlus size={15} /> Nuevo
                </button>
              </span>
            </div>
            {conmutador}
            <div className="search">
              <Search size={16} />
              <input
                placeholder="Buscar conversación…"
                value={busqueda}
                onChange={(e) => setBusqueda(e.target.value)}
              />
            </div>
          </div>
          <div className="filters">
            {(
              [
                // El número va en su burbuja: dentro del texto, «Pendientes (16)» se salía del botón.
                // Las mismas palabras que el correo: Pendientes / Hechos (7-dic: «pendiente, hecho… no abrumar»).
                ['atender', 'Pendientes', nAtender],
                ['new', 'Nuevos', 0],
                ['all', 'Todos', 0],
                // Listos y Manual son cosas de WhatsApp: en «Todo» sobran.
                ...(soloWa ? ([['hot', 'Listos', 0], ['manual', 'Manual', 0]] as [Filtro, string, number][]) : []),
                // Solo aparece si hay algo que aprobar (o si se llegó con el filtro puesto).
                ...(porAprobar || filtro === 'por_aprobar'
                  ? ([['por_aprobar', 'Por aprobar', porAprobar]] as [Filtro, string, number][])
                  : []),
              ] as [Filtro, string, number][]
            ).map(([k, txt, n]) => (
              <button
                type="button"
                key={k}
                className={`fpill ${filtro === k ? 'active' : ''}`}
                aria-pressed={filtro === k}
                aria-label={n ? `${txt}: ${n}` : txt}
                onClick={() => setFiltro(k)}
              >
                {txt}
                {n > 0 && <span className={`fpill__n ${k === 'atender' ? '' : 'fpill__n--suave'}`}>{n}</span>}
              </button>
            ))}
          </div>
          <div className="convos">
            {filas.length === 0 && (
              <p className="vacio">
                {leads.length === 0 && !(enTodo && correo.hilos.length)
                  ? 'Todavía no hay conversaciones.'
                  : filtro === 'por_aprobar'
                    ? 'No hay mensajes de Mia por aprobar.'
                    : filtro === 'atender'
                      ? 'Nada pendiente. 👌 Todo está contestado o marcado como hecho.'
                      : 'Sin resultados.'}
              </p>
            )}
            {filas.map((f) => {
              if (f.k === 'correo') {
                const h = f.h;
                return (
                  <div
                    key={`correo:${h.contacto}`}
                    className={`citem ${correoAbierto && correoSel === h.contacto ? 'active' : ''}`}
                    onClick={() => {
                      setCorreoSel(h.contacto);
                      setEnChat(true);
                    }}
                  >
                    <div className="ava-ini" style={{ background: colorDe(h.contacto) }}>{iniciales(h.nombre, h.contacto)}</div>
                    <span className="citem__canal citem__canal--correo" title="Correo" aria-label="Correo"><Mail size={11} /></span>
                    <div className="info">
                      <div className="top">
                        <b>{h.nombre}</b>
                        <span className="time">{cuando(new Date(h.fecha))}</span>
                      </div>
                      <div className="prev">{h.asunto ? `${h.asunto} · ` : ''}{h.resumen}</div>
                      {porResponder(h) && (
                        <div className="por-atender" style={{ marginTop: 5, fontSize: 12, fontWeight: 600, color: '#D8430B' }}>● Espera tu respuesta</div>
                      )}
                      {porRevisar(h) && <span className="bco__nuevo" title="Primera vez que te escribe">Nuevo</span>}
                    </div>
                  </div>
                );
              }
              const l = f.l;
              const li = intent(l.intent);
              const on = botPendiente[l.id] ?? l.botActivo;
              return (
                <div
                  key={l.id}
                  className={`citem ${activoId === l.id && !correoAbierto ? 'active' : ''}`}
                  onClick={() => {
                    setActivoId(l.id);
                    setCorreoSel(null);
                    setEnChat(true);
                  }}
                >
                  <div className="ava-ini" style={{ background: colorDe(l.id) }}>
                    {iniciales(nombreEnLista(l), l.phone)}
                  </div>
                  <span className="botdot" style={{ background: on ? 'var(--bot-on)' : 'var(--bot-off)' }} />
                  {enTodo && correo.disponible && (
                    <span className="citem__canal citem__canal--wa" title="WhatsApp" aria-label="WhatsApp"><MessageCircle size={11} /></span>
                  )}
                  <div className="info">
                    <div className="top">
                      <b>{nombreEnLista(l) || telefono(l.phone)}</b>
                      <span className="time">{cuando(l.ultimoAt)}</span>
                    </div>
                    <div className="prev">{l.ultimoMensaje}</div>
                    {motivoDe.has(l.id) && (
                      <div className="por-atender" style={{ marginTop: 5, fontSize: 12, fontWeight: 600, color: '#D8430B' }}>
                        ● {motivoDe.get(l.id)}
                      </div>
                    )}
                    <span className={`badge-pill ${li.cls}`} style={{ marginTop: 5 }}>
                      {li.short}
                    </span>
                    {borradorDe.get(l.id)?.estado === 'por_aprobar' && (
                      <span className="badge-pill badge-aprobar" style={{ marginTop: 5, marginLeft: 4 }}>
                        Por aprobar
                      </span>
                    )}
                    {etiquetasDe(l.id).length > 0 && (
                      <div className="bco__item-etqs">{etiquetasDe(l.id).map((e) => <span key={e}>{e}</span>)}</div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* ── CHAT ── */}
        <div className="chat wa">
          <div className="chat__bar">
            <div className="chat__who">
              {/* Solo se ve en el teléfono (panel.css): vuelve a la lista. */}
              <button type="button" className="chat__volver" onClick={() => setEnChat(false)} aria-label="Volver a la lista de conversaciones">
                <ChevronLeft size={20} />
              </button>
              <div className="ava-ini" style={{ background: activo ? colorDe(activo.id) : '#ccc' }}>
                {activo ? iniciales(nombreEnLista(activo), activo.phone) : '··'}
              </div>
              <div>
                <b>{activo ? nombreEnLista(activo) || telefono(activo.phone) : '—'}</b>{' '}
                {it && <span className={`badge-pill ${it.cls}`}>{it.short}</span>}
                {activo?.handoff_at ? (
                  <span className="hoff">
                    🙋 Manual desde {hora(new Date(activo.handoff_at * 1000))}
                  </span>
                ) : null}
                <br />
                <small>{activo?.creado ? `Primer contacto: ${cuando(activo.creado)}` : ''}</small>
              </div>
            </div>
            {activo && motivoDe.has(activo.id) ? (
              <button type="button" className="btn btn-primary btn-sm wa-hecho" onClick={() => void marcarHechoWa(activo)}
                title="Ya está atendido: sale de Pendientes hasta que vuelva a escribir">
                <Check size={14} /> <span>Hecho</span>
              </button>
            ) : activo && sigueHecho(hechoDe(activo.id), activo.ultimoAt) ? (
              <span className="wa-hecho wa-hecho--listo" title="Vuelve a Pendientes si te escribe otra vez">
                <CheckCheck size={14} /> Hecho
              </span>
            ) : null}
            <div className="bot-ctrl">
              <div className="lbl">
                <b>{miaContesta ? '🤖 Bot activo' : loContestasTu && botActivo ? '👤 Lo contestas tú' : '👤 Modo manual'}</b>
                <small>
                  {miaContesta
                    ? 'respondiendo automáticamente'
                    : loContestasTu && botActivo
                      ? 'Mia no contesta en tu negocio'
                      : 'tú respondes'}
                </small>
              </div>
              <div
                className={`toggle ${botActivo ? 'on' : ''}`}
                onClick={() => void alternarBot()}
                role="switch"
                aria-checked={botActivo}
              />
            </div>
          </div>

          {/* Lo del contacto, en todos los canales: etiquetas, próximo paso, responsable y notas (datos 0043/0044). */}
          {activo && companyId && (
            <div className="wa-contacto">
              <BarraContacto
                companyId={companyId}
                clave={claveLead(activo.id)}
                alCambiar={(c) => {
                  if (c.etiquetas) setEtqAqui((m) => ({ ...m, [activo.id]: c.etiquetas! }));
                }}
                alTocarEtiqueta={verEtiqueta}
              />
            </div>
          )}

          {/* En qué quedó la conversación, ya resumido (datos 0053). */}
          {activo && companyId && <LoQueQuedo companyId={companyId} leadId={activo.id} ultimoAt={activo.ultimoAt} />}

          <div className={`banner ${!botActivo ? 'show' : ''}`}>
            <AlertTriangle size={16} /> Bot pausado — tú tienes el control. Mia no responderá a este
            cliente hasta que la reactives.
          </div>

          <div
            className="msgs"
            ref={cajaMsgs}
            onScroll={(e) => {
              const c = e.currentTarget;
              // «Abajo» con margen: un par de líneas por encima del final cuentan como abajo.
              pegadoAbajo.current = c.scrollHeight - c.scrollTop - c.clientHeight < 120;
            }}
          >
            {cargandoChat && <p className="vacio">Cargando la conversación…</p>}
            {!cargandoChat && mensajes.length === 0 && (
              <p className="vacio">No hay mensajes en esta conversación.</p>
            )}
            {mensajes.map((m) => (
              <Burbuja key={m.id} m={m} />
            ))}
            {borradorActivo && !cargandoChat && (
              <TarjetaBorrador
                borrador={borradorActivo}
                yo={session?.user?.id ?? null}
                miNombre={nombreParaFirmar(session?.user?.user_metadata)}
                alCambiar={releerBorradores}
              />
            )}
          </div>

          {adjunto && !miaContesta && (
            <div className="composer__adjunto">
              <ChipAdjunto adjunto={adjunto} alQuitar={quitarAdjunto} />
            </div>
          )}
          <div className={`composer ${miaContesta ? 'locked' : ''}`}>
            <BotonAdjunto
              alElegir={(f) => void elegirAdjunto(f)}
              deshabilitado={miaContesta || enviando}
              subiendo={subiendoAdjunto}
            />
            <button
              type="button"
              className="clip"
              title={borrador.trim() ? 'Pulir lo que escribiste con IA' : 'Sugerir una respuesta con IA'}
              aria-label="Sugerir respuesta"
              onClick={() => void sugerirRespuesta()}
              disabled={miaContesta || enviando || !!sugiriendo || !activo}
            >
              {sugiriendo ? <div className="spin spin--sm" /> : <Sparkles size={17} />}
            </button>
            <input
              ref={campoRef}
              value={borrador}
              disabled={miaContesta || enviando || !!sugiriendo}
              placeholder={
                miaContesta
                  ? 'Pausa a Mia para escribir tú'
                  : adjunto
                    ? 'Añade un texto (opcional)…'
                    : 'Escribe tu mensaje…'
              }
              onChange={(e) => setBorrador(e.target.value)}
              onKeyDown={(e) => {
                // `repeat`: con Enter mantenido el navegador repite el evento.
                if (e.key === 'Enter' && !e.repeat) void enviar();
              }}
            />
            <button
              className="send"
              onClick={() => void enviar()}
              disabled={miaContesta || enviando || subiendoAdjunto}
            >
              <Send size={16} />
            </button>
          </div>
        </div>

        {/* ── INFO ── */}
        <div className="info-pane wa">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <h4 style={{ margin: 0 }}>Información</h4>
            {activo && (
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                style={{ padding: '5px 10px', fontSize: 12 }}
                onClick={() => setEditando(true)}
              >
                <Pencil size={13} /> Editar
              </button>
            )}
          </div>
          <div className="kv" style={{ marginTop: 10 }}>
            <b>Nombre</b>
            <span>{activo?.name || '—'}</span>
          </div>
          <div className="kv">
            <b>Teléfono</b>
            <span>{activo ? telefono(activo.phone) : '—'}</span>
          </div>
          {activo?.customer_email && (
            <div className="kv">
              <b>Correo</b>
              <span>{activo.customer_email}</span>
            </div>
          )}
          {activo?.customer_address && (
            <div className="kv">
              <b>Dirección</b>
              <span>{activo.customer_address}</span>
            </div>
          )}
          {/* Lo que Mia fue recogiendo (preguntas obligatorias). Editable desde «Editar». */}
          {activo &&
            Object.entries(activo.datos).map(([k, v]) => (
              <div className="kv" key={k}>
                <b>{k}</b>
                <span>{/^https?:\/\//.test(v) ? <a href={v} target="_blank" rel="noreferrer">{k === 'maps' ? 'Ver en Maps' : 'Abrir'}</a> : v || '—'}</span>
              </div>
            ))}
          <div className="kv">
            <b>Primer contacto</b>
            <span>{activo?.creado ? cuando(activo.creado) : '—'}</span>
          </div>
          <div className="kv">
            <b>Intención</b>
            <span>{it?.label ?? '—'}</span>
          </div>
          {/*
            Cuánto ha dejado, al lado de con quién estás hablando. Es el dato
            que cambia el tono de la respuesta —no se le contesta igual a quien
            lleva S/ 900 que a quien preguntó una vez— y hasta ahora había que
            deducirlo leyendo la conversación entera.
          */}
          <div className="kv">
            <b>Ha dejado</b>
            <span title={`Pedidos cobrados y ${v.reservas} en pie. Mismo criterio que los ingresos de Métricas.`}>
              {!movimientosListos ? '…' : movimientos.length === 0 ? 'Todavía nada' : soles(gastado)}
            </span>
          </div>

          {/*
            Lo que describe a cada PERSONA, no al cliente. Con una sola persona
            —quien escribe, que es lo normal— van como dos líneas más de la
            información. Con beneficiarios, una por persona: «se atiende con
            Marco» dicho de la madre sería falso si Marco solo les corta a sus
            hijos. Ver lib/panel/ficha.ts.
          */}
          {conCitas &&
            (personas.length === 1 && !personas[0].nombre ? (
              <>
                <div className="kv">
                  <b>Última {v.sesion}</b>
                  <span title="La última que no se canceló ni se marcó como «no vino». Que viniera de verdad solo consta si alguien lo marcó.">
                    {personas[0].ultima ? haceCuanto(personas[0].ultima) : '—'}
                  </span>
                </div>
                {personas[0].habitual && (
                  <div className="kv">
                    <b>Se atiende con</b>
                    <span>
                      {nombreEmpleado.get(personas[0].habitual.employeeId) ?? '—'} (
                      {personas[0].habitual.veces} de {personas[0].citas})
                    </span>
                  </div>
                )}
              </>
            ) : (
              personas.length > 0 && (
                <>
                  <h4>{v.persona === 'alumno' ? 'Alumnos' : 'Para quién reserva'}</h4>
                  {personas.map((p) => (
                    <div className="hist" key={p.nombre || '·titular·'}>
                      <b>
                        {p.nombre || activo?.name || 'Quien escribe'}
                        {p.edad ? ` (${p.edad})` : ''}
                      </b>
                      <small>
                        {p.ultima ? `última ${v.sesion} ${haceCuanto(p.ultima)}` : `ninguna ${v.sesion} todavía`}
                        {p.habitual
                          ? ` · con ${nombreEmpleado.get(p.habitual.employeeId) ?? '—'}`
                          : ''}
                      </small>
                    </div>
                  ))}
                </>
              )
            ))}

          {/* Solo con inscripciones vivas: sus alumnos, lo que pagó, lo que
              debe y cada comprobante con su importe. Ver components/panel/Saldos. */}
          {activo && datos?.ventas.get(activo.id) && (
            <>
              <h4>Pagos</h4>
              <SaldoDeFicha v={datos.ventas.get(activo.id)} />
            </>
          )}

          {conCitas && (
            <>
              {historial.proximas.length > 0 && (
                <>
                  <h4>Próximas {v.sesiones}</h4>
                  {historial.proximas.map((c) => (
                    <FilaCita
                      v={v}
                      key={c.id}
                      cita={c}
                      estilista={nombreEmpleado.get(c.employee_id ?? '')}
                    />
                  ))}
                </>
              )}

              <h4>
                Historial de {v.reservas}
                {historial.pasadas.length > VISIBLES_HISTORIAL ? ` (${historial.pasadas.length})` : ''}
              </h4>
              {historial.pasadas.length === 0 ? (
                <p className="muted" style={{ fontSize: 12.5 }}>
                  Sin {v.reservas} pasadas.
                </p>
              ) : (
                <>
                  {(historialEntero
                    ? historial.pasadas
                    : historial.pasadas.slice(0, VISIBLES_HISTORIAL)
                  ).map((c) => (
                    <FilaCita
                      v={v}
                      key={c.id}
                      cita={c}
                      estilista={nombreEmpleado.get(c.employee_id ?? '')}
                      importe={importeCita.get(c.id)}
                      pasada
                    />
                  ))}
                  {historial.pasadas.length > VISIBLES_HISTORIAL && (
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      style={{ marginTop: 6 }}
                      onClick={() => setHistorialEntero((v) => !v)}
                    >
                      {historialEntero
                        ? 'Ver solo las últimas'
                        : `Ver las ${historial.pasadas.length - VISIBLES_HISTORIAL} anteriores`}
                    </button>
                  )}
                </>
              )}
            </>
          )}

          {/*
            Solo si los hay. Un negocio de citas no crea pedidos, así que un
            «Sin pedidos» permanente en su lateral sería un hueco fijo que no
            informa de nada — el mismo criterio que el historial de citas, que
            desaparece entero cuando el negocio no agenda.
          */}
          {pedidosDelLead.length > 0 && (
            <>
              <h4>Historial de pedidos</h4>
              {pedidosDelLead.map((m) => (
                <div className="hist" key={m.movimiento_id}>
                  <b>{m.concepto || 'Pedido'}</b>
                  <small>
                    {m.fecha_servicio ?? m.fecha_creacion} · {m.estado} · {soles(m.importe)}
                  </small>
                </div>
              ))}
            </>
          )}

          <h4>Escalaciones</h4>
          {escalacionesDelLead.length === 0 ? (
            <p className="muted" style={{ fontSize: 12.5 }}>
              Sin escalaciones pendientes.
            </p>
          ) : (
            escalacionesDelLead.map((e) => (
              <div className="esc" key={e.id}>
                <b>⚠️ {etiquetaEscalacion(e.kind, e.detalle, v)}</b>
                <p>{resumenEscalacion(e.kind, e.detalle)}</p>
                {/* Mia sigue en pausa hasta que alguien diga que es una persona: sin esto no vuelve nunca. */}
                {e.kind === CONTACTO && e.lead_id && (() => {
                  const c = leerContacto(e.id, e.detalle);
                  return c ? (
                    <button onClick={() => setEscribirA({ c, leadId: e.lead_id! })} style={{ marginRight: 6 }}>
                      Escribirle
                    </button>
                  ) : null;
                })()}
                {e.kind === 'parece_bot' && !botActivo && (
                  <button onClick={() => void esUnaPersona(e.id)} style={{ marginRight: 6 }}>
                    Es una persona: reactivar a Mia
                  </button>
                )}
                <button onClick={() => void resolver(e.id)}>
                  <Check size={11} /> Resolver
                </button>
              </div>
            ))
          )}

          <h4>Notas del negocio</h4>
          <p className="muted" style={{ fontSize: 12.5, lineHeight: 1.6, whiteSpace: 'pre-wrap' }}>
            {activo?.notas_salon || 'Sin notas. Añádelas desde «Editar».'}
          </p>

          <h4>Notas de Mia</h4>
          {/*
            Solo lectura: `customer_notes` lo escribe el bot según va hablando, y
            no hay comando para cambiarlo. Una caja de texto editable aquí
            guardaría en localStorage y daría la falsa impresión de que el bot
            se entera.
          */}
          <p className="muted" style={{ fontSize: 12.5, lineHeight: 1.6 }}>
            {activo?.customer_notes || 'Mia todavía no ha anotado nada de este cliente.'}
          </p>
        </div>
      </div>
      {nuevoAbierto && (
        <NuevoMensaje leads={leads} alEnviar={trasNuevoMensaje} alCerrar={() => setNuevoAbierto(false)} />
      )}
      {escribirA && (
        <NuevoMensaje
          key={escribirA.c.escalacionId}
          leads={leads}
          inicial={{
            telefono: escribirA.c.telefono,
            texto: saludoAlContacto(escribirA.c, nombreEnLista(leads.find((l) => l.id === escribirA.leadId) ?? {})),
            titulo: `Escribirle a ${escribirA.c.nombre || 'ese contacto'}`,
          }}
          alEnviar={(phone, leadId) => {
            // Escrito: el aviso del contacto se cierra solo, como el «espera tu respuesta» al contestar.
            const id = escribirA.c.escalacionId;
            setEscribirA(null);
            void comando('resolve_escalation', { escalation_id: id }).then((ok) => {
              if (ok) setResueltas((s) => new Set(s).add(id));
            });
            trasNuevoMensaje(phone, leadId);
          }}
          alCerrar={() => setEscribirA(null)}
        />
      )}
      {editando && activo && (
        <EditarLead
          key={activo.id}
          lead={activo}
          alCerrar={() => setEditando(false)}
          alGuardar={() => {
            setEditando(false);
            recargarBandeja();
          }}
        />
      )}
    </main>
  );
}


/** Lo que va debajo de la etiqueta. Los dos del 24-nov dicen qué hacer, no su JSON. */
function resumenEscalacion(kind: string, detalle: Record<string, unknown>): string {
  // `porque` ya viene escrito para el dueño («contesta al instante textos largos, dos veces seguidas»).
  if (kind === 'parece_bot') {
    const porque = typeof detalle.porque === 'string' ? detalle.porque.trim().replace(/\.+$/, '') : '';
    const base = 'Mia queda en pausa en este chat hasta que la reactives.';
    return porque ? `Por qué: ${porque}. ${base}` : base;
  }
  if (kind === CONTACTO) {
    const c = leerContacto('', detalle);
    if (c) return `${c.nombre ? `${c.nombre} · ` : ''}${telefono(c.telefono)}${c.porque ? ` — ${c.porque}` : ''}. Al escribirle, esto se cierra solo.`;
  }
  // Sin `detail`: el mensaje está en el chat.
  if (kind === 'por_contestar') return 'Mia no le respondió (modo «Lo contestas tú»). Contéstale desde el chat: al enviar, esto se cierra solo.';
  return resumenDetalle(detalle);
}

/** El `detail` es JSON abierto: se enseña algo legible sin dar por hecho su forma. */
function resumenDetalle(detalle: Record<string, unknown>): string {
  // oferta_por_confirmar: { producto, precio_oferta, precio_lista, vence, … }.
  if (typeof detalle.precio_oferta === 'number') {
    const de = typeof detalle.precio_lista === 'number' ? ` (de ${soles(detalle.precio_lista)})` : '';
    const vence =
      typeof detalle.vence === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(detalle.vence)
        ? ` · la oferta vale hasta el ${diaMes(new Date(`${detalle.vence}T12:00:00`))}`
        : '';
    return `${String(detalle.producto ?? 'Lo ofrecido')} a ${soles(detalle.precio_oferta)}${de}${vence}`;
  }
  // paid_slot_full de una cita: { slot: "2026-10-22 16:00", motivo }.
  if (typeof detalle.slot === 'string' && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(detalle.slot)) {
    const d = new Date(`${detalle.slot.slice(0, 10)}T12:00:00`);
    const dia = `${diaMes(d)} a las ${detalle.slot.slice(11, 16)}`;
    return typeof detalle.motivo === 'string' && detalle.motivo ? `${dia} · ${detalle.motivo}` : dia;
  }
  const texto = detalle.mensaje ?? detalle.message ?? detalle.detail ?? detalle.reason;
  if (typeof texto === 'string') return texto;
  const claves = Object.keys(detalle);
  if (!claves.length) return 'Sin detalle.';
  return claves.map((k) => `${k}: ${String(detalle[k])}`).join(' · ');
}

/**
 * Una cita en la ficha: qué, cuándo, con quién, para quién — y, si ya pasó,
 * cómo acabó y cuánto fue.
 *
 * El sello de «vino / no vino / presunta» es el de lib/panel/confirmacion.ts,
 * el mismo que la Agenda: una cita que cerró el reloj se lee «Presunta» aquí
 * y allí, no «Vino». Salvo la cancelada, que ese módulo no contempla —para él
 * es «Sin resolver», y en un historial eso es falso: sí se sabe qué pasó.
 */
function FilaCita({
  cita,
  estilista,
  importe,
  pasada = false,
  v,
}: {
  cita: Cita;
  /** Las palabras de este negocio. Ver lib/panel/vocabulario. */
  v: Vocabulario;
  estilista?: string;
  importe?: number;
  pasada?: boolean;
}) {
  const fecha = cita.recurrente
    ? 'Grupo recurrente'
    : cita.inicio
      ? pasada
        ? diaMes(cita.inicio)
        : `${diaMes(cita.inicio)}, ${hora(cita.inicio)}`
      : '—';
  const para = paraQuien(cita);

  const sello = !pasada
    ? null
    : cita.status === 'cancelled'
      ? { label: 'Cancelada', color: '#93938C', ayuda: `Se canceló antes de ${v.la} ${v.sesion}.` }
      : selloCumplido('appointment', cita.status, cita.cumplido_por);

  return (
    <div className="hist">
      <b>
        {cita.service || cap(v.sesion)}
        {sello && (
          <span title={sello.ayuda} style={{ color: sello.color, fontWeight: 700, marginLeft: 6, fontSize: 11 }}>
            · {sello.label}
          </span>
        )}
      </b>
      <small>
        {[fecha, estilista && `con ${estilista}`, para, importe ? soles(importe) : '']
          .filter(Boolean)
          .join(' · ')}
      </small>
    </div>
  );
}
