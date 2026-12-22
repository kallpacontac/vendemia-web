'use client';

/**
 * ══════════════════════════════════════════════════════════════════════════
 * MI DÍA · capturar, planear, hacer y cerrar (21-dic-2026)
 * ══════════════════════════════════════════════════════════════════════════
 *
 * Lo que hacen bien los planificadores del día (docs/mi-dia-organizar-el-trabajo.md),
 * en una pantalla:
 *
 *   1. Capturar: se dicta o se escribe todo junto («el jueves a las 4 reunión con
 *      el distribuidor, llevar la lista de precios»). La IA lo parte en post-its
 *      con título, descripción, día, hora y color (/api/dia/ordenar), y se
 *      guardan con un toque. Como Todoist Ramble, sin formularios.
 *   2. Planear: el tablero por días (TableroPostits), arrastrando.
 *   3. Hacer: el primero de Hoy es «Ahora».
 *   4. Cerrar el día: lo que hiciste y lo que quedó pasa a mañana (Sunsama).
 *
 * Cada persona ve solo sus post-its (RLS de avisos 0007).
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Check, Mic, Moon, Square, X } from 'lucide-react';
import { useSesion } from '@/components/panel/Sesion';
import { supabase } from '@/lib/supabase/client';
import TableroPostits from '@/components/panel/operador/TableroPostits';
import { Postit, sePrepara } from '@/components/panel/operador/Operador';
import { preguntarAlAsistente } from '@/components/panel/operador/abrir';
import { useDictado } from '@/lib/panel/operador/useDictado';
import { COLORES, SIGNIFICADO, cambiarTarea, guardarTarea, leerTareas, type Color, type Tarea } from '@/lib/panel/operador/tareas';
import { serif, sans } from './fuentes';
import './dia.css';

const hoyLima = () => new Date(Date.now() - 5 * 3600_000).toISOString().slice(0, 10);
const otroDia = (iso: string, n: number) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const enLima = (iso: string, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('es-PE', { ...o, timeZone: 'UTC' }).format(new Date(`${iso}T12:00:00Z`));
const conMayuscula = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
const plural = (n: number, uno: string, varios: string) => `${n} ${n === 1 ? uno : varios}`;

export default function MiDia() {
  const { session, companyId } = useSesion();
  const usuario = session?.user?.id ?? '';
  const [tareas, setTareas] = useState<Tarea[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cierre, setCierre] = useState(false);

  // Con las hechas de los últimos 7 días: «Hecho» y el avance de hoy salen de ahí.
  const cargar = useCallback(async () => {
    if (!companyId) return;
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
  // Al volver a la pestaña: Mia o el celular pudieron crear algo mientras tanto.
  useEffect(() => {
    const alVolver = () => document.visibilityState === 'visible' && void cargar();
    document.addEventListener('visibilitychange', alVolver);
    return () => document.removeEventListener('visibilitychange', alVolver);
  }, [cargar]);

  if (!companyId) return null;

  const hoy = hoyLima();
  const manana = otroDia(hoy, 1);
  const lista = tareas ?? [];
  const pendientesHoy = lista.filter((t) => !t.hecha && t.fecha && t.fecha <= hoy);
  const atrasadas = pendientesHoy.filter((t) => (t.fecha as string) < hoy);
  const hechasHoy = lista.filter((t) => t.hecha && t.hechaEl === hoy);
  const total = pendientesHoy.length + hechasHoy.length;
  const avance = total ? Math.round((hechasHoy.length * 100) / total) : 0;

  const cambiar = (n: Tarea) => setTareas((l) => (l ?? []).map((x) => (x.id === n.id ? n : x)));
  const quitar = (id: string) => setTareas((l) => (l ?? []).filter((x) => x.id !== id));
  const agregar = (nuevas: Tarea[]) => setTareas((l) => [...nuevas, ...(l ?? [])]);

  const resumen = !tareas
    ? ' '
    : total === 0
      ? 'Nada para hoy todavía. Dime lo que tienes en la cabeza y lo ordeno por días.'
      : pendientesHoy.length === 0
        ? `Terminaste lo de hoy: ${plural(hechasHoy.length, 'cosa hecha', 'cosas hechas')}.`
        : `Te ${pendientesHoy.length === 1 ? 'queda' : 'quedan'} ${pendientesHoy.length} para hoy${atrasadas.length ? `, ${plural(atrasadas.length, 'atrasada', 'atrasadas')}` : ''}.${hechasHoy.length ? ` Ya hiciste ${hechasHoy.length}.` : ''}`;

  return (
    <div className={`dia ${serif.variable} ${sans.variable}`}>
      <header className="dia-cab">
        <div className="dia-fecha">
          <p className="dia-eyebrow">Mi día</p>
          <h1>
            {conMayuscula(enLima(hoy, { weekday: 'long' }))}
            <em>{enLima(hoy, { day: 'numeric', month: 'long' })}</em>
          </h1>
          <p className="dia-resumen">{resumen}</p>
          {total > 0 && (
            <div className="dia-avance" role="progressbar" aria-valuenow={avance} aria-valuemin={0} aria-valuemax={100} aria-label="Avance de hoy">
              <i style={{ width: `${avance}%` }} />
            </div>
          )}
          {tareas && (
            <div className="dia-acciones">
              <button className="dia-btn" onClick={() => setCierre(true)}>
                <Moon size={14} strokeWidth={1.6} /> Cerrar el día
              </button>
            </div>
          )}
        </div>
        <Captura companyId={companyId} alGuardar={agregar} />
      </header>

      {error && <div className="dia-error">{error}</div>}

      {tareas === null ? (
        !error && <div className="dia-cargando" aria-label="Cargando" />
      ) : (
        <TableroPostits
          companyId={companyId}
          usuario={usuario}
          tareas={lista}
          hoy={hoy}
          alCambiar={cambiar}
          alAgregar={(t) => agregar([t])}
          alRecargar={() => void cargar()}
          ficha={(t, cerrar) => (
            <Postit
              key={t.id}
              t={t}
              conEdicion
              companyId={companyId}
              alCambiar={cambiar}
              alBorrar={() => {
                quitar(t.id);
                cerrar();
              }}
              alPreparar={
                sePrepara(t)
                  ? () => {
                      cerrar();
                      preguntarAlAsistente(`Prepárame para «${t.titulo}»`);
                    }
                  : undefined
              }
            />
          )}
        />
      )}

      {cierre && tareas && <CierreDelDia tareas={lista} hoy={hoy} manana={manana} alCambiar={cambiar} alCerrar={() => setCierre(false)} />}
    </div>
  );
}

/* ── Capturar: dictar o escribir, la IA lo ordena, se guarda con un toque ── */

interface Borrador {
  id: number;
  titulo: string;
  detalle: string;
  fecha: string | null;
  hora: string | null;
  avisoMin: number | null;
  color: Color;
}

let siguienteId = 1;
const conId = (b: Omit<Borrador, 'id'>): Borrador => ({ ...b, id: siguienteId++ });
/** Sin IA (o si falla): lo escrito, tal cual, en un post-it sin día. */
const comoEsta = (texto: string): Borrador => conId({ titulo: texto.slice(0, 120), detalle: texto.length > 120 ? texto : '', fecha: null, hora: null, avisoMin: null, color: 'amarillo' });

export function Captura({ companyId, alGuardar }: { companyId: string; alGuardar: (t: Tarea[]) => void }) {
  const [texto, setTexto] = useState('');
  const [borradores, setBorradores] = useState<Borrador[]>([]);
  const [ocupado, setOcupado] = useState<'ordenando' | 'guardando' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const caja = useRef<HTMLTextAreaElement>(null);

  const ordenarTexto = async (crudo: string) => {
    const limpio = crudo.trim();
    if (!limpio || ocupado) return;
    setOcupado('ordenando');
    setError(null);
    try {
      const jwt = (await supabase().auth.getSession()).data.session?.access_token;
      const r = await fetch('/api/dia/ordenar', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${jwt ?? ''}` },
        body: JSON.stringify({ company_id: companyId, texto: limpio.slice(0, 3000) }),
      });
      const j = (await r.json().catch(() => ({}))) as { status?: string; borradores?: Omit<Borrador, 'id'>[] };
      if (j.status === 'ok' && j.borradores?.length) setBorradores((b) => [...b, ...j.borradores!.map(conId)]);
      else if (j.status === 'demasiados') {
        setError('Muchas seguidas: espera unos minutos. Mientras, lo dejé tal cual.');
        setBorradores((b) => [...b, comoEsta(limpio)]);
      } else setBorradores((b) => [...b, comoEsta(limpio)]);
      setTexto('');
    } catch {
      setBorradores((b) => [...b, comoEsta(limpio)]);
      setTexto('');
    }
    setOcupado(null);
  };

  const dictado = useDictado(
    (dicho) => {
      setTexto(dicho);
      void ordenarTexto(dicho);
    },
    () => caja.current?.focus(),
  );

  const cambiar = (id: number, c: Partial<Borrador>) => setBorradores((l) => l.map((b) => (b.id === id ? { ...b, ...c } : b)));
  const guardarTodos = async () => {
    setOcupado('guardando');
    const hechas: Tarea[] = [];
    const quedan: Borrador[] = [];
    let fallo: string | null = null;
    for (const b of borradores) {
      const r = await guardarTarea(companyId, {
        titulo: b.titulo,
        detalle: b.detalle,
        color: b.color,
        fecha: b.fecha,
        hora: b.hora,
        avisoMin: b.fecha && b.hora ? b.avisoMin ?? 60 : null,
      });
      if (typeof r === 'string') {
        fallo = r;
        quedan.push(b);
      } else hechas.push(r);
    }
    alGuardar(hechas);
    setBorradores(quedan);
    setError(fallo);
    setOcupado(null);
  };

  const hoy = hoyLima();
  return (
    <section className="dia-captura" aria-label="Anotar pendientes">
      <div className="dia-captura__fila">
        <textarea
          ref={caja}
          rows={2}
          value={dictado.escuchando ? dictado.parcial : texto}
          readOnly={dictado.escuchando || ocupado === 'ordenando'}
          onChange={(e) => setTexto(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              void ordenarTexto(texto);
            }
          }}
          placeholder={
            dictado.escuchando
              ? 'Te escucho. Toca ■ cuando termines.'
              : 'Dicta o escribe todo junto: «el jueves a las 4 reunión con el distribuidor, llevar la lista de precios, y mañana pagar la luz»'
          }
          aria-label="Lo que tienes pendiente"
        />
        {dictado.escuchando ? (
          <>
            <button className="dia-mic" onClick={dictado.cancelar} aria-label="Cancelar el dictado" title="Cancelar">
              <X size={18} strokeWidth={1.6} />
            </button>
            <button className="dia-mic is-on" onClick={dictado.terminar} aria-label="Terminar de dictar" title="Terminar">
              <Square size={15} fill="currentColor" />
            </button>
          </>
        ) : texto.trim() ? (
          <button className="dia-ordenar" onClick={() => void ordenarTexto(texto)} disabled={ocupado === 'ordenando'}>
            {ocupado === 'ordenando' ? 'Ordenando…' : 'Ordenar'}
          </button>
        ) : (
          <button className="dia-mic" onClick={dictado.empezar} aria-label="Dictar" title="Dictar" disabled={ocupado === 'ordenando'}>
            <Mic size={19} strokeWidth={1.6} />
          </button>
        )}
      </div>
      {ocupado === 'ordenando' && <p className="dia-captura__nota">Separando lo que dijiste en post-its…</p>}
      {dictado.aviso && (
        <button className="dia-captura__nota dia-captura__nota--aviso" onClick={dictado.quitarAviso}>
          {dictado.aviso}
        </button>
      )}
      {error && <p className="dia-captura__nota dia-captura__nota--mal">{error}</p>}

      {borradores.length > 0 && (
        <div className="dia-borradores">
          <div className="dia-borradores__cab">
            <span>
              {borradores.length === 1 ? 'Revisa y guarda' : `Salieron ${borradores.length}. Revisa y guarda`}
            </span>
            <button className="dia-btn dia-btn--tinta" onClick={() => void guardarTodos()} disabled={ocupado === 'guardando'}>
              <Check size={14} strokeWidth={1.8} /> {ocupado === 'guardando' ? 'Guardando…' : borradores.length === 1 ? 'Guardar' : `Guardar los ${borradores.length}`}
            </button>
            <button className="dia-btn" onClick={() => setBorradores([])} disabled={ocupado === 'guardando'}>
              Descartar
            </button>
          </div>
          <div className="dia-borradores__lista">
            {borradores.map((b) => (
              <article key={b.id} className={`dia-borrador op-postit--${b.color}`}>
                <button className="dia-borrador__quitar" onClick={() => setBorradores((l) => l.filter((x) => x.id !== b.id))} aria-label="Quitar este">
                  <X size={13} />
                </button>
                <textarea
                  className="dia-borrador__titulo"
                  value={b.titulo}
                  rows={b.titulo.length > 30 ? 2 : 1}
                  maxLength={120}
                  onChange={(e) => cambiar(b.id, { titulo: e.target.value.replace(/\n/g, ' ') })}
                  aria-label="Título"
                />
                <textarea
                  className="dia-borrador__detalle"
                  value={b.detalle}
                  rows={Math.min(4, Math.max(1, Math.ceil(b.detalle.length / 42)))}
                  maxLength={1500}
                  placeholder="Descripción (opcional)"
                  onChange={(e) => cambiar(b.id, { detalle: e.target.value })}
                  aria-label="Descripción"
                />
                <div className="dia-borrador__dia">
                  {[
                    { f: hoy, t: 'Hoy' },
                    { f: otroDia(hoy, 1), t: 'Mañana' },
                  ].map((o) => (
                    <button key={o.t} className={b.fecha === o.f ? 'is-on' : ''} onClick={() => cambiar(b.id, { fecha: o.f })}>
                      {o.t}
                    </button>
                  ))}
                  <input
                    type="date"
                    min={hoy}
                    value={b.fecha ?? ''}
                    onChange={(e) => cambiar(b.id, { fecha: e.target.value || null, ...(e.target.value ? {} : { hora: null }) })}
                    aria-label="Día"
                    className={b.fecha && b.fecha > otroDia(hoy, 1) ? 'is-on' : ''}
                  />
                  <button className={!b.fecha ? 'is-on' : ''} onClick={() => cambiar(b.id, { fecha: null, hora: null })}>
                    Sin día
                  </button>
                </div>
                <div className="dia-borrador__pie">
                  {b.fecha && (
                    <input type="time" step={300} value={b.hora ?? ''} onChange={(e) => cambiar(b.id, { hora: e.target.value || null })} aria-label="Hora" />
                  )}
                  <div className="dia-colores" role="radiogroup" aria-label="Color">
                    {COLORES.map((c) => (
                      <button
                        key={c}
                        role="radio"
                        aria-checked={c === b.color}
                        title={SIGNIFICADO[c]}
                        className={`op-punto op-punto--${c} ${c === b.color ? 'is-on' : ''}`}
                        onClick={() => cambiar(b.id, { color: c })}
                      />
                    ))}
                  </div>
                </div>
              </article>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}

/* ── Cerrar el día: lo que hiciste y lo que quedó, a mañana ─────────────── */

function CierreDelDia({
  tareas,
  hoy,
  manana,
  alCambiar,
  alCerrar,
}: {
  tareas: Tarea[];
  hoy: string;
  manana: string;
  alCambiar: (t: Tarea) => void;
  alCerrar: () => void;
}) {
  const quedaron = tareas.filter((t) => !t.hecha && t.fecha && t.fecha <= hoy);
  const hechas = tareas.filter((t) => t.hecha && t.hechaEl === hoy);
  const [pasar, setPasar] = useState<Set<string>>(() => new Set(quedaron.map((t) => t.id)));
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const alternar = (id: string) =>
    setPasar((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const pasarAManana = async () => {
    setOcupado(true);
    for (const t of quedaron.filter((x) => pasar.has(x.id))) {
      const r = await cambiarTarea(t, { fecha: manana });
      if (typeof r === 'string') setError(r);
      else alCambiar(r);
    }
    setOcupado(false);
    alCerrar();
  };

  return (
    <div className="dia-velo" onClick={alCerrar}>
      <section className="dia-cierre" role="dialog" aria-label="Cerrar el día" onClick={(e) => e.stopPropagation()}>
        <button className="dia-cierre__x" onClick={alCerrar} aria-label="Cerrar">
          <X size={16} />
        </button>
        <p className="dia-eyebrow">Cerrar el día</p>
        <h2>{hechas.length ? `Hiciste ${plural(hechas.length, 'cosa', 'cosas')} hoy.` : 'Hoy no marcaste nada como hecho.'}</h2>
        {hechas.length > 0 && (
          <ul className="dia-cierre__hechas">
            {hechas.map((t) => (
              <li key={t.id}>{t.titulo}</li>
            ))}
          </ul>
        )}
        {quedaron.length ? (
          <>
            <p className="dia-cierre__texto">
              {quedaron.length === 1 ? 'Quedó una. ¿La pasamos a mañana?' : `Quedaron ${quedaron.length}. Marca las que pasan a mañana.`}
            </p>
            <ul className="dia-cierre__quedaron">
              {quedaron.map((t) => (
                <li key={t.id}>
                  <label>
                    <input type="checkbox" checked={pasar.has(t.id)} onChange={() => alternar(t.id)} />
                    <span>{t.titulo}</span>
                  </label>
                </li>
              ))}
            </ul>
            {error && <p className="dia-captura__nota dia-captura__nota--mal">{error}</p>}
            <div className="dia-cierre__btns">
              <button className="dia-btn dia-btn--tinta" onClick={() => void pasarAManana()} disabled={ocupado || !pasar.size}>
                {ocupado ? 'Pasando…' : pasar.size === 1 ? 'Pasar 1 a mañana' : `Pasar ${pasar.size} a mañana`}
              </button>
              <button className="dia-btn" onClick={alCerrar}>
                Dejarlas en hoy
              </button>
            </div>
          </>
        ) : (
          <p className="dia-cierre__texto">No quedó nada pendiente. Mañana empiezas limpio.</p>
        )}
      </section>
    </div>
  );
}
