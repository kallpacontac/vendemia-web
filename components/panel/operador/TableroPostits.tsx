'use client';

/**
 * ══════════════════════════════════════════════════════════════════════════
 * EL TABLERO DE POST-ITS · «Mi día» en columnas (avisos 0008, 21-dic-2026)
 * ══════════════════════════════════════════════════════════════════════════
 *
 * «Una forma creativa de crearlos, subirlos, moverlos, ordenarlos» (19-dic):
 *
 *   · Columnas por día que vienen hechas (Hoy, Mañana, Más adelante, Cuando
 *     puedas, Hecho). Se renombran y se mueven de lugar; las propias («Ideas»,
 *     «Compras»…) se crean y se borran.
 *   · Un post-it se arrastra arriba, abajo y de lado. Soltarlo en una columna
 *     de día le cambia la fecha (y el aviso se reprograma solo, trigger 0007);
 *     en «Hecho», lo marca hecho; en una propia, se queda con su fecha.
 *   · Con el ratón se arrastra desde cualquier parte. Con el dedo, manteniendo
 *     apretado un momento (si se mueve antes, es que quería desplazar) o desde
 *     el asa ⋮⋮, que arrastra de una. Y en la ficha, «Mover a» por si acaso.
 *   · «+ Añadir» arriba de cada columna: un título y Enter. Sin aviso: el que
 *     quiera hora y recordatorio la abre y la pone.
 *   · Fotos y documentos en la ficha; la primera foto se ve en el post-it.
 *
 * Sin la 0008 sigue sirviendo por fecha: mover entre días y a «Hecho» funciona;
 * el orden a mano, las columnas propias y los adjuntos esperan (FALTA_TABLERO).
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ArrowLeft, ArrowRight, Bell, CalendarDays, Check, CheckCircle2, Circle, FileText, GripVertical, MapPin, Paperclip, Pencil, Phone, Plus, Repeat, Trash2, Users, Video, X } from 'lucide-react';
import { problemaDeArchivo, subirAdjunto } from '@/lib/panel/adjuntos';
import { fechaCorta, hora12 } from '@/lib/panel/operador/herramientas';
import { rangoHoras } from '@/lib/panel/dia/evento';
import {
  COLORES,
  FALTA_TABLERO,
  NOMBRE_TIPO,
  SIGNIFICADO,
  cambiarTarea,
  guardarColumnas,
  guardarTarea,
  leerColumnas,
  ordenarTareas,
  tableroListo,
  type AdjuntoTarea,
  type CambioTarea,
  type Color,
  type Columna,
  type Tarea,
} from '@/lib/panel/operador/tareas';
import './tablero-postits.css';

const otroDia = (iso: string, n: number) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);

/** Una inclinación pequeña y fija por post-it: parecen pegados a mano, y no bailan al recargar. */
function giro(id: string): number {
  let h = 0;
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) | 0;
  return ((Math.abs(h) % 7) - 3) * 0.4;
}

/** La miniatura de Cloudinary, para no bajar la foto entera en cada post-it. */
const miniatura = (url: string) => (url.includes('/image/upload/') ? url.replace('/image/upload/', '/image/upload/c_fill,w_480,h_280,q_auto,f_auto/') : url);

/** Las columnas propias que se proponen al crear una (regla del 3-dic: lo común + «Otro…»). */
const SUGERIDAS = ['Ideas', 'Compras', 'Casa', 'Trabajo', 'Esperando respuesta', 'Regalos'];

function columnaDe(t: Tarea, cols: Columna[], hoy: string, manana: string): string {
  if (t.hecha) return 'hecho';
  if (t.columna && cols.some((c) => c.tipo === 'propia' && c.id === t.columna)) return t.columna;
  if (!t.fecha) return 'sin_fecha';
  if (t.fecha <= hoy) return 'hoy';
  if (t.fecha === manana) return 'manana';
  return 'adelante';
}

/** El orden a mano primero; lo que nunca se movió, por fecha y hora. */
const porLugar = (a: Tarea, b: Tarea) =>
  (a.orden ?? Infinity) - (b.orden ?? Infinity) || (a.fecha ?? '9').localeCompare(b.fecha ?? '9') || (a.hora ?? '').localeCompare(b.hora ?? '');

function chipDe(t: Tarea, col: Columna, hoy: string): { texto: string; tono: 'mal' | 'aviso' | 'neutro' } | null {
  if (t.hecha || !t.fecha) return null;
  if (t.fecha < hoy) return { texto: `Atrasado · ${fechaCorta(t.fecha)}`, tono: 'mal' };
  // La hora solo cuenta si hay aviso: un post-it rápido no tiene hora de verdad (queda a las 9:00).
  // Una reunión o un evento con duración: el rango («4:00–5:30 pm»).
  const hora = t.avisoMin !== null && t.hora ? (t.tipo !== 'tarea' && t.duracionMin ? rangoHoras(t.hora, t.duracionMin) : hora12(t.hora)) : '';
  if (col.tipo === 'hoy' || col.tipo === 'manana') return hora ? { texto: hora, tono: col.tipo === 'hoy' ? 'aviso' : 'neutro' } : null;
  return { texto: `${fechaCorta(t.fecha)}${hora ? ` ${hora}` : ''}`, tono: t.fecha === hoy ? 'aviso' : 'neutro' };
}

function aplicar(t: Tarea, c: CambioTarea, hoy: string): Tarea {
  return {
    ...t,
    ...(c.fecha !== undefined ? { fecha: c.fecha, hora: c.fecha ? t.hora ?? '09:00' : null, avisoMin: c.fecha ? t.avisoMin : null } : {}),
    ...(c.hecha !== undefined ? { hecha: c.hecha, hechaEl: c.hecha ? hoy : null } : {}),
    ...(c.columna !== undefined ? { columna: c.columna } : {}),
    ...(c.orden !== undefined ? { orden: c.orden } : {}),
  };
}

/** La que desplaza en vertical: la página o el cuerpo de la hoja. */
function cajaQueDesplaza(el: HTMLElement | null): HTMLElement | null {
  let p = el?.parentElement ?? null;
  while (p) {
    const o = getComputedStyle(p).overflowY;
    if ((o === 'auto' || o === 'scroll') && p.scrollHeight > p.clientHeight) return p;
    p = p.parentElement;
  }
  return null;
}

interface Arrastre {
  t: Tarea;
  x: number;
  y: number;
  dx: number;
  dy: number;
  ancho: number;
  alto: number;
}

export default function TableroPostits({
  companyId,
  usuario,
  tareas,
  hoy,
  alCambiar,
  alAgregar,
  alRecargar,
  ficha,
  versionColumnas = 0,
}: {
  companyId: string;
  usuario: string;
  tareas: Tarea[];
  hoy: string;
  alCambiar: (t: Tarea) => void;
  alAgregar: (t: Tarea) => void;
  alRecargar: () => void;
  /** La ficha entera del post-it (editar, Hecho, Prepárame, borrar): la pone quien conoce el resto de Mia. */
  ficha: (t: Tarea, cerrar: () => void) => ReactNode;
  /** Sube cuando alguien de fuera (el dictado) agrega columnas: se vuelven a leer. */
  versionColumnas?: number;
}) {
  const manana = otroDia(hoy, 1);
  const listo = tableroListo();
  const [cols, setCols] = useState<Columna[] | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [editando, setEditando] = useState(false);
  const [abierta, setAbierta] = useState<string | null>(null);
  const [arrastre, setArrastre] = useState<Arrastre | null>(null);
  const [destino, setDestino] = useState<{ col: string; idx: number } | null>(null);
  const filaRef = useRef<HTMLDivElement>(null);
  /** Tras arrastrar, el toque que llega al soltar no abre la ficha. */
  const sinClicHasta = useRef(0);

  useEffect(() => {
    let vivo = true;
    void leerColumnas(companyId).then((c) => vivo && setCols(c));
    return () => {
      vivo = false;
    };
  }, [companyId, versionColumnas]);

  // Sin la 0008 no hay dónde guardar las propias: no se enseñan.
  const visibles = useMemo(() => (cols ?? []).filter((c) => listo || c.tipo !== 'propia'), [cols, listo]);

  const porColumna = useMemo(() => {
    const m = new Map<string, Tarea[]>(visibles.map((c) => [c.id, []]));
    for (const t of tareas) m.get(columnaDe(t, visibles, hoy, manana))?.push(t);
    for (const [id, l] of m) {
      if (id === 'hecho') l.sort((a, b) => (b.hechaEl ?? '').localeCompare(a.hechaEl ?? '') || porLugar(a, b));
      // «Más adelante» es la semana que viene en fila: por día, y dentro de cada día a gusto.
      else if (id === 'adelante') l.sort((a, b) => (a.fecha ?? '').localeCompare(b.fecha ?? '') || porLugar(a, b));
      else l.sort(porLugar);
    }
    return m;
  }, [tareas, visibles, hoy, manana]);

  const cambiarCols = (nuevas: Columna[]) => {
    setCols(nuevas);
    void guardarColumnas(companyId, usuario, nuevas).then((e) => e && setAviso(e));
  };

  /* ── Soltar: fecha, hecho o columna, y el orden de la columna ───────── */
  async function soltar(t: Tarea, colId: string, idx: number) {
    const col = visibles.find((c) => c.id === colId);
    if (!col) return;
    const c: CambioTarea = {};
    if (col.tipo === 'hecho') {
      if (!t.hecha) c.hecha = true;
    } else {
      if (t.hecha) c.hecha = false;
      if (col.tipo === 'propia') {
        if (t.columna !== col.id) c.columna = col.id;
      } else {
        if (t.columna) c.columna = null;
        if (col.tipo === 'hoy' && !(t.fecha && t.fecha <= hoy)) c.fecha = hoy;
        if (col.tipo === 'manana' && t.fecha !== manana) c.fecha = manana;
        if (col.tipo === 'adelante') {
          // Cae entre los de un día: toma ese día (el de abajo, o el de arriba si va al final).
          const vecinos = (porColumna.get(colId) ?? []).filter((x) => x.id !== t.id);
          const vecino = vecinos[idx] ?? vecinos[idx - 1];
          const dia = vecino?.fecha && vecino.fecha > manana ? vecino.fecha : t.fecha && t.fecha > manana ? t.fecha : otroDia(hoy, 7);
          if (t.fecha !== dia) c.fecha = dia;
        }
        if (col.tipo === 'sin_fecha' && t.fecha) c.fecha = null;
      }
    }
    const ordena = listo && col.tipo !== 'hecho';
    const nueva = aplicar(t, ordena ? { ...c, orden: (idx + 1) * 10 } : c, hoy);
    const lista = (porColumna.get(colId) ?? []).filter((x) => x.id !== t.id);
    lista.splice(Math.min(idx, lista.length), 0, nueva);
    const mismoSitio = !Object.keys(c).length && columnaDe(t, visibles, hoy, manana) === colId;
    if (mismoSitio && !listo) {
      setAviso(FALTA_TABLERO);
      return;
    }

    // Primero se ve; después se guarda (y si falla, se vuelve a leer).
    alCambiar(nueva);
    if (ordena) lista.forEach((x, i) => x.id !== t.id && x.orden !== (i + 1) * 10 && alCambiar({ ...x, orden: (i + 1) * 10 }));

    let error: string | null = null;
    if (Object.keys(c).length || ordena) {
      const r = await cambiarTarea(t, ordena ? { ...c, orden: (idx + 1) * 10 } : c);
      if (typeof r === 'string') error = r;
      else alCambiar(r);
    }
    if (!error && ordena) error = await ordenarTareas(lista.map((x) => (x.id === t.id ? { ...x, orden: (idx + 1) * 10 } : (porColumna.get(colId) ?? []).find((y) => y.id === x.id) ?? x)));
    if (error) {
      setAviso(error);
      alRecargar();
    }
  }

  /** El círculo del post-it: a «Hecho», o de vuelta a donde estaba (sin tocarle la fecha). */
  async function alternarHecho(t: Tarea) {
    if (!t.hecha) return soltar(t, 'hecho', 0);
    alCambiar(aplicar(t, { hecha: false }, hoy));
    const r = await cambiarTarea(t, { hecha: false });
    if (typeof r === 'string') {
      setAviso(r);
      alRecargar();
    } else alCambiar(r);
  }

  /* ── Arrastrar ─────────────────────────────────────────────────────── */
  function destinoEn(x: number, y: number, id: string): { col: string; idx: number } | null {
    const el = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-col]');
    if (!el || !filaRef.current?.contains(el) || !el.dataset.col) return null;
    const tarjetas = Array.from(el.querySelectorAll<HTMLElement>('[data-tarea]')).filter((c) => c.dataset.tarea !== id);
    let idx = tarjetas.length;
    for (let i = 0; i < tarjetas.length; i++) {
      const r = tarjetas[i].getBoundingClientRect();
      if (y < r.top + r.height / 2) {
        idx = i;
        break;
      }
    }
    return { col: el.dataset.col, idx };
  }

  function empezar(e: React.PointerEvent<HTMLElement>, t: Tarea) {
    if (editando) return;
    const objetivo = e.target as HTMLElement;
    if (objetivo.closest('button, a, input, textarea')) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const desdeAsa = Boolean(objetivo.closest('.tb-asa'));
    const tactil = e.pointerType !== 'mouse';
    const caja = e.currentTarget.getBoundingClientRect();
    const x0 = e.clientX;
    const y0 = e.clientY;
    let activo = false;
    let ultimo = { x: x0, y: y0 };
    let dest: { col: string; idx: number } | null = null;
    let rueda: number | null = null;
    let espera: number | null = null;
    const vertical = cajaQueDesplaza(filaRef.current);
    const fila = filaRef.current;
    if (!tactil) e.preventDefault(); // sin seleccionar texto

    // Ya arrastrando con el dedo, la página no se desplaza: el post-it va con él.
    const bloquear = (ev: TouchEvent) => {
      if (activo && ev.cancelable) ev.preventDefault();
    };

    const desplazar = () => {
      const alto = vertical ? vertical.getBoundingClientRect() : { top: 0, bottom: window.innerHeight };
      const dy = ultimo.y < alto.top + 60 ? -12 : ultimo.y > alto.bottom - 60 ? 12 : 0;
      if (dy) {
        if (vertical) vertical.scrollTop += dy;
        else window.scrollBy(0, dy);
      }
      let dx = 0;
      if (fila && fila.scrollWidth > fila.clientWidth) {
        const r = fila.getBoundingClientRect();
        dx = ultimo.x < r.left + 50 ? -14 : ultimo.x > r.right - 50 ? 14 : 0;
        if (dx) fila.scrollLeft += dx;
      }
      if (dx || dy) {
        dest = destinoEn(ultimo.x, ultimo.y, t.id);
        setDestino(dest);
      }
      rueda = requestAnimationFrame(desplazar);
    };

    const activar = () => {
      activo = true;
      // Sin el post-it, su columna se acorta y con ella todas (van al alto de la más larga):
      // el alto queda fijo mientras dura el arrastre, o el dedo se quedaría debajo de todo.
      if (fila) fila.style.minHeight = `${fila.getBoundingClientRect().height}px`;
      try {
        navigator.vibrate?.(12);
      } catch {
        /* sin vibración */
      }
      setArrastre({ t, x: ultimo.x, y: ultimo.y, dx: x0 - caja.left, dy: y0 - caja.top, ancho: caja.width, alto: caja.height });
      dest = destinoEn(ultimo.x, ultimo.y, t.id);
      setDestino(dest);
      rueda = requestAnimationFrame(desplazar);
    };

    const terminar = () => {
      window.removeEventListener('pointermove', mover);
      window.removeEventListener('pointerup', soltarEv);
      window.removeEventListener('pointercancel', soltarEv);
      window.removeEventListener('touchmove', bloquear);
      if (espera !== null) clearTimeout(espera);
      if (rueda !== null) cancelAnimationFrame(rueda);
      if (fila) fila.style.minHeight = '';
    };

    const mover = (ev: PointerEvent) => {
      ultimo = { x: ev.clientX, y: ev.clientY };
      if (!activo) {
        const d = Math.hypot(ev.clientX - x0, ev.clientY - y0);
        if (tactil && !desdeAsa) {
          if (d > 8) terminar(); // se movió antes de tiempo: quería desplazar, no arrastrar
          return;
        }
        if (d < 5) return;
        activar();
      }
      setArrastre((a) => (a ? { ...a, x: ev.clientX, y: ev.clientY } : a));
      dest = destinoEn(ev.clientX, ev.clientY, t.id);
      setDestino(dest);
    };

    const soltarEv = (ev: PointerEvent) => {
      const estaba = activo;
      terminar();
      if (!estaba) return; // fue un toque: el clic abre la ficha
      // Con el dedo el clic llega tarde; con el ratón, enseguida.
      sinClicHasta.current = Date.now() + (tactil ? 450 : 80);
      setArrastre(null);
      setDestino(null);
      if (ev.type === 'pointerup' && dest) void soltar(t, dest.col, dest.idx);
    };

    if (tactil) {
      window.addEventListener('touchmove', bloquear, { passive: false });
      if (desdeAsa) activar();
      else espera = window.setTimeout(activar, 260);
    }
    window.addEventListener('pointermove', mover);
    window.addEventListener('pointerup', soltarEv);
    window.addEventListener('pointercancel', soltarEv);
  }

  /* ── Crear rápido ──────────────────────────────────────────────────── */
  async function crear(col: Columna, titulo: string, color: Color): Promise<string | null> {
    const fecha = col.tipo === 'hoy' ? hoy : col.tipo === 'manana' ? manana : col.tipo === 'adelante' ? otroDia(hoy, 7) : null;
    const primeros = porColumna.get(col.id) ?? [];
    const r = await guardarTarea(companyId, {
      titulo,
      detalle: '',
      color,
      fecha,
      hora: null,
      avisoMin: null,
      ...(listo ? { orden: Math.min(10, ...primeros.map((x) => x.orden ?? 10)) - 10 } : {}),
      ...(listo && col.tipo === 'propia' ? { columna: col.id } : {}),
    });
    if (typeof r === 'string') return r;
    alAgregar(r);
    return null;
  }

  /* ── Columnas ──────────────────────────────────────────────────────── */
  const moverCol = (i: number, d: -1 | 1) => {
    const l = [...(cols ?? [])];
    const real = l.findIndex((c) => c.id === visibles[i].id);
    const otra = l.findIndex((c) => c.id === visibles[i + d]?.id);
    if (real < 0 || otra < 0) return;
    [l[real], l[otra]] = [l[otra], l[real]];
    cambiarCols(l);
  };
  const renombrar = (id: string, nombre: string) => {
    const limpio = nombre.trim().slice(0, 30);
    if (!limpio) return;
    cambiarCols((cols ?? []).map((c) => (c.id === id ? { ...c, nombre: limpio } : c)));
  };
  const agregarCol = (nombre: string) => {
    const limpio = nombre.trim().slice(0, 30);
    if (!limpio) return;
    const l = [...(cols ?? [])];
    const antesDeHecho = l.findIndex((c) => c.tipo === 'hecho');
    l.splice(antesDeHecho < 0 ? l.length : antesDeHecho, 0, { id: `c_${Date.now().toString(36)}`, nombre: limpio, tipo: 'propia' });
    cambiarCols(l);
  };
  async function borrarCol(id: string) {
    cambiarCols((cols ?? []).filter((c) => c.id !== id));
    // Sus post-its vuelven a la columna de su día.
    const suyos = tareas.filter((t) => t.columna === id);
    for (const t of suyos) alCambiar({ ...t, columna: null });
    const r = await Promise.all(suyos.map((t) => cambiarTarea(t, { columna: null })));
    const e = r.find((x) => typeof x === 'string');
    if (e) setAviso(e as string);
  }

  if (!cols) {
    return (
      <div className="op-pensando">
        <i />
        <i />
        <i />
      </div>
    );
  }

  const enFicha = abierta ? tareas.find((t) => t.id === abierta) ?? null : null;
  /** Lo primero que queda por hacer hoy: «Ahora». */
  const ahoraId = (porColumna.get('hoy') ?? []).find((t) => !t.hecha)?.id;

  return (
    <div className="tb">
      <div className="tb-barra">
        <small>
          {editando ? (
            'Cambia el nombre, muévelas o crea las tuyas.'
          ) : (
            <>
              <span className="tb-barra__largo">Arrastra los post-its entre columnas. En el celular, mantenlo apretado un momento o usa ⋮⋮.</span>
              <span className="tb-barra__corto">Mantén apretado un post-it para moverlo.</span>
            </>
          )}
        </small>
        <button className={`op-pill ${editando ? 'is-on' : ''}`} onClick={() => setEditando((v) => !v)}>
          {editando ? (
            <>
              <Check size={13} /> Listo
            </>
          ) : (
            <>
              <Pencil size={13} /> Columnas
            </>
          )}
        </button>
      </div>
      {aviso && (
        <button className="op-voz-aviso tb-aviso" onClick={() => setAviso(null)}>
          {aviso} <X size={12} />
        </button>
      )}

      <div ref={filaRef} className={`tb-fila ${arrastre ? 'is-arrastrando' : ''}`}>
        {visibles.map((col, i) => {
          const items = porColumna.get(col.id) ?? [];
          const encima = destino?.col === col.id;
          return (
            <section
              key={col.id}
              data-col={col.id}
              className={`tb-col tb-col--${col.tipo} ${encima ? 'is-encima' : ''}`}
              style={{ ['--i' as string]: i }}
              aria-label={col.nombre}
            >
              <header className="tb-col__cab">
                {editando ? (
                  <>
                    <input
                      defaultValue={col.nombre}
                      maxLength={30}
                      aria-label="Nombre de la columna"
                      onBlur={(e) => renombrar(col.id, e.target.value)}
                      onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
                    />
                    <button title="Mover a la izquierda" disabled={i === 0} onClick={() => moverCol(i, -1)}>
                      <ArrowLeft size={14} />
                    </button>
                    <button title="Mover a la derecha" disabled={i === visibles.length - 1} onClick={() => moverCol(i, 1)}>
                      <ArrowRight size={14} />
                    </button>
                    {col.tipo === 'propia' && <BorrarColumna alBorrar={() => void borrarCol(col.id)} />}
                  </>
                ) : (
                  <>
                    <div className="tb-col__nombre">
                      <h3>{col.nombre}</h3>
                      {SUB[col.tipo] && <small>{SUB[col.tipo]?.(hoy, manana)}</small>}
                    </div>
                    <span className="tb-col__n">{items.filter((x) => !x.hecha || col.tipo === 'hecho').length}</span>
                  </>
                )}
              </header>
              {col.tipo !== 'hecho' && !editando && <Nuevo alCrear={(titulo, color) => crear(col, titulo, color)} />}
              <div className="tb-lista">
                {items.map((t, k) => {
                  // La posición sin el que va en la mano: es la que cuenta destinoEn.
                  const lugar = sinElQueVa(items, arrastre).indexOf(t);
                  const grupo = col.tipo === 'adelante' && t.fecha && (k === 0 || items[k - 1].fecha !== t.fecha) ? t.fecha : null;
                  return (
                  <Fragmento key={t.id}>
                    {grupo && <h4 className="tb-grupo">{diaConNombre(grupo, manana)}</h4>}
                    {encima && arrastre && lugar >= 0 && destino?.idx === lugar && <div className="tb-hueco" style={{ height: arrastre.alto }} />}
                    <Tarjeta
                      t={t}
                      col={col}
                      hoy={hoy}
                      ahora={t.id === ahoraId}
                      fantasma={arrastre?.t.id === t.id}
                      alApretar={(e) => empezar(e, t)}
                      alAbrir={() => Date.now() > sinClicHasta.current && setAbierta(t.id)}
                      alHecho={() => void alternarHecho(t)}
                    />
                  </Fragmento>
                  );
                })}
                {encima && arrastre && (destino?.idx ?? 0) >= sinElQueVa(items, arrastre).length && (
                  <div className="tb-hueco" style={{ height: arrastre.alto }} />
                )}
                {!items.length && !encima && (
                  <p className="tb-vacia">{col.tipo === 'hecho' ? 'Suelta aquí lo que ya hiciste.' : col.tipo === 'hoy' ? 'Nada para hoy. Trae algo de otra columna.' : 'Vacía'}</p>
                )}
              </div>
            </section>
          );
        })}
        {editando && listo && <NuevaColumna alCrear={agregarCol} />}
        {editando && !listo && <p className="tb-vacia tb-col">{FALTA_TABLERO}</p>}
      </div>

      {arrastre && (
        <div className="tb-vuelo" style={{ left: arrastre.x - arrastre.dx, top: arrastre.y - arrastre.dy, width: arrastre.ancho }}>
          <Tarjeta t={arrastre.t} col={visibles.find((c) => c.id === (destino?.col ?? 'hoy')) ?? visibles[0]} hoy={hoy} />
        </div>
      )}

      {enFicha && (
        <div className="tb-velo" onClick={() => setAbierta(null)}>
          <div className="tb-ficha" role="dialog" aria-label={enFicha.titulo} onClick={(e) => e.stopPropagation()}>
            <button className="tb-ficha__cerrar" onClick={() => setAbierta(null)} aria-label="Cerrar">
              <X size={16} />
            </button>
            {ficha(enFicha, () => setAbierta(null))}
            {!enFicha.crm && <Adjuntos t={enFicha} companyId={companyId} listo={listo} alCambiar={alCambiar} />}
            <div className="tb-mover">
              <small>Mover a</small>
              <div>
                {visibles.map((c) => {
                  const aqui = columnaDe(enFicha, visibles, hoy, manana) === c.id;
                  return (
                    <button
                      key={c.id}
                      className={`op-pill ${aqui ? 'is-on' : ''}`}
                      disabled={aqui}
                      onClick={() => {
                        void soltar(enFicha, c.id, 0);
                        setAbierta(null);
                      }}
                    >
                      {c.nombre}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

const sinElQueVa = (items: Tarea[], a: Arrastre | null) => (a ? items.filter((x) => x.id !== a.t.id) : items);

const FMT_DIA = new Intl.DateTimeFormat('es-PE', { weekday: 'long', day: 'numeric', timeZone: 'UTC' });
const FMT_MES = new Intl.DateTimeFormat('es-PE', { day: 'numeric', month: 'long', timeZone: 'UTC' });
/** «miércoles 23». */
const diaConNombre = (iso: string, manana?: string) => (iso === manana ? 'mañana' : FMT_DIA.format(new Date(`${iso}T12:00:00Z`)));

/** La línea chica bajo el nombre de cada columna: qué fecha es o qué guarda. */
const SUB: Partial<Record<Columna['tipo'], (hoy: string, manana: string) => string>> = {
  hoy: (hoy) => FMT_MES.format(new Date(`${hoy}T12:00:00Z`)),
  manana: (_, manana) => FMT_DIA.format(new Date(`${manana}T12:00:00Z`)),
  adelante: () => 'la semana que viene',
  sin_fecha: () => 'sin día',
  hecho: () => 'los últimos 7 días',
};

/** Sin envoltorio en el DOM: el hueco y la tarjeta van seguidos en la lista. */
const Fragmento = ({ children }: { children: ReactNode }) => <>{children}</>;

function Tarjeta({
  t,
  col,
  hoy,
  ahora,
  fantasma,
  alApretar,
  alAbrir,
  alHecho,
}: {
  t: Tarea;
  col: Columna;
  hoy: string;
  /** Lo primero que queda de hoy. */
  ahora?: boolean;
  fantasma?: boolean;
  alApretar?: (e: React.PointerEvent<HTMLElement>) => void;
  alAbrir?: () => void;
  alHecho?: () => void;
}) {
  const chip = chipDe(t, col, hoy);
  const foto = t.adjuntos.find((a) => a.tipo === 'image');
  const lineas = t.detalle.split('\n').filter(Boolean);
  return (
    <article
      data-tarea={fantasma === undefined ? undefined : t.id}
      className={`tb-card op-postit--${t.color} ${t.hecha ? 'tb-card--hecho' : ''} ${ahora ? 'tb-card--ahora' : ''} ${fantasma ? 'is-fantasma' : ''}`}
      style={{ ['--giro' as string]: `${giro(t.id)}deg` }}
      onPointerDown={alApretar}
      onClick={alAbrir}
      onContextMenu={(e) => alApretar && e.preventDefault()}
      role={alAbrir ? 'button' : undefined}
      tabIndex={alAbrir ? 0 : undefined}
      onKeyDown={(e) => alAbrir && (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), alAbrir())}
    >
      {foto && <img className="tb-foto" src={miniatura(foto.url)} alt="" draggable={false} loading="lazy" />}
      {ahora && <span className="tb-ahora">Ahora</span>}
      <span className="tb-asa" aria-hidden>
        <GripVertical size={15} />
      </span>
      <div className="tb-card__fila">
        {alHecho && (
          <button
            className="tb-check"
            onClick={(e) => {
              e.stopPropagation();
              alHecho();
            }} title={t.hecha ? 'Reabrir' : 'Marcar hecho'} aria-label={t.hecha ? 'Reabrir' : 'Marcar hecho'}>
            {t.hecha ? <CheckCircle2 size={17} /> : <Circle size={17} />}
          </button>
        )}
        <b>{t.titulo}</b>
      </div>
      {lineas.length > 0 && <p className="tb-card__detalle">{lineas[0].length > 90 ? `${lineas[0].slice(0, 89)}…` : lineas[0]}</p>}
      {(chip || t.avisoMin !== null || t.adjuntos.length > 0 || t.tipo !== 'tarea' || t.deRutina || t.crm) && (
        <div className="tb-card__pie">
          {t.crm && (
            <span className="tb-tipo" title="Próximo paso de un contacto en el CRM">
              CRM
            </span>
          )}
          {t.tipo !== 'tarea' && (
            <span className="tb-tipo" title={NOMBRE_TIPO[t.tipo]}>
              {t.tipo === 'reunion' ? <Users size={11} /> : t.tipo === 'llamada' ? <Phone size={11} /> : <CalendarDays size={11} />}
              {NOMBRE_TIPO[t.tipo]}
            </span>
          )}
          {chip && <span className={`op-chip op-chip--${chip.tono}`}>{chip.texto}</span>}
          {t.enlace && (
            <span title="Con Meet">
              <Video size={11} />
            </span>
          )}
          {t.deRutina && (
            <span title="De tu rutina: se repite">
              <Repeat size={11} />
            </span>
          )}
          {t.fecha && t.avisoMin !== null && !t.hecha && (
            <span title={`Aviso ${t.avisoMin} min antes`}>
              <Bell size={11} />
            </span>
          )}
          {t.adjuntos.length > 0 && (
            <span title={`${t.adjuntos.length} adjunto${t.adjuntos.length > 1 ? 's' : ''}`}>
              <Paperclip size={11} /> {t.adjuntos.length}
            </span>
          )}
          {t.lugar && (
            <span className="tb-lugar" title={t.lugar}>
              <MapPin size={11} /> {t.lugar}
            </span>
          )}
        </div>
      )}
    </article>
  );
}

function Nuevo({ alCrear }: { alCrear: (titulo: string, color: Color) => Promise<string | null> }) {
  const [abierto, setAbierto] = useState(false);
  const [texto, setTexto] = useState('');
  const [color, setColor] = useState<Color>(() => {
    try {
      const c = localStorage.getItem('mia:color-rapido');
      return (COLORES as readonly string[]).includes(c ?? '') ? (c as Color) : 'amarillo';
    } catch {
      return 'amarillo';
    }
  });
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const guardar = async () => {
    const titulo = texto.trim();
    if (!titulo || ocupado) return;
    setOcupado(true);
    const e = await alCrear(titulo, color);
    setOcupado(false);
    if (e) setError(e);
    else {
      setTexto('');
      setError(null);
    }
  };
  const elegir = (c: Color) => {
    setColor(c);
    try {
      localStorage.setItem('mia:color-rapido', c);
    } catch {
      /* sin almacenamiento */
    }
  };

  if (!abierto) {
    return (
      <button className="tb-nuevo" onClick={() => setAbierto(true)}>
        <Plus size={14} /> Añadir
      </button>
    );
  }
  return (
    <div className={`tb-nuevo-caja op-postit--${color}`}>
      <textarea
        autoFocus
        rows={2}
        maxLength={120}
        value={texto}
        placeholder="¿Qué hay que hacer? (Enter para guardar)"
        onChange={(e) => setTexto(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            void guardar();
          }
          if (e.key === 'Escape') setAbierto(false);
        }}
      />
      <div className="tb-colores" role="radiogroup" aria-label="Color">
        {COLORES.map((c) => (
          <button
            key={c}
            role="radio"
            aria-checked={c === color}
            title={SIGNIFICADO[c]}
            className={`op-punto op-punto--${c} ${c === color ? 'is-on' : ''}`}
            onClick={() => elegir(c)}
          />
        ))}
      </div>
      {error && <div className="op-aviso op-mal">{error}</div>}
      <div className="tb-nuevo-caja__btns">
        <button className="op-btn op-btn--pri" onClick={() => void guardar()} disabled={!texto.trim() || ocupado}>
          <Check size={14} /> Guardar
        </button>
        <button
          className="op-btn"
          onClick={() => {
            setAbierto(false);
            setTexto('');
          }}
        >
          Cerrar
        </button>
      </div>
    </div>
  );
}

function NuevaColumna({ alCrear }: { alCrear: (nombre: string) => void }) {
  const [otro, setOtro] = useState<string | null>(null);
  return (
    <section className="tb-col tb-col--nueva">
      <header className="tb-col__cab">
        <b>Nueva columna</b>
      </header>
      <div className="tb-sugeridas">
        {SUGERIDAS.map((s) => (
          <button key={s} className="op-pill" onClick={() => alCrear(s)}>
            {s}
          </button>
        ))}
        <button className="op-pill" onClick={() => setOtro('')}>
          Otro…
        </button>
      </div>
      {otro !== null && (
        <div className="tb-otro">
          <input
            autoFocus
            maxLength={30}
            value={otro}
            placeholder="Nombre"
            onChange={(e) => setOtro(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && otro.trim()) {
                alCrear(otro);
                setOtro(null);
              }
            }}
          />
          <button
            className="op-btn op-btn--pri"
            disabled={!otro.trim()}
            onClick={() => {
              alCrear(otro);
              setOtro(null);
            }}
          >
            Crear
          </button>
        </div>
      )}
    </section>
  );
}

/** Dos toques, sin window.confirm (no abre en el celular instalado). */
function BorrarColumna({ alBorrar }: { alBorrar: () => void }) {
  const [seguro, setSeguro] = useState(false);
  useEffect(() => {
    if (!seguro) return;
    const t = setTimeout(() => setSeguro(false), 4000);
    return () => clearTimeout(t);
  }, [seguro]);
  return seguro ? (
    <button className="tb-borrar is-on" onClick={alBorrar} title="Sus post-its vuelven a la columna de su día">
      ¿Borrar?
    </button>
  ) : (
    <button className="tb-borrar" onClick={() => setSeguro(true)} title="Borrar la columna">
      <Trash2 size={14} />
    </button>
  );
}

/* ── Fotos y documentos ─────────────────────────────────────────────── */

const MB = 1024 * 1024;

/** Una foto del celular pasa de 5 MB con facilidad: se achica a 1.600 px antes de subirla. */
async function achicar(f: File): Promise<File> {
  if (!f.type.startsWith('image/') || f.type === 'image/gif' || f.size < 1.5 * MB) return f;
  try {
    const url = URL.createObjectURL(f);
    const img = await new Promise<HTMLImageElement>((ok, mal) => {
      const i = new Image();
      i.onload = () => ok(i);
      i.onerror = mal;
      i.src = url;
    });
    const k = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
    const lienzo = document.createElement('canvas');
    lienzo.width = Math.round(img.naturalWidth * k);
    lienzo.height = Math.round(img.naturalHeight * k);
    lienzo.getContext('2d')?.drawImage(img, 0, 0, lienzo.width, lienzo.height);
    URL.revokeObjectURL(url);
    const b = await new Promise<Blob | null>((ok) => lienzo.toBlob(ok, 'image/jpeg', 0.82));
    return b ? new File([b], `${f.name.replace(/\.[^.]+$/, '')}.jpg`, { type: 'image/jpeg' }) : f;
  } catch {
    return f;
  }
}

function Adjuntos({ t, companyId, listo, alCambiar }: { t: Tarea; companyId: string; listo: boolean; alCambiar: (t: Tarea) => void }) {
  const [subiendo, setSubiendo] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);

  async function elegir(files: FileList | null) {
    if (!files?.length) return;
    setSubiendo(true);
    setError(null);
    let lista: AdjuntoTarea[] = [...t.adjuntos];
    for (const original of Array.from(files).slice(0, Math.max(0, 10 - lista.length))) {
      const f = await achicar(original);
      const p = problemaDeArchivo(f);
      if (p) {
        setError(p);
        continue;
      }
      try {
        const a = await subirAdjunto(f, companyId, 'tareas');
        lista = [...lista, a];
      } catch (e) {
        setError(e instanceof Error ? e.message : 'No se pudo subir.');
      }
    }
    if (lista.length !== t.adjuntos.length) {
      const r = await cambiarTarea(t, { adjuntos: lista });
      if (typeof r === 'string') setError(r);
      else alCambiar(r);
    }
    setSubiendo(false);
    if (input.current) input.current.value = '';
  }
  async function quitar(url: string) {
    const r = await cambiarTarea(t, { adjuntos: t.adjuntos.filter((a) => a.url !== url) });
    if (typeof r === 'string') setError(r);
    else alCambiar(r);
  }

  return (
    <div className="tb-adjuntos">
      {t.adjuntos.length > 0 && (
        <div className="tb-adjuntos__lista">
          {t.adjuntos.map((a) => (
            <div key={a.url} className={`tb-adjunto ${a.tipo === 'image' ? 'tb-adjunto--foto' : ''}`}>
              <a href={a.url} target="_blank" rel="noopener noreferrer" title={a.nombre}>
                {a.tipo === 'image' ? (
                  <img src={miniatura(a.url)} alt={a.nombre} loading="lazy" />
                ) : (
                  <>
                    <FileText size={15} /> <span>{a.nombre}</span>
                  </>
                )}
              </a>
              <button onClick={() => void quitar(a.url)} aria-label={`Quitar ${a.nombre}`} title="Quitar">
                <X size={12} />
              </button>
            </div>
          ))}
        </div>
      )}
      {listo ? (
        <>
          <input
            ref={input}
            type="file"
            hidden
            multiple
            accept="image/*,application/pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt"
            onChange={(e) => void elegir(e.target.files)}
          />
          {t.adjuntos.length < 10 && (
            <button className="op-btn" onClick={() => input.current?.click()} disabled={subiendo}>
              <Paperclip size={14} /> {subiendo ? 'Subiendo…' : 'Añadir foto o documento'}
            </button>
          )}
        </>
      ) : (
        <small className="tb-vacia">{FALTA_TABLERO}</small>
      )}
      {error && <div className="op-aviso op-mal">{error}</div>}
    </div>
  );
}
