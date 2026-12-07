'use client';

/**
 * ══════════════════════════════════════════════════════════════════════════
 * TABLERO DE CLIENTES · el embudo en columnas, como un CRM
 * ══════════════════════════════════════════════════════════════════════════
 *
 * Las columnas y la regla que pone a cada contacto en una están en
 * lib/panel/prospectos.ts. Aquí se pinta: en el celular, un bloque debajo
 * de otro; desde 768 px, columnas que se desplazan a lo ancho.
 *
 * Cada tarjeta abre el chat. «Te toca a ti» va primero porque es lo único que
 * espera por una persona.
 *
 * ARRASTRAR (datos 0035, 25-nov-2026). Depende de cómo atiende el negocio
 * (`regla`, la decide la base): con «Cierra la venta» no se arrastra; en el
 * híbrido, solo a «Demo agendada» y «Cliente»; sin bot, a cualquier columna.
 *  · Ratón: se arrastra la tarjeta entera; un clic sin mover sigue abriendo el chat.
 *  · Dedo: desde el asa (⠿), para que deslizar siga desplazando la página.
 *  · Un toque en el asa (o Enter con teclado) abre «Mover a…»: en el teléfono,
 *    con las columnas una debajo de otra, es lo cómodo.
 * Se guarda al soltar; si la base lo rechaza, la tarjeta vuelve a su sitio.
 *
 * QUÉ HACER AHORA (Alvaro, 5-dic-2026: «debe darse cuenta rápido qué falta, qué tiene que hacer,
 * a quién contactar… hay muchas columnas»). Arriba, tres botones que filtran el tablero a lo que
 * pide una acción: contestar, escribir otra vez, lo agendado. Las columnas donde no hay nada que
 * hacer (sin respuesta, bot, no le interesa) van plegadas al final y se abren con un toque.
 * Cada tarjeta dice en una línea de color qué toca con ese contacto.
 *
 * OMNICANAL Y «QUÉ HAGO» (7-dic-2026: «debe ser orientado a omnicanal… la tabla tipo kanban debe
 * mostrar claro lo que hay que hacer»). Cada tarjeta empieza por la acción, con verbo y canal:
 * «Responde su WhatsApp», «Responde su correo», «Escríbele otra vez», «Demo hoy 6:00 pm». Dentro de
 * cada columna, primero lo que pide algo (lo urgente arriba); lo que solo espera va más apagado.
 * La cabecera de cada columna dice cuántos piden algo. Las tarjetas de correo salen aquí también
 * (lib/panel/prospectos.ts) y abren el correo; las etiquetas son las del contacto.
 *
 * LO DE HIGHLEVEL Y KOMMO (datos 0044, «dale con todas»). Dos botones más arriba: «Tareas para hoy»
 * (próximos pasos vencidos o de hoy, como el «Vencidas / Hoy» de Kommo) y «Nuevos por revisar»
 * (quien escribió por correo y nadie ha revisado). En la tarjeta: el paso con su fecha (rojo si
 * venció), quién lo atiende, cuántas notas, y los avisos solos: Nuevo, Sin próximo paso,
 * Estancado (14 días) y En riesgo (30), como las «smart tags» de HighLevel.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { CalendarCheck, ChevronDown, GripVertical, Hand, Inbox, ListTodo, Mail, MessageCircle, NotebookPen, PauseCircle, RotateCw, Search, Tag, UserRound } from 'lucide-react';
import { useCargar } from '@/components/panel/useCargar';
import { useAvisar } from '@/components/panel/Avisos';
import { cuando, diaMes, hora12, isoLocal, telefono } from '@/lib/panel/format';
import { cuandoPaso } from '@/lib/panel/bandeja';
import {
  DIAS_EN_RIESGO,
  DIAS_ESTANCADO,
  ETAPAS,
  HORAS_SEGUIMIENTO,
  PIDE_PASO,
  enlaceDe,
  esMovible,
  getProspectos,
  ponerEtapa,
  sePuedePoner,
  type Etapa,
  type Prospecto,
  type ReglaCrm,
} from '@/lib/panel/prospectos';
import './tablero-clientes.css';
import './crm-arrastre.css';

const TITULO = new Map(ETAPAS.map((e) => [e.id, e.titulo]));

/** Los botones de arriba: cada uno deja en el tablero solo lo que pide esa acción. */
type Foco = 'todo' | 'contestar' | 'tareas' | 'seguimiento' | 'agendados' | 'revisar';
/** El paso vence hoy o ya venció. */
const pasoParaHoy = (p: Prospecto) => !!p.paso && cuandoPaso(p.paso.vence).tono !== 'futuro';
const EN_FOCO: Record<Exclude<Foco, 'todo'>, (p: Prospecto) => boolean> = {
  contestar: (p) => p.etapa === 'te_toca' || p.correoEspera,
  tareas: pasoParaHoy,
  seguimiento: (p) => p.seguimiento,
  agendados: (p) => p.etapa === 'demo',
  revisar: (p) => p.porRevisar,
};
const VACIO: Record<Exclude<Foco, 'todo'>, string> = {
  contestar: 'Todo contestado. 👌',
  tareas: 'No hay pasos vencidos ni para hoy. 👌',
  seguimiento: 'No hay nadie a quien escribirle otra vez.',
  agendados: 'No hay nada agendado.',
  revisar: 'No hay contactos nuevos por revisar.',
};

/** Lo que dice el tablero sobre arrastrar, según la regla. */
const AYUDA_REGLA: Record<ReglaCrm, string> = {
  auto: 'Las columnas las mueve Mia según lo que pasa en cada conversación.',
  hibrido: 'Mia lleva la conversación. Tú mueves a «Demo agendada» y a «Cliente»: arrastra la tarjeta o toca ⠿.',
  manual: 'Arrastra cada tarjeta a su columna, o toca ⠿. Lo que pongas se queda así.',
};

interface Arrastre {
  p: Prospecto;
  x: number;
  y: number;
  /** Desde dónde se agarró, dentro de la tarjeta: la copia flotante no salta. */
  dx: number;
  dy: number;
  ancho: number;
}

export default function TableroClientes({ companyId }: { companyId: string }) {
  const { datos, cargando, recargar } = useCargar(async () => (companyId ? getProspectos(companyId) : null), [companyId]);
  const avisar = useAvisar();
  const [busqueda, setBusqueda] = useState('');
  /** Lo movido aquí y aún no releído de la base. */
  const [movidos, setMovidos] = useState<Map<string, { etapa: Etapa; aMano: boolean }>>(new Map());
  // Al llegar datos nuevos, lo que dice la base manda.
  useEffect(() => setMovidos(new Map()), [datos]);

  const regla: ReglaCrm = datos?.regla ?? 'auto';
  const lista = useMemo(
    () =>
      (datos?.prospectos ?? []).map((p) => {
        const m = movidos.get(p.id);
        return m ? { ...p, ...m } : p;
      }),
    [datos, movidos],
  );

  const [foco, setFoco] = useState<Foco>('todo');
  /** Las columnas plegadas que se abrieron (sin respuesta, bot, no le interesa). */
  const [abiertas, setAbiertas] = useState<Set<Etapa>>(new Set());

  const porEtapa = useMemo(() => {
    const q = busqueda.trim().toLowerCase();
    const m = new Map<Etapa, Prospecto[]>(ETAPAS.map((e) => [e.id, []]));
    for (const p of lista) {
      if (q && !p.nombre.toLowerCase().includes(q) && !p.etiqueta.toLowerCase().includes(q) && !p.telefono.includes(q)
        && !(p.correo ?? '').includes(q) && !p.etiquetas.some((e) => e.toLowerCase().includes(q))
        && !(p.responsable ?? '').toLowerCase().includes(q) && !(p.paso?.texto ?? '').toLowerCase().includes(q)) continue;
      if (foco !== 'todo' && !EN_FOCO[foco](p)) continue;
      m.get(p.etapa)?.push(p);
    }
    // En cada columna, primero lo que pide algo; lo urgente arriba. Dentro, lo más reciente.
    for (const l of m.values()) l.sort((a, b) => rango(a) - rango(b));
    return m;
  }, [lista, busqueda, foco]);

  const cuenta = useMemo(
    () => ({
      contestar: lista.filter(EN_FOCO.contestar).length,
      tareas: lista.filter(EN_FOCO.tareas).length,
      vencidas: lista.filter((p) => p.paso && cuandoPaso(p.paso.vence).tono === 'vencido').length,
      seguimiento: lista.filter(EN_FOCO.seguimiento).length,
      agendados: lista.filter(EN_FOCO.agendados).length,
      revisar: lista.filter(EN_FOCO.revisar).length,
    }),
    [lista],
  );
  const total = lista.length;

  // Con un foco puesto solo salen las columnas que tienen algo; sin foco, las principales y las abiertas.
  const visibles = ETAPAS.filter((e) =>
    foco !== 'todo' ? (porEtapa.get(e.id)?.length ?? 0) > 0 : e.principal || abiertas.has(e.id),
  );
  const plegadas = foco === 'todo' ? ETAPAS.filter((e) => !e.principal) : [];

  /** Mueve y guarda. `null` = que lo decida Mia. */
  async function moverA(p: Prospecto, etapa: Etapa | null) {
    const destino = etapa ?? p.etapaAuto;
    if (etapa !== null && etapa === p.etapa && p.aMano) return;
    if (etapa !== null && etapa === p.etapa && !p.aMano && etapa === p.etapaAuto) return;
    setMovidos((m) => new Map(m).set(p.id, { etapa: destino, aMano: etapa !== null }));
    const error = await ponerEtapa(companyId, p.id, etapa);
    if (error) {
      setMovidos((m) => {
        const n = new Map(m);
        n.delete(p.id);
        return n;
      });
      avisar(error, 'error');
      return;
    }
    avisar(etapa ? `${p.nombre} → ${TITULO.get(etapa)}` : `${p.nombre}: vuelve a decidirlo Mia`, 'ok');
    recargar();
  }

  /* ── Arrastrar ───────────────────────────────────────────────────────── */
  const columnasRef = useRef<HTMLDivElement>(null);
  const [arrastre, setArrastre] = useState<Arrastre | null>(null);
  const [encima, setEncima] = useState<Etapa | null>(null);
  /** Tras un arrastre con ratón, el clic que llega al soltar no abre el chat. */
  const sinClic = useRef(false);

  function columnaEn(x: number, y: number): Etapa | null {
    const el = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-etapa]');
    return el && columnasRef.current?.contains(el) ? (el.dataset.etapa as Etapa) : null;
  }

  function cajaQueDesplaza(): HTMLElement | null {
    let el = columnasRef.current?.parentElement ?? null;
    while (el) {
      const o = getComputedStyle(el).overflowY;
      if ((o === 'auto' || o === 'scroll') && el.scrollHeight > el.clientHeight) return el;
      el = el.parentElement;
    }
    return null;
  }

  function empezar(e: React.PointerEvent, p: Prospecto) {
    if (regla === 'auto') return;
    const objetivo = e.target as HTMLElement;
    const desdeAsa = Boolean(objetivo.closest('.tcl__asa'));
    if (e.pointerType !== 'mouse' && !desdeAsa) return; // con el dedo, solo desde el asa
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (objetivo.closest('.tcl__menu')) return;

    const tarjeta = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const x0 = e.clientX;
    const y0 = e.clientY;
    let empezado = false;
    let ultimo = { x: x0, y: y0 };
    let rueda: number | null = null;
    const caja = cajaQueDesplaza();
    const cols = columnasRef.current;
    if (e.pointerType === 'mouse') e.preventDefault(); // sin seleccionar texto ni arrastrar el enlace

    // Cerca de un borde, la página (o las columnas, a lo ancho) siguen solas.
    const desplazar = () => {
      const alto = caja ? caja.getBoundingClientRect() : { top: 0, bottom: window.innerHeight };
      const dy = ultimo.y < alto.top + 70 ? -12 : ultimo.y > alto.bottom - 70 ? 12 : 0;
      if (dy) {
        if (caja) caja.scrollTop += dy;
        else window.scrollBy(0, dy);
      }
      if (cols && cols.scrollWidth > cols.clientWidth) {
        const r = cols.getBoundingClientRect();
        const dx = ultimo.x < r.left + 60 ? -14 : ultimo.x > r.right - 60 ? 14 : 0;
        if (dx) cols.scrollLeft += dx;
      }
      if (dy) setEncima(columnaEn(ultimo.x, ultimo.y));
      rueda = requestAnimationFrame(desplazar);
    };

    const mover = (ev: PointerEvent) => {
      ultimo = { x: ev.clientX, y: ev.clientY };
      if (!empezado) {
        if (Math.hypot(ev.clientX - x0, ev.clientY - y0) < 6) return; // un toque o un clic, no un arrastre
        empezado = true;
        rueda = requestAnimationFrame(desplazar);
      }
      setArrastre({ p, x: ev.clientX, y: ev.clientY, dx: x0 - tarjeta.left, dy: y0 - tarjeta.top, ancho: tarjeta.width });
      setEncima(columnaEn(ev.clientX, ev.clientY));
    };
    const soltar = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', mover);
      window.removeEventListener('pointerup', soltar);
      window.removeEventListener('pointercancel', soltar);
      if (rueda !== null) cancelAnimationFrame(rueda);
      if (!empezado) return; // fue un toque: el asa abre su menú con su propio clic
      sinClic.current = true;
      setTimeout(() => (sinClic.current = false), 0);
      const col = ev.type === 'pointerup' ? columnaEn(ev.clientX, ev.clientY) : null;
      setArrastre(null);
      setEncima(null);
      if (col && col !== p.etapa && sePuedePoner(regla, col)) void moverA(p, col);
    };
    window.addEventListener('pointermove', mover);
    window.addEventListener('pointerup', soltar);
    window.addEventListener('pointercancel', soltar);
  }

  return (
    <section className="tcl" aria-label="Tablero de clientes">
      {datos && (
        <div className="tcl__hacer" role="group" aria-label="Qué hacer ahora">
          <BotonFoco
            activo={foco === 'contestar'}
            tono="urge"
            icono={<MessageCircle size={18} />}
            numero={cuenta.contestar}
            titulo="Contéstales"
            detalle={cuenta.contestar ? 'Te escribieron y esperan tu respuesta' : 'Nadie espera respuesta'}
            alTocar={() => setFoco((f) => (f === 'contestar' ? 'todo' : 'contestar'))}
          />
          <BotonFoco
            activo={foco === 'tareas'}
            tono={cuenta.vencidas ? 'urge' : 'aviso'}
            icono={<ListTodo size={18} />}
            numero={cuenta.tareas}
            titulo="Tareas para hoy"
            detalle={cuenta.vencidas ? `${cuenta.vencidas} vencida${cuenta.vencidas === 1 ? '' : 's'} · próximos pasos de hoy` : 'Próximos pasos de hoy y vencidos'}
            alTocar={() => setFoco((f) => (f === 'tareas' ? 'todo' : 'tareas'))}
          />
          <BotonFoco
            activo={foco === 'seguimiento'}
            tono="aviso"
            icono={<RotateCw size={18} />}
            numero={cuenta.seguimiento}
            titulo="Escríbeles otra vez"
            detalle={`Hablaron, y hace más de ${HORAS_SEGUIMIENTO / 24} días no contestan`}
            alTocar={() => setFoco((f) => (f === 'seguimiento' ? 'todo' : 'seguimiento'))}
          />
          <BotonFoco
            activo={foco === 'agendados'}
            tono="ok"
            icono={<CalendarCheck size={18} />}
            numero={cuenta.agendados}
            titulo="Agendados"
            detalle="Tienen la llamada o la cita reservada"
            alTocar={() => setFoco((f) => (f === 'agendados' ? 'todo' : 'agendados'))}
          />
          {(cuenta.revisar > 0 || foco === 'revisar') && (
            <BotonFoco
              activo={foco === 'revisar'}
              tono="nuevo"
              icono={<Inbox size={18} />}
              numero={cuenta.revisar}
              titulo="Nuevos por revisar"
              detalle="Te escribieron por correo por primera vez: agrégalos, únelos o descártalos"
              alTocar={() => setFoco((f) => (f === 'revisar' ? 'todo' : 'revisar'))}
            />
          )}
        </div>
      )}

      <div className="tcl__barra">
        <div className="tcl__resumen">
          {foco === 'todo' ? (
            <span><b>{total}</b> contactos</span>
          ) : (
            <button type="button" className="tcl__quitar" onClick={() => setFoco('todo')}>Ver todo el tablero</button>
          )}
          {/* Las columnas sin nada que hacer, plegadas aquí arriba para que se vean sin desplazar. */}
          {plegadas.filter((e) => !abiertas.has(e.id)).map((e) => (
            <button
              key={e.id}
              type="button"
              className="tcl__abrir-col"
              title={`${e.ayuda}. Toca para verlos.`}
              onClick={() => setAbiertas((s) => new Set(s).add(e.id))}
            >
              {e.titulo} <b>{porEtapa.get(e.id)?.length ?? 0}</b>
              <ChevronDown size={13} />
            </button>
          ))}
        </div>
        <div className="search tcl__buscar">
          <Search size={16} />
          <input aria-label="Buscar por nombre, campaña o teléfono" placeholder="Buscar contacto…"
            value={busqueda} onChange={(e) => setBusqueda(e.target.value)} />
        </div>
      </div>
      {datos && regla !== 'auto' && <p className="tcl__regla">{AYUDA_REGLA[regla]}</p>}

      {cargando && !datos ? (
        <div className="vacio">Cargando…</div>
      ) : foco !== 'todo' && visibles.length === 0 ? (
        <div className="vacio">
          {VACIO[foco]}
        </div>
      ) : (
        <div ref={columnasRef} className={`tcl__columnas ${arrastre ? 'tcl__columnas--arrastrando' : ''}`}>
          {visibles.map((e) => {
            const enCol = porEtapa.get(e.id) ?? [];
            const admite = arrastre ? e.id !== arrastre.p.etapa && sePuedePoner(regla, e.id) : false;
            return (
              <div
                key={e.id}
                data-etapa={e.id}
                className={`tcl__col tcl__col--${e.id} ${arrastre ? (admite ? 'tcl__col--admite' : 'tcl__col--no') : ''} ${admite && encima === e.id ? 'tcl__col--encima' : ''}`}
              >
                <h3 className="tcl__cabeza">
                  <span>{e.titulo}</span>
                  {(() => {
                    const n = enCol.filter((p) => { const t = queToca(p); return t && t.tono !== 'espera'; }).length;
                    return n > 0 && e.id !== 'te_toca' ? <em className="tcl__por-hacer" title="Piden algo de ti">{n} por hacer</em> : null;
                  })()}
                  <b>{enCol.length}</b>
                  {!e.principal && foco === 'todo' && (
                    <button
                      type="button"
                      className="tcl__plegar"
                      aria-label={`Plegar «${e.titulo}»`}
                      onClick={() => setAbiertas((s) => { const n = new Set(s); n.delete(e.id); return n; })}
                    >
                      Plegar
                    </button>
                  )}
                </h3>
                <p className="tcl__ayuda">{e.ayuda}</p>
                <div className="tcl__lista">
                  {enCol.length === 0 ? (
                    <p className="tcl__vacia">{admite ? 'Suéltalo aquí.' : 'Nadie por ahora.'}</p>
                  ) : (
                    enCol.map((p) =>
                      regla === 'auto' || !esMovible(p) ? (
                        <Tarjeta key={p.id} p={p} />
                      ) : (
                        <TarjetaMovible
                          key={p.id}
                          p={p}
                          regla={regla}
                          enVuelo={arrastre?.p.id === p.id}
                          alEmpezar={(ev) => empezar(ev, p)}
                          alMover={(etapa) => void moverA(p, etapa)}
                          sinClic={sinClic}
                        />
                      ),
                    )
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {arrastre && (
        <div
          className="tcl__fantasma"
          style={{ width: arrastre.ancho, transform: `translate(${arrastre.x - arrastre.dx}px, ${arrastre.y - arrastre.dy}px)` }}
          aria-hidden
        >
          <b>{arrastre.p.nombre}</b>
          <span>{encima && sePuedePoner(regla, encima) && encima !== arrastre.p.etapa ? `→ ${TITULO.get(encima)}` : 'Suelta en una columna'}</span>
        </div>
      )}
    </section>
  );
}

function BotonFoco({
  activo,
  tono,
  icono,
  numero,
  titulo,
  detalle,
  alTocar,
}: {
  activo: boolean;
  tono: 'urge' | 'aviso' | 'ok' | 'nuevo';
  icono: React.ReactNode;
  numero: number;
  titulo: string;
  detalle: string;
  alTocar: () => void;
}) {
  return (
    <button
      type="button"
      className={`tcl__foco tcl__foco--${tono} ${activo ? 'tcl__foco--activo' : ''} ${numero === 0 ? 'tcl__foco--cero' : ''}`}
      aria-pressed={activo}
      onClick={alTocar}
    >
      <span className="tcl__foco-icono" aria-hidden>{icono}</span>
      <span className="tcl__foco-texto">
        <b>{numero} · {titulo}</b>
        <small>{activo ? 'Toca otra vez para ver todo' : detalle}</small>
      </span>
    </button>
  );
}

type Tono = 'urge' | 'aviso' | 'ok' | 'espera';
interface QueToca {
  texto: string;
  tono: Tono;
  /** Es el próximo paso puesto a mano (no se repite abajo). */
  esPaso?: boolean;
}

/** «2026-12-07 18:00» → «hoy 6:00 pm», «mañana 10:00 am», «lun 14 dic · 6:00 pm». */
function cuandoCita(s: string): { texto: string; hoy: boolean; pasada: boolean } {
  const [dia, hhmm = ''] = s.split(' ');
  const hoy = isoLocal(new Date());
  const man = new Date();
  man.setDate(man.getDate() + 1);
  const d = new Date(`${dia}T12:00:00`);
  const nombreDia = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'][d.getDay()];
  const h = hora12(hhmm);
  const ahora = `${hoy} ${new Date().toTimeString().slice(0, 5)}`;
  const texto = dia === hoy ? `hoy ${h}` : dia === isoLocal(man) ? `mañana ${h}` : `${nombreDia} ${diaMes(d)} · ${h}`;
  return { texto, hoy: dia === hoy, pasada: s < ahora };
}

/**
 * Qué toca con este contacto, en una línea que empieza por el verbo. null = nada que hacer.
 * El orden es la prioridad: contestar; un paso vencido; la cita; el paso de hoy; escribir otra vez;
 * y lo que viene (cita o paso).
 */
function queToca(p: Prospecto): QueToca | null {
  const deWhatsapp = p.canal === 'whatsapp' && p.etapa === 'te_toca' && p.ultimoDeQuien === 'cliente' && !p.ultimoMensaje.startsWith('✉');
  if (p.etapa === 'te_toca' || p.correoEspera) {
    const donde = deWhatsapp ? 'su WhatsApp' : p.correoEspera || p.canal === 'correo' ? 'su correo' : 'su mensaje';
    return { texto: `Responde ${donde} · ${cuando(p.ultimoAt)}`, tono: 'urge' };
  }
  const paso = p.paso ? { ...p.paso, c: cuandoPaso(p.paso.vence) } : null;
  if (paso?.c.tono === 'vencido') return { texto: `${paso.texto} · vencido ${paso.c.texto}`, tono: 'urge', esPaso: true };
  const cita = p.etapa === 'demo' && p.demoEn ? cuandoCita(p.demoEn) : null;
  if (cita?.pasada && !paso) return { texto: `La cita ya fue (${cita.texto}): haz el seguimiento`, tono: 'aviso' };
  if (cita?.hoy && !cita.pasada) return { texto: `Cita ${cita.texto} · prepárate`, tono: 'urge' };
  if (paso?.c.tono === 'hoy') return { texto: `${paso.texto} · hoy`, tono: 'aviso', esPaso: true };
  if (p.seguimiento && !paso) return { texto: `Escríbele otra vez · sin respuesta desde ${cuando(p.ultimoAt)}`, tono: 'aviso' };
  if (cita && !cita.pasada) return { texto: `Cita ${cita.texto}`, tono: 'ok' };
  if (paso) return { texto: `${paso.texto} · ${paso.c.texto}`, tono: 'ok', esPaso: true };
  if ((p.etapa === 'respondio' || p.etapa === 'interesado') && p.ultimoDeQuien === 'nosotros') {
    return { texto: 'Esperando que conteste', tono: 'espera' };
  }
  return null;
}

/** En Respondió o Interesado sin nada que hacer anotado: ahí se enfría la venta (Kommo, «sin tareas»). */
const sinPaso = (p: Prospecto) => !p.paso && PIDE_PASO.includes(p.etapa);
const dias = (d: Date | null) => (d ? Math.floor((Date.now() - d.getTime()) / 86400_000) : 0);

/** Para ordenar dentro de la columna: lo que pide algo arriba, y lo urgente primero. */
function rango(p: Prospecto): number {
  const t = queToca(p);
  // Dentro del mismo grupo queda lo más reciente primero: la lista ya viene así y el orden es estable.
  return !t ? 4 : t.tono === 'urge' ? 0 : t.tono === 'aviso' ? 1 : t.tono === 'ok' ? 2 : 3;
}

function Tarjeta({ p, sinClic }: { p: Prospecto; sinClic?: React.MutableRefObject<boolean> }) {
  const toca = queToca(p);
  const nombreEsTelefono = !!p.telefono && p.nombre === `+${p.telefono}`;
  const quieta = !toca || toca.tono === 'espera';
  return (
    <Link
      href={enlaceDe(p)}
      className={`tcl__tarjeta ${toca ? `tcl__tarjeta--${toca.tono}` : ''} ${quieta ? 'tcl__tarjeta--quieta' : ''}`}
      draggable={false}
      onClick={(e) => {
        if (sinClic?.current) e.preventDefault();
      }}
    >
      {toca && toca.tono !== 'espera' && <span className={`tcl__toca tcl__toca--${toca.tono}`}>→ {toca.texto}</span>}
      <span className="tcl__fila">
        <b className="tcl__nombre" title={p.nombre}>{nombreEsTelefono ? telefono(p.telefono) : p.nombre}</b>
        <span className="tcl__cuando">{cuando(p.ultimoAt)}</span>
      </span>
      {toca?.tono === 'espera' && <span className="tcl__toca tcl__toca--espera">{toca.texto}</span>}
      {p.ultimoMensaje && (
        <span className="tcl__ultimo">
          {p.ultimoDeQuien === 'nosotros' ? 'Tú: ' : ''}{p.ultimoMensaje}
        </span>
      )}
      {(p.porRevisar || p.nuevo || p.quieto || sinPaso(p)) && (
        <span className="tcl__avisos">
          {p.porRevisar ? <span className="tcl__aviso tcl__aviso--nuevo">Nuevo · por revisar</span>
            : p.nuevo && <span className="tcl__aviso tcl__aviso--nuevo">Nuevo</span>}
          {p.quieto === 'riesgo' && <span className="tcl__aviso tcl__aviso--riesgo" title={`${DIAS_EN_RIESGO} días o más sin un mensaje`}>En riesgo · {dias(p.ultimoAt)} días quieto</span>}
          {p.quieto === 'estancado' && <span className="tcl__aviso tcl__aviso--quieto" title={`${DIAS_ESTANCADO} días o más sin un mensaje`}>Estancado · {dias(p.ultimoAt)} días</span>}
          {sinPaso(p) && <span className="tcl__aviso tcl__aviso--sin-paso" title="Ponle qué toca y cuándo, desde su conversación">Sin próximo paso</span>}
        </span>
      )}
      <span className="tcl__pie">
        <span className="tcl__canales" aria-label={`Canales: ${[p.canal === 'whatsapp' && 'WhatsApp', p.correo && 'correo'].filter(Boolean).join(' y ')}`}>
          {p.canal === 'whatsapp' && <MessageCircle size={13} aria-hidden />}
          {p.correo && <Mail size={13} aria-hidden />}
        </span>
        {p.etiquetas.map((e) => <span key={e} className="tcl__sello tcl__sello--etiqueta" title={e}><Tag size={12} /> {e}</span>)}
        {p.etiqueta && !p.etiquetas.some((e) => e.toLowerCase() === p.etiqueta.toLowerCase()) && (
          <span className="tcl__sello tcl__sello--campana" title={`Campaña: ${p.etiqueta}`}>{p.etiqueta}</span>
        )}
        {p.paso && !toca?.esPaso && (() => {
          const c = cuandoPaso(p.paso.vence);
          return <span className={`tcl__sello tcl__sello--paso-${c.tono}`} title="Próximo paso">→ {p.paso.texto} · {c.texto}</span>;
        })()}
        {p.responsable && <span className="tcl__sello tcl__sello--resp" title="Lo atiende"><UserRound size={12} /> {p.responsable}</span>}
        {p.notas > 0 && <span className="tcl__sello tcl__sello--notas" title={`${p.notas} nota${p.notas === 1 ? '' : 's'} del equipo`}><NotebookPen size={12} /> {p.notas}</span>}
        {p.miaEnPausa && <span className="tcl__sello"><PauseCircle size={12} /> Mia en pausa</span>}
        {p.aMano && <span className="tcl__sello tcl__sello--mano"><Hand size={12} /> A mano</span>}
        {p.telefono && !nombreEsTelefono ? <span className="tcl__tel">{telefono(p.telefono)}</span>
          : p.canal === 'correo' && p.correo !== p.nombre ? <span className="tcl__tel" title={p.correo ?? ''}>{p.correo}</span> : null}
      </span>
    </Link>
  );
}

/** La tarjeta con su asa: se arrastra, y un toque en el asa abre «Mover a…». */
function TarjetaMovible({
  p,
  regla,
  enVuelo,
  alEmpezar,
  alMover,
  sinClic,
}: {
  p: Prospecto;
  regla: ReglaCrm;
  enVuelo: boolean;
  alEmpezar: (e: React.PointerEvent) => void;
  alMover: (etapa: Etapa | null) => void;
  sinClic: React.MutableRefObject<boolean>;
}) {
  const [menu, setMenu] = useState(false);
  const caja = useRef<HTMLDivElement>(null);
  const destinos = ETAPAS.filter((e) => e.id !== p.etapa && sePuedePoner(regla, e.id));

  // Se cierra al tocar fuera o con Escape.
  useEffect(() => {
    if (!menu) return;
    const fuera = (e: PointerEvent) => {
      if (!caja.current?.contains(e.target as Node)) setMenu(false);
    };
    const tecla = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenu(false);
    };
    document.addEventListener('pointerdown', fuera);
    document.addEventListener('keydown', tecla);
    return () => {
      document.removeEventListener('pointerdown', fuera);
      document.removeEventListener('keydown', tecla);
    };
  }, [menu]);

  return (
    <div ref={caja} className={`tcl__caja ${enVuelo ? 'tcl__caja--en-vuelo' : ''}`} onPointerDown={alEmpezar}>
      <button
        type="button"
        className="tcl__asa"
        aria-label={`Mover a ${p.nombre} de columna`}
        aria-expanded={menu}
        onClick={() => {
          if (!sinClic.current) setMenu((v) => !v);
        }}
      >
        <GripVertical size={16} />
      </button>
      <Tarjeta p={p} sinClic={sinClic} />
      {menu && (
        <div className="tcl__menu" role="menu" aria-label="Mover a">
          <p className="tcl__menu-titulo">Mover a…</p>
          {destinos.map((e) => (
            <button
              key={e.id}
              type="button"
              role="menuitem"
              onClick={() => {
                setMenu(false);
                alMover(e.id);
              }}
            >
              {e.titulo}
            </button>
          ))}
          {p.aMano && (
            <button
              type="button"
              role="menuitem"
              className="tcl__menu-mia"
              onClick={() => {
                setMenu(false);
                alMover(null);
              }}
            >
              Que lo decida Mia ({ETAPAS.find((e) => e.id === p.etapaAuto)?.titulo})
            </button>
          )}
          {destinos.length === 0 && !p.aMano && <p className="tcl__menu-titulo">No hay otra columna a la que moverlo.</p>}
        </div>
      )}
    </div>
  );
}
