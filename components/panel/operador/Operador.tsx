'use client';

/**
 * ══════════════════════════════════════════════════════════════════════════
 * EL ASISTENTE DEL PANEL · siempre a mano (botón flotante y Ctrl/⌘ K)
 * ══════════════════════════════════════════════════════════════════════════
 *
 * «¿Qué tengo pendiente?», «¿quién me escribió hoy?», «agéndame una demo el 12
 * a las 8 con Meet», «recuérdame pagar la luz el viernes», «¿cómo le fue a Mia
 * esta semana?». Contesta con tarjetas que se tocan: abrir el chat, contestar,
 * confirmar, marcar hecho.
 *
 * Dos pestañas:
 *   · Conversación: el chat con el asistente.
 *   · Mis pendientes: el tablero de post-its (avisos 0007), por atrasados, hoy,
 *     próximos y sin fecha. Se crean, cambian y cierran aquí mismo, sin IA.
 *
 * Es MIA (19-dic, Alvaro: «el asistente es Mia»), y no depende del bot: vive
 * en la web. Flota en el layout del panel, encima de cualquier pantalla, y en
 * /panel/asistente ocupa la página entera (MiaPagina). Los avisos push la abren
 * con `/panel?asistente=pendientes` (pregunta sola), `?asistente=tareas` o
 * `?asistente=confirmar` (lo que quedó por confirmar).
 *
 * Se le habla: el micrófono usa el dictado del navegador, SIN IA (19-dic: «la
 * voz no usaremos IA»); donde no lo hay, el 🎤 del teclado del celular. Ver
 * lib/panel/operador/useDictado.ts. «Tengo esto, esto y esto» → varios post-its
 * y un solo botón «Guardar los N». La pestaña «Mi día» es el tablero de post-its.
 *
 * La conversación NO se guarda en el navegador: vive en memoria y se va al
 * cerrar la pestaña o cambiar de negocio. Lo único que se guarda (localStorage,
 * 24 h) son las tarjetas SIN CONFIRMAR, para que el aviso «Te dejé 3 cosas por
 * confirmar» lleve a ellas aunque el celular haya cerrado la app. Se borran al
 * confirmarlas o descartarlas. Los post-its sí viven en la base: son de la persona.
 *
 * El contrato: lib/panel/operador/servidor.ts (el modelo y sus límites),
 * herramientas.ts (lo que hace cada herramienta) y tareas.ts (los post-its).
 */
import './operador.css';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import { EVENTO_ASISTENTE, type PedidoAsistente } from './abrir';
import type Anthropic from '@anthropic-ai/sdk';
import {
  Bell,
  CalendarPlus,
  Check,
  CheckCircle2,
  Copy,
  RefreshCw,
  FileText,
  ArrowUpToLine,
  Info,
  LayoutGrid,
  ListPlus,
  MessageSquare,
  Mic,
  MoveRight,
  Pencil,
  Plus,
  Send,
  Sparkles,
  Square,
  StickyNote,
  Trash2,
  X,
} from 'lucide-react';
import { useSesion } from '@/components/panel/Sesion';
import { useEnviarMensaje } from '@/components/panel/useEnviarMensaje';
import { supabase } from '@/lib/supabase/client';
import { puedeUsarAsistente } from '@/lib/panel/asistente';
import { rolDeNegocio } from '@/lib/panel/roles';
import { ETAPAS, type Etapa } from '@/lib/panel/prospectos';
import {
  confirmar,
  ejecutar,
  fechaCorta,
  hora12,
  type Propuesta,
  type Tarjeta,
  type TarjetaContacto,
  type TarjetaPropuesta,
} from '@/lib/panel/operador/herramientas';
import { useDictado } from '@/lib/panel/operador/useDictado';
import { guardarRespuesta, haceMinutos, leerGuardada, olvidarCacheMia } from '@/lib/panel/operador/cache';
import { COLORES, SIGNIFICADO, borrarTarea, guardarTarea, leerTareas, marcarHecha, type Color, type Tarea } from '@/lib/panel/operador/tareas';

/**
 * Cuántas tarjetas de contacto se ven de entrada (19-dic, Alvaro: «me da todo un
 * listado… limitemos»). El resto, con «Ver los N restantes»; y debajo, cómo pedir
 * uno en particular.
 */
const CONTACTOS_A_LA_VISTA = 4;

/** Rondas de herramientas por pregunta. Una pregunta normal usa 1 o 2. */
const MAX_RONDAS = 6;

/** Las tres de cada día van primero y en grande; el resto, como pastillas. */
const PRINCIPALES = [
  { texto: '¿Qué hago hoy?', detalle: 'Tu plan del día, en orden' },
  { texto: '¿A quién le escribo primero?', detalle: 'Quién espera y quién se enfría' },
  { texto: '¿Qué tengo en mi agenda hoy y mañana?', detalle: 'Citas, demos y post-its' },
];
const SUGERENCIAS = [
  '¿Quién pidió una demo o información esta semana?',
  'Tengo que llamar a Nancy el lunes, mandar la propuesta el martes y el jueves a las 4 reunión con el distribuidor',
  '¿Cómo le fue a Mia esta semana? ¿Qué mejoro?',
];

type Vista =
  | { id: number; de: 'tu'; texto: string }
  | { id: number; de: 'asis'; texto: string }
  | { id: number; de: 'tarjetas'; tarjetas: Tarjeta[] }
  | { id: number; de: 'error'; texto: string }
  /** La respuesta de arriba salió de lo guardado (lib/panel/operador/cache.ts): de cuándo es y «Actualizar». */
  | { id: number; de: 'guardada'; pregunta: string; at: number };
type SinId<T> = T extends unknown ? Omit<T, 'id'> : never;
type VistaSinId = SinId<Vista>;

const ERRORES: Record<string, string> = {
  sin_ia: 'Mia no tiene la IA configurada todavía (falta ANTHROPIC_API_KEY en el servidor).',
  sin_permiso: 'Este negocio no es tuyo o tu rol no entra aquí.',
  sin_sesion: 'Tu sesión caducó: vuelve a entrar.',
  demasiados: 'Muchas preguntas seguidas. Espera unos minutos.',
};

type Pestana = 'chat' | 'tablero';

/* ── Lo que quedó sin confirmar ───────────────────────────────────────── */

const DURA_PENDIENTE = 24 * 3600_000;
const clavePendientes = (companyId: string) => `mia:por-confirmar:${companyId}`;

/** Las propuestas vivas de la conversación (las que esperan Confirmar). */
const pendientesDe = (vista: Vista[]): TarjetaPropuesta[] =>
  vista.flatMap((x) => (x.de === 'tarjetas' ? x.tarjetas.filter((t): t is TarjetaPropuesta => t.tipo === 'propuesta' && t.estado === 'pendiente') : []));

function leerPendientes(companyId: string): TarjetaPropuesta[] {
  try {
    const g = JSON.parse(localStorage.getItem(clavePendientes(companyId)) ?? 'null') as { at?: number; tarjetas?: TarjetaPropuesta[] } | null;
    if (!g || !Array.isArray(g.tarjetas) || Date.now() - Number(g.at ?? 0) > DURA_PENDIENTE) return [];
    return g.tarjetas.filter((t) => t && t.tipo === 'propuesta' && t.estado === 'pendiente' && t.p && typeof t.p.clase === 'string');
  } catch {
    return [];
  }
}
function guardarPendientes(companyId: string, tarjetas: TarjetaPropuesta[]) {
  try {
    if (tarjetas.length) localStorage.setItem(clavePendientes(companyId), JSON.stringify({ at: Date.now(), tarjetas }));
    else localStorage.removeItem(clavePendientes(companyId));
  } catch {
    /* modo privado o sin espacio: solo se pierde el recordatorio */
  }
}
/** Cuántas guardadas hay, para la burbuja del botón flotante. */
const contarPendientes = (companyId: string) => (typeof window === 'undefined' ? 0 : leerPendientes(companyId).length);

export default function Operador() {
  const { session, companyId, compania } = useSesion();
  const ruta = usePathname();
  const [abierto, setAbierto] = useState(false);
  /** Las tarjetas sin confirmar: el número del botón flotante. */
  const [porConfirmar, setPorConfirmar] = useState(0);
  const [pestana, setPestana] = useState<Pestana>('chat');
  /** Lo que pide el aviso push al abrir: una pregunta que se hace sola. */
  const [inicial, setInicial] = useState<string | null>(null);
  const puede = Boolean(session && companyId && puedeUsarAsistente(rolDeNegocio(compania?.rol)));

  useEffect(() => {
    if (!puede) return;
    const tecla = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setAbierto((a) => !a);
      } else if (e.key === 'Escape') setAbierto(false);
    };
    window.addEventListener('keydown', tecla);
    return () => window.removeEventListener('keydown', tecla);
  }, [puede]);

  // El aviso de la mañana abre «/panel?asistente=pendientes»; el de un post-it, «?asistente=tareas».
  useEffect(() => {
    if (!puede) return;
    const url = new URL(window.location.href);
    const pide = url.searchParams.get('asistente');
    if (!pide) return;
    url.searchParams.delete('asistente');
    window.history.replaceState(null, '', url.pathname + (url.search ? url.search : '') + url.hash);
    setAbierto(true);
    if (pide === 'tareas') setPestana('tablero');
    else if (pide === 'confirmar') setPestana('chat');
    else {
      setPestana('chat');
      setInicial('¿Qué hago hoy?');
    }
  }, [puede]);

  useEffect(() => {
    if (companyId) setPorConfirmar(contarPendientes(companyId));
  }, [companyId]);

  // Desde otra pantalla (el «¿Qué hago hoy?» del CRM): components/panel/operador/abrir.ts.
  useEffect(() => {
    if (!puede) return;
    const pedido = (e: Event) => {
      const d = (e as CustomEvent<PedidoAsistente>).detail ?? {};
      setAbierto(true);
      if (d.tablero) setPestana('tablero');
      else {
        setPestana('chat');
        if (d.pregunta) setInicial(d.pregunta);
      }
    };
    window.addEventListener(EVENTO_ASISTENTE, pedido);
    return () => window.removeEventListener(EVENTO_ASISTENTE, pedido);
  }, [puede]);

  // En /panel/asistente Mia ocupa la página (MiaPagina): no se pinta dos veces.
  if (!puede || !companyId || ruta?.startsWith('/panel/asistente')) return null;
  const mac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);

  return (
    <div className="flow">
      {!abierto && (
        <button className="op-fab" onClick={() => setAbierto(true)} aria-label={porConfirmar ? `Abrir Mia: ${porConfirmar} por confirmar` : 'Abrir Mia'}>
          <Sparkles size={17} />
          <span>Mia</span>
          <kbd>{mac ? '⌘' : 'Ctrl'} K</kbd>
          {porConfirmar > 0 && <b className="op-fab__n">{porConfirmar}</b>}
        </button>
      )}
      {/* Montado siempre mientras haya negocio: cerrar la hoja no borra la conversación; cambiar de negocio sí (key). */}
      <Hoja
        key={companyId}
        companyId={companyId}
        negocio={compania?.nombre ?? ''}
        abierto={abierto}
        pestana={pestana}
        alCambiarPestana={setPestana}
        inicial={inicial}
        alUsarInicial={() => setInicial(null)}
        alCerrar={() => setAbierto(false)}
        alPendientes={setPorConfirmar}
      />
    </div>
  );
}

/** Mia a página entera, en /panel/asistente. Quién entra lo decide la página. */
export function MiaPagina() {
  const { companyId, compania } = useSesion();
  const [pestana, setPestana] = useState<Pestana>('chat');
  const nada = useCallback(() => undefined, []);
  if (!companyId) return null;
  return (
    <div className="flow">
      <Hoja
        key={companyId}
        enPagina
        companyId={companyId}
        negocio={compania?.nombre ?? ''}
        abierto
        pestana={pestana}
        alCambiarPestana={setPestana}
        inicial={null}
        alUsarInicial={nada}
        alCerrar={nada}
      />
    </div>
  );
}

function Hoja({
  companyId,
  negocio,
  abierto,
  pestana,
  alCambiarPestana,
  inicial,
  alUsarInicial,
  alCerrar,
  alPendientes,
  enPagina,
}: {
  companyId: string;
  negocio: string;
  abierto: boolean;
  pestana: Pestana;
  alCambiarPestana: (p: Pestana) => void;
  inicial: string | null;
  alUsarInicial: () => void;
  alCerrar: () => void;
  /** Cuántas tarjetas quedan sin confirmar (la burbuja del botón flotante). */
  alPendientes?: (n: number) => void;
  /** En /panel/asistente: sin velo ni botón de cerrar. */
  enPagina?: boolean;
}) {
  const { session } = useSesion();
  const usuario = session?.user?.id ?? '';
  const [vista, setVista] = useState<Vista[]>([]);
  const vistaRef = useRef<Vista[]>([]);
  vistaRef.current = vista;
  /** El token y la suscripción push de este celular, listos para cuando la página se oculte. */
  const jwtRef = useRef('');
  const endpoint = useRef<string | null>(null);
  /** Las tarjetas por las que ya se mandó el aviso: una vez por tanda. */
  const avisada = useRef('');
  const [confirmandoTodas, setConfirmandoTodas] = useState(false);
  /** Los bloques de tarjetas que la persona abrió enteros. */
  const [enteros, setEnteros] = useState<number[]>([]);
  const [texto, setTexto] = useState('');
  const [pensando, setPensando] = useState(false);
  const historial = useRef<Anthropic.MessageParam[]>([]);
  /** Lo confirmado desde la última pregunta: se le cuenta al modelo con la siguiente. */
  const hechos = useRef<string[]>([]);
  // «Enviar» en los mensajes que deja Mia (Alvaro 21-dic): sale por WhatsApp con un toque,
  // con la misma protección contra dobles envíos que el chat (useEnviarMensaje).
  const { enviar: enviarMensaje } = useEnviarMensaje();
  const fin = useRef<HTMLDivElement>(null);
  const caja = useRef<HTMLTextAreaElement>(null);
  const sec = useRef(0);
  const nid = () => ++sec.current;

  useEffect(() => {
    if (abierto && pestana === 'chat') setTimeout(() => caja.current?.focus(), 50);
  }, [abierto, pestana]);
  useEffect(() => {
    fin.current?.scrollIntoView({ block: 'end' });
  }, [vista, pensando]);

  const preguntar = useCallback(
    async (pregunta: string, actualizar = false) => {
      const q = pregunta.trim().slice(0, 1500);
      if (!q || pensando) return;
      setTexto('');
      setVista((v) => [...v, { id: nid(), de: 'tu', texto: q }]);

      // Lo mismo preguntado hace menos de 4 h, hoy y sin cambios desde entonces: la respuesta guardada.
      if (!actualizar && !hechos.current.length) {
        const g = leerGuardada<VistaSinId>(companyId, usuario, q);
        if (g) {
          historial.current = [...historial.current, ...(g.segmento as Anthropic.MessageParam[])];
          setVista((v) => [...v, ...g.vista.map((x) => ({ ...x, id: nid() }) as Vista), { id: nid(), de: 'guardada', pregunta: q, at: g.at }]);
          return;
        }
      }
      setPensando(true);
      const nuevos: VistaSinId[] = [];
      const agregar = (x: VistaSinId) => {
        nuevos.push(x);
        setVista((v) => [...v, { ...x, id: nid() } as Vista]);
      };

      const previo = hechos.current.length ? `(Desde tu última respuesta, la persona confirmó en las tarjetas: ${hechos.current.join(' · ')})\n\n` : '';
      hechos.current = [];
      const desde = historial.current.length;
      const hist: Anthropic.MessageParam[] = [...historial.current, { role: 'user', content: `${previo}${q}` }];

      try {
        const { data } = await supabase().auth.getSession();
        const jwt = data.session?.access_token ?? '';
        jwtRef.current = jwt;
        for (let ronda = 0; ronda < MAX_RONDAS; ronda++) {
          const res = await fetch('/api/asistente/turno', {
            method: 'POST',
            headers: { 'content-type': 'application/json', authorization: `Bearer ${jwt}` },
            body: JSON.stringify({ company_id: companyId, mensajes: hist }),
          });
          const r = (await res.json().catch(() => ({ status: `http_${res.status}` }))) as { status: string; contenido?: Anthropic.ContentBlock[]; parada?: string };
          if (r.status !== 'ok' || !r.contenido) {
            setVista((v) => [...v, { id: nid(), de: 'error', texto: ERRORES[r.status] ?? 'No pude contestar ahora. Inténtalo en un momento.' }]);
            // La pregunta no quedó contestada: no entra al historial.
            return;
          }
          // El contenido vuelve tal cual (con sus bloques de pensamiento): el modelo lo exige así.
          hist.push({ role: 'assistant', content: r.contenido });
          const dicho = r.contenido
            .filter((b): b is Anthropic.TextBlock => b.type === 'text')
            .map((b) => b.text.replace(/\*\*(.+?)\*\*/g, '$1').replace(/^#{1,6}\s+/gm, '').trim())
            .filter(Boolean)
            .join('\n\n');
          if (dicho) agregar({ de: 'asis', texto: dicho });

          const usos = r.contenido.filter((b): b is Anthropic.ToolUseBlock => b.type === 'tool_use');
          if (r.parada !== 'tool_use' || !usos.length) break;
          const salidas = await Promise.all(usos.map((u) => ejecutar(companyId, u.name, (u.input ?? {}) as Record<string, unknown>)));
          const tarjetas = salidas.flatMap((s) => s.tarjetas);
          if (tarjetas.length) agregar({ de: 'tarjetas', tarjetas });
          hist.push({
            role: 'user',
            content: usos.map((u, i) => ({ type: 'tool_result' as const, tool_use_id: u.id, content: salidas[i].paraModelo, ...(salidas[i].error ? { is_error: true } : {}) })),
          });
        }
        historial.current = hist;
        // Solo las consultas que terminaron con una respuesta: nada que confirmar dentro.
        const conAcciones = nuevos.some((x) => x.de === 'tarjetas' && x.tarjetas.some((t) => t.tipo === 'propuesta'));
        if (!conAcciones && nuevos.length && hist[hist.length - 1]?.role === 'assistant') {
          guardarRespuesta(companyId, usuario, q, hist.slice(desde), nuevos);
        }
      } catch {
        setVista((v) => [...v, { id: nid(), de: 'error', texto: 'Sin conexión con el asistente. Revisa tu internet e inténtalo otra vez.' }]);
      } finally {
        setPensando(false);
      }
    },
    [companyId, pensando, usuario],
  );

  // La pregunta que trae el aviso push, una sola vez.
  useEffect(() => {
    if (abierto && inicial && !pensando) {
      alUsarInicial();
      void preguntar(inicial);
    }
  }, [abierto, inicial, pensando, preguntar, alUsarInicial]);

  // Lo que quedó sin confirmar la última vez (en este navegador, hasta 24 h).
  useEffect(() => {
    const quedaron = leerPendientes(companyId);
    if (quedaron.length) {
      setVista([
        { id: nid(), de: 'asis', texto: quedaron.length === 1 ? 'Te quedó 1 cosa por confirmar:' : `Te quedaron ${quedaron.length} cosas por confirmar:` },
        { id: nid(), de: 'tarjetas', tarjetas: quedaron },
      ]);
    }
    void supabase()
      .auth.getSession()
      .then(({ data }) => {
        jwtRef.current = data.session?.access_token ?? jwtRef.current;
      });
    // La suscripción push de ESTE celular: el aviso «por confirmar» va solo aquí.
    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      void navigator.serviceWorker.ready
        .then((r) => r.pushManager?.getSubscription())
        .then((s) => {
          endpoint.current = s?.endpoint ?? null;
        })
        .catch(() => undefined);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [companyId]);

  /** Si la página está oculta y hay tarjetas sin confirmar, el aviso al celular (una vez por tanda). */
  const avisarSiOculta = useCallback(() => {
    if (typeof document === 'undefined' || document.visibilityState !== 'hidden') return;
    const pend = pendientesDe(vistaRef.current);
    const firma = pend.map((t) => t.id).sort().join(',');
    if (!pend.length || firma === avisada.current || !endpoint.current || !jwtRef.current) return;
    avisada.current = firma;
    void fetch('/api/asistente/por-confirmar', {
      method: 'POST',
      keepalive: true,
      headers: { 'content-type': 'application/json', authorization: `Bearer ${jwtRef.current}` },
      body: JSON.stringify({ company_id: companyId, n: pend.length, endpoint: endpoint.current }),
    }).catch(() => undefined);
  }, [companyId]);

  // Guardar lo pendiente, contarlo y, si llegó con la página oculta, avisar.
  useEffect(() => {
    const pend = pendientesDe(vista);
    guardarPendientes(companyId, pend);
    alPendientes?.(pend.length);
    avisarSiOculta();
  }, [vista, companyId, alPendientes, avisarSiOculta]);

  useEffect(() => {
    document.addEventListener('visibilitychange', avisarSiOculta);
    return () => document.removeEventListener('visibilitychange', avisarSiOculta);
  }, [avisarSiOculta]);

  const dictado = useDictado(
    (dicho) => void preguntar(dicho),
    () => caja.current?.focus(),
  );

  const cambiarTarjeta = (idVista: number, clave: string, cambio: Partial<TarjetaPropuesta> | { t: Tarea }) =>
    setVista((v) =>
      v.map((x) =>
        x.id === idVista && x.de === 'tarjetas'
          ? {
              ...x,
              tarjetas: x.tarjetas.map((t) =>
                t.tipo === 'propuesta' && t.id === clave ? { ...t, ...(cambio as Partial<TarjetaPropuesta>) } : t.tipo === 'postit' && t.t.id === clave && 't' in cambio ? { ...t, t: cambio.t } : t,
              ),
            }
          : x,
      ),
    );

  const alConfirmar = async (idVista: number, t: TarjetaPropuesta) => {
    if (t.p.clase === 'mensaje') {
      // Aprobar = enviar: sale por WhatsApp desde aquí, sin ir al chat.
      const p = t.p;
      const chat = [{ texto: 'Ver el chat', href: `/panel/mensajes?lead=${encodeURIComponent(p.leadId)}` }];
      cambiarTarjeta(idVista, t.id, { estado: 'enviando' });
      const r = await enviarMensaje({ lead_id: p.leadId }, p.texto, null, `Enviado a ${p.nombre}`);
      cambiarTarjeta(
        idVista,
        t.id,
        r
          ? { estado: 'hecho', resultado: r.repetido ? 'Ya se había enviado antes.' : 'Enviado por WhatsApp.', enlaces: chat }
          : // Sin confirmación puede que igual salga (el bot tarda): mejor mirar el chat que reenviar.
            { estado: 'error', resultado: 'No se confirmó el envío. Mira su chat antes de volver a mandarlo.', enlaces: chat },
      );
      if (r) {
        hechos.current.push(`Mensaje a ${p.nombre}`);
        olvidarCacheMia(companyId);
      }
      return;
    }
    cambiarTarjeta(idVista, t.id, { estado: 'enviando' });
    const r = await confirmar(companyId, t);
    cambiarTarjeta(idVista, t.id, r);
    if (r.estado === 'hecho') {
      hechos.current.push(r.resultado ?? t.p.clase);
      // Algo cambió: lo guardado («¿qué hago hoy?») ya no es verdad.
      olvidarCacheMia(companyId);
    }
  };

  /** «Guardar los 3»: confirma una por una todas las que esperan (menos los mensajes: cada uno se envía con su botón). */
  const confirmarTodas = async () => {
    setConfirmandoTodas(true);
    try {
      for (const x of vistaRef.current) {
        if (x.de !== 'tarjetas') continue;
        for (const t of x.tarjetas) {
          if (t.tipo === 'propuesta' && t.estado === 'pendiente' && t.p.clase !== 'mensaje') await alConfirmar(x.id, t);
        }
      }
    } finally {
      setConfirmandoTodas(false);
    }
  };
  const enGrupo = pendientesDe(vista).filter((t) => t.p.clase !== 'mensaje');
  const soloPostits = enGrupo.every((t) => t.p.clase === 'tarea');

  if (!abierto) return null;

  return (
    <>
      {!enPagina && <div className="op-velo" onClick={alCerrar} />}
      <aside className={`op-hoja ${enPagina ? 'op-hoja--pagina' : ''}`} role={enPagina ? 'region' : 'dialog'} aria-label="Mia">
        <header className="op-cabeza">
          <span className="op-cabeza__ico">
            <Sparkles size={17} />
          </span>
          <div>
            <b>Mia</b>
            <small>Solo {negocio || 'tu negocio'}: háblale o escríbele</small>
          </div>
          {!enPagina && (
            <button onClick={alCerrar} aria-label="Cerrar">
              <X size={16} />
            </button>
          )}
        </header>
        <nav className="op-pestanas">
          <button className={pestana === 'chat' ? 'is-on' : ''} onClick={() => alCambiarPestana('chat')}>
            <MessageSquare size={14} /> Conversación
          </button>
          <button className={pestana === 'tablero' ? 'is-on' : ''} onClick={() => alCambiarPestana('tablero')}>
            <StickyNote size={14} /> Mi día
          </button>
        </nav>

        {pestana === 'tablero' ? (
          <Tablero
            companyId={companyId}
            alPreparar={(t) => {
              alCambiarPestana('chat');
              void preguntar(`Prepárame para «${t.titulo}»`);
            }}
          />
        ) : (
          <>
            <div className="op-cuerpo">
              {!vista.length && (
                <div className="op-vacio">
                  <p>Toca una para empezar, o háblame con el micrófono: «tengo que llamar a Nancy el lunes, mandar la propuesta y…». Nada se hace sin que toques Confirmar.</p>
                  <div className="op-grandes">
                    {PRINCIPALES.map((s) => (
                      <button key={s.texto} className="op-grande" onClick={() => void preguntar(s.texto)}>
                        <b>{s.texto}</b>
                        <small>{s.detalle}</small>
                      </button>
                    ))}
                  </div>
                  <div className="op-sugerencias">
                    {SUGERENCIAS.map((s) => (
                      <button key={s} className="op-pill" onClick={() => void preguntar(s)}>
                        {s}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {vista.map((x) =>
                x.de === 'tu' ? (
                  <div key={x.id} className="op-tu">{x.texto}</div>
                ) : x.de === 'asis' ? (
                  <div key={x.id} className="op-asis">{x.texto}</div>
                ) : x.de === 'error' ? (
                  <div key={x.id} className="op-error">{x.texto}</div>
                ) : x.de === 'guardada' ? (
                  <div key={x.id} className="op-guardada">
                    <span>Respuesta guardada {haceMinutos(x.at)}</span>
                    <button onClick={() => void preguntar(x.pregunta, true)} disabled={pensando}>
                      <RefreshCw size={12} /> Actualizar
                    </button>
                  </div>
                ) : (
                  <div key={x.id} className="op-tarjetas">
                    {(() => {
                      // Muchos contactos: los primeros, y el resto a pedido.
                      const contactos = x.tarjetas.filter((t) => t.tipo === 'contacto').length;
                      const recortar = contactos > CONTACTOS_A_LA_VISTA + 1 && !enteros.includes(x.id);
                      let vistos = 0;
                      const lista = recortar ? x.tarjetas.filter((t) => t.tipo !== 'contacto' || ++vistos <= CONTACTOS_A_LA_VISTA) : x.tarjetas;
                      return (
                        <>
                          {lista.map((t) =>
                      t.tipo === 'contacto' ? (
                        <Contacto key={`${t.id}-${t.chip?.texto ?? ''}`} t={t} />
                      ) : t.tipo === 'postit' ? (
                        <Postit key={t.t.id} companyId={companyId} t={t.t} alCambiar={(nueva) => cambiarTarjeta(x.id, t.t.id, { t: nueva })} />
                      ) : (
                        <PropuestaTarjeta
                          key={t.id}
                          t={t}
                          alConfirmar={() => void alConfirmar(x.id, t)}
                          alDescartar={() => cambiarTarjeta(x.id, t.id, { estado: 'descartada' })}
                          alEditar={(p) => cambiarTarjeta(x.id, t.id, { p })}
                        />
                      ),
                          )}
                          {recortar && (
                            <button className="op-mas" onClick={() => setEnteros((l) => [...l, x.id])}>
                              Ver {contactos - CONTACTOS_A_LA_VISTA === 1 ? 'el que falta' : `los ${contactos - CONTACTOS_A_LA_VISTA} restantes`}
                            </button>
                          )}
                          {contactos > CONTACTOS_A_LA_VISTA + 1 && (
                            <small className="op-pista">¿Buscas a alguien? Dime su nombre: «¿cómo fue con …?» o «escríbele a …».</small>
                          )}
                        </>
                      );
                    })()}
                  </div>
                ),
              )}
              {pensando && (
                <div className="op-pensando" aria-label="Pensando">
                  <i />
                  <i />
                  <i />
                </div>
              )}
              <div ref={fin} />
            </div>

            {enGrupo.length >= 2 && (
              <div className="op-grupo-bar">
                <span>
                  {enGrupo.length} por confirmar
                </span>
                <button className="op-btn op-btn--pri" onClick={() => void confirmarTodas()} disabled={confirmandoTodas || pensando}>
                  <Check size={14} />
                  {confirmandoTodas ? 'Guardando…' : soloPostits ? `Guardar los ${enGrupo.length}` : `Confirmar las ${enGrupo.length}`}
                </button>
              </div>
            )}
            {dictado.aviso && (
              <button className="op-voz-aviso" onClick={dictado.quitarAviso}>
                {dictado.aviso}
              </button>
            )}
            <form
              className="op-pie"
              onSubmit={(e) => {
                e.preventDefault();
                void preguntar(texto);
              }}
            >
              <textarea
                ref={caja}
                rows={1}
                value={dictado.escuchando ? dictado.parcial : texto}
                readOnly={dictado.escuchando}
                maxLength={1500}
                placeholder={dictado.escuchando ? 'Te escucho… toca ■ cuando termines' : 'Habla o escribe: «tengo que llamar a Nancy el lunes y…»'}
                onChange={(e) => setTexto(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    void preguntar(texto);
                  }
                }}
              />
              {dictado.escuchando && (
                <button className="op-enviar op-enviar--suave" type="button" onClick={dictado.cancelar} aria-label="Cancelar el dictado">
                  <X size={16} />
                </button>
              )}
              {!texto.trim() ? (
                <button
                  className={`op-enviar op-mic ${dictado.escuchando ? 'is-on' : ''}`}
                  type="button"
                  disabled={pensando}
                  onClick={dictado.escuchando ? dictado.terminar : dictado.empezar}
                  aria-label={dictado.escuchando ? 'Terminar y enviar' : 'Hablarle a Mia'}
                >
                  {dictado.escuchando ? <Square size={14} /> : <Mic size={17} />}
                </button>
              ) : (
                <button className="op-enviar" type="submit" disabled={pensando || !texto.trim()} aria-label="Enviar">
                  <Send size={16} />
                </button>
              )}
            </form>
            <div className="op-nota">Nada cambia sin que toques Confirmar.</div>
          </>
        )}
      </aside>
    </>
  );
}

/* ── El tablero de post-its ───────────────────────────────────────────── */

const hoyLima = () => new Date(Date.now() - 5 * 3600_000).toISOString().slice(0, 10);

const tareaVacia = (): TarjetaPropuesta => ({
  tipo: 'propuesta',
  id: `nueva-${Date.now()}`,
  estado: 'pendiente',
  p: { clase: 'tarea', titulo: '', detalle: '', color: 'amarillo', fecha: hoyLima(), hora: '18:00', avisoMin: 60, invitados: [], meet: false, enCalendario: false },
});

const diaLargo = (iso: string) =>
  new Intl.DateTimeFormat('es-PE', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(`${iso}T12:00:00Z`));
const conMayuscula = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
const otroDia = (iso: string, n: number) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const porHora = (a: Tarea, b: Tarea) => (a.fecha ?? '').localeCompare(b.fecha ?? '') || (a.hora ?? '').localeCompare(b.hora ?? '');

/**
 * «Mi día» (19-dic, Alvaro: «dónde veo mis tareas diarias de manera didáctica»).
 * Arriba, cuánto queda para hoy y cuánto ya se hizo, con una barra. Después, en
 * este orden: lo atrasado (con «Pasar a hoy»), lo de hoy por hora, los próximos
 * días uno por uno, lo que no tiene fecha y lo que ya se hizo hoy, que queda como
 * bitácora. Sin nada, explica cómo se usa en cuatro pasos.
 */
/** ¿Es una reunión, llamada o visita? Entonces el post-it ofrece «Prepárame». */
export const ES_REUNION = /reuni|llamad|llamar|videollamad|\bmeet\b|zoom|junta|visita|capacitaci|demo|cita con/i;
export const sePrepara = (t: Tarea) => !t.hecha && (Boolean(t.leadId) || ES_REUNION.test(t.titulo));

function Tablero({ companyId, alPreparar }: { companyId: string; alPreparar?: (t: Tarea) => void }) {
  const [tareas, setTareas] = useState<Tarea[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [nueva, setNueva] = useState<TarjetaPropuesta | null>(null);
  const [verSemana, setVerSemana] = useState(false);

  // Siempre con las hechas de los últimos 7 días: «Lo que hiciste hoy» sale de ahí.
  const cargar = useCallback(async () => {
    const r = await leerTareas(companyId, true);
    if (typeof r === 'string') setError(r);
    else {
      setError(null);
      setTareas(r);
    }
  }, [companyId]);
  useEffect(() => {
    void cargar();
  }, [cargar]);

  const hoy = hoyLima();
  const manana = otroDia(hoy, 1);
  const lista = tareas ?? [];
  const vivas = lista.filter((t) => !t.hecha);
  const atrasados = vivas.filter((t) => t.fecha && t.fecha < hoy).sort(porHora);
  const deHoy = vivas.filter((t) => t.fecha === hoy).sort(porHora);
  const proximos = vivas.filter((t) => t.fecha && t.fecha > hoy).sort(porHora);
  const sinFecha = vivas.filter((t) => !t.fecha);
  const hechasHoy = lista.filter((t) => t.hecha && t.hechaEl === hoy);
  const hechasAntes = lista.filter((t) => t.hecha && t.hechaEl !== hoy);
  const quedan = atrasados.length + deHoy.length;
  const total = quedan + hechasHoy.length;
  const avance = total ? Math.round((hechasHoy.length * 100) / total) : 0;
  const dias = [...new Set(proximos.map((t) => t.fecha as string))];

  const cambiar = (n: Tarea) => setTareas((l) => (l ?? []).map((x) => (x.id === n.id ? n : x)));
  const quitar = (id: string) => setTareas((l) => (l ?? []).filter((x) => x.id !== id));
  const pasarAHoy = async (t: Tarea) => {
    const r = await guardarTarea(companyId, {
      id: t.id,
      titulo: t.titulo,
      detalle: t.detalle,
      color: t.color,
      fecha: hoy,
      hora: t.hora,
      avisoMin: t.avisoMin,
      leadId: t.leadId,
      invitados: t.invitados,
    });
    if (typeof r === 'string') setError(r);
    else cambiar(r);
  };

  const seccion = (titulo: string, items: Tarea[], o: { tono?: 'mal' | 'ok'; soloHora?: boolean; aHoy?: boolean } = {}) =>
    items.length ? (
      <section key={titulo} className="op-grupo">
        <h4 className={o.tono ? `op-grupo--${o.tono}` : ''}>
          {titulo} <span>{items.length}</span>
        </h4>
        <div className="op-postits">
          {items.map((t) => (
            <Postit
              key={t.id}
              t={t}
              conEdicion
              soloHora={o.soloHora}
              companyId={companyId}
              alCambiar={cambiar}
              alBorrar={() => quitar(t.id)}
              alPasarAHoy={o.aHoy ? () => void pasarAHoy(t) : undefined}
              alPreparar={alPreparar && sePrepara(t) ? () => alPreparar(t) : undefined}
            />
          ))}
        </div>
      </section>
    ) : null;

  const proximo = proximos[0];
  return (
    <div className="op-cuerpo">
      <section className="op-dia">
        <small>Mi día</small>
        <b>{conMayuscula(diaLargo(hoy))}</b>
        {tareas && (
          <p>
            {total === 0
              ? `Nada para hoy.${proximo ? ` Lo próximo: «${proximo.titulo}», ${proximo.fecha === manana ? 'mañana' : diaLargo(proximo.fecha as string)}.` : ''}`
              : quedan === 0
                ? `Terminaste lo de hoy: ${hechasHoy.length} ${hechasHoy.length === 1 ? 'cosa hecha' : 'cosas hechas'}.`
                : `Te ${quedan === 1 ? 'queda' : 'quedan'} ${quedan} para hoy${atrasados.length ? ` (${atrasados.length} ${atrasados.length === 1 ? 'atrasada' : 'atrasadas'})` : ''}${hechasHoy.length ? ` · ya hiciste ${hechasHoy.length}` : ''}.`}
          </p>
        )}
        {total > 0 && (
          <div className="op-dia__barra" role="progressbar" aria-valuenow={avance} aria-valuemin={0} aria-valuemax={100} aria-label="Avance de hoy">
            <i style={{ width: `${avance}%` }} />
          </div>
        )}
      </section>

      <div className="op-tablero__barra">
        <button className="op-btn op-btn--pri" style={{ width: 'auto' }} onClick={() => setNueva(tareaVacia())} disabled={!!nueva}>
          <Plus size={14} /> Nuevo post-it
        </button>
        {/* 21-dic: el tablero vive en su módulo, a pantalla entera; aquí, el resumen. */}
        <Link className="op-btn" style={{ width: 'auto', marginLeft: 'auto' }} href="/panel/dia">
          <LayoutGrid size={14} /> Abrir el tablero
        </Link>
      </div>
      <div className="op-leyenda">
        {COLORES.map((c) => (
          <span key={c}>
            <i className={`op-punto op-punto--${c}`} />
            {SIGNIFICADO[c]}
          </span>
        ))}
      </div>

      {nueva && (
        <div className="op-tarjetas">
          <PropuestaTarjeta
            t={nueva}
            editandoDeEntrada
            alEditar={(p) => setNueva({ ...nueva, p })}
            alDescartar={() => setNueva(null)}
            alConfirmar={async () => {
              setNueva({ ...nueva, estado: 'enviando' });
              const r = await confirmar(companyId, nueva);
              if (r.estado === 'hecho') {
                setNueva(null);
                void cargar();
              } else setNueva({ ...nueva, ...r, estado: 'pendiente' });
            }}
          />
        </div>
      )}

      {error && <div className="op-error">{error}</div>}
      {tareas === null && !error && (
        <div className="op-pensando">
          <i />
          <i />
          <i />
        </div>
      )}
      {tareas && !vivas.length && !hechasHoy.length && !nueva && (
        <div className="op-vacio op-pasos">
          <b>Así se usa</b>
          <ol>
            <li>En «Conversación», toca el 🎤 y dile todo junto: «tengo que llamar a Nancy el lunes, mandar la propuesta y el jueves a las 4 reunión con el distribuidor».</li>
            <li>Mia te arma un post-it por cada cosa. Revísalos y toca «Guardar».</li>
            <li>Te aviso al celular 1 hora antes, y a las 8:00 te digo qué tienes en el día.</li>
            <li>Cuando lo hagas, toca «Hecho»: queda en «Lo que hiciste hoy».</li>
          </ol>
        </div>
      )}

      {seccion('Atrasados', atrasados, { tono: 'mal', aHoy: true })}
      {seccion('Hoy', deHoy, { soloHora: true })}
      {dias.map((d) => seccion(d === manana ? 'Mañana' : conMayuscula(diaLargo(d)), proximos.filter((t) => t.fecha === d)))}
      {seccion('Cuando puedas', sinFecha)}
      {seccion('Lo que hiciste hoy', hechasHoy, { tono: 'ok' })}
      {hechasAntes.length > 0 && (
        <label className="op-check">
          <input type="checkbox" checked={verSemana} onChange={(e) => setVerSemana(e.target.checked)} />
          Ver lo que hice esta semana ({hechasAntes.length})
        </label>
      )}
      {verSemana && seccion('Antes, esta semana', hechasAntes, { tono: 'ok' })}
    </div>
  );
}

function cuandoTarea(t: Tarea, soloHora = false): { texto: string; tono: 'mal' | 'aviso' | 'neutro' } | null {
  if (!t.fecha) return null;
  if (soloHora && !t.hecha) return { texto: hora12(t.hora ?? '09:00'), tono: 'aviso' };
  const hoy = hoyLima();
  const texto = `${fechaCorta(t.fecha)}${t.hora ? ` ${hora12(t.hora)}` : ''}`;
  return { texto: t.fecha < hoy ? `Atrasado · ${texto}` : texto, tono: t.fecha < hoy ? 'mal' : t.fecha === hoy ? 'aviso' : 'neutro' };
}

export function Postit({
  companyId,
  t,
  alCambiar,
  alBorrar,
  conEdicion,
  soloHora,
  alPasarAHoy,
  alPreparar,
}: {
  companyId: string;
  t: Tarea;
  alCambiar: (t: Tarea) => void;
  alBorrar?: () => void;
  conEdicion?: boolean;
  /** En «Hoy»: solo la hora, el día ya se sabe. */
  soloHora?: boolean;
  /** En «Atrasados»: moverlo a hoy con un toque. */
  alPasarAHoy?: () => void;
  /** Reuniones y llamadas: Mia lee su conversación y dice qué llevar sabido. */
  alPreparar?: () => void;
}) {
  const [editando, setEditando] = useState(false);
  const [borrador, setBorrador] = useState<Propuesta>({
    clase: 'tarea',
    titulo: t.titulo,
    detalle: t.detalle,
    color: t.color,
    fecha: t.fecha,
    hora: t.hora,
    avisoMin: t.avisoMin,
    invitados: t.invitados,
    meet: false,
    enCalendario: false,
  });
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const c = cuandoTarea(t, soloHora);

  const hecha = async () => {
    setOcupado(true);
    const err = await marcarHecha(t.id, !t.hecha);
    setOcupado(false);
    if (err) setError(err);
    else alCambiar({ ...t, hecha: !t.hecha, hechaEl: t.hecha ? null : hoyLima() });
  };
  const guardar = async () => {
    if (borrador.clase !== 'tarea') return;
    setOcupado(true);
    const r = await guardarTarea(companyId, {
      id: t.id,
      titulo: borrador.titulo,
      detalle: borrador.detalle,
      color: borrador.color,
      fecha: borrador.fecha,
      hora: borrador.hora,
      avisoMin: borrador.avisoMin,
      leadId: t.leadId,
      invitados: borrador.invitados,
    }).catch((e: unknown) => (e instanceof Error ? e.message : 'No se pudo guardar.'));
    setOcupado(false);
    if (typeof r === 'string') setError(r);
    else {
      setEditando(false);
      alCambiar(r);
    }
  };

  if (editando) {
    return (
      <div className={`op-postit op-postit--${borrador.clase === 'tarea' ? borrador.color : t.color}`}>
        <Edicion p={borrador} cambiar={setBorrador} />
        {error && <div className="op-aviso op-mal">{error}</div>}
        <div className="op-btns">
          <button className="op-btn op-btn--pri" onClick={() => void guardar()} disabled={ocupado}>
            <Check size={14} /> Guardar
          </button>
          <button className="op-btn" onClick={() => setEditando(false)}>
            Cancelar
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className={`op-postit op-postit--${t.color} ${t.hecha ? 'op-postit--hecho' : ''}`}>
      <b>{t.titulo}</b>
      {t.detalle && <p>{t.detalle}</p>}
      <div className="op-postit__pie">
        {c && <span className={`op-chip op-chip--${c.tono}`}>{c.texto}</span>}
        {t.fecha && t.avisoMin !== null && !t.hecha && (
          <span className="op-postit__aviso" title={`Aviso ${t.avisoMin} min antes`}>
            <Bell size={12} />
            {t.avisoMin === 0 ? 'a la hora' : t.avisoMin % 60 === 0 ? `${t.avisoMin / 60} h antes` : `${t.avisoMin} min antes`}
          </span>
        )}
        {t.googleEvento && (
          <a className="op-postit__aviso" href={t.googleEvento} target="_blank" rel="noopener noreferrer">
            <CalendarPlus size={12} /> Google
          </a>
        )}
      </div>
      {error && <div className="op-aviso op-mal">{error}</div>}
      <div className="op-postit__acciones">
        <button onClick={() => void hecha()} disabled={ocupado} title={t.hecha ? 'Reabrir' : 'Marcar hecho'}>
          <CheckCircle2 size={15} /> {t.hecha ? 'Reabrir' : 'Hecho'}
        </button>
        {alPreparar && (
          <button onClick={alPreparar} title="Mia te dice qué llevar sabido">
            <Sparkles size={14} /> Prepárame
          </button>
        )}
        {alPasarAHoy && !t.hecha && (
          <button onClick={alPasarAHoy} disabled={ocupado} title="Pasarlo a hoy">
            <MoveRight size={14} /> Pasar a hoy
          </button>
        )}
        {conEdicion && !t.hecha && (
          <button className="op-postit__icono" onClick={() => setEditando(true)} title="Editar" aria-label="Editar">
            <Pencil size={14} />
          </button>
        )}
        {conEdicion && alBorrar && (
          <button
            onClick={async () => {
              if (!window.confirm(`¿Borrar «${t.titulo}»?`)) return;
              const err = await borrarTarea(t.id);
              if (err) setError(err);
              else alBorrar();
            }}
            title="Borrar"
            aria-label="Borrar"
            className="op-postit__icono"
          >
            <Trash2 size={14} />
          </button>
        )}
      </div>
    </div>
  );
}

/* ── Las tarjetas del chat ────────────────────────────────────────────── */

const PASTELES = ['#E8835A', '#5B8DEF', '#3FA37A', '#B576E0', '#D9A13B', '#E06C8C', '#4BA3B5'];
function Avatar({ nombre }: { nombre: string }) {
  const n = [...nombre].reduce((a, c) => a + c.charCodeAt(0), 0);
  const ini = nombre.trim().charAt(0).toUpperCase() || '·';
  return (
    <span className="op-av" style={{ background: PASTELES[n % PASTELES.length] }}>
      {ini}
    </span>
  );
}

function Contacto({ t }: { t: TarjetaContacto }) {
  return (
    <div className="op-t">
      <div className="op-t__fila">
        <Avatar nombre={t.nombre} />
        <div className="op-t__txt">
          <b>{t.nombre}</b>
          <small>{t.sub}</small>
        </div>
        {t.chip && <span className={`op-chip op-chip--${t.chip.tono}`}>{t.chip.texto}</span>}
        {t.accion && (
          <a className="op-t__ir" href={t.accion.href} aria-label={`${t.accion.texto}: ${t.nombre}`} title={t.accion.texto}>
            <MessageSquare size={15} />
          </a>
        )}
      </div>
      {t.aviso && (
        <div className="op-aviso">
          <Info size={13} />
          {t.aviso}
        </div>
      )}
    </div>
  );
}

const ICONO = {
  demo: CalendarPlus,
  tarea: StickyNote,
  tarea_hecha: CheckCircle2,
  nota: FileText,
  etapa: MoveRight,
  mensaje: MessageSquare,
  seguimiento: ListPlus,
  prioridad: ArrowUpToLine,
};
const TITULO = {
  demo: 'Agendar',
  tarea: 'Post-it',
  tarea_hecha: 'Cerrar pendiente',
  nota: 'Nota interna',
  etapa: 'Mover en el CRM',
  mensaje: 'Mensaje listo para enviar',
  seguimiento: 'A la cola de seguimientos',
  prioridad: 'Orden de la cola',
};
const tituloEtapa = (e: Etapa) => ETAPAS.find((x) => x.id === e)?.titulo ?? e;
const textoAviso = (m: number | null) => (m === null ? 'Sin aviso' : m === 0 ? 'A la hora' : m % 60 === 0 ? `${m / 60} h antes` : `${m} min antes`);

function PropuestaTarjeta({
  t,
  alConfirmar,
  alDescartar,
  alEditar,
  editandoDeEntrada,
}: {
  t: TarjetaPropuesta;
  alConfirmar: () => void;
  alDescartar: () => void;
  alEditar: (p: Propuesta) => void;
  editandoDeEntrada?: boolean;
}) {
  const [editando, setEditando] = useState(Boolean(editandoDeEntrada));
  const [borrador, setBorrador] = useState<Propuesta>(t.p);
  const Ico = ICONO[t.p.clase];
  const p = t.p;
  const viva = t.estado === 'pendiente';
  const esPostit = p.clase === 'tarea';

  return (
    <div className={`op-t ${t.estado === 'descartada' ? 'op-hecho' : ''} ${esPostit ? `op-t--postit op-postit--${(editando && borrador.clase === 'tarea' ? borrador : p as Extract<Propuesta, { clase: 'tarea' }>).color}` : ''}`}>
      <div className="op-prop__titulo">
        <Ico size={15} />
        {TITULO[p.clase]}
        {p.clase === 'demo' ? ` · ${p.servicio}` : ''}
      </div>

      {editando ? <Edicion p={borrador} cambiar={setBorrador} /> : <Resumen p={p} />}

      {t.resultado && (
        <div className={`op-aviso ${t.estado === 'hecho' ? 'op-ok' : t.estado === 'error' ? 'op-mal' : ''}`}>
          {t.estado === 'hecho' ? <Check size={13} /> : <Info size={13} />}
          {t.resultado}
        </div>
      )}
      {t.enlaces?.map((e) => (
        <a key={e.href} className="op-btn" href={e.href} target="_blank" rel="noopener noreferrer">
          {e.texto}
        </a>
      ))}

      {viva && !editando && (
        <div className="op-btns">
          <button className="op-btn op-btn--pri" onClick={alConfirmar}>
            {p.clase === 'mensaje' ? <Send size={14} /> : <Check size={14} />}
            {p.clase === 'mensaje' ? 'Enviar por WhatsApp' : 'Confirmar'}
          </button>
          {p.clase === 'mensaje' && (
            <button
              className="op-btn"
              style={{ width: 'auto' }}
              onClick={() => void navigator.clipboard?.writeText(p.texto).catch(() => undefined)}
              aria-label="Copiar el mensaje"
              title="Copiar"
            >
              <Copy size={14} />
            </button>
          )}
          {p.clase !== 'tarea_hecha' && p.clase !== 'prioridad' && (
            <button
              className="op-btn"
              style={{ width: 'auto' }}
              onClick={() => {
                setBorrador(p);
                setEditando(true);
              }}
              aria-label="Editar"
            >
              <Pencil size={14} />
            </button>
          )}
          <button className="op-btn" style={{ width: 'auto' }} onClick={alDescartar} aria-label="Descartar">
            <X size={14} />
          </button>
        </div>
      )}
      {viva && editando && (
        <div className="op-btns">
          <button
            className="op-btn op-btn--pri"
            disabled={borrador.clase === 'tarea' && !borrador.titulo.trim()}
            onClick={() => {
              alEditar(borrador);
              setEditando(false);
            }}
          >
            <Check size={14} /> Listo
          </button>
          <button className="op-btn" onClick={() => (editandoDeEntrada ? alDescartar() : setEditando(false))}>
            Cancelar
          </button>
        </div>
      )}
      {t.estado === 'enviando' && (
        <button className="op-btn" disabled>
          Guardando…
        </button>
      )}
      {t.estado === 'descartada' && <small style={{ color: 'var(--ink-mute)', fontSize: 12 }}>Descartada.</small>}
    </div>
  );
}

function Resumen({ p }: { p: Propuesta }) {
  if (p.clase === 'demo') {
    return (
      <dl className="op-datos">
        <dt>Con</dt>
        <dd>
          {p.nombre}
          {p.telefono ? ` · ${p.telefono}` : ''}
        </dd>
        <dt>Cuándo</dt>
        <dd>
          {fechaCorta(p.fecha)} · {hora12(p.hora)} · {p.duracion} min
        </dd>
        <dt>Meet</dt>
        <dd>{p.meet ? 'Sí, con enlace' : 'No'}</dd>
        {p.invitados.length > 0 && (
          <>
            <dt>Invitados</dt>
            <dd>{p.invitados.join(', ')}</dd>
          </>
        )}
        {p.nota && (
          <>
            <dt>Para qué</dt>
            <dd>{p.nota}</dd>
          </>
        )}
        <dt>Aviso</dt>
        <dd>1 hora antes, en Google Calendar</dd>
      </dl>
    );
  }
  if (p.clase === 'tarea') {
    return (
      <>
        <b className="op-postit__titulo">{p.titulo || 'Sin título'}</b>
        {p.detalle && <p className="op-postit__detalle">{p.detalle}</p>}
        <dl className="op-datos">
          <dt>Cuándo</dt>
          <dd>{p.fecha ? `${fechaCorta(p.fecha)} · ${hora12(p.hora ?? '09:00')}` : 'Sin fecha'}</dd>
          {p.fecha && (
            <>
              <dt>Aviso</dt>
              <dd>{textoAviso(p.avisoMin)}, al celular</dd>
            </>
          )}
          {p.nombre && (
            <>
              <dt>Contacto</dt>
              <dd>{p.nombre}</dd>
            </>
          )}
          {p.enCalendario && (
            <>
              <dt>Calendario</dt>
              <dd>
                Google Calendar{p.meet ? ' con Meet' : ''}
                {p.invitados.length ? ` · ${p.invitados.join(', ')}` : ''}
              </dd>
            </>
          )}
          <dt>Tipo</dt>
          <dd>{SIGNIFICADO[p.color]}</dd>
        </dl>
      </>
    );
  }
  if (p.clase === 'tarea_hecha') {
    return <div className="op-texto">«{p.titulo}» queda como hecho.</div>;
  }
  if (p.clase === 'prioridad') {
    return <div className="op-texto">{p.si ? `${p.nombre} pasa a ir primero en la cola.` : `${p.nombre} deja de ir primero en la cola.`}</div>;
  }
  if (p.clase === 'seguimiento') {
    return (
      <>
        <small style={{ color: 'var(--ink-mute)', fontSize: 12 }}>
          Para {p.nombre}
          {p.prioridad ? ' · va primero' : ''} · sale desde la daily, cuando toques «Enviar por WhatsApp»
        </small>
        <div className="op-texto">{p.texto}</div>
      </>
    );
  }
  if (p.clase === 'etapa') {
    return (
      <dl className="op-datos">
        <dt>Contacto</dt>
        <dd>{p.nombre}</dd>
        <dt>A</dt>
        <dd>{tituloEtapa(p.etapa)}</dd>
      </dl>
    );
  }
  return (
    <>
      <small style={{ color: 'var(--ink-mute)', fontSize: 12 }}>{p.clase === 'nota' ? `En la ficha de ${p.nombre}` : `Para ${p.nombre}`}</small>
      <div className="op-texto">{p.texto}</div>
    </>
  );
}

const AVISOS: { min: number | null; texto: string }[] = [
  { min: 0, texto: 'A la hora' },
  { min: 15, texto: '15 min antes' },
  { min: 30, texto: '30 min antes' },
  { min: 60, texto: '1 h antes' },
  { min: 120, texto: '2 h antes' },
  { min: 1440, texto: '1 día antes' },
  { min: null, texto: 'Sin aviso' },
];

function Edicion({ p, cambiar }: { p: Propuesta; cambiar: (p: Propuesta) => void }) {
  if (p.clase === 'demo') {
    return (
      <div className="op-campos">
        <div className="op-campos__fila">
          <label>
            Fecha
            <input type="date" value={p.fecha} onChange={(e) => cambiar({ ...p, fecha: e.target.value })} />
          </label>
          <label>
            Hora
            <input type="time" step={300} value={p.hora} onChange={(e) => cambiar({ ...p, hora: e.target.value })} />
          </label>
        </div>
        <label>
          Duración (min)
          <input
            type="number"
            min={15}
            max={240}
            step={15}
            value={p.duracion}
            onChange={(e) => cambiar({ ...p, duracion: Math.min(240, Math.max(15, Number(e.target.value) || 30)) })}
          />
        </label>
        <Invitados valor={p.invitados} cambiar={(invitados) => cambiar({ ...p, invitados })} />
        <label>
          Para qué
          <input value={p.nota} maxLength={300} onChange={(e) => cambiar({ ...p, nota: e.target.value })} />
        </label>
        <label className="op-check">
          <input type="checkbox" checked={p.meet} onChange={(e) => cambiar({ ...p, meet: e.target.checked })} />
          Con enlace de Google Meet
        </label>
      </div>
    );
  }
  if (p.clase === 'tarea') {
    return (
      <div className="op-campos">
        <label>
          Qué hay que hacer (empieza con un verbo)
          <input value={p.titulo} maxLength={120} placeholder="Pagar el recibo de luz" onChange={(e) => cambiar({ ...p, titulo: e.target.value })} />
        </label>
        <label>
          Detalle: para qué, qué necesito, siguiente paso
          <textarea
            value={p.detalle}
            maxLength={1500}
            placeholder={'Para qué: que no corten el 28\nNecesito: el número de suministro\nSiguiente paso: abrir la app del banco'}
            onChange={(e) => cambiar({ ...p, detalle: e.target.value })}
          />
        </label>
        <div className="op-campos__fila">
          <label>
            Fecha
            <input type="date" value={p.fecha ?? ''} onChange={(e) => cambiar({ ...p, fecha: e.target.value || null, hora: e.target.value ? p.hora ?? '09:00' : null })} />
          </label>
          <label>
            Hora
            <input type="time" step={300} value={p.hora ?? ''} disabled={!p.fecha} onChange={(e) => cambiar({ ...p, hora: e.target.value || '09:00' })} />
          </label>
        </div>
        {p.fecha && (
          <label>
            Aviso al celular
            <select value={p.avisoMin === null ? 'no' : String(p.avisoMin)} onChange={(e) => cambiar({ ...p, avisoMin: e.target.value === 'no' ? null : Number(e.target.value) })}>
              {AVISOS.map((a) => (
                <option key={a.texto} value={a.min === null ? 'no' : String(a.min)}>
                  {a.texto}
                </option>
              ))}
            </select>
          </label>
        )}
        <div className="op-colores" role="radiogroup" aria-label="Color">
          {COLORES.map((c) => (
            <button
              key={c}
              type="button"
              role="radio"
              aria-checked={p.color === c}
              className={`op-color op-postit--${c} ${p.color === c ? 'is-on' : ''}`}
              onClick={() => cambiar({ ...p, color: c as Color })}
            >
              {SIGNIFICADO[c]}
            </button>
          ))}
        </div>
        {p.fecha && (
          <>
            <label className="op-check">
              <input type="checkbox" checked={p.enCalendario} onChange={(e) => cambiar({ ...p, enCalendario: e.target.checked })} />
              También en Google Calendar
            </label>
            {p.enCalendario && (
              <>
                <Invitados valor={p.invitados} cambiar={(invitados) => cambiar({ ...p, invitados })} />
                <label className="op-check">
                  <input type="checkbox" checked={p.meet} onChange={(e) => cambiar({ ...p, meet: e.target.checked })} />
                  Con enlace de Google Meet
                </label>
              </>
            )}
          </>
        )}
      </div>
    );
  }
  if (p.clase === 'tarea_hecha' || p.clase === 'prioridad') return null;
  if (p.clase === 'seguimiento') {
    return (
      <div className="op-campos">
        <label>
          Mensaje
          <textarea value={p.texto} maxLength={1000} onChange={(e) => cambiar({ ...p, texto: e.target.value })} />
        </label>
        <label>
          <input type="checkbox" checked={p.prioridad} onChange={(e) => cambiar({ ...p, prioridad: e.target.checked })} /> Que vaya primero
        </label>
      </div>
    );
  }
  if (p.clase === 'etapa') {
    return (
      <div className="op-campos">
        <label>
          Columna
          <select value={p.etapa} onChange={(e) => cambiar({ ...p, etapa: e.target.value as Etapa })}>
            {ETAPAS.filter((e) => e.id !== 'bot').map((e) => (
              <option key={e.id} value={e.id}>
                {e.titulo}
              </option>
            ))}
          </select>
        </label>
      </div>
    );
  }
  return (
    <div className="op-campos">
      <label>
        {p.clase === 'nota' ? 'Nota' : 'Mensaje'}
        <textarea value={p.texto} maxLength={1000} onChange={(e) => cambiar({ ...p, texto: e.target.value })} />
      </label>
    </div>
  );
}

function Invitados({ valor, cambiar }: { valor: string[]; cambiar: (v: string[]) => void }) {
  const [texto, setTexto] = useState(valor.join(', '));
  return (
    <label>
      Invitados (correos, separados por coma)
      <input
        value={texto}
        placeholder="ana@gmail.com, luis@gmail.com"
        onChange={(e) => {
          setTexto(e.target.value);
          cambiar(
            e.target.value
              .split(/[,\s;]+/)
              .map((x) => x.trim().toLowerCase())
              .filter((x) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x))
              .slice(0, 20),
          );
        }}
      />
    </label>
  );
}
