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
 * LO DE HIGHLEVEL Y KOMMO (datos 0044). Arriba, cuatro botones: Por contestar · Para hoy (pasos
 * vencidos o de hoy, como el «Vencidas / Hoy» de Kommo, y a quién escribirle otra vez) · Agendados ·
 * Nuevos por revisar (solo si hay). En la tarjeta, UNA línea de lo que toca (el paso con su fecha,
 * rojo si venció; «Escríbele otra vez · 15 días», roja pasados 30, como el «en riesgo» de
 * HighLevel), «Nuevo» junto al nombre, y abajo quién lo atiende y cuántas notas.
 * 7-dic: «no abrumar»: nada de chips de aviso sueltos; lo que pide algo se dice como acción.
 *
 * ESTILO FLOW (19-dic-2026, referencia Elera «Patient Flow», docs/asistente-operador.md §1):
 *  · Arriba, UNA franja blanca con las cifras (icono en cuadrado oscuro, cifra grande, chip de estado).
 *    Cada cifra filtra, y al lado va «¿Qué hago hoy?», que se lo pregunta al asistente.
 *  · Filtrar ATENÚA, no esconde: lo que no entra se queda en su sitio, gris y apagado; lo que entra
 *    sube arriba de su columna, blanco y con sombra. Así se ve qué falta sin perder el resto.
 *  · Tarjeta: avatar con la inicial, nombre, lo último que se dijo, una caja con qué pasa y qué
 *    hacer, el chip de cuánto espera (ámbar pasada 1 h, rojo pasado un día) y el botón de la acción.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import Confirmar from '@/components/panel/Confirmar';
import { CalendarCheck, ChevronDown, Clock, GripVertical, Hand, Inbox, Info, ListTodo, Mail, MessageCircle, NotebookPen, PauseCircle, Search, Sparkles, Tag, UserRound, X, Ban, MoreVertical } from 'lucide-react';
import { preguntarAlAsistente } from '@/components/panel/operador/abrir';
import { useCargar } from '@/components/panel/useCargar';
import { useAvisar } from '@/components/panel/Avisos';
import { cuando, diaMes, hora12, isoLocal, telefono } from '@/lib/panel/format';
import { claveCorreo, cuandoPaso, marcarContacto, ponerTipoCorreo } from '@/lib/panel/bandeja';
import {
  ETAPAS,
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
/**
 * Cuatro, no más (7-dic: «no abrumar»): contestar, lo de hoy (pasos vencidos o de hoy, y a quién
 * escribirle otra vez: las dos cosas son «tienes que escribirle tú»), lo agendado y, solo si hay,
 * los nuevos por revisar.
 */
type Foco = 'todo' | 'contestar' | 'tareas' | 'agendados' | 'revisar';
/** El paso vence hoy o ya venció. */
const pasoParaHoy = (p: Prospecto) => !!p.paso && cuandoPaso(p.paso.vence).tono !== 'futuro';
const EN_FOCO: Record<Exclude<Foco, 'todo'>, (p: Prospecto) => boolean> = {
  contestar: (p) => p.etapa === 'te_toca' || p.correoEspera,
  tareas: (p) => pasoParaHoy(p) || (p.seguimiento && !p.paso),
  agendados: (p) => p.etapa === 'demo',
  revisar: (p) => p.porRevisar,
};
const VACIO: Record<Exclude<Foco, 'todo'>, string> = {
  contestar: 'Todo contestado. 👌',
  tareas: 'Nada pendiente para hoy. 👌',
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
  /** Descartar pide confirmación (Alvaro 21-dic: «un pop up para advertir… super simple»). */
  const [porDescartar, setPorDescartar] = useState<Prospecto | null>(null);
  /** Lo mismo para quien solo escribió por correo: «no es un cliente» manda sus correos a Avisos. */
  const [correoPorDescartar, setCorreoPorDescartar] = useState<Prospecto | null>(null);

  /** Contacto solo de correo: «Hecho» lo saca hasta que vuelva a escribir (datos 0043). */
  async function correoHecho(p: Prospecto) {
    if (!p.correo) return;
    const error = await marcarContacto(companyId, claveCorreo(p.correo), { hecho: true });
    if (error) return avisar(error, 'error');
    avisar(`${p.nombre}: hecho. Vuelve si te escribe otra vez.`, 'ok');
    recargar();
  }
  async function correoDescartar(p: Prospecto) {
    if (!p.correo) return;
    const error = await ponerTipoCorreo(companyId, p.correo, 'aviso');
    if (error) return avisar(error, 'error');
    avisar(`${p.nombre}: descartado. Sus correos irán a Avisos.`, 'ok');
    recargar();
  }
  /** La plegada que se acaba de abrir: sale al final, a la derecha, y hay que llevar la vista hasta ella. */
  const [recienAbierta, setRecienAbierta] = useState<Etapa | null>(null);

  const porEtapa = useMemo(() => {
    const q = busqueda.trim().toLowerCase();
    const m = new Map<Etapa, Prospecto[]>(ETAPAS.map((e) => [e.id, []]));
    for (const p of lista) {
      if (q && !p.nombre.toLowerCase().includes(q) && !p.etiqueta.toLowerCase().includes(q) && !p.telefono.includes(q)
        && !(p.correo ?? '').includes(q) && !p.etiquetas.some((e) => e.toLowerCase().includes(q))
        && !(p.responsable ?? '').toLowerCase().includes(q) && !(p.paso?.texto ?? '').toLowerCase().includes(q)) continue;
      m.get(p.etapa)?.push(p);
    }
    // Con un foco, lo que entra sube arriba (lo demás se queda, apagado). Luego, lo urgente primero.
    const fuera = (p: Prospecto) => (foco !== 'todo' && !EN_FOCO[foco](p) ? 1 : 0);
    for (const l of m.values()) l.sort((a, b) => fuera(a) - fuera(b) || rango(a) - rango(b));
    return m;
  }, [lista, busqueda, foco]);

  const cuenta = useMemo(
    () => ({
      contestar: lista.filter(EN_FOCO.contestar).length,
      tareas: lista.filter(EN_FOCO.tareas).length,
      vencidas: lista.filter((p) => p.paso && cuandoPaso(p.paso.vence).tono === 'vencido').length,
      agendados: lista.filter(EN_FOCO.agendados).length,
      revisar: lista.filter(EN_FOCO.revisar).length,
      citasHoy: lista.filter((p) => p.etapa === 'demo' && p.demoEn && cuandoCita(p.demoEn).hoy).length,
    }),
    [lista],
  );
  const total = lista.length;

  /** Con un foco: ¿esta tarjeta entra? Las que no, se ven apagadas en su sitio. */
  const entra = (p: Prospecto) => foco === 'todo' || EN_FOCO[foco](p);
  const enFoco = foco === 'todo' ? 0 : lista.filter(EN_FOCO[foco]).length;
  // Las principales y las abiertas siempre; con un foco, también la plegada que tenga algo que entra.
  const visibles = ETAPAS.filter(
    (e) => e.principal || abiertas.has(e.id) || (foco !== 'todo' && (porEtapa.get(e.id) ?? []).some(entra)),
  );
  const plegadas = ETAPAS.filter((e) => !e.principal && !visibles.includes(e));

  useEffect(() => {
    if (!recienAbierta) return;
    const col = columnasRef.current?.querySelector<HTMLElement>(`[data-etapa="${recienAbierta}"]`);
    col?.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'end' });
    setRecienAbierta(null);
  }, [recienAbierta]);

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
    avisar(
      etapa === 'no_interesa'
        ? `${p.nombre}: descartado. Vuelve solo si te escribe, agenda o compra.`
        : etapa ? `${p.nombre} → ${TITULO.get(etapa)}` : `${p.nombre}: vuelve a decidirlo Mia`,
      'ok',
    );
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
        <div className="tcl__arriba">
          <div className="tcl__kpis" role="group" aria-label="Qué hacer ahora">
            <BotonFoco
              activo={foco === 'contestar'}
              icono={<MessageCircle size={16} />}
              numero={cuenta.contestar}
              titulo="Por contestar"
              chip={cuenta.contestar ? { texto: 'Esperan', tono: 'mal' } : { texto: 'Al día', tono: 'ok' }}
              alTocar={() => setFoco((f) => (f === 'contestar' ? 'todo' : 'contestar'))}
            />
            <BotonFoco
              activo={foco === 'tareas'}
              icono={<ListTodo size={16} />}
              numero={cuenta.tareas}
              titulo="Para hoy"
              chip={
                cuenta.vencidas
                  ? { texto: `${cuenta.vencidas} vencida${cuenta.vencidas === 1 ? '' : 's'}`, tono: 'mal' }
                  : cuenta.tareas
                    ? { texto: 'Hoy', tono: 'aviso' }
                    : { texto: 'Al día', tono: 'ok' }
              }
              alTocar={() => setFoco((f) => (f === 'tareas' ? 'todo' : 'tareas'))}
            />
            <BotonFoco
              activo={foco === 'agendados'}
              icono={<CalendarCheck size={16} />}
              numero={cuenta.agendados}
              titulo="Agendados"
              chip={cuenta.citasHoy ? { texto: `${cuenta.citasHoy} hoy`, tono: 'aviso' } : { texto: 'Nada hoy', tono: 'neutro' }}
              alTocar={() => setFoco((f) => (f === 'agendados' ? 'todo' : 'agendados'))}
            />
            {(cuenta.revisar > 0 || foco === 'revisar') && (
              <BotonFoco
                activo={foco === 'revisar'}
                icono={<Inbox size={16} />}
                numero={cuenta.revisar}
                titulo="Nuevos por revisar"
                chip={{ texto: 'Correo', tono: 'nuevo' }}
                alTocar={() => setFoco((f) => (f === 'revisar' ? 'todo' : 'revisar'))}
              />
            )}
          </div>
          <button type="button" className="tcl__asistente" onClick={() => preguntarAlAsistente('¿Qué hago hoy? ¿A quién le escribo primero?')}>
            <Sparkles size={16} />
            <span>
              <b>¿Qué hago hoy?</b>
              <small>Te lo ordena el asistente</small>
            </span>
          </button>
        </div>
      )}

      <div className="tcl__barra">
        <div className="tcl__resumen">
          {foco === 'todo' ? (
            <span><b>{total}</b> contactos</span>
          ) : (
            <>
              <span>{enFoco ? <><b>{enFoco}</b> resaltados; el resto, apagado</> : VACIO[foco]}</span>
              <button type="button" className="tcl__quitar" onClick={() => setFoco('todo')}>Quitar filtro</button>
            </>
          )}
          {/* Las columnas sin nada que hacer, plegadas aquí arriba para que se vean sin desplazar. */}
          {plegadas.filter((e) => !abiertas.has(e.id)).map((e) => (
            <button
              key={e.id}
              type="button"
              className="tcl__abrir-col"
              title={`${e.ayuda}. Toca para verlos.`}
              onClick={() => {
                setAbiertas((s) => new Set(s).add(e.id));
                setRecienAbierta(e.id);
              }}
            >
              {e.titulo} <b>{porEtapa.get(e.id)?.length ?? 0}</b>
              <ChevronDown size={13} />
            </button>
          ))}
        </div>
        <div className="search tcl__buscar">
          <Search size={16} />
          <input aria-label="Buscar por nombre, etiqueta, campaña o teléfono" placeholder="Buscar nombre o etiqueta…"
            value={busqueda} onChange={(e) => setBusqueda(e.target.value)} />
          {busqueda && (
            <button type="button" className="tcl__limpiar" aria-label="Quitar la búsqueda" onClick={() => setBusqueda('')}>
              <X size={14} />
            </button>
          )}
        </div>
      </div>
      {datos && regla !== 'auto' && <p className="tcl__regla">{AYUDA_REGLA[regla]}</p>}

      {cargando && !datos ? (
        <div className="vacio">Cargando…</div>
      ) : (
        <div ref={columnasRef} className={`tcl__columnas ${arrastre ? 'tcl__columnas--arrastrando' : ''}`}>
          {visibles.map((e) => {
            const enCol = porEtapa.get(e.id) ?? [];
            const admite = arrastre ? e.id !== arrastre.p.etapa && sePuedePoner(regla, e.id) : false;
            return (
              <div
                key={e.id}
                data-etapa={e.id}
                className={`tcl__col tcl__col--${e.id} ${foco !== 'todo' && !enCol.some(entra) ? 'tcl__col--apagada' : ''} ${arrastre ? (admite ? 'tcl__col--admite' : 'tcl__col--no') : ''} ${admite && encima === e.id ? 'tcl__col--encima' : ''}`}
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
                      !esMovible(p) ? (
                        <TarjetaCorreo
                          key={p.id}
                          p={p}
                          apagada={!entra(p)}
                          alEtiqueta={setBusqueda}
                          alHecho={() => void correoHecho(p)}
                          alDescartar={() => setCorreoPorDescartar(p)}
                        />
                      ) : (
                        <TarjetaMovible
                          key={p.id}
                          p={p}
                          regla={regla}
                          enVuelo={arrastre?.p.id === p.id}
                          apagada={!entra(p)}
                          alEmpezar={(ev) => empezar(ev, p)}
                          alMover={(etapa) => (etapa === 'no_interesa' ? setPorDescartar(p) : void moverA(p, etapa))}
                          sinClic={sinClic}
                          alEtiqueta={setBusqueda}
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

      {porDescartar && (
        <Confirmar
          titulo={`¿Descartar a ${porDescartar.nombre}?`}
          detalle="Pasa a «No le interesa» y sale de tus pendientes. Vuelve solo si te escribe."
          textoConfirmar="Descartar"
          textoCerrar="Cancelar"
          peligro
          alConfirmar={() => {
            const p = porDescartar;
            setPorDescartar(null);
            void moverA(p, 'no_interesa');
          }}
          alCerrar={() => setPorDescartar(null)}
        />
      )}

      {correoPorDescartar && (
        <Confirmar
          titulo={`¿Descartar a ${correoPorDescartar.nombre}?`}
          detalle="No es un cliente: sale del CRM y sus correos van a Avisos."
          textoConfirmar="Descartar"
          textoCerrar="Cancelar"
          peligro
          alConfirmar={() => {
            const p = correoPorDescartar;
            setCorreoPorDescartar(null);
            void correoDescartar(p);
          }}
          alCerrar={() => setCorreoPorDescartar(null)}
        />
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

/** Una cifra de la franja: icono oscuro, rótulo, cifra y chip de estado. Tocar filtra (atenúa el resto). */
function BotonFoco({
  activo,
  icono,
  numero,
  titulo,
  chip,
  alTocar,
}: {
  activo: boolean;
  icono: React.ReactNode;
  numero: number;
  titulo: string;
  chip: { texto: string; tono: 'mal' | 'aviso' | 'ok' | 'neutro' | 'nuevo' };
  alTocar: () => void;
}) {
  return (
    <button
      type="button"
      className={`tcl__kpi ${activo ? 'tcl__kpi--activo' : ''}`}
      aria-pressed={activo}
      title={activo ? 'Toca otra vez para quitar el filtro' : `Resaltar: ${titulo.toLowerCase()}`}
      onClick={alTocar}
    >
      <span className="tcl__kpi-icono" aria-hidden>{icono}</span>
      <span className="tcl__kpi-texto">
        <small>{titulo}</small>
        <b>{numero}</b>
      </span>
      <span className={`tcl__chip tcl__chip--${chip.tono}`}>{chip.texto}</span>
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
  if (p.seguimiento && !paso) {
    const d = dias(p.ultimoAt);
    // Lo de HighLevel (estancado 14 d, en riesgo 30 d), dicho como lo que hay que hacer.
    return { texto: `Escríbele otra vez · ${d >= 2 ? `${d} días` : 'hace 2 días'} sin respuesta`, tono: p.quieto === 'riesgo' ? 'urge' : 'aviso' };
  }
  if (cita && !cita.pasada) return { texto: `Cita ${cita.texto}`, tono: 'ok' };
  if (paso) return { texto: `${paso.texto} · ${paso.c.texto}`, tono: 'ok', esPaso: true };
  if ((p.etapa === 'respondio' || p.etapa === 'interesado') && p.ultimoDeQuien === 'nosotros') {
    return { texto: 'Esperando que conteste', tono: 'espera' };
  }
  return null;
}

const dias = (d: Date | null) => (d ? Math.floor((Date.now() - d.getTime()) / 86400_000) : 0);

/** Para ordenar dentro de la columna: lo que pide algo arriba, y lo urgente primero. */
function rango(p: Prospecto): number {
  const t = queToca(p);
  // Dentro del mismo grupo queda lo más reciente primero: la lista ya viene así y el orden es estable.
  return !t ? 4 : t.tono === 'urge' ? 0 : t.tono === 'aviso' ? 1 : t.tono === 'ok' ? 2 : 3;
}

const PASTELES = ['#F6C9B4', '#C9DAF8', '#CDEBD3', '#E3D2F6', '#F8E2A8', '#F5C6D4', '#C4E6EC'];
function Avatar({ nombre }: { nombre: string }) {
  const limpio = nombre.replace(/^[^\p{L}\p{N}]+/u, '');
  const n = [...nombre].reduce((a, c) => a + c.charCodeAt(0), 0);
  return (
    <span className="tcl__av" style={{ background: PASTELES[n % PASTELES.length] }} aria-hidden>
      {(limpio.charAt(0) || '·').toUpperCase()}
    </span>
  );
}

/** El chip de cuánto lleva esperando: ámbar pasada 1 h, rojo pasado un día. Solo apura si espera por ti. */
function chipEspera(p: Prospecto, toca: QueToca | null): 'mal' | 'aviso' | 'neutro' {
  if (!p.ultimoAt || toca?.tono !== 'urge' || !(p.etapa === 'te_toca' || p.correoEspera)) return 'neutro';
  const h = (Date.now() - p.ultimoAt.getTime()) / 3600_000;
  return h >= 24 ? 'mal' : h >= 1 ? 'aviso' : 'neutro';
}

/** El botón de la tarjeta: lo que se hace al abrirla, dicho con verbo. */
function accionDe(p: Prospecto, toca: QueToca | null): string | null {
  if (!toca || toca.tono === 'espera' || toca.tono === 'ok') return null;
  if (p.etapa === 'te_toca' || p.correoEspera) return 'Contestar';
  if (toca.texto.startsWith('Cita')) return 'Ver la conversación';
  if (toca.texto.startsWith('Escríbele') || toca.texto.startsWith('La cita ya fue')) return 'Escribirle';
  return 'Abrir';
}

function Tarjeta({
  p,
  sinClic,
  apagada,
  alEtiqueta,
}: {
  p: Prospecto;
  sinClic?: React.MutableRefObject<boolean>;
  apagada?: boolean;
  /** Tocar una etiqueta: el tablero se queda con los que la llevan. */
  alEtiqueta?: (e: string) => void;
}) {
  const toca = queToca(p);
  const nombreEsTelefono = !!p.telefono && p.nombre === `+${p.telefono}`;
  const quieta = !toca || toca.tono === 'espera';
  const nombre = nombreEsTelefono ? telefono(p.telefono) : p.nombre;
  const accion = accionDe(p, toca);
  return (
    <Link
      href={enlaceDe(p)}
      className={`tcl__tarjeta ${toca ? `tcl__tarjeta--${toca.tono}` : ''} ${quieta ? 'tcl__tarjeta--quieta' : ''} ${apagada ? 'tcl__tarjeta--apagada' : ''}`}
      draggable={false}
      onClick={(e) => {
        if (sinClic?.current) e.preventDefault();
      }}
    >
      <span className="tcl__fila">
        <Avatar nombre={nombre} />
        <span className="tcl__quien">
          <span className="tcl__fila">
            <b className="tcl__nombre" title={p.nombre}>{nombre}</b>
            {(p.porRevisar || p.nuevo) && <span className="tcl__nuevo" title={p.porRevisar ? 'Primera vez que te escribe: ábrelo y dinos si es un cliente' : 'Llegó hace pocos días'}>Nuevo</span>}
          </span>
          {p.ultimoMensaje ? (
            <span className="tcl__ultimo">
              {p.ultimoDeQuien === 'nosotros' ? 'Tú: ' : ''}{p.ultimoMensaje}
            </span>
          ) : toca?.tono === 'espera' ? (
            <span className="tcl__ultimo">{toca.texto}</span>
          ) : null}
        </span>
      </span>
      {toca && toca.tono !== 'espera' && (
        <span className={`tcl__aviso tcl__aviso--${toca.tono}`}>
          <Info size={13} aria-hidden />
          <span>{toca.texto}</span>
        </span>
      )}
      <span className="tcl__pie">
        <span className="tcl__canales" aria-label={`Canales: ${[p.canal === 'whatsapp' && 'WhatsApp', p.correo && 'correo'].filter(Boolean).join(' y ')}`}>
          {p.canal === 'whatsapp' && <MessageCircle size={13} aria-hidden />}
          {p.correo && <Mail size={13} aria-hidden />}
        </span>
        {p.etiquetas.slice(0, 2).map((e) => (
          <span
            key={e}
            className="tcl__sello tcl__sello--etiqueta tcl__sello--tocable"
            title={`Ver los contactos con «${e}»`}
            role="button"
            tabIndex={0}
            onClick={(ev) => {
              // Dentro del enlace de la tarjeta: filtra, no abre el chat.
              ev.preventDefault();
              ev.stopPropagation();
              alEtiqueta?.(e);
            }}
            onKeyDown={(ev) => {
              if (ev.key !== 'Enter' && ev.key !== ' ') return;
              ev.preventDefault();
              ev.stopPropagation();
              alEtiqueta?.(e);
            }}
          >
            <Tag size={12} /> {e}
          </span>
        ))}
        {p.etiquetas.length > 2 && <span className="tcl__sello tcl__sello--etiqueta" title={p.etiquetas.slice(2).join(', ')}>+{p.etiquetas.length - 2}</span>}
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
        {p.aMano && (p.etapa === 'no_interesa'
          ? <span className="tcl__sello tcl__sello--mano"><Ban size={12} /> Descartado</span>
          : <span className="tcl__sello tcl__sello--mano"><Hand size={12} /> A mano</span>)}
        {p.ultimoAt && (
          <span className={`tcl__chip tcl__chip--${chipEspera(p, toca)} tcl__espera`} title={p.telefono && !nombreEsTelefono ? telefono(p.telefono) : (p.correo ?? '')}>
            <Clock size={11} aria-hidden /> {cuando(p.ultimoAt)}
          </span>
        )}
      </span>
      {accion && !apagada && <span className={`tcl__accion tcl__accion--${toca?.tono}`}>{accion}</span>}
    </Link>
  );
}

/** Quien solo escribió por correo: no se arrastra (no hay ficha), pero tiene su menú ⋮. */
function TarjetaCorreo({
  p,
  apagada,
  alEtiqueta,
  alHecho,
  alDescartar,
}: {
  p: Prospecto;
  apagada?: boolean;
  alEtiqueta?: (e: string) => void;
  alHecho: () => void;
  alDescartar: () => void;
}) {
  const [menu, setMenu] = useState(false);
  const caja = useRef<HTMLDivElement>(null);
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
    <div ref={caja} className={`tcl__caja tcl__caja--fija ${apagada ? 'tcl__caja--apagada' : ''}`}>
      <button type="button" className="tcl__asa" aria-label={`Opciones de ${p.nombre}`} aria-expanded={menu} onClick={() => setMenu((v) => !v)}>
        <MoreVertical size={16} />
      </button>
      <Tarjeta p={p} apagada={apagada} alEtiqueta={alEtiqueta} />
      {menu && (
        <div className="tcl__menu" role="menu" aria-label="Opciones">
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setMenu(false);
              alHecho();
            }}
          >
            Hecho · ya lo atendí
          </button>
          <button
            type="button"
            role="menuitem"
            className="tcl__menu-descartar"
            onClick={() => {
              setMenu(false);
              alDescartar();
            }}
          >
            <Ban size={14} /> Descartar · no es un cliente
          </button>
        </div>
      )}
    </div>
  );
}

/** La tarjeta con su asa: se arrastra, y un toque en el asa abre «Mover a…». */
function TarjetaMovible({
  p,
  regla,
  enVuelo,
  apagada,
  alEmpezar,
  alMover,
  sinClic,
  alEtiqueta,
}: {
  p: Prospecto;
  regla: ReglaCrm;
  alEtiqueta?: (e: string) => void;
  enVuelo: boolean;
  apagada?: boolean;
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
    <div ref={caja} className={`tcl__caja ${regla === 'auto' ? 'tcl__caja--fija' : ''} ${enVuelo ? 'tcl__caja--en-vuelo' : ''} ${apagada ? 'tcl__caja--apagada' : ''}`} onPointerDown={alEmpezar}>
      <button
        type="button"
        className="tcl__asa"
        aria-label={`Mover o descartar a ${p.nombre}`}
        aria-expanded={menu}
        onClick={() => {
          if (!sinClic.current) setMenu((v) => !v);
        }}
      >
        {/* Con «Cierra la venta» no se arrastra: el asa solo abre el menú (Descartar). */}
        {regla === 'auto' ? <MoreVertical size={16} /> : <GripVertical size={16} />}
      </button>
      <Tarjeta p={p} sinClic={sinClic} apagada={apagada} alEtiqueta={alEtiqueta} />
      {menu && (
        <div className="tcl__menu" role="menu" aria-label="Mover a">
          {destinos.length > 0 && <p className="tcl__menu-titulo">Mover a…</p>}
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
              {p.etapa === 'no_interesa' ? 'Devolver' : 'Que lo decida Mia'} ({ETAPAS.find((e) => e.id === p.etapaAuto)?.titulo})
            </button>
          )}
          {/* Descartar se puede siempre, con cualquier modo de Mia (datos 0052). */}
          {p.etapa !== 'no_interesa' && (
            <button
              type="button"
              role="menuitem"
              className="tcl__menu-descartar"
              onClick={() => {
                setMenu(false);
                alMover('no_interesa');
              }}
            >
              <Ban size={14} /> Descartar · no le interesa
            </button>
          )}
        </div>
      )}
    </div>
  );
}
