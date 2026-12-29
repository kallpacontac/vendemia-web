'use client';

/**
 * ══════════════════════════════════════════════════════════════════════════
 * CONFIGURACIÓN · la pantalla que de verdad cambia cómo trabaja Mia
 * ══════════════════════════════════════════════════════════════════════════
 *
 * Todo lo de aquí sale por la cola de comandos: `update_company` para la
 * empresa, `upsert_catalog_item` / `delete_catalog_item` para el catálogo y
 * `add_member` para dar acceso a otra persona.
 *
 * Tres cosas que este formulario respeta y conviene no deshacer:
 *
 * 1 · LA CONFIGURACIÓN ES DATOS, NO TEXTO. El horario vive en `schedule`, los
 *     precios en `catalog`, los pagos en `payment_methods`. Ahí es donde el
 *     motor los lee. Las reglas (`custom_rules`) son para CÓMO comportarse, y
 *     escribir ahí "abrimos domingos" contra un `schedule` con domingo cerrado
 *     hace que Mia ofrezca una hora que la tool luego rechaza, delante del
 *     cliente. Lo que no se duplica no se puede contradecir.
 *
 * 2 · SOLO SE MANDA LO QUE CAMBIÓ, y no es una optimización. El bot calcula
 *     `ignored` comparando el valor antes y después, así que un campo mandado
 *     con el valor que ya tenía vuelve ahí igual que uno rechazado. Mandándolo
 *     todo, pulsar Guardar sin tocar nada devolvía los 20 campos en `ignored` y
 *     la pantalla acusaba al bot de un fallo inexistente. Con el patch reducido
 *     a lo modificado, `ignored` vacío es lo normal y lo que aparezca ahí sí es
 *     un problema. Ver construirPatch() y guardar().
 *
 * 3 · NO HAY QR, Y NO LO VA A HABER. Un QR de WhatsApp es una sesión completa:
 *     quien lo escanea antes que el dueño se queda con el número del negocio.
 *     El emparejamiento se hace en persona. Si `status = needs_qr`, lo único
 *     que puede hacer el panel es avisar.
 */
import { Fragment, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import AlmuerzoDia, { errorDeDescanso } from '@/components/panel/AlmuerzoDia';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import AvisosCelular from '@/components/panel/AvisosCelular';
import AvisosWhatsapp from '@/components/panel/AvisosWhatsapp';
import GoogleCalendar from '@/components/panel/GoogleCalendar';
import CanalesMeta from '@/components/panel/CanalesMeta';
import RecordatoriosEnAjustes from '@/components/panel/RecordatoriosEnAjustes';
import OrdenarRegla from '@/components/panel/OrdenarRegla';
import LectorDePagos from '@/components/panel/LectorDePagos';
import FotoDelTicket from '@/components/panel/FotoDelTicket';
import ComoAtiendeMia from '@/components/panel/ComoAtiendeMia';
import {
  hibridoRoto,
  leerCanalCierre,
  leerModoAtencion,
  serviciosDeCierre,
  type CanalCierre,
  type ModoAtencion,
} from '@/lib/panel/modoAtencion';
import {
  ArrowLeft,
  ArrowRight,
  CalendarCheck,
  CalendarClock,
  Camera,
  ChevronDown,
  ChevronUp,
  Clock,
  FileText,
  Flag,
  Hand,
  ListChecks,
  MessageSquare,
  Plus,
  Scissors,
  ShieldCheck,
  Store,
  Trash2,
  UserSquare,
  Users,
  Wallet,
  Wifi,
} from 'lucide-react';
import Topbar from '@/components/panel/Topbar';
import Equipo from '@/components/panel/Equipo';
import OrdenDelMenu from '@/components/panel/OrdenDelMenu';
import PermisosAdmin from '@/components/panel/PermisosAdmin';
import AdjuntosNota, {
  adjuntosNotaATexto,
  leerAdjuntosNota,
  type AdjuntoNota,
} from '@/components/panel/AdjuntosNota';
import { useSesion } from '@/components/panel/Sesion';
import SeccionFacturacion from '@/modules/facturacion/ui/SeccionFacturacion';
import { necesitaEmparejar, useSalud } from '@/components/panel/Salud';
import { useAvisar } from '@/components/panel/Avisos';
import { useCargar } from '@/components/panel/useCargar';
import { supabase } from '@/lib/supabase/client';
import { esAppointmentFamily, esEcommerce } from '@/lib/panel/modo';
import { soloLeeLoDelDueno } from '@/lib/panel/roles';
import { cap, vocabulario } from '@/lib/panel/vocabulario';
import { PAGO_CADUCA_HORAS } from '@/lib/panel/adelantos';
import { demoActivo } from '@/lib/panel/demo';
import { MODOS_FOTO_PAGO, TEXTO_MODO, type EquipoVeApartadas, type ModoFotoPago } from '@/lib/panel/fotoPago';
import '@/components/panel/foto-del-pago.css';
import './configuracion.css';
import { getCatalogo, getCompania } from '@/lib/supabase/queries';
import { b01 } from '@/lib/supabase/parse';
import { BotNoResponde, encolar, type ResultadoUpdateCompany } from '@/lib/supabase/commands';
import type {
  BusinessMode,
  ClaveDia,
  Horario,
  MetodoPago,
  PreguntaObligatoria,
  TipoPago,
} from '@/lib/supabase/types';

const DIAS: { clave: ClaveDia; nombre: string }[] = [
  { clave: 'monday', nombre: 'Lunes' },
  { clave: 'tuesday', nombre: 'Martes' },
  { clave: 'wednesday', nombre: 'Miércoles' },
  { clave: 'thursday', nombre: 'Jueves' },
  { clave: 'friday', nombre: 'Viernes' },
  { clave: 'saturday', nombre: 'Sábado' },
  { clave: 'sunday', nombre: 'Domingo' },
];

const PAGOS: { valor: TipoPago; etiqueta: string; pideNumero: boolean }[] = [
  { valor: 'yape', etiqueta: 'Yape', pideNumero: true },
  { valor: 'plin', etiqueta: 'Plin', pideNumero: true },
  { valor: 'bank_transfer', etiqueta: 'Transferencia', pideNumero: true },
  { valor: 'cash', etiqueta: 'Efectivo', pideNumero: false },
  { valor: 'cod', etiqueta: 'Contra entrega', pideNumero: false },
];

/**
 * Atajos del tono: rellenan el texto, no lo sustituyen por una lista cerrada.
 * `bot_tone` entra tal cual en «TU TONO» del prompt, así que el dueño puede
 * partir de uno y retocarlo. Escribirlo desde cero era la parte en blanco
 * que más se quedaba sin rellenar.
 */
const TONOS: { etiqueta: string; texto: string }[] = [
  { etiqueta: 'Cercano', texto: 'Cercano y cálido. Tutea al cliente, frases cortas y algún emoji, sin pasarse.' },
  { etiqueta: 'Profesional', texto: 'Profesional y amable. Trata de usted, sin jerga ni emojis.' },
  { etiqueta: 'Alegre', texto: 'Alegre y con jerga peruana. Tutea y usa emojis con moderación.' },
  { etiqueta: 'Directo', texto: 'Directo y breve. Responde lo justo y lleva al cliente a reservar o comprar.' },
];

/** Las pestañas de «Tu panel». */
type PestanaPanel = 'negocio' | 'oferta' | 'cobros' | 'equipo';

/** Lo que espera Ajustes tras el último cambio antes de guardarlo: escribir seguido es un solo guardado. */
const ESPERA_AUTOGUARDADO_MS = 1200;

/** Algo que todavía no se puede guardar, por qué, y dónde está. Ver «SE GUARDA SOLO». */
interface Falta {
  claves: string[];
  motivo: string;
  vista: 'mia' | 'panel';
  pestana?: PestanaPanel;
  paso?: number;
}

/** El aviso pequeño de abajo. `en_cola`: guardado, y el bot lo aplica cuando lo recoja. */
type EstadoGuardado =
  | { tipo: 'quieto' | 'guardando' | 'guardado' | 'en_cola' | 'demo' }
  | { tipo: 'error'; texto: string };

/** Lo que el formulario edita de `companies`. Todos están en la lista blanca del bot. */
interface Formulario {
  name: string;
  bot_name: string;
  business_mode: BusinessMode;
  whatsapp_phone: string;
  owner_phone: string;
  admin_phone: string;
  location: string;
  business_description: string;
  slot_minutes: number;
  require_payment_to_confirm: boolean;
  asumir_asistencia: boolean;
  verify_vouchers: boolean;
  /*
   * Sin `request_location` ni `proactive_venue` (20-nov-2026). Siguen en la
   * lista blanca del bot, pero desde af988a8 (se borró el árbol determinista)
   * el bot no los lee en ningún sitio: el prompt pone «DÓNDE ESTAMOS» siempre
   * que haya `location`. Dos interruptores que no hacían nada eran la peor
   * opción: el dueño los apagaba y Mia seguía igual.
   */
  delivery_type: 'delivery' | 'pickup' | 'both';
  bot_tone: string;
  /**
   * La columna VIEJA del saludo. No tiene campo propio en la pantalla: el bot
   * usa `welcome_note` y solo si está vacío cae a esta (agent.prompt.ts,
   * «AL SALUDAR»). Con las dos a la vista, el dueño rellenaba las dos y una no
   * salía nunca. Ver saludoEnLaVieja y construirPatch().
   */
  hook_question: string;
  /** EL saludo, el único que se edita. Si en la base solo hay `hook_question`, se enseña esa. */
  welcome_note: string;
  closing_note: string;
  /** Hasta 3 fotos/vídeos/audios. Viajan como texto JSON (ver construirPatch). */
  welcome_media: AdjuntoNota[];
  closing_media: AdjuntoNota[];
  custom_rules: string;
  return_policy: string;
  /** Cómo atiende Mia (bot 0049). Ver lib/panel/modoAtencion.ts y ComoAtiendeMia. */
  modo_atencion: ModoAtencion;
  servicio_cierre: string;
  canal_cierre: CanalCierre;
}

/**
 * Una pregunta lista para viajar: sin espacios de más, sin claves vacías.
 *
 * Importa que sea DETERMINISTA —mismas claves, mismo orden— porque el patch se
 * calcula comparando cadenas: `qualifying_questions` es `text`, no `jsonb`. Si
 * reserializáramos con las claves en otro orden, el campo saldría como cambiado
 * cada vez que se abre la pantalla aunque nadie hubiera tocado nada.
 */
/** Los campos de cobro, con el nombre que ve quien los intentó cambiar. */
const CAMPO_DEL_DUENO: Record<string, string> = {
  payment_methods: 'los métodos de pago',
  owner_phone: 'el teléfono del dueño',
  admin_phone: 'el teléfono del administrador',
  whatsapp_phone: 'el número de WhatsApp',
};

function limpiar(p: PreguntaObligatoria): PreguntaObligatoria {
  const clave = p.field_key?.trim();
  return {
    question: p.question.trim(),
    reject_if: p.reject_if?.trim() || null,
    reject_message: p.reject_message?.trim() || null,
    is_terminal: Boolean(p.is_terminal),
    // Sin `field_key` no hay dónde guardar la respuesta, y entonces `required`
    // no significa nada. Las dos se caen juntas.
    ...(clave ? { field_key: clave, required: Boolean(p.required) } : {}),
    // Solo cuando está encendida: así las preguntas que nadie ha marcado se
    // serializan igual que antes y no salen como «cambiadas» al abrir la pantalla.
    ...(clave && p.visible_empleado ? { visible_empleado: true } : {}),
  };
}

/**
 * ¿Las reglas del negocio siguen pidiendo el comprobante?
 *
 * ══════════════════════════════════════════════════════════════════════════
 * ESTO ES LO QUE EVITA EL «EL INTERRUPTOR NO FUNCIONA»
 * ══════════════════════════════════════════════════════════════════════════
 *
 * `custom_rules` es texto libre que entra tal cual en el prompt, y el alta
 * antigua metía ahí «Pide el comprobante de pago antes de dar el pedido por
 * cerrado». NINGUNA columna apaga ese texto.
 *
 * Así que un negocio que apaga la revisión automática y deja esa línea puesta
 * se queda en el peor sitio posible: el bot sigue pidiendo una captura que ya
 * no va a mirar nadie. Desde fuera eso se lee como «el interruptor no hace
 * nada», y acaba en un mensaje de soporte.
 *
 * Devuelve la línea entera y no un booleano para poder citarla: leer sus
 * propias palabras es lo que hace que el dueño sepa qué borrar.
 */
function reglaQuePideComprobante(reglas: string): string | null {
  return (
    reglas
      .split('\n')
      .map((l) => l.trim())
      .find((l) => /comprobante|voucher|captura del pago/i.test(l)) ?? null
  );
}

/**
 * El patch COMPLETO, como si todo hubiera cambiado. No se manda tal cual: es la
 * foto contra la que guardar() compara para quedarse solo con lo modificado.
 *
 * Se usa también para la foto inicial, y eso es justo lo que hace que la
 * comparación funcione: los dos lados salen del mismo serializador, así que un
 * campo intacto produce una cadena idéntica byte a byte.
 */
function construirPatch(
  form: Formulario,
  horario: Horario,
  pagos: MetodoPago[],
  preguntas: PreguntaObligatoria[],
  pideEmpleado: boolean,
  saludoEnLaVieja: boolean,
): Record<string, string | number> {
  /*
   * Un solo saludo en pantalla, dos columnas detrás (ver Formulario.hook_question).
   *  · Si el texto de pantalla ES el que vino de la columna vieja, `welcome_note`
   *    se queda vacía: así abrir la pantalla no cuenta como cambio, y el bot sigue
   *    saludando con la vieja como hasta ahora.
   *  · Si se borra el saludo, se borran las dos: si no, el bot caería a la vieja
   *    y seguiría saludando con un texto que el dueño cree haber quitado.
   */
  const saludo = form.welcome_note;
  const welcome_note = saludoEnLaVieja && saludo === form.hook_question ? '' : saludo;
  const hook_question = saludo.trim() ? form.hook_question : '';
  return {
    ...form,
    welcome_note,
    hook_question,
    require_payment_to_confirm: b01(form.require_payment_to_confirm),
    asumir_asistencia: b01(form.asumir_asistencia),
    verify_vouchers: b01(form.verify_vouchers),
    ask_employee: b01(pideEmpleado),
    // ⚠️ Los tres son `text` en el espejo, no jsonb.
    schedule: JSON.stringify(horario),
    payment_methods: JSON.stringify(pagos),
    qualifying_questions: JSON.stringify(preguntas.map(limpiar)),
    welcome_media: adjuntosNotaATexto(form.welcome_media),
    closing_media: adjuntosNotaATexto(form.closing_media),
  };
}

/**
 * `?paso=3` abre directo en Reglas y política — lo usa el aviso de huecos de
 * conocimiento del catálogo para mandar aquí con «editar reglas del negocio»
 * ya en la pantalla correcta, en vez de dejar que alguien cuente hasta 3.
 */
export default function ConfiguracionPage() {
  return (
    <Suspense
      fallback={
        <main className="main">
          <div className="cargando">
            <div className="spin" />
            Cargando configuración…
          </div>
        </main>
      }
    >
      <Configuracion />
    </Suspense>
  );
}

function Configuracion() {
  const { companyId, rol, esAdminPlataforma, canchas, cobroFoto, recargarCobroFoto } = useSesion();
  // Pagos y teléfonos: tras el corte, solo los cambia el dueño (el bot no los aplica a nadie más).
  const delDueno = soloLeeLoDelDueno(rol);
  const { salud, desconocido } = useSalud();
  /** Sabemos que el bot está apagado: el cambio se guarda igual (queda en la cola) y se aplica al encenderlo. */
  const botApagado = !desconocido && salud?.vivo === false;
  const avisar = useAvisar();
  const parametros = useSearchParams();

  const [paso, setPaso] = useState(() => {
    const p = Number(parametros.get('paso'));
    // Los números internos del asistente son 3, 4 y 5 —hay enlaces con ?paso=3 y
    // ?paso=4—; el 1 y el 2 (negocio, catálogo, horario, pagos) pasaron a «Tu panel».
    // En pantalla se ven como 1, 2 y 3.
    return p >= 3 && p <= 5 ? p : 3;
  });

  /**
   * `?equipo=1`: el aviso de la barra superior trae aquí al dueño. «Acceso del
   * equipo» vive plegado en «Tu equipo y tu panel», debajo del asistente: se
   * despliega y se lleva a la vista.
   *
   * Es un efecto y no solo el valor inicial: si ya estaba en Ajustes, el enlace
   * cambia la URL sin volver a montar la página.
   */
  const irAlEquipo = parametros.get('equipo') === '1';
  const seccionEquipo = useRef<HTMLDivElement>(null);
  /** Equipo, menú, boletas, caja y Google Calendar: dueño, administrador y admin de la plataforma. */
  const gestiona = rol === 'dueno' || rol === 'admin' || esAdminPlataforma;

  /**
   * La pestaña de Tu panel. Los enlaces de otras pantallas abren la suya:
   * `?equipo=1` → Equipo, `#facturacion` → Cobros, `?google=` / `#google-calendar`
   * → Servicios y horario. Cada sección hace su propio scroll al montarse.
   */
  const [pestana, setPestana] = useState<PestanaPanel>(() => {
    const hash = typeof window === 'undefined' ? '' : window.location.hash;
    if (parametros.get('equipo') === '1') return 'equipo';
    if (hash === '#facturacion') return 'cobros';
    if (parametros.has('google') || hash === '#google-calendar' || hash === '#recordatorios') return 'oferta';
    return 'negocio';
  });

  /**
   * Ajustes tiene dos cosas que no se mezclan (20-nov-2026, Alvaro: «siempre
   * aparece esto»): Tu negocio (los 4 pasos: datos, cobros y cómo atiende el
   * asistente) y Tu panel (caja, equipo,
   * menú, boletas, avisos de este celular, Google Calendar). Antes el segundo
   * colgaba debajo de cualquier paso. Ahora se elige arriba y se ve uno solo.
   * El botón dice «Tu negocio» y no el nombre del asistente: cada negocio le
   * pone el suyo («¿quién es Pierina?») y la vista es más que el asistente.
   * Tu panel es la vista por defecto (Alvaro, 20-nov: «todo lo general, y debe
   * estar primero»): ahí también van los datos del negocio. Por eso los enlaces a
   * algo de Tu panel (`?equipo=1`, `?avisos=1`, `?google=`, `#facturacion`,
   * `#google-calendar`) no necesitan nada: cada sección hace su propio scroll.
   */
  const [vista, setVista] = useState<'mia' | 'panel'>(() => {
    // Tu panel es lo general y va primero. Solo un enlace a un paso del asistente abre el asistente.
    const p = Number(parametros.get('paso'));
    return p >= 3 && p <= 5 ? 'mia' : 'panel';
  });

  const [form, setForm] = useState<Formulario | null>(null);
  const [horario, setHorario] = useState<Horario>({});
  const [pagos, setPagos] = useState<MetodoPago[]>([]);
  const [preguntas, setPreguntas] = useState<PreguntaObligatoria[]>([]);
  const [pideEmpleado, setPideEmpleado] = useState(false);
  /** Al cargar, el saludo solo estaba en `hook_question`. Ver construirPatch(). */
  const [saludoEnLaVieja, setSaludoEnLaVieja] = useState(false);
  const [guardando, setGuardando] = useState(false);
  /** Qué nota tiene un adjunto subiéndose. Con alguno a medias no se guarda. */
  const [subiendo, setSubiendo] = useState({ welcome_media: false, closing_media: false });
  const subiendoNotas = subiendo.welcome_media || subiendo.closing_media;
  const alSubirSaludo = useCallback((v: boolean) => setSubiendo((s) => ({ ...s, welcome_media: v })), []);
  const alSubirCierre = useCallback((v: boolean) => setSubiendo((s) => ({ ...s, closing_media: v })), []);

  const cargado = form !== null;
  useEffect(() => {
    if (!irAlEquipo) return;
    setVista('panel');
    setPestana('equipo');
    // Tras el render, que es cuando la sección existe.
    const t = setTimeout(() => {
      seccionEquipo.current?.scrollIntoView({ block: 'start', behavior: 'smooth' });
    }, 80);
    return () => clearTimeout(t);
    // `cargado`: mientras el formulario no llega, la página enseña «Cargando…»
    // y la sección todavía no existe.
  }, [irAlEquipo, cargado]);
  /**
   * La foto de cómo estaba todo al cargar. Es lo único que distingue "esto no
   * cambió" de "el bot lo rechazó" cuando llega la respuesta del comando.
   */
  const [original, setOriginal] = useState<Record<string, string | number> | null>(null);

  const { datos, recargar } = useCargar(async () => {
    if (!companyId) return null;
    const [empresa, catalogo, miembros] = await Promise.all([
      getCompania(companyId),
      getCatalogo(companyId),
      supabase().from('memberships').select('auth_user_id, role').eq('company_id', companyId),
    ]);
    return { empresa, catalogo, miembros: (miembros.data ?? []) as { role: string }[] };
  }, [companyId]);

  // El formulario se rellena una vez, cuando llegan los datos. Después NO se
  // pisa con cada recarga: si el espejo llega mientras alguien escribe, le
  // borraría lo que está tecleando.
  useEffect(() => {
    const e = datos?.empresa;
    if (!e || form) return;
    const inicial: Formulario = {
      name: e.name ?? '',
      bot_name: e.bot_name ?? '',
      business_mode: e.business_mode ?? 'appointment',
      whatsapp_phone: e.whatsapp_phone ?? '',
      owner_phone: e.owner_phone ?? '',
      admin_phone: e.admin_phone ?? '',
      location: e.location ?? '',
      business_description: e.business_description ?? '',
      slot_minutes: e.slot_minutes ?? 30,
      require_payment_to_confirm: e.require_payment_to_confirm === 1,
      asumir_asistencia: e.asumir_asistencia === 1,
      /**
       * ⚠️ `!== 0`, NO `=== 1`. En Postgres es `integer not null default 1`:
       * encendido es el valor por defecto. Con `=== 1`, un `null` que llegara
       * del espejo se pintaría apagado, y eso le diría al dueño que no le
       * revisamos los pagos justo cuando sí se los estamos revisando. Ante la
       * duda, la casilla dice la verdad conservadora.
       */
      verify_vouchers: e.verify_vouchers !== 0,
      delivery_type: e.delivery_type ?? 'pickup',
      bot_tone: e.bot_tone ?? '',
      hook_question: e.hook_question ?? '',
      // El mismo orden que el bot: manda `welcome_note`; si está vacía, la vieja.
      welcome_note: e.welcome_note?.trim() ? e.welcome_note : (e.hook_question ?? ''),
      closing_note: e.closing_note ?? '',
      welcome_media: leerAdjuntosNota(e.welcome_media),
      closing_media: leerAdjuntosNota(e.closing_media),
      custom_rules: e.custom_rules ?? '',
      return_policy: e.return_policy ?? '',
      // Sin la 0049 en el espejo llegan undefined: 'cierra' / 'llamada' / '', y como no cambian no viajan.
      modo_atencion: leerModoAtencion(e.modo_atencion),
      servicio_cierre: e.servicio_cierre ?? '',
      canal_cierre: leerCanalCierre(e.canal_cierre),
    };
    const vieja = !e.welcome_note?.trim() && Boolean(e.hook_question?.trim());
    setForm(inicial);
    setSaludoEnLaVieja(vieja);
    setHorario(e.horario);
    setPagos(e.pagos);
    setPreguntas(e.preguntas);
    setPideEmpleado(e.pideEmpleado);
    setOriginal(construirPatch(inicial, e.horario, e.pagos, e.preguntas, e.pideEmpleado, vieja));
  }, [datos, form]);

  const set = <K extends keyof Formulario>(k: K, v: Formulario[K]) =>
    setForm((f) => (f ? { ...f, [k]: v } : f));
  const cambiarAdjuntos =
    (k: 'welcome_media' | 'closing_media') => (cambio: (l: AdjuntoNota[]) => AdjuntoNota[]) =>
      setForm((f) => (f ? { ...f, [k]: cambio(f[k]) } : f));

  /**
   * Lo que cambió desde que se abrió la pantalla.
   *
   * Se calcula UNA vez y lo usan las dos cosas que lo necesitan: la barra de
   * guardar —que aparece solo si hay algo— y guardar() —que manda exactamente
   * esto—. Calcularlo dos veces por separado es como se llega a una barra que
   * dice "tienes cambios" sobre un botón que responde "no hay nada que guardar".
   */
  const patch = useMemo(() => {
    if (!form) return {};
    const completo = construirPatch(form, horario, pagos, preguntas, pideEmpleado, saludoEnLaVieja);
    return Object.fromEntries(
      Object.entries(completo).filter(([k, v]) => !original || v !== original[k]),
    );
  }, [form, horario, pagos, preguntas, pideEmpleado, saludoEnLaVieja, original]);

  /**
   * «Comprobante al cobrar» (datos 0010). NO va en el patch de `update_company`:
   * vive en `cobro_ajustes`, que el bot no conoce, y se guarda con su propia
   * función (solo el dueño), al elegir la opción.
   */
  const [fotoPago, setFotoPago] = useState<ModoFotoPago | null>(null);
  const fotoOriginal = cobroFoto && !cobroFoto.sinMigrar ? cobroFoto.modo : null;
  useEffect(() => {
    if (fotoPago === null && fotoOriginal !== null) setFotoPago(fotoOriginal);
  }, [fotoOriginal, fotoPago]);

  /** Elige y guarda «Comprobante al cobrar»; si no se guarda, vuelve a la que había. */
  async function elegirFotoPago(modo: ModoFotoPago) {
    const antes = fotoPago;
    setFotoPago(modo);
    if (!(await guardarFotoPago(modo, true))) setFotoPago(antes);
  }

  /** Guarda «Comprobante al cobrar». true si quedó guardado. */
  async function guardarFotoPago(modo: ModoFotoPago, solo: boolean): Promise<boolean> {
    if (demoActivo()) {
      avisar('Estás en modo demo: no se guarda nada. Sal del modo demo para cambiar algo de verdad.', 'espera');
      return false;
    }
    if (!companyId) return false;
    const { error } = await supabase().rpc('cobro_foto_guardar', { p_company: companyId, p_modo: modo });
    if (error) {
      avisar(error.message, 'error');
      return false;
    }
    recargarCobroFoto();
    if (solo) avisar(`Comprobante al cobrar: ${TEXTO_MODO[modo].titulo.toLowerCase()}.`, 'ok');
    return true;
  }

  /** «Los empleados cobran» (datos 0012). Solo el equipo de Vendemia; la base lo vuelve a mirar. */
  async function cambiarEmpleadoCobra(activo: boolean) {
    if (demoActivo()) {
      avisar('Estás en modo demo: no se guarda nada. Sal del modo demo para cambiar algo de verdad.', 'espera');
      return;
    }
    if (!companyId) return;
    const { error } = await supabase().rpc('cobro_empleado_guardar', { p_company: companyId, p_activo: activo });
    if (error) {
      avisar(error.message, 'error');
      return;
    }
    recargarCobroFoto();
    avisar(activo ? 'El equipo puede confirmar pagos recibidos por el lector activo.' : 'El equipo ya no puede confirmar pagos del lector.', 'ok');
  }

  /**
   * Qué citas apartadas ve el equipo en Mi agenda (datos 0029 + 0030): solo las confirmadas, también
   * las que ya mandaron la captura del adelanto, o todas. Dueño o administrador.
   */
  async function cambiarEquipoVeApartadas(modo: EquipoVeApartadas) {
    if (demoActivo()) {
      avisar('Estás en modo demo: no se guarda nada. Sal del modo demo para cambiar algo de verdad.', 'espera');
      return;
    }
    if (!companyId) return;
    let { error } = await supabase().rpc('equipo_ve_apartadas_guardar', { p_company: companyId, p_modo: modo });
    // Sin la 0030: las dos posturas de la 0029 siguen funcionando.
    if (error && /equipo_ve_apartadas_guardar|PGRST202/.test(`${error.code} ${error.message}`)) {
      if (modo === 'con_captura') {
        avisar('Para «con captura» falta la actualización 0030 en la base de datos.', 'error');
        return;
      }
      ({ error } = await supabase().rpc('equipo_ve_por_pagar_guardar', { p_company: companyId, p_activo: modo === 'todas' }));
    }
    if (error) {
      avisar(/equipo_ve_por_pagar_guardar|PGRST202/.test(`${error.code} ${error.message}`)
        ? 'Falta la actualización 0029 en la base de datos.'
        : error.message, 'error');
      return;
    }
    recargarCobroFoto();
    avisar(
      modo === 'todas'
        ? 'Tu equipo ya ve todas las citas que esperan pago, con lo que falta del adelanto.'
        : modo === 'con_captura'
          ? 'Tu equipo ya ve las citas cuyo cliente mandó la captura del adelanto, aunque no esté aprobada.'
          : 'Tu equipo solo ve las citas confirmadas.',
      'ok',
    );
  }

  /**
   * Entrega y la ubicación del pedido: en una tienda, y en un negocio de citas
   * con al menos un PRODUCTO activo (la cera de la barbería). El bot usa
   * `delivery_type` para ese producto igual que en una tienda.
   */
  const vendeProductos =
    !!form &&
    (esEcommerce(form.business_mode) ||
      (datos?.catalogo ?? []).some((c) => c.activo && c.tipo === 'producto'));

  /**
   * ══════════════════════════════════════════════════════════════════════════
   * SE GUARDA SOLO (5-dic-2026)
   * ══════════════════════════════════════════════════════════════════════════
   *
   * Alvaro: «si cada botón se guarda automáticamente, no sería necesario» el
   * Guardar. Ajustes tenía dos maneras de guardar mezcladas: avisos, Google,
   * menú, foto del ticket y lo que ve el equipo se guardaban al tocarlos; lo de
   * esta página esperaba a una barra que salía abajo. El dueño no tenía forma de
   * saber cuál era cuál, y lo que cambiaba en una pestaña y dejaba sin guardar
   * se perdía al irse a otra pantalla.
   *
   * Ahora todo se guarda solo, ESPERA_AUTOGUARDADO_MS después del último
   * cambio, y solo lo que cambió (nota 2 de la cabecera). Un aviso pequeño
   * abajo dice «Guardando…» / «Guardado».
   *
   * Lo que todavía no se puede guardar (un Yape sin número, un almuerzo fuera
   * del día, una pregunta sin texto, el híbrido sin servicio, un adjunto a
   * medio subir) NO viaja: se queda en pantalla, el aviso dice qué falta y lleva
   * allí, y el resto de cambios sí se guarda.
   *
   * Boletas (facturación) se queda con su botón: lleva el token de SUNAT y se
   * guarda todo junto o nada.
   */
  const faltas = useMemo(() => {
    const out: Falta[] = [];
    if (!form) return out;
    /*
     * Lo que se guarda solo no puede guardarse A MEDIAS: quien se para a mitad
     * de escribir un teléfono, o borra la duración para poner otra, no quiere
     * que Mia trabaje un segundo con «5198» o con turnos de 0 minutos.
     */
    if (!form.name.trim()) out.push({ claves: ['name'], motivo: 'Escribe el nombre del negocio.', vista: 'panel', pestana: 'negocio' });
    if (!form.bot_name.trim()) out.push({ claves: ['bot_name'], motivo: 'Escribe el nombre de tu asistente.', vista: 'mia', paso: 3 });
    for (const [clave, quien] of [
      ['whatsapp_phone', 'El WhatsApp de tu asistente'],
      ['owner_phone', 'El teléfono del dueño'],
      ['admin_phone', 'El teléfono del administrador'],
    ] as const) {
      const v = form[clave].trim();
      if (v && v.replace(/\D/g, '').length < 9) {
        out.push({ claves: [clave], motivo: `${quien} parece incompleto: se guarda cuando tenga todos los números.`, vista: 'panel', pestana: 'negocio' });
      }
    }
    if (esAppointmentFamily(form.business_mode) && !(form.slot_minutes >= 5)) {
      out.push({ claves: ['slot_minutes'], motivo: 'La duración por turno tiene que ser de 5 minutos o más.', vista: 'panel', pestana: 'oferta' });
    }
    const sinNumero = pagos.find((p) => PAGOS.find((x) => x.valor === p.type)?.pideNumero && !p.number?.trim());
    if (sinNumero) {
      const nombre = PAGOS.find((x) => x.valor === sinNumero.type)?.etiqueta ?? sinNumero.type;
      out.push({
        claves: ['payment_methods'],
        motivo: `Falta el número de ${nombre}. Los métodos de pago se guardan cuando lo escribas.`,
        vista: 'panel',
        pestana: 'cobros',
      });
    }
    for (const { clave, nombre } of DIAS) {
      const e = errorDeDescanso(nombre, horario[clave]);
      if (e) {
        out.push({ claves: ['schedule'], motivo: `${e}. El horario se guarda cuando lo corrijas.`, vista: 'panel', pestana: 'oferta' });
        break;
      }
    }
    const huerfana = preguntas.find((p) => p.required && !p.field_key?.trim());
    if (preguntas.some((p) => !p.question.trim())) {
      out.push({ claves: ['qualifying_questions'], motivo: 'Hay una pregunta sin texto: escríbela o bórrala y se guarda.', vista: 'mia', paso: 4 });
    } else if (huerfana) {
      out.push({
        claves: ['qualifying_questions'],
        motivo: `«${huerfana.question.trim()}» es imprescindible pero no tiene nombre en la ficha: pónselo o apaga «imprescindible».`,
        vista: 'mia',
        paso: 4,
      });
    }
    const rota = hibridoRoto(form.modo_atencion, form.business_mode, form.servicio_cierre, serviciosDeCierre(datos?.catalogo ?? []));
    if (rota) {
      out.push({
        claves: ['modo_atencion', 'servicio_cierre', 'canal_cierre'],
        motivo: `Cómo atiende ${form.bot_name || 'Mia'}: ${rota}`,
        vista: 'mia',
        paso: 3,
      });
    }
    return out;
  }, [form, pagos, horario, preguntas, datos?.catalogo]);

  /**
   * Lo que sale en el próximo guardado (`listo`) y lo que se queda esperando
   * (`faltasVivas`). Una falta solo cuenta si toca algo que cambió: un
   * servicio de cierre borrado después no frena guardar el tono (la tarjeta
   * ya lo avisa, y el bot atiende como «cierra» mientras tanto).
   */
  const { listo, faltasVivas } = useMemo(() => {
    const vivas = faltas.filter((f) => f.claves.some((k) => k in patch));
    const fuera = new Set(vivas.flatMap((f) => f.claves));
    if (subiendo.welcome_media) fuera.add('welcome_media');
    if (subiendo.closing_media) fuera.add('closing_media');
    return {
      listo: Object.fromEntries(Object.entries(patch).filter(([k]) => !fuera.has(k))) as Record<string, string | number>,
      faltasVivas: vivas,
    };
  }, [patch, faltas, subiendo]);
  /** Como cadena para el efecto: el objeto es nuevo en cada render. */
  const firmaListo = JSON.stringify(listo);
  const [estado, setEstado] = useState<EstadoGuardado>({ tipo: 'quieto' });

  async function guardar(enviar: Record<string, string | number>) {
    if (!companyId || Object.keys(enviar).length === 0) return;
    if (demoActivo()) {
      setEstado({ tipo: 'demo' });
      return;
    }
    setGuardando(true);
    setEstado({ tipo: 'guardando' });
    /**
     * La foto se rehace SOLO con lo que se mandó (no con todo el formulario): lo
     * que se quedó esperando —un Yape sin número— tiene que seguir contando como
     * cambio para que se guarde cuando se complete.
     */
    const marcarEnviado = () => setOriginal((o) => ({ ...(o ?? {}), ...enviar }));
    try {
      const r = await encolar<ResultadoUpdateCompany>(companyId, 'update_company', { patch: enviar }, botApagado ? 3000 : 15000);
      marcarEnviado();
      setEstado({ tipo: 'guardado' });
      recargar();
      /*
       * Una alarma de verdad: todo lo que iba llevaba un valor distinto del que
       * había, así que si vuelve en `ignored` es que el bot no lo acepta —
       * normalmente un campo fuera de EDITABLE_COMPANY_FIELDS.
       */
      if (r?.ignored?.length) avisar(`El bot no aceptó estos campos: ${r.ignored.join(', ')}`, 'error');
      // Campos que sí cambiaban y no se aplicaron por el rol de quien guarda. El resto se guardó.
      const vetados = r?.sin_permiso ?? [];
      if (vetados.length) {
        avisar(`Esto solo lo cambia el dueño: ${vetados.map((c) => CAMPO_DEL_DUENO[c] ?? c).join(', ')}.`, 'error');
      }
    } catch (e) {
      if (e instanceof BotNoResponde) {
        // ⚠️ Está en la cola y se aplicará: no es un fallo y no se vuelve a mandar. Ver useComando().
        marcarEnviado();
        setEstado({ tipo: 'en_cola' });
        recargar();
      } else {
        setEstado({ tipo: 'error', texto: e instanceof Error ? e.message : 'No se pudo guardar.' });
      }
    } finally {
      setGuardando(false);
    }
  }

  // El guardado en sí: un rato después del último cambio. Mientras se guarda, lo nuevo espera su turno.
  useEffect(() => {
    if (guardando || firmaListo === '{}') return;
    const t = setTimeout(() => void guardar(JSON.parse(firmaListo)), ESPERA_AUTOGUARDADO_MS);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- guardar() es de este render, y basta
  }, [firmaListo, guardando]);

  // «Guardado» se va solo; un fallo o una falta, no.
  useEffect(() => {
    if (estado.tipo !== 'guardado' && estado.tipo !== 'en_cola') return;
    const t = setTimeout(() => setEstado({ tipo: 'quieto' }), estado.tipo === 'en_cola' ? 6000 : 2500);
    return () => clearTimeout(t);
  }, [estado]);

  /**
   * Si se va a otra pantalla del panel en el segundo que falta para guardar, lo
   * último no se pierde: se manda al desmontar, sin esperar respuesta.
   */
  const porGuardar = useRef(listo);
  porGuardar.current = listo;
  useEffect(
    () => () => {
      const p = porGuardar.current;
      if (companyId && Object.keys(p).length > 0 && !demoActivo()) {
        void encolar(companyId, 'update_company', { patch: p }).catch(() => undefined);
      }
    },
    [companyId],
  );

  /** Cerrar la pestaña o recargar con algo sin guardar (o que no se puede guardar todavía): el navegador avisa. */
  const sinGuardar = guardando || firmaListo !== '{}' || faltasVivas.length > 0;
  useEffect(() => {
    if (!sinGuardar) return;
    const avisarSalida = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', avisarSalida);
    return () => window.removeEventListener('beforeunload', avisarSalida);
  }, [sinGuardar]);

  /** Lleva a donde está lo que falta. */
  function irA(f: Falta) {
    setVista(f.vista);
    if (f.pestana) setPestana(f.pestana);
    if (f.paso) setPaso(f.paso);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
  /** El motivo de lo que falta en estas claves, para decirlo también junto al campo. */
  const faltaDe = (clave: string) => faltasVivas.find((f) => f.claves.includes(clave))?.motivo;

  if (!form) {
    return (
      <main className="main">
        <div className="cargando">
          <div className="spin" />
          Cargando la configuración…
        </div>
      </main>
    );
  }

  const pestanasPanel: [PestanaPanel, string][] = [
    ['negocio', 'Negocio'],
    ['oferta', `${cap(vocabulario(form.business_mode).items)} y horario`],
    ['cobros', 'Cobros'],
    ...(gestiona ? ([['equipo', 'Equipo']] as [PestanaPanel, string][]) : []),
  ];

  return (
    <main className="main main--configuracion">
      {/* El padding extra evita que la barra fija tape el último control de la
          pantalla, que en el paso 4 es un botón de borrar pregunta. */}
      <div className="cfg-wrap">
        <Topbar
          titulo="Ajustes"
          sub={
            vista === 'mia'
              ? `Cómo atiende tu asistente${form.bot_name ? `, ${form.bot_name},` : ''} por WhatsApp: cómo responde, qué pregunta antes de cerrar y qué hace con los comprobantes. Todo se guarda solo.`
              : 'Lo general: tu negocio, lo que ofreces, horario, pagos, caja, equipo, menú, boletas y avisos. Todo se guarda solo.'
          }
        />

        <div className="cfg-vistas" role="tablist" aria-label="Qué configurar">
          <button type="button" role="tab" aria-selected={vista === 'panel'} className={vista === 'panel' ? 'active' : ''} onClick={() => setVista('panel')}>
            Tu panel
          </button>
          <button type="button" role="tab" aria-selected={vista === 'mia'} className={vista === 'mia' ? 'active' : ''} onClick={() => setVista('mia')}>
            Asistente
          </button>
          {/* 29-dic: la misma prueba de los primeros pasos, sin tope (components/panel/empezar). */}
          {vista === 'mia' && (
            <Link href="/panel/empezar" className="cfg-probar">
              Probar a Mia como cliente →
            </Link>
          )}
        </div>

        {/* Ocultas y no desmontadas: un adjunto a medio subir o un cambio sin guardar siguen ahí al volver. */}
        <div hidden={vista !== 'mia'}>
        <div className="stepper-card">
          <nav className="stepper" aria-label="Pasos de configuración">
            {/*
              Ordenados como avanza una conversación (20-nov-2026, Alvaro: «no hay
              cohesión»): quién es
              Mia, cómo saluda, sus reglas y cómo cierra → lo que pregunta antes de
              cerrar → qué hace con el comprobante. Lo general (negocio, catálogo,
              horario, pagos, Caja, equipo, menú) va en «Tu panel», que es la primera.
            */}
            {([
              [3, 'Cómo responde'],
              [4, 'Antes de cerrar'],
              [5, 'Comprobantes'],
            ] as const).map(([n, txt], i) => (
                <button
                  key={txt}
                  type="button"
                  className={`step ${paso === n ? 'active' : ''} ${paso > n ? 'done' : ''}`}
                  onClick={() => setPaso(n)}
                  aria-current={paso === n ? 'step' : undefined}
                  aria-label={`Paso ${i + 1} de 3: ${txt}`}
                >
                  <div className="step__dot">{i + 1}</div>
                  <div className="step__lbl">{txt}</div>
                </button>
            ))}
          </nav>
        </div>

        {/* ══ PASO 3 · CÓMO RESPONDE ══ */}
        {/*
          En el orden en que lo vive el cliente y en el que lo lee el bot
          (agent.prompt.ts): quién es → «QUÉ VENDE ESTE NEGOCIO» → «TU TONO» →
          «AL SALUDAR» → «POLÍTICA» / «REGLAS DEL NEGOCIO» → la nota tras cerrar.
          Antes el nombre y la descripción vivían en el paso 1 (la descripción,
          plegada junto al teléfono admin), el saludo tenía dos campos y las
          reglas estaban plegadas como «opcionales» aunque entran en todas las
          conversaciones.
        */}
        <div className={`card panel ${paso === 3 ? 'active' : ''}`}>
          <div className="sec">
            <h4>
              <MessageSquare /> Quién es {form.bot_name || 'Mia'}
            </h4>
            <p className="cfg-guide">
              Paso 1 de 3 · En el orden en que lo vive tu cliente: quién le atiende, cómo le saluda, qué reglas sigue y
              cómo se despide.
            </p>
            <div className="grid-form">
              <Campo etiqueta="Nombre del asistente" valor={form.bot_name} alCambiar={(v) => set('bot_name', v)} />
              <div className="full">
                <label className="field-label">Qué vende tu negocio</label>
                <textarea
                  className="textarea"
                  style={{ minHeight: 64 }}
                  placeholder="Barbería: cortes clásicos y degradados, barba y afeitado con toalla caliente."
                  value={form.business_description}
                  onChange={(e) => set('business_description', e.target.value)}
                />
                <small className="muted" style={{ fontSize: 11.5 }}>
                  Una o dos frases. Es lo primero que {form.bot_name || 'Mia'} lee: sin esto solo sabe el nombre del
                  negocio.
                </small>
              </div>
              <div className="full">
                <label className="field-label">Tono</label>
                <div className="tono-atajos" role="group" aria-label="Tonos de partida">
                  {TONOS.map((t) => {
                    const puesto = form.bot_tone.trim() === t.texto;
                    return (
                      <button
                        key={t.etiqueta}
                        type="button"
                        className={`btn btn-ghost btn-sm ${puesto ? 'on' : ''}`}
                        aria-pressed={puesto}
                        onClick={() => {
                          const actual = form.bot_tone.trim();
                          // Un texto escrito a mano no se pisa sin preguntar; uno de los atajos, sí.
                          const aMano = actual !== '' && !TONOS.some((x) => x.texto === actual);
                          if (aMano && !window.confirm('Se reemplaza el tono que tenías escrito. ¿Seguro?')) return;
                          set('bot_tone', t.texto);
                        }}
                      >
                        {t.etiqueta}
                      </button>
                    );
                  })}
                </div>
                <textarea
                  className="textarea"
                  style={{ minHeight: 70 }}
                  placeholder="Cercano, directo y con jerga peruana."
                  value={form.bot_tone}
                  onChange={(e) => set('bot_tone', e.target.value)}
                />
                <small className="muted" style={{ fontSize: 11.5 }}>
                  Elige uno para empezar y retócalo con tus palabras.
                </small>
              </div>
            </div>
          </div>

          {/* Sin la 0049 del bot en el espejo no hay columna donde guardarlo: la tarjeta no sale. */}
          {datos?.empresa && 'modo_atencion' in datos.empresa && (
            <ComoAtiendeMia
              valor={form}
              alCambiar={(c) => setForm((f) => (f ? { ...f, ...c } : f))}
              businessMode={form.business_mode}
              servicios={serviciosDeCierre(datos.catalogo ?? [])}
              asistente={form.bot_name || 'Mia'}
              puede={gestiona}
            />
          )}

          <div className="sec">
            <h4>
              <Hand /> Al saludar
            </h4>
            <label className="field-label">Saludo</label>
            <textarea
              className="textarea"
              style={{ minHeight: 64 }}
              placeholder={`¡Hola! Te escribe ${form.bot_name || 'Mia'} de ${form.name || 'tu negocio'}.`}
              value={form.welcome_note}
              onChange={(e) => set('welcome_note', e.target.value)}
            />
            <small className="muted" style={{ fontSize: 11.5 }}>
              Lo dice con sus palabras en su primer mensaje a cada cliente, junto con la respuesta. Opcional.
            </small>
            <AdjuntosNota
              companyId={companyId}
              lista={form.welcome_media}
              alCambiar={cambiarAdjuntos('welcome_media')}
              alSubir={alSubirSaludo}
              asistente={form.bot_name || 'Mia'}
              cuando={`Se envía junto con el primer mensaje que ${form.bot_name || 'Mia'} le escribe a cada cliente.`}
            />
          </div>

          <div className="sec">
            <h4>
              <FileText /> Reglas y política
            </h4>
            <div className="desfase" style={{ background: 'var(--brand-soft)', borderColor: '#FFD9C7', color: 'var(--brand-txt)' }}>
              Las reglas son para <b>cómo comportarse</b>, no para repetir horarios ni precios: eso
              ya vive en Tu panel, y si se contradicen {form.bot_name || 'Mia'} ofrece una hora que luego el sistema rechaza.
            </div>
            <div className="grid-form">
              <div className="full">
                <label className="field-label">Reglas del negocio</label>
                <textarea
                  className="textarea"
                  placeholder="Confirma siempre servicio y hora antes de cerrar. Si no sabes algo, dilo."
                  value={form.custom_rules}
                  onChange={(e) => set('custom_rules', e.target.value)}
                />
              </div>
              <OrdenarRegla
                reglas={form.custom_rules}
                alAplicar={(nuevas) => set('custom_rules', nuevas)}
                asistente={form.bot_name || 'Mia'}
              />
              <div className="full">
                <label className="field-label">Política de cambios, cancelaciones y devoluciones</label>
                <textarea
                  className="textarea"
                  style={{ minHeight: 64 }}
                  value={form.return_policy}
                  onChange={(e) => set('return_policy', e.target.value)}
                />
                <small className="muted" style={{ fontSize: 11.5 }}>
                  Si la dejas vacía, {form.bot_name || 'Mia'} usa una política estándar para tu tipo de negocio.
                </small>
              </div>
            </div>
          </div>

          <div className="sec">
            <h4>
              <Flag /> Al cerrar
            </h4>
            <label className="field-label">Nota de cierre</label>
            <textarea
              className="textarea"
              style={{ minHeight: 64 }}
              placeholder="Llega 10 minutos antes. Si no puedes venir, avísanos con un día de anticipación."
              value={form.closing_note}
              onChange={(e) => set('closing_note', e.target.value)}
            />
            <small className="muted" style={{ fontSize: 11.5 }}>
              Qué traer, a qué hora llegar… Sale tal cual, al final del resumen de la venta. Opcional.
            </small>
            <AdjuntosNota
              companyId={companyId}
              lista={form.closing_media}
              alCambiar={cambiarAdjuntos('closing_media')}
              alSubir={alSubirCierre}
              asistente={form.bot_name || 'Mia'}
              cuando={(() => {
                // Salta con una venta NUEVA: en academia también al inscribirse.
                const v = vocabulario(form.business_mode);
                const que = form.business_mode === 'recurring_appointment' ? 'una reserva o una inscripción' : `${v.una} ${v.reserva}`;
                return `Se envía cuando el ${v.persona} cierra ${que}.`;
              })()}
            />
          </div>

          <div className="nav-btns">
            <span />
            <button className="btn btn-primary" onClick={() => setPaso(4)}>
              Continuar <ArrowRight size={16} />
            </button>
          </div>
        </div>

        {/* ══ PASO 4 · ANTES DE CERRAR ══ */}
        <div className={`card panel ${paso === 4 ? 'active' : ''}`}>
          <p className="cfg-guide">
            Paso 2 de 3 · Opcional. Lo que {form.bot_name || 'Mia'} pregunta antes de cerrar{' '}
            {vocabulario(form.business_mode).una} {vocabulario(form.business_mode).reserva}. Añade solo lo que de verdad necesitas.
          </p>

          {/*
            El interruptor vive aquí, pegado al editor, y no en el paso 1 a
            propósito: es la trampa que hay que ver justo antes de escribir una
            pregunta. Va ENCIMA del editor para que el aviso se lea antes.
          */}
          {form.business_mode === 'appointment' && (
            <div className="sec">
              <h4>
                <UserSquare /> Quién atiende
              </h4>
              <div className="toggle-row">
                <div className="t">
                  <b>Preguntar por el profesional</b>
                  <small>
                    {form.bot_name || 'Mia'} pide el nombre antes de cerrar la cita, lo valida contra tu equipo y ofrece
                    solo los huecos libres de esa persona
                  </small>
                </div>
                <button type="button"
                  className={`toggle ${pideEmpleado ? 'on' : ''}`}
                  onClick={() => setPideEmpleado((v) => !v)}
                  role="switch"
                  aria-checked={pideEmpleado}
                />
              </div>
              <div
                className="desfase"
                style={{ background: 'var(--brand-soft)', borderColor: '#FFD9C7', color: 'var(--brand-txt)', marginTop: 12 }}
              >
                Si activas esto, <b>no añadas además una pregunta obligatoria del tipo «¿con qué
                barbero?»</b>: lo preguntaría dos veces, y solo la respuesta de aquí sirve para buscar
                los huecos libres de esa persona.
              </div>
            </div>
          )}

          <div className="sec">
            <h4>
              <ListChecks /> Preguntas obligatorias
            </h4>
            <p className="muted" style={{ fontSize: 13, marginTop: -4, marginBottom: 12 }}>
              {form.bot_name || 'Mia'} las hace <b>siempre</b>, en este orden, antes de cerrar. Cada una
              puede descartar al cliente (por zona, edad…), guardar un dato en su ficha, o las dos cosas.
            </p>
            <Preguntas lista={preguntas} alCambiar={setPreguntas} asistente={form.bot_name || 'Mia'} />
            {faltaDe('qualifying_questions') && <p className="cfg-falta">{faltaDe('qualifying_questions')}</p>}
          </div>

          {/*
            Aquí estaba el ÚNICO botón de guardar de toda la pantalla, al final
            del paso 4. Para guardar un cambio del paso 1 había que pasar por
            tres pantallas más, o adivinar que los números del stepper se pueden
            pulsar. Y si te ibas antes, se perdía sin decir nada.

            Ahora todo se guarda solo (ver «SE GUARDA SOLO»). Aquí solo queda
            navegación.
          */}
          <div className="nav-btns">
            <button className="btn btn-ghost" onClick={() => setPaso(3)}>
              <ArrowLeft size={16} /> Atrás
            </button>
            <button className="btn btn-primary" onClick={() => setPaso(5)}>
              Continuar <ArrowRight size={16} />
            </button>
          </div>
        </div>

        {/* ══ PASO 5 · COMPROBANTES (quién revisa la captura que manda el cliente) ══ */}
        {/* Antes iba en «Servicios y cobros»; eso pasó a Tu panel y esto es lo único que es del asistente. */}
        <div className={`card panel ${paso === 5 ? 'active' : ''}`}>
          {/*
            ⚠️ NO es "Requerir pago para confirmar", que está en Tu panel
            (Reserva) y suena igual. Aquel dice CUÁNDO se reserva el cupo; este,
            QUIÉN comprueba que el pago llegó. Son independientes, y por eso las
            dos opciones se describen por lo que le pasa al cliente en la
            conversación y no por el nombre del campo.
          */}
          <div className="sec">
            <h4>
              <ShieldCheck /> Comprobantes de pago
            </h4>
            <p className="cfg-guide">Paso 3 de 3 · Qué hace tu asistente cuando el cliente manda la captura del Yape, Plin o transferencia.</p>

            <div className="opciones">
              <button
                type="button"
                className={`opcion ${form.verify_vouchers ? 'on' : ''}`}
                onClick={() => set('verify_vouchers', true)}
                role="radio"
                aria-checked={form.verify_vouchers}
              >
                <b>Los revisa {form.bot_name || 'Mia'}</b>
                <small>
                  Analiza la captura, comprueba que el pago sea real y le confirma al cliente al
                  momento.
                </small>
                <span className="opcion__def">por defecto</span>
              </button>
              <button
                type="button"
                className={`opcion ${!form.verify_vouchers ? 'on' : ''}`}
                onClick={() => set('verify_vouchers', false)}
                role="radio"
                aria-checked={!form.verify_vouchers}
              >
                <b>Los revisas tú</b>
                <small>
                  {form.bot_name || 'Mia'} recibe la captura, la guarda y le dice al cliente que ustedes la
                  confirman. No da ningún pago por bueno.
                </small>
              </button>
            </div>

            {/*
              El aviso se enseña SIEMPRE que estén apagados y la regla exista, no
              solo en el momento de apagarlo: alguien puede añadir esa frase a
              las reglas tres meses después y romperlo otra vez sin enterarse.
            */}
            {!form.verify_vouchers && reglaQuePideComprobante(form.custom_rules) && (
              <div
                className="desfase"
                style={{ background: '#FFF4E5', borderColor: '#FFD9A8', color: '#8A4B00', marginTop: 12 }}
              >
                <b>Tus reglas del negocio todavía piden el comprobante:</b>{' '}
                «{reglaQuePideComprobante(form.custom_rules)}». Quítala en{' '}
                <b>Reglas y política</b> (paso «Cómo responde») o tu asistente seguirá pidiendo una captura que nadie va a
                mirar.
              </div>
            )}

            {/*
              Lo que se pierde, dicho ANTES y no después. No es un fallo: es la
              consecuencia razonable de revisar a mano, y el dueño merece leerla
              mientras decide.
            */}
            {!form.verify_vouchers && (
              <p className="muted" style={{ fontSize: 12, marginTop: 10 }}>
                Sin comprobantes verificados no se registran pagos, así que este negocio deja de
                distinguir «pagó a medias» de «no pagó nada» en el seguimiento de ventas. El pedido
                sigue apareciendo como pendiente —que es lo que importa para llamar al cliente— pero
                el motivo «pago inconcluso» desaparece.
              </p>
            )}

            {/*
              Aquí estaban «Pedir la ubicación para la entrega» (request_location) y
              «Mencionar la dirección del local» (proactive_venue). Se quitaron el
              20-nov-2026: el bot no lee ninguno de los dos desde af988a8. Mia dice
              la dirección cuando hay «Ubicación / distrito» (Tu panel).
            */}
            {/*
              La duda razonable al tocar cualquiera de estos es "¿hay que
              reiniciar el bot?". Si no se contesta, alguien apaga el bot de un
              cliente para nada.
            */}
            <p className="muted" style={{ fontSize: 12, marginTop: 12 }}>
              No hace falta reiniciar nada: el cambio entra en la siguiente conversación.
            </p>
          </div>

          <div className="nav-btns">
            <button className="btn btn-ghost" onClick={() => setPaso(4)}>
              <ArrowLeft size={16} /> Atrás
            </button>
          </div>
        </div>
        </div>

        <div hidden={vista !== 'panel'}>
          {/*
            Tu panel en pestañas, como el Asistente (21-nov-2026, Alvaro: «evitemos tener que
            scrollear mucho»). Cada pestaña es una parte de lo general y se ve sola. Ocultas y no
            desmontadas, igual que las vistas: lo que esté sin guardar sigue ahí. La de Equipo
            solo existe para dueño, administrador y admin de la plataforma (este último ve la
            lista sin botones: `equipo_listar` se la da, pero los comandos no los puede encolar).
            Todo se guarda solo, como el resto de Ajustes; solo boletas tiene su botón (lleva el
            token de SUNAT).
          */}
          <div className="stepper-card">
            <nav className="stepper stepper--pestanas" aria-label="Partes de Tu panel">
              {pestanasPanel.map(([id, txt]) => (
                <button
                  key={id}
                  type="button"
                  className={`step ${pestana === id ? 'active' : ''}`}
                  onClick={() => setPestana(id)}
                  aria-current={pestana === id ? 'page' : undefined}
                >
                  <div className="step__lbl">{txt}</div>
                </button>
              ))}
            </nav>
          </div>

          {/* ══ TU PANEL · NEGOCIO ══ */}
          <div hidden={pestana !== 'negocio'}>
            <div className="card panel active">
          <div className="sec">
            <h4>
              <Store /> Datos del negocio
            </h4>
            <p className="cfg-guide">Identifica tu negocio y el número desde el que atiende tu asistente.</p>
            <div className="grid-form">
              <Campo etiqueta="Nombre del negocio" valor={form.name} alCambiar={(v) => set('name', v)} />
              <div>
                <label className="field-label">Tipo de negocio</label>
                <select
                  className="select"
                  value={form.business_mode}
                  onChange={(e) => set('business_mode', e.target.value as BusinessMode)}
                >
                  <option value="appointment">Citas puntuales (barbería, salón, clínica)</option>
                  <option value="recurring_appointment">Grupos recurrentes (cursos, clases)</option>
                  <option value="ecommerce">E-commerce (productos)</option>
                </select>
                <small className="muted" style={{ fontSize: 11.5 }}>Define si gestionas citas, clases o productos.</small>
              </div>
              {vendeProductos && (
                <div>
                  <label className="field-label">Entrega</label>
                  <select
                    className="select"
                    value={form.delivery_type}
                    onChange={(e) => set('delivery_type', e.target.value as Formulario['delivery_type'])}
                  >
                    <option value="pickup">Recojo en local</option>
                    <option value="delivery">Delivery</option>
                    <option value="both">Ambos</option>
                  </select>
                </div>
              )}
              <Campo
                etiqueta="WhatsApp de tu asistente"
                valor={form.whatsapp_phone}
                alCambiar={(v) => set('whatsapp_phone', v)}
                pista={delDueno ? 'Solo lo cambia el dueño.' : 'Sin +, así: 51987654321'}
                bloqueado={delDueno}
              />
              <Campo etiqueta="Ubicación / distrito" valor={form.location} alCambiar={(v) => set('location', v)} />
            </div>
            <details className="cfg-advanced">
              <summary>Teléfonos del dueño y del administrador</summary>
              <div className="grid-form">
                <Campo etiqueta="Teléfono del dueño" valor={form.owner_phone} alCambiar={(v) => set('owner_phone', v)} bloqueado={delDueno} />
                <Campo etiqueta="Teléfono del administrador" valor={form.admin_phone} alCambiar={(v) => set('admin_phone', v)} bloqueado={delDueno} />
              </div>
            </details>
          </div>

          {/* Pegado al «WhatsApp de tu asistente»: es el estado de ESE número, no cómo habla el asistente. */}
          <ConexionWhatsApp necesita={necesitaEmparejar(salud)} asistente={form.bot_name || 'Mia'} />
          {/* La API oficial (coexistencia), Instagram y Messenger: lo conecta el dueño en la ventana de Meta. */}
          {gestiona && <CanalesMeta />}
            </div>
            {/* No es configuración del negocio sino de ESTE celular, y se guarda sola. */}
            <AvisosCelular />
            {/* El mismo aviso por WhatsApp (número dedicado de Vendemia). Este SÍ es del negocio. */}
            <AvisosWhatsapp />
          </div>

          {/* ══ TU PANEL · SERVICIOS Y HORARIO ══ */}
          <div hidden={pestana !== 'oferta'}>
            <div className="card panel active">
          {/*
            El catálogo tenía aquí su propio editor, y eran DOS sitios para lo
            mismo con distintos campos: este tocaba 4 de los 14 de `catalog` y
            no sabía nada de fotos. Dos editores del mismo dato es una forma
            garantizada de que alguien edite en el que no toca y no entienda por
            qué no cambia nada.

            Se queda el enlace y no el editor: desde aquí se ve cuántos hay
            —que es el dato que importa mientras configuras, porque Mia no
            puede vender lo que no está— y se va al sitio donde se editan.
          */}
          <div className="sec">
            <h4>
              <Scissors />{' '}
              {vocabulario(form?.business_mode).item === 'producto'
                ? 'Productos'
                : `${cap(vocabulario(form?.business_mode).items)} y productos`}
            </h4>
            <p className="cfg-guide">Qué ofreces y cuándo atiendes. Lo usan tu página, la caja y tu asistente.</p>
            <div className="cfg-enlace">
              <div>
                <b>
                  {(datos?.catalogo.length ?? 0) === 0
                    ? 'Todavía no hay nada en el catálogo'
                    : `${datos?.catalogo.length} en el catálogo, ${datos?.catalogo.filter((c) => c.activo).length} visibles`}
                </b>
                <small>
                  Los precios, el stock y las fotos se editan en su propia pantalla.
                </small>
              </div>
              <Link className="btn btn-ghost btn-sm" href="/panel/catalogo">
                Ir al catálogo <ArrowRight size={15} />
              </Link>
            </div>
          </div>

          {/*
            Toda la sección es de quien agenda: la duración va en turnos y el
            toggle habla de «la cita». Un ecommerce no reserva turnos —para él
            el pago sí o sí es el pedido, no algo que se active aquí.
          */}
          {esAppointmentFamily(form.business_mode) && (
            <div className="sec">
              <h4>
                <Clock /> Reserva
              </h4>
              <div className="grid-form">
                <div>
                  <label className="field-label">Duración por turno (minutos)</label>
                  <input
                    className="input"
                    type="number"
                    min={5}
                    value={form.slot_minutes}
                    onChange={(e) => set('slot_minutes', Number(e.target.value))}
                  />
                </div>
              </div>
              {/*
                ⚠️ Este y "Comprobantes de pago" (paso 2) suenan igual y no tienen
                nada que ver. Este dice CUÁNDO se reserva el cupo; el otro, QUIÉN
                comprueba que el pago llegó. Son independientes: se puede cobrar
                por adelantado y aun así querer mirar los Yapes a mano. Por eso la
                copia habla de la cita y no de "el pago" a secas.
              */}
              <div className="toggle-row" style={{ marginTop: 12 }}>
                <div className="t">
                  <b>Requerir pago para confirmar</b>
                  {/* Citas puntuales (bot, 19-oct-2026): la cita queda apartada y ocupa
                      su hora 24 h (PAGO_CADUCA_HORAS, sin columna; ver
                      lib/panel/adelantos.ts). Solo con servicios con precio. */}
                  <small>
                    {form.business_mode === 'appointment'
                      ? `${cap(vocabulario(form.business_mode).la)} ${vocabulario(form.business_mode).reserva} queda apartada a su nombre hasta que llegue el comprobante. Si no paga en ${PAGO_CADUCA_HORAS} h, la hora se libera.`
                      : `${cap(vocabulario(form.business_mode).la)} ${vocabulario(form.business_mode).reserva} queda en «esperando pago» hasta que llegue el comprobante`}
                  </small>
                </div>
                <button type="button"
                  className={`toggle ${form.require_payment_to_confirm ? 'on' : ''}`}
                  onClick={() => set('require_payment_to_confirm', !form.require_payment_to_confirm)}
                  role="switch"
                  aria-checked={form.require_payment_to_confirm}
                />
              </div>
            </div>
          )}

          <div className="sec">
            <h4>
              <CalendarClock /> Horario de atención
            </h4>
            {faltaDe('schedule') && <p className="cfg-falta">{faltaDe('schedule')}</p>}
            {DIAS.map(({ clave, nombre }) => {
              const d = horario[clave];
              const abierto = Boolean(d && !d.closed);
              return (
                <Fragment key={clave}>
                <div className={`sched-row ${abierto ? '' : 'off'}`}>
                  <b>{nombre}</b>
                  <input
                    type="time"
                    aria-label={`${nombre}: abre`}
                    title="Abre"
                    value={d?.open ?? '09:00'}
                    onChange={(e) =>
                      setHorario((h) => ({ ...h, [clave]: { ...h[clave], open: e.target.value } }))
                    }
                  />
                  <input
                    type="time"
                    aria-label={`${nombre}: cierra`}
                    title="Cierra"
                    value={d?.close ?? '19:00'}
                    onChange={(e) =>
                      setHorario((h) => ({ ...h, [clave]: { ...h[clave], close: e.target.value } }))
                    }
                  />
                  <button type="button"
                    className={`toggle ${abierto ? 'on' : ''}`}
                    role="switch"
                    aria-checked={abierto}
                    aria-label={`${nombre}: ${abierto ? 'abierto' : 'cerrado'}`}
                    onClick={() =>
                      setHorario((h) => ({
                        ...h,
                        [clave]: abierto
                          ? { ...h[clave], closed: true }
                          : {
                              open: h[clave]?.open ?? '09:00',
                              close: h[clave]?.close ?? '19:00',
                              capacity: h[clave]?.capacity ?? 1,
                              closed: false,
                            },
                      }))
                    }
                  />
                </div>
                {/* El almuerzo del día (datos 0027): en ese rato no se ofrecen horas. */}
                <AlmuerzoDia
                  dia={d}
                  abierto={abierto}
                  alCambiar={(nuevo) => setHorario((h) => ({ ...h, [clave]: nuevo }))}
                  alTodos={(desde, hasta) =>
                    setHorario((h) => {
                      const out = { ...h };
                      for (const { clave: k } of DIAS) {
                        if (out[k] && !out[k]!.closed) out[k] = { ...out[k], break_start: desde, break_end: hasta };
                      }
                      return out;
                    })
                  }
                />
                </Fragment>
              );
            })}
            <p className="muted" style={{ fontSize: 12, marginTop: 10 }}>
              La capacidad de cada día (cuántas citas a la vez) se respeta tal y como esté; si
              necesitas cambiarla, dínoslo y la ajustamos en el bot.
            </p>
          </div>
          {/*
            Decisión de Alvaro (18-sep-2026): apagado por defecto. Con él
            encendido, una cita a la que nadie dijo «no vino» se da por
            atendida sola, y un plantón acaba pagando comisión. Solo en
            citas puntuales: un grupo recurrente no tiene una hora que pase.
          */}
          {gestiona && form.business_mode === 'appointment' && (
            <div className="sec">
              <h4>
                <CalendarCheck /> Asistencia
              </h4>
              <div className="toggle-row">
                <div className="t">
                  <b>Dar por atendida la cita si nadie dice lo contrario</b>
                  <small>
                    {form.asumir_asistencia
                      ? 'Pasada la hora, la cita cuenta como atendida sola. Un plantón que no marques como «No vino» pagará comisión.'
                      : 'Apagado: la cita espera a que marques «Vino» o «No vino» en la Agenda. Hasta entonces no genera comisión.'}
                  </small>
                </div>
                <button type="button"
                  className={`toggle ${form.asumir_asistencia ? 'on' : ''}`}
                  onClick={() => set('asumir_asistencia', !form.asumir_asistencia)}
                  role="switch"
                  aria-checked={form.asumir_asistencia}
                />
              </div>
            </div>
          )}
            </div>
            {/* Su Google Calendar en la agenda de su página (sql/0028): solo dueño o administrador. */}
            {gestiona && <GoogleCalendar />}
            {/* Recordatorios de mantenimiento (datos 0046): solo negocios de citas. Con club, viven en Fideliza › Promociones. */}
            {gestiona && companyId && esAppointmentFamily(form.business_mode) && (
              <div id="recordatorios">
                <RecordatoriosEnAjustes companyId={companyId} negocio={form.name} />
              </div>
            )}
          </div>

          {/* ══ TU PANEL · COBROS ══ */}
          <div hidden={pestana !== 'cobros'}>
            <div className="card panel active">
          <div className="sec">
            <h4>
              <Wallet /> Métodos de pago
            </h4>
            {faltaDe('payment_methods') && <p className="cfg-falta">{faltaDe('payment_methods')}</p>}
            {delDueno && (
              <p className="muted" style={{ fontSize: 12.5, marginBottom: 8 }}>
                Solo los cambia el dueño.
              </p>
            )}
            <fieldset disabled={delDueno} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
            {pagos.map((p, i) => {
              const cfg = PAGOS.find((x) => x.valor === p.type);
              return (
                <div className="pay-item" key={i}>
                  <select
                    value={p.type}
                    onChange={(e) =>
                      setPagos((ps) => ps.map((x, j) => (j === i ? { ...x, type: e.target.value as TipoPago } : x)))
                    }
                  >
                    {PAGOS.map((o) => (
                      <option key={o.valor} value={o.valor}>
                        {o.etiqueta}
                      </option>
                    ))}
                  </select>
                  <input
                    placeholder={cfg?.pideNumero ? 'Número (obligatorio)' : 'Número (opcional)'}
                    value={p.number ?? ''}
                    onChange={(e) =>
                      setPagos((ps) => ps.map((x, j) => (j === i ? { ...x, number: e.target.value } : x)))
                    }
                  />
                  <input
                    placeholder="A nombre de"
                    value={p.name ?? ''}
                    onChange={(e) => setPagos((ps) => ps.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))}
                  />
                  {!delDueno && (
                    <button
                      type="button"
                      className="q-icon q-icon--del"
                      aria-label="Quitar este método de pago"
                      title="Quitar"
                      onClick={() => setPagos((ps) => ps.filter((_, j) => j !== i))}
                    >
                      <Trash2 size={16} />
                    </button>
                  )}
                </div>
              );
            })}
            {!delDueno && (
              <button className="btn btn-ghost btn-sm" onClick={() => setPagos((ps) => [...ps, { type: 'yape' }])}>
                <Plus size={15} /> Agregar método
              </button>
            )}
            </fieldset>
          </div>
          {gestiona && (
            <>
          {/*
            «Comprobante al cobrar» (datos 0010, pedido de Alvaro el 10-nov-2026).
            Es distinto de «Comprobantes» del Asistente: aquel dice quién
            revisa las capturas que manda el CLIENTE por WhatsApp; este, si
            quien cobra desde el PANEL tiene que adjuntar la foto del pago.
            Solo el dueño la cambia: «obligatoria» le protege de cobros
            apuntados sin pruebas, y no puede apagarla otro.
          */}
          <div className="sec">
            <h4>
              <Camera /> Comprobante al cobrar
            </h4>
            <p className="cfg-guide">
              Al registrar un cobro en la Caja, la Agenda o {vocabulario(form.business_mode, { canchas }).una}{' '}
              {vocabulario(form.business_mode, { canchas }).reserva}, adjuntar la foto del Yape, Plin o transferencia. Se lee sola y
              queda guardada con el pago.
            </p>
            {rol !== 'dueno' && rol !== null && (
              <p className="muted" style={{ fontSize: 12.5, marginBottom: 8 }}>
                Solo la cambia el dueño.
              </p>
            )}
            {cobroFoto?.sinMigrar && (
              <p className="muted" style={{ fontSize: 12.5, marginBottom: 8 }}>
                Falta la actualización 0010 en la base de datos. Hasta entonces la foto solo sale en el tablero de canchas.
              </p>
            )}
            {cobroFoto && !cobroFoto.sinMigrar && !cobroFoto.nube && (
              <p className="muted" style={{ fontSize: 12.5, marginBottom: 8 }}>
                La agenda de este negocio todavía la lleva el bot: la foto no tiene dónde guardarse con el cobro. Se
                aplicará cuando la agenda pase a la nube.
              </p>
            )}
            <div className="opciones opciones--3" role="radiogroup" aria-label="Comprobante al cobrar">
              {MODOS_FOTO_PAGO.map((m) => (
                <button
                  key={m}
                  type="button"
                  className={`opcion ${fotoPago === m ? 'on' : ''}`}
                  onClick={() => void elegirFotoPago(m)}
                  role="radio"
                  aria-checked={fotoPago === m}
                  disabled={fotoPago === null || (rol !== 'dueno' && rol !== null)}
                >
                  <b>{TEXTO_MODO[m].titulo}</b>
                  <small>{TEXTO_MODO[m].detalle}</small>
                  {m === 'apagada' && <span className="opcion__def">por defecto</span>}
                </button>
              ))}
            </div>

            {/*
              «Los empleados cobran» (datos 0012, Alvaro 12-nov-2026). Apagado de
              serie; lo enciende el equipo de Vendemia cuando el dueño lo pide. El
              dueño lo ve, pero no lo toca: así no se enciende por descuido.
            */}
            {cobroFoto && !cobroFoto.sinMigrar && (
              <div className="cfg-enlace" style={{ marginTop: 12 }}>
                <div>
                  <b>Confirmación de pagos por el equipo</b>
                  <small>
                    {cobroFoto.empleadoCobra
                      ? 'En Mi agenda pueden confirmar pagos recibidos por el lector activo. Caja registra el efectivo y los pagos que necesiten revisión.'
                      : 'Caja confirma los pagos. El equipo de Vendemia puede habilitar la confirmación de pagos del lector desde Mi agenda.'}
                  </small>
                </div>
                {esAdminPlataforma && (
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => void cambiarEmpleadoCobra(!cobroFoto.empleadoCobra)}>
                    {cobroFoto.empleadoCobra ? 'Apagar' : 'Encender'}
                  </button>
                )}
              </div>
            )}
            {/* La foto en «Generar ticket» de Mi agenda (tu-pagina 0039): sin foto, opcional u obligatoria. */}
            {companyId && <FotoDelTicket companyId={companyId} puede={gestiona} />}

            {/*
              Las citas apartadas en Mi agenda (datos 0029, Alvaro 23-nov-2026): al barbero lo
              confunden, así que de serie solo ve las confirmadas. 24-nov (datos 0030): una postura
              en medio, «con captura»: las que ya mandaron la captura del adelanto, sin aprobar.
            */}
            {cobroFoto && !cobroFoto.sinMigrar && (() => {
              const actual: EquipoVeApartadas = cobroFoto.equipoVeApartadas ?? (cobroFoto.equipoVePorPagar ? 'todas' : 'nunca');
              const palabras = vocabulario(form.business_mode, { canchas }).reservas;
              const puede = rol === 'dueno' || rol === 'admin';
              const OPCIONES: { id: EquipoVeApartadas; titulo: string; texto: string }[] = [
                { id: 'nunca', titulo: 'Solo las confirmadas', texto: 'Ve la cita cuando apruebas el pago. El aviso le llega entonces.' },
                { id: 'con_captura', titulo: 'También las que mandaron la captura', texto: 'Ve la cita en cuanto el cliente sube la captura del adelanto, aunque aún no la apruebes. Si luego la rechazas, sigue saliendo hasta que la canceles.' },
                { id: 'todas', titulo: 'Todas, aunque no hayan pagado', texto: 'Ve también las apartadas sin ningún pago, con lo que falta del adelanto.' },
              ];
              // Desplegable (Alvaro, 24-nov): cerrado dice la elegida; al tocarlo, las tres.
              const elegida = OPCIONES.find((o) => o.id === actual) ?? OPCIONES[0];
              return (
                <details className="cfg-enlace cfg-apartadas" style={{ marginTop: 12 }}>
                  <summary>
                    <span>
                      <b>¿Qué {palabras} esperando pago ve tu equipo?</b>
                      <small>Ahora: <strong>{elegida.titulo}</strong></small>
                    </span>
                    <ChevronDown size={18} className="cfg-apartadas__flecha" aria-hidden />
                  </summary>
                  <small>En su Mi agenda. Tú y el administrador las ven siempre todas.</small>
                  <div className="cfg-apartadas__ops" role="radiogroup" aria-label={`Qué ${palabras} esperando pago ve tu equipo`}>
                    {OPCIONES.map((o) => (
                      <label key={o.id} className={`cfg-apartadas__op${actual === o.id ? ' on' : ''}`}>
                        <input type="radio" name="equipo-ve-apartadas" checked={actual === o.id} disabled={!puede}
                          onChange={(e) => {
                            e.currentTarget.closest('details')?.removeAttribute('open');
                            void cambiarEquipoVeApartadas(o.id);
                          }} />
                        <span>
                          <b>{o.titulo}</b>
                          <small>{o.texto}</small>
                        </span>
                      </label>
                    ))}
                  </div>
                </details>
              );
            })()}
          </div>
              {/* La pantalla de emitir está en Caja; aquí, su configuración. */}
              <SeccionFacturacion />
            </>
          )}
          {/* El celular que lee los avisos de Yape/Plin/banco (app Vendemia Caja, lector 0001). */}
          {gestiona && companyId && <LectorDePagos companyId={companyId} />}
            </div>
          </div>

          {/* ══ TU PANEL · EQUIPO ══ */}
          {gestiona && (
            <div hidden={pestana !== 'equipo'}>
              <div className="card panel active">
                <div className="sec" ref={seccionEquipo}>
                  <h4>
                    <Users /> Acceso del equipo
                  </h4>
                  <Equipo sinLista={datos?.miembros.length ?? 0} />
                </div>
                {companyId && <PermisosAdmin companyId={companyId} esDueno={rol === 'dueno'} />}
                <OrdenDelMenu />
              </div>
            </div>
          )}
        </div>
      </div>

      {/*
        El estado del guardado (ver «SE GUARDA SOLO»). No hay botón de guardar:
        este aviso dice lo que está pasando y solo sale cuando algo pasa. Lo que
        falta por completar va primero y no se va hasta arreglarlo.
      */}
      <EstadoDelGuardado
        falta={faltasVivas[0]}
        estado={estado}
        pendiente={guardando || firmaListo !== '{}'}
        subiendo={subiendoNotas}
        botApagado={botApagado}
        asistente={form.bot_name || 'Mia'}
        alIr={irA}
        alReintentar={() => void guardar(listo)}
      />
    </main>
  );
}

/** El aviso pequeño de abajo: qué falta, «Guardando…», «Guardado» o por qué no se pudo. */
function EstadoDelGuardado({
  falta,
  estado,
  pendiente,
  subiendo,
  botApagado,
  asistente,
  alIr,
  alReintentar,
}: {
  falta?: Falta;
  estado: EstadoGuardado;
  pendiente: boolean;
  subiendo: boolean;
  botApagado: boolean;
  asistente: string;
  alIr: (f: Falta) => void;
  alReintentar: () => void;
}) {
  if (falta) {
    return (
      <div className="cfg-estado cfg-estado--falta" role="status">
        <span>{falta.motivo}</span>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => alIr(falta)}>
          Ir ahí
        </button>
      </div>
    );
  }
  if (estado.tipo === 'error' && !pendiente) {
    return (
      <div className="cfg-estado cfg-estado--error" role="alert">
        <span>No se pudo guardar: {estado.texto}</span>
        <button type="button" className="btn btn-ghost btn-sm" onClick={alReintentar}>
          Reintentar
        </button>
      </div>
    );
  }
  const texto = subiendo
    ? 'Subiendo adjuntos…'
    : pendiente
      ? 'Guardando…'
      : estado.tipo === 'guardado'
        ? '✓ Guardado'
        : estado.tipo === 'en_cola'
          ? `✓ Guardado. ${asistente} lo aplica ${botApagado ? 'cuando se encienda' : 'en un momento'}.`
          : estado.tipo === 'demo'
            ? 'Modo demo: los cambios no se guardan.'
            : null;
  if (!texto) return null;
  return (
    <div className={`cfg-estado ${pendiente || subiendo ? '' : 'cfg-estado--ok'}`} role="status">
      <span>{texto}</span>
    </div>
  );
}

/**
 * El editor de `qualifying_questions`.
 *
 * EL ORDEN IMPORTA: el bot las hace de arriba abajo, así que una que descalifica
 * duro conviene tenerla arriba — no tiene sentido pedirle cinco datos a alguien
 * a quien vas a rechazar por el primero.
 *
 * `is_terminal` es la decisión con más peso de esta pantalla, y por eso está
 * escrita como dos opciones con su consecuencia y no como un interruptor
 * llamado "terminal": duro corta la conversación; aviso deja al cliente
 * insistir y seguir comprando.
 */
function Preguntas({
  lista,
  alCambiar,
  asistente,
}: {
  lista: PreguntaObligatoria[];
  alCambiar: (v: PreguntaObligatoria[]) => void;
  asistente: string;
}) {
  const editar = (i: number, patch: Partial<PreguntaObligatoria>) =>
    alCambiar(lista.map((p, j) => (j === i ? { ...p, ...patch } : p)));

  const mover = (i: number, delta: number) => {
    const j = i + delta;
    if (j < 0 || j >= lista.length) return;
    const copia = [...lista];
    [copia[i], copia[j]] = [copia[j], copia[i]];
    alCambiar(copia);
  };

  return (
    <>
      {lista.length === 0 && (
        <p className="vacio">
          <b>Sin preguntas obligatorias</b>
          {asistente} atiende a todo el que escriba. Añade una si necesitas filtrar —por zona, por edad, por
          lo que sea— o guardar un dato antes de cerrar.
        </p>
      )}

      {lista.map((p, i) => (
        <div className="q-item" key={i}>
          <div className="q-head">
            <span className="q-num">{i + 1}</span>
            <input
              className="input"
              placeholder="¿Desde qué distrito nos escribes?"
              value={p.question}
              onChange={(e) => editar(i, { question: e.target.value })}
            />
            <button
              type="button"
              className="q-icon"
              aria-label="Subir"
              disabled={i === 0}
              onClick={() => mover(i, -1)}
            >
              <ChevronUp size={16} />
            </button>
            <button
              type="button"
              className="q-icon"
              aria-label="Bajar"
              disabled={i === lista.length - 1}
              onClick={() => mover(i, 1)}
            >
              <ChevronDown size={16} />
            </button>
            <button
              type="button"
              className="q-icon q-icon--del"
              aria-label="Eliminar pregunta"
              onClick={() => alCambiar(lista.filter((_, j) => j !== i))}
            >
              <Trash2 size={16} />
            </button>
          </div>

          <div className="grid-form">
            <div className="full">
              <label className="field-label">Descarta al cliente si… (opcional)</label>
              <input
                className="input"
                placeholder="El distrito NO está en: Jesús María, Lince, San Isidro, Magdalena"
                value={p.reject_if ?? ''}
                onChange={(e) => editar(i, { reject_if: e.target.value })}
              />
              <small className="muted" style={{ fontSize: 11.5 }}>
                Escríbelo en lenguaje normal: lo interpreta el modelo, no es una fórmula. Déjalo
                vacío si la pregunta solo sirve para guardar un dato.
              </small>
            </div>
            <div className="full">
              <label className="field-label">Y entonces le dice</label>
              <input
                className="input"
                placeholder="Nuestra sede está en Jesús María. Desde tu distrito el viaje puede ser largo 📍"
                value={p.reject_message ?? ''}
                onChange={(e) => editar(i, { reject_message: e.target.value })}
              />
            </div>
          </div>

          {p.reject_if?.trim() && (
            <div className="q-modo">
              <button
                type="button"
                className={`q-modo__op ${p.is_terminal ? '' : 'sel'}`}
                onClick={() => editar(i, { is_terminal: false })}
              >
                <b>Solo avisar</b>
                <small>Se lo dice, pero si insiste sigue atendiéndole</small>
              </button>
              <button
                type="button"
                className={`q-modo__op ${p.is_terminal ? 'sel' : ''}`}
                onClick={() => editar(i, { is_terminal: true })}
              >
                <b>Rechazo duro</b>
                <small>Corta ahí. No hay venta ni reserva</small>
              </button>
            </div>
          )}

          <div className="grid-form" style={{ marginTop: 12 }}>
            <div>
              <label className="field-label">Nombre del dato en la ficha del cliente (opcional)</label>
              <input
                className="input"
                placeholder="edad"
                value={p.field_key ?? ''}
                onChange={(e) => editar(i, { field_key: e.target.value })}
              />
              <small className="muted" style={{ fontSize: 11.5 }}>
                Una palabra sin espacios, como edad o distrito. Así aparece en los datos del cliente.
                Vacío = no se guarda.
              </small>
            </div>
          </div>

          {p.field_key?.trim() && (
            <div className="toggle-row" style={{ marginTop: 10 }}>
              <div className="t">
                <b>Es un dato imprescindible</b>
                <small>
                  {asistente} <b>no cierra</b> la venta ni la reserva hasta tenerlo. Úsalo con cuidado: es la
                  forma más rápida de que deje de vender
                </small>
              </div>
              <button type="button"
                className={`toggle ${p.required ? 'on' : ''}`}
                onClick={() => editar(i, { required: !p.required })}
                role="switch"
                aria-checked={Boolean(p.required)}
              />
            </div>
          )}

          {/* Apagado por defecto: de los datos propios, el empleado no ve
              ninguno hasta que alguien decide que este sí. */}
          {p.field_key?.trim() && (
            <div className="toggle-row" style={{ marginTop: 10 }}>
              <div className="t">
                <b>Lo ve el empleado</b>
                <small>
                  Quien atiende la cita verá este dato del cliente. Sirve para la edad o una alergia;{' '}
                  <b>no lo enciendas</b> en un teléfono o un correo
                </small>
              </div>
              <button type="button"
                className={`toggle ${p.visible_empleado ? 'on' : ''}`}
                onClick={() => editar(i, { visible_empleado: !p.visible_empleado })}
                role="switch"
                aria-checked={Boolean(p.visible_empleado)}
                aria-label="Lo ve el empleado"
              />
            </div>
          )}
        </div>
      ))}

      <button
        className="btn btn-ghost btn-sm"
        onClick={() =>
          alCambiar([
            ...lista,
            { question: '', reject_if: null, reject_message: null, is_terminal: false },
          ])
        }
      >
        <Plus size={15} /> Añadir pregunta
      </button>
    </>
  );
}

/**
 * El estado del número de WhatsApp. Vivía en el paso 3 («Cómo responde») y no
 * cambia cómo responde Mia: es del número, así que va en el paso 1, debajo de
 * «WhatsApp del bot».
 */
function ConexionWhatsApp({ necesita, asistente }: { necesita: boolean; asistente: string }) {
  return (
    <div className="sec">
      <h4>
        <Wifi /> Conexión de WhatsApp
      </h4>
      <div className="wa-box">
        <div>
          {/*
            Dos estados y ninguno habla del proceso. Antes había un
            tercero, "⚠️ Revisar", y debajo el `diagnostico` de la vista
            tal cual — que dice «La instancia no da señales» cuando el
            portátil está apagado. Eso no es algo que el dueño pueda
            revisar: es mantenimiento nuestro, y ponerlo aquí solo
            conseguía que abriera Ajustes preocupado.
            Ver components/panel/Salud.tsx.
          */}
          <b style={{ fontSize: 15 }}>{necesita ? '⚠️ Hay que volver a vincularlo' : '✅ Vinculado'}</b>
          <p className="muted" style={{ fontSize: 13, marginTop: 4, maxWidth: 420 }}>
            {necesita
              ? 'La sesión de WhatsApp se desvinculó. Escríbenos y quedamos para volver a conectarla: hace falta tu teléfono.'
              : `El número está vinculado y ${asistente} responde por él.`}
          </p>
          {/*
            Deliberadamente no hay botón de re-emparejar ni QR: quien
            escanea ese código se lleva la sesión de WhatsApp del negocio.
            Se hace en persona, con el portátil delante.
          */}
          <p className="muted" style={{ fontSize: 12, marginTop: 8, maxWidth: 420 }}>
            El emparejamiento del número se hace en persona, nunca desde el panel.
          </p>
        </div>
      </div>
    </div>
  );
}

function Campo({
  etiqueta,
  valor,
  alCambiar,
  pista,
  bloqueado,
}: {
  etiqueta: string;
  valor: string;
  alCambiar: (v: string) => void;
  pista?: string;
  /** Se ve, no se edita: lo cambia solo el dueño. Ver soloLeeLoDelDueno. */
  bloqueado?: boolean;
}) {
  return (
    <div>
      <label className="field-label">{etiqueta}</label>
      <input className="input" value={valor} onChange={(e) => alCambiar(e.target.value)} disabled={bloqueado} />
      {pista && (
        <small className="muted" style={{ fontSize: 11.5 }}>
          {pista}
        </small>
      )}
    </div>
  );
}
