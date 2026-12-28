'use client';

/**
 * ══════════════════════════════════════════════════════════════════════════
 * LA DAILY DE MIA · inicio y cierre de la jornada (21-dic-2026)
 * ══════════════════════════════════════════════════════════════════════════
 *
 * «Una al inicio y otra al término: lo que se hizo, lo pendiente y lo que trabó»
 * (Alvaro). Tres minutos, sin escribir casi nada:
 *
 *   Inicio · «ayer te trabó X, ¿se resolvió?» → lo que trae el día (agenda,
 *            acordado y sin agendar, a quién le toca contestar) → marcar lo que
 *            va hoy (lo demás pasa a mañana) → dictar lo que falte → ▶ escuchar.
 *   Cierre · lo que hiciste (post-its y cifras del día) → lo que quedó, a
 *            mañana → «¿qué te trabó?», dictado, y si hay algo por hacer, post-its.
 *
 * El aviso llega solo a la hora de cada uno (datos 0054, mia_daily_tic): push y,
 * si lo pidió, WhatsApp desde el número de avisos de Vendemia. La voz es la del
 * celular (speechSynthesis), sin IA. Solo «ordenar lo dictado» usa IA
 * (/api/dia/ordenar, el mismo de «Mi día»).
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { ArrowRight, Check, Mic, Pause, Play, Settings2, Square, X } from 'lucide-react';
import { useSesion } from '@/components/panel/Sesion';
import { supabase } from '@/lib/supabase/client';
import { useDictado } from '@/lib/panel/operador/useDictado';
import { cambiarTarea, guardarTarea, leerTareas, type Color, type Tarea, type TipoTarea } from '@/lib/panel/operador/tareas';
import {
  JORNADA_INICIAL,
  abrirDaily,
  asignarTarea,
  decidirPropuesta,
  frasePropuesta,
  priorizarPropuesta,
  guardarJornada,
  leerPropuestas,
  momentoAhora,
  ponerActiva,
  quitarAsignada,
  telefonoWhatsapp,
  terminarDaily,
  whatsappActivo,
  type Abierta,
  type Jornada,
  type Miembro,
  type Momento,
  type MomentoDe,
  type Parte,
  type Propuesta,
} from '@/lib/panel/daily';
import Confirmar from '@/components/panel/Confirmar';
import { useEnviarMensaje } from '@/components/panel/useEnviarMensaje';
import { serif, sans } from '@/components/panel/dia/fuentes';
import './daily.css';

const otroDia = (iso: string, n: number) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const diaCorto = (iso: string) =>
  new Intl.DateTimeFormat('es-PE', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${iso}T12:00:00Z`)).replace(/\./g, '');
const hora12 = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  if (!Number.isFinite(h)) return hhmm;
  return `${h % 12 || 12}${m ? `:${String(m).padStart(2, '0')}` : ''} ${h < 12 ? 'a. m.' : 'p. m.'}`;
};
const plural = (n: number, uno: string, varios: string) => `${n} ${n === 1 ? uno : varios}`;
const juntar = (p: string[]) => (p.length < 2 ? p.join('') : `${p.slice(0, -1).join(', ')} y ${p[p.length - 1]}`);
const alChat = (lead: string) => `/panel/mensajes?lead=${encodeURIComponent(lead)}`;

interface Borrador {
  id: number;
  titulo: string;
  detalle: string;
  fecha: string | null;
  hora: string | null;
  avisoMin: number | null;
  color: Color;
  /** Lo que también saca /api/dia/ordenar (avisos 0009): reunión, llamada o evento, con su duración, lugar e invitados. */
  tipo?: TipoTarea;
  duracionMin?: number | null;
  lugar?: string;
  invitados?: string[];
}
let siguiente = 1;
/** Lo de la reunión, tal como lo ordenó la IA, para guardarlo con el post-it. */
const delEvento = (b: Borrador) => ({ tipo: b.tipo, duracionMin: b.hora ? b.duracionMin ?? null : null, lugar: b.lugar || null, invitados: b.invitados ?? [] });

/** Lo dictado → post-its (la misma IA de «Mi día»). Sin IA o si falla: tal cual. */
async function ordenarDictado(companyId: string, texto: string): Promise<Borrador[]> {
  const tal = (): Borrador[] => [{ id: siguiente++, titulo: texto.slice(0, 120), detalle: texto.length > 120 ? texto : '', fecha: null, hora: null, avisoMin: null, color: 'amarillo' }];
  try {
    const jwt = (await supabase().auth.getSession()).data.session?.access_token;
    const r = await fetch('/api/dia/ordenar', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${jwt ?? ''}` },
      body: JSON.stringify({ company_id: companyId, texto: texto.slice(0, 3000) }),
    });
    const j = (await r.json().catch(() => ({}))) as { status?: string; borradores?: Omit<Borrador, 'id'>[] };
    if (j.status === 'ok' && j.borradores?.length) return j.borradores.map((b) => ({ ...b, id: siguiente++ }));
  } catch {
    /* tal cual */
  }
  return tal();
}

/** Lee en voz alta con la voz del celular. Devuelve si está hablando y cómo parar. */
function useVoz() {
  const [hablando, setHablando] = useState(false);
  const hay = typeof window !== 'undefined' && 'speechSynthesis' in window;
  useEffect(() => () => void (hay && window.speechSynthesis.cancel()), [hay]);
  const decir = (texto: string) => {
    if (!hay) return;
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(texto);
    u.lang = 'es-PE';
    const voz = window.speechSynthesis.getVoices().find((v) => v.lang.toLowerCase().startsWith('es'));
    if (voz) u.voice = voz;
    u.rate = 1.02;
    u.onend = u.onerror = () => setHablando(false);
    setHablando(true);
    window.speechSynthesis.speak(u);
  };
  const parar = () => {
    if (hay) window.speechSynthesis.cancel();
    setHablando(false);
  };
  return { hay, hablando, decir, parar };
}

export default function Daily() {
  const { session, companyId } = useSesion();
  const usuario = session?.user?.id ?? '';
  const params = useSearchParams();
  const pedido = params.get('m');
  const [momento, setMomento] = useState<Momento>(() => (pedido === 'inicio' || pedido === 'cierre' ? pedido : momentoAhora()));
  const [d, setD] = useState<Abierta | null>(null);
  const [tareas, setTareas] = useState<Tarea[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ajustes, setAjustes] = useState(false);
  const [rehacer, setRehacer] = useState(false);
  const [propuestas, setPropuestas] = useState<Propuesta[]>([]);
  const [waNegocio, setWaNegocio] = useState<boolean | null>(null);

  useEffect(() => {
    if (pedido === 'inicio' || pedido === 'cierre') setMomento(pedido);
  }, [pedido]);
  useEffect(() => {
    if (companyId) void whatsappActivo(companyId).then(setWaNegocio);
  }, [companyId]);

  const cargar = useCallback(async () => {
    if (!companyId) return;
    setError(null);
    const [a, t, p] = await Promise.all([abrirDaily(companyId, momento), leerTareas(companyId, true), leerPropuestas(companyId)]);
    setPropuestas(p);
    if (typeof a === 'string') setError(a);
    else setD(a);
    if (typeof t === 'string') setError((e) => e ?? t);
    else setTareas(t);
  }, [companyId, momento]);
  useEffect(() => {
    setD(null);
    setRehacer(false);
    void cargar();
  }, [cargar]);

  if (!companyId) return null;
  const nombre = d?.nombre ? `, ${d.nombre}` : '';
  // Lo de Mia y el equipo van en la columna de la izquierda (en la computadora, la daily va en dos columnas).
  const mia = propuestas.length > 0 && (
    <MiaHizo
      lista={propuestas}
      alCambiar={async () => {
        const [p, t] = await Promise.all([leerPropuestas(companyId), leerTareas(companyId, true)]);
        setPropuestas(p);
        if (typeof t !== 'string') setTareas(t);
      }}
    />
  );
  const equipo = d && d.equipo.length > 0 && <Equipo companyId={companyId} momento={momento} d={d} alCambiar={cargar} />;

  return (
    <div className={`dly ${serif.variable} ${sans.variable}`}>
      <header className="dly-cab">
        <div className="dly-cab__fila">
          <nav className="dly-momentos" aria-label="Momento de la daily">
            {(['inicio', 'cierre'] as Momento[]).map((m) => (
              <button key={m} className={m === momento ? 'is-on' : ''} onClick={() => setMomento(m)} aria-pressed={m === momento}>
                {m === 'inicio' ? 'Inicio del día' : 'Cierre del día'}
              </button>
            ))}
          </nav>
          <button className="dly-icono" onClick={() => setAjustes(true)} aria-label="Cómo te aviso" title="Cómo te aviso">
            <Settings2 size={17} strokeWidth={1.6} />
          </button>
        </div>
        <h1>{momento === 'inicio' ? `Armemos el día${nombre}` : `¿Cómo te fue hoy${nombre}?`}</h1>
        <p className="dly-sub">
          {momento === 'inicio'
            ? 'Tres minutos: ves lo que trae el día, eliges lo que va y arrancas.'
            : 'Tres minutos: lo que salió, lo que pasa a mañana y si algo te trabó.'}
        </p>
      </header>

      {error && <div className="dly-error">{error}</div>}

      {d && !d.jornada && (
        <Activar
          alActivar={async () => {
            const e = await guardarJornada(companyId, usuario, JORNADA_INICIAL);
            if (e) setError(e);
            else void cargar();
          }}
          alCambiar={() => setAjustes(true)}
        />
      )}
      {d?.jornada && !d.jornada.activa && (
        <p className="dly-nota">
          {d.jornada.bloqueada ? (
            'Tu daily la apagó el dueño o un administrador: no te aviso. Solo ellos la vuelven a encender.'
          ) : (
            <>
              La daily está apagada: no te aviso.{' '}
              <button className="dly-enlace" onClick={() => setAjustes(true)}>
                Encenderla
              </button>
            </>
          )}
        </p>
      )}

      {!d || !tareas ? (
        <>
          {mia}
          {!error && <div className="dly-cargando">Abriendo tu daily…</div>}
        </>
      ) : d.estado === 'hecha' && !rehacer ? (
        <>
          {mia}
          <YaHecha momento={momento} parte={d.parte} alRehacer={() => setRehacer(true)} />
          {equipo}
        </>
      ) : momento === 'inicio' ? (
        <Inicio key={`i${d.hoy}`} companyId={companyId} d={d} tareas={tareas} alTerminar={() => void cargar()} mia={mia} equipo={equipo} />
      ) : (
        <Cierre key={`c${d.hoy}`} companyId={companyId} d={d} tareas={tareas} alTerminar={() => void cargar()} mia={mia} equipo={equipo} />
      )}

      {ajustes && (
        <Ajustes
          inicial={d?.jornada ?? JORNADA_INICIAL}
          nueva={!d?.jornada}
          waNegocio={waNegocio}
          alGuardar={async (j) => {
            const e = await guardarJornada(companyId, usuario, j);
            if (e) return e;
            setAjustes(false);
            void cargar();
            return null;
          }}
          alCerrar={() => setAjustes(false)}
        />
      )}
    </div>
  );
}

/* ── Lo que Mia hizo sola y lo que espera tu OK (datos 0055) ─────────────── */

function MiaHizo({ lista, alCambiar }: { lista: Propuesta[]; alCambiar: () => Promise<void> }) {
  const [ocupado, setOcupado] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [porDescartar, setPorDescartar] = useState<Propuesta | null>(null);
  /** R4: el texto, por si lo cambian antes de enviar. */
  const [textos, setTextos] = useState<Record<string, string>>({});
  const { enviar } = useEnviarMensaje();
  const pendientes = lista.filter((p) => p.estado === 'pendiente');

  const enviarSeguimiento = async (p: Propuesta) => {
    const texto = (textos[p.id] ?? p.texto).trim();
    if (!texto || !p.leadId) return;
    setOcupado(p.id);
    setError(null);
    const r = await enviar({ lead_id: p.leadId }, texto, null, `Enviado a ${p.titulo}`);
    if (!r) {
      // Sin confirmación puede que igual salga (el bot tarda): mejor mirar el chat que reenviar.
      setError(`No se confirmó el envío a ${p.titulo}. Mira su chat antes de volver a mandarlo.`);
      setOcupado(null);
      return;
    }
    await decidirPropuesta(p.id, 'aceptar');
    await alCambiar();
    setOcupado(null);
  };
  const hechas = lista.filter((p) => p.estado !== 'pendiente');

  /** Datos 0058: la cola sale en orden de prioridad; esto la sube o la baja. */
  const priorizar = async (p: Propuesta) => {
    setOcupado(p.id);
    setError(null);
    const e = await priorizarPropuesta(p.id, !p.prioridad);
    if (e) setError(e);
    await alCambiar();
    setOcupado(null);
  };

  const decidir = async (p: Propuesta, accion: 'aceptar' | 'descartar' | 'deshacer') => {
    setOcupado(p.id);
    setError(null);
    const r = await decidirPropuesta(p.id, accion);
    if (!['aceptada', 'descartada', 'deshecha', 'vencida', 'hecha', 'pendiente'].includes(r)) setError(r);
    await alCambiar();
    setOcupado(null);
  };

  return (
    <section className="dly-bloque dly-mia">
      <p className="dly-eyebrow">Mia</p>
      {pendientes.length > 0 && (
        <ul className="dly-lista">
          {pendientes.map((p) => (
            <li key={p.id}>
              <span>
                {frasePropuesta(p)}
                {p.prioridad && <small className="dly-mia__primero">Primero · {p.marca || 'lo subiste tú'}</small>}
                {p.motivo && <small>{p.motivo}</small>}
                {p.tipo === 'mensaje' && (
                  <textarea
                    className="dly-mia__texto"
                    value={textos[p.id] ?? p.texto}
                    rows={3}
                    maxLength={1000}
                    onChange={(e) => setTextos((t) => ({ ...t, [p.id]: e.target.value }))}
                    aria-label={`Mensaje para ${p.titulo}`}
                  />
                )}
                {p.leadId && (
                  <Link className="dly-enlace" href={`/panel/mensajes?lead=${encodeURIComponent(p.leadId)}`}>
                    Ver chat
                  </Link>
                )}
                {p.tipo === 'mensaje' && (
                  <button className="dly-enlace" disabled={ocupado === p.id} onClick={() => void priorizar(p)}>
                    {p.prioridad ? 'Quitar de primero' : 'Poner primero'}
                  </button>
                )}
              </span>
              {p.tipo === 'mensaje' ? (
                <span className="dly-mia__btns">
                  <button className="dly-btn dly-btn--tinta" disabled={ocupado === p.id || !(textos[p.id] ?? p.texto).trim()} onClick={() => void enviarSeguimiento(p)}>
                    {ocupado === p.id ? 'Enviando…' : 'Enviar por WhatsApp'}
                  </button>
                  <button className="dly-btn" disabled={ocupado === p.id} onClick={() => void decidir(p, 'descartar')}>
                    No
                  </button>
                </span>
              ) : (
              <span className="dly-mia__btns">
                <button
                  className={`dly-btn ${p.critica ? 'dly-btn--peligro' : 'dly-btn--tinta'}`}
                  disabled={ocupado === p.id}
                  onClick={() => (p.regla === 'R5' ? setPorDescartar(p) : void decidir(p, 'aceptar'))}
                >
                  {p.regla === 'R5' ? 'Descartar' : 'Sí'}
                </button>
                <button className="dly-btn" disabled={ocupado === p.id} onClick={() => void decidir(p, 'descartar')}>
                  {p.regla === 'R5' ? 'Dejarlo' : 'No'}
                </button>
              </span>
              )}
            </li>
          ))}
        </ul>
      )}
      {hechas.length > 0 && (
        <>
          {pendientes.length > 0 && <p className="dly-grupo__titulo">Lo que hice sola</p>}
          <ul className="dly-lista dly-lista--mia">
            {hechas.map((p) => (
              <li key={p.id}>
                <span>
                  {frasePropuesta(p)}
                  {p.motivo && <small>{p.motivo}</small>}
                </span>
                <button className="dly-enlace" disabled={ocupado === p.id} onClick={() => void decidir(p, 'deshacer')}>
                  Deshacer
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      {error && <div className="dly-error">{error}</div>}
      {porDescartar && (
        <Confirmar
          titulo={`¿Descartar a ${porDescartar.titulo}?`}
          detalle="Pasa a «No le interesa» y sale de tus pendientes. Vuelve solo si te escribe."
          textoConfirmar="Descartar"
          textoCerrar="Cancelar"
          peligro
          ocupado={ocupado === porDescartar.id}
          alConfirmar={async () => {
            await decidir(porDescartar, 'aceptar');
            setPorDescartar(null);
          }}
          alCerrar={() => setPorDescartar(null)}
        />
      )}
    </section>
  );
}

/* ── Tu equipo (datos 0057): solo para el dueño y el admin ─────────────── */

/** «mar 23 dic, 9 a. m.», en hora de Lima. */
const cuandoLima = (iso: string) =>
  new Intl.DateTimeFormat('es-PE', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'America/Lima' })
    .format(new Date(iso))
    .replace(/\./g, '')
    .replace(':00', '');

type CuandoTarea = 'hora' | 'manana' | 'sin' | 'otro';

function estadoDe(p: Miembro, m: MomentoDe | null, deHoy: boolean): { texto: string; tono: '' | 'ok' | 'falta' } {
  if (!p.conDaily) return { texto: 'Daily apagada', tono: '' };
  if (!m) return { texto: deHoy ? 'Todavía no cierra' : 'No tuvo cierre', tono: 'falta' };
  if (m.estado === 'hecha') return { texto: deHoy ? 'Cerró su día' : 'Cerró', tono: 'ok' };
  if (m.estado === 'saltada') return { texto: 'No se conectó', tono: 'falta' };
  return { texto: 'Todavía no cierra', tono: 'falta' };
}

const primeros = (l: string[], n = 3) => (l.length <= n ? juntar(l) : `${l.slice(0, n).join(', ')} y ${plural(l.length - n, 'más', 'más')}`);

function Equipo({ companyId, momento, d, alCambiar }: { companyId: string; momento: Momento; d: Abierta; alCambiar: () => Promise<void> }) {
  const [abierto, setAbierto] = useState<string | null>(null);
  const [texto, setTexto] = useState('');
  const [cuando, setCuando] = useState<CuandoTarea>(momento === 'inicio' ? 'hora' : 'manana');
  const [otro, setOtro] = useState('');
  const [ocupado, setOcupado] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const ayerIso = otroDia(d.hoy, -1);
  const sinDaily = d.equipo.filter((p) => !p.conDaily).map((p) => p.nombre);

  const abrir = (id: string) => {
    setAbierto((a) => (a === id ? null : id));
    setTexto('');
    setOtro('');
    setError(null);
  };

  const fecha = (): Date | null | 'mal' => {
    if (cuando === 'sin') return null;
    if (cuando === 'manana') return new Date(`${otroDia(d.hoy, 1)}T09:00:00-05:00`);
    if (cuando === 'hora') return new Date(Math.ceil((Date.now() + 3600_000) / 1800_000) * 1800_000);
    return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(otro) ? new Date(`${otro}:00-05:00`) : 'mal';
  };

  const dejar = async (p: Miembro) => {
    const cu = fecha();
    if (cu === 'mal') {
      setError('Elige el día y la hora.');
      return;
    }
    setOcupado(p.id);
    setError(null);
    const e = await asignarTarea(companyId, p.id, texto.trim(), cu);
    if (e) setError(e);
    else {
      setAbierto(null);
      await alCambiar();
    }
    setOcupado(null);
  };

  const quitar = async (id: string) => {
    setOcupado(id);
    setError(null);
    const e = await quitarAsignada(id);
    if (e) setError(e);
    await alCambiar();
    setOcupado(null);
  };

  /** Datos 0060: encender o apagar su daily y lo que Mia le propone. */
  const encender = async (p: Miembro) => {
    setOcupado(`on:${p.id}`);
    setError(null);
    const e = await ponerActiva(companyId, p.id, !p.conDaily);
    if (e) setError(e);
    await alCambiar();
    setOcupado(null);
  };

  return (
    <section className="dly-bloque dly-equipo">
      <h2 className="dly-h2">
        Tu equipo
        <em>{momento === 'inicio' ? 'Cómo cerraron su último día' : 'Cómo les fue hoy'}</em>
      </h2>
      <ul className="dly-equipo__lista">
        {d.equipo.map((p) => {
          const m = momento === 'inicio' ? p.ayer : p.cierre;
          const est = estadoDe(p, m, momento === 'cierre');
          const parte = m?.estado === 'hecha' ? m.parte : null;
          const otroDiaQue = momento === 'inicio' && p.ayer && p.ayer.fecha !== ayerIso ? `El ${diaCorto(p.ayer.fecha)}: ` : '';
          const plan = p.inicio?.estado === 'hecha' ? p.inicio.parte.plan ?? [] : [];
          return (
            <li key={p.id} className="dly-persona">
              <div className="dly-persona__cab">
                <span className="dly-persona__nombre">{p.nombre}</span>
                <span className={`dly-estado ${est.tono ? `dly-estado--${est.tono}` : ''}`}>{est.texto}</span>
              </div>
              <label className="dly-persona__mia" title="Su daily y lo que Mia le propone: seguimientos a clientes, contestar, preparar. Apagada, lo de sus contactos te llega a ti. Si se la apagas tú, solo tú o un admin la vuelven a encender.">
                <input type="checkbox" checked={p.conDaily} disabled={ocupado === `on:${p.id}`} onChange={() => void encender(p)} />
                {p.conDaily ? 'Mia trabaja con esta persona' : 'Mia no le propone nada'}
              </label>
              {parte?.hecho && parte.hecho.length > 0 && (
                <p>
                  {otroDiaQue}
                  <b>Hizo</b> {primeros(parte.hecho)}.
                </p>
              )}
              {parte?.quedo && parte.quedo.length > 0 && (
                <p>
                  <b>Le quedó</b> {primeros(parte.quedo)}.
                </p>
              )}
              {parte?.trabas && <p className="dly-traba">«{parte.trabas}»</p>}
              {momento === 'cierre' && plan.length > 0 && !parte && (
                <p>
                  <b>Esta mañana eligió</b> {primeros(plan)}.
                </p>
              )}
              {momento === 'inicio' && plan.length > 0 && (
                <p>
                  <b>Hoy va con</b> {primeros(plan)}.
                </p>
              )}
              {p.asignadas.length > 0 && (
                <ul className="dly-asignadas" aria-label={`Lo que le dejaste a ${p.nombre}`}>
                  {p.asignadas.map((t) => (
                    <li key={t.id} className={t.hecho ? 'is-hecha' : ''}>
                      <span>
                        {t.hecho && <Check size={13} strokeWidth={2} aria-label="Hecha" />} {t.titulo}
                        {!t.hecho && t.cuando && <small> · {cuandoLima(t.cuando)}</small>}
                      </span>
                      {!t.hecho && (
                        <button className="dly-icono dly-icono--chico" disabled={ocupado === t.id} onClick={() => void quitar(t.id)}
                          aria-label={`Quitar «${t.titulo}»`} title="Quitársela">
                          <X size={13} />
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              {abierto === p.id ? (
                <div className="dly-asignar">
                  <input
                    className="dly-input"
                    value={texto}
                    maxLength={120}
                    autoFocus
                    placeholder="Qué le dejas: «Llamar a Nancy por la cotización»"
                    onChange={(e) => setTexto(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && texto.trim() && void dejar(p)}
                    aria-label={`Tarea para ${p.nombre}`}
                  />
                  <Opciones<CuandoTarea>
                    valor={cuando}
                    opciones={[
                      { v: 'hora', t: 'En 1 hora' },
                      { v: 'manana', t: 'Mañana 9 a. m.' },
                      { v: 'sin', t: 'Sin hora' },
                    ]}
                    alElegir={setCuando}
                    otro={
                      <input type="datetime-local" value={otro} aria-label="Otro día y hora"
                        onFocus={() => setCuando('otro')} onChange={(e) => { setOtro(e.target.value); setCuando('otro'); }} />
                    }
                  />
                  <div className="dly-botones">
                    <button className="dly-btn dly-btn--tinta" disabled={!texto.trim() || ocupado === p.id} onClick={() => void dejar(p)}>
                      {ocupado === p.id ? 'Dejándosela…' : 'Dejársela'}
                    </button>
                    <button className="dly-btn" onClick={() => setAbierto(null)}>
                      Cancelar
                    </button>
                  </div>
                  <small className="dly-nota">Le llega al celular y la ve en su día. Te aviso cuando la termine.</small>
                </div>
              ) : (
                <button className="dly-enlace dly-persona__acc" onClick={() => abrir(p.id)}>
                  Dejarle una tarea
                </button>
              )}
            </li>
          );
        })}
      </ul>
      {sinDaily.length > 0 && (
        <p className="dly-nota">
          {juntar(sinDaily)} {sinDaily.length === 1 ? 'tiene' : 'tienen'} la daily apagada: no le llegan avisos ni seguimientos, y lo de sus contactos te llega a ti.
          Las tareas que le dejes igual le aparecen en su día.
        </p>
      )}
      {error && <div className="dly-error">{error}</div>}
    </section>
  );
}

/* ── La primera vez ──────────────────────────────────────────────────────── */

function Activar({ alActivar, alCambiar }: { alActivar: () => Promise<void>; alCambiar: () => void }) {
  const [ocupado, setOcupado] = useState(false);
  return (
    <section className="dly-activar">
      <p>
        Te llamo a la daily dos veces al día: a las <b>9 a. m.</b> para armar el día y a las <b>6:30 p. m.</b> para cerrarlo, de lunes a sábado. Te
        aviso al celular, te recuerdo una vez, y si en 2 horas no entras, lo dejo pasar.
      </p>
      <div className="dly-botones">
        <button
          className="dly-btn dly-btn--tinta"
          disabled={ocupado}
          onClick={async () => {
            setOcupado(true);
            await alActivar();
            setOcupado(false);
          }}
        >
          {ocupado ? 'Activando…' : 'Activar con estos horarios'}
        </button>
        <button className="dly-btn" onClick={alCambiar}>
          Cambiar horarios
        </button>
      </div>
    </section>
  );
}

/* ── Ya la hizo hoy ──────────────────────────────────────────────────────── */

function YaHecha({ momento, parte, alRehacer }: { momento: Momento; parte: Parte; alRehacer: () => void }) {
  const items = momento === 'inicio' ? parte.plan ?? [] : parte.hecho ?? [];
  return (
    <section className="dly-hecha">
      <p className="dly-eyebrow">{momento === 'inicio' ? 'Ya armaste el día' : 'Ya cerraste el día'}</p>
      {items.length > 0 ? (
        <ul className="dly-lista dly-lista--simple">
          {items.map((t, i) => (
            <li key={i}>{t}</li>
          ))}
        </ul>
      ) : (
        <p className="dly-texto">{momento === 'inicio' ? 'Sin cosas elegidas.' : 'Sin cosas marcadas como hechas.'}</p>
      )}
      {momento === 'cierre' && parte.trabas && <p className="dly-texto">Te trabó: «{parte.trabas}»</p>}
      <div className="dly-botones">
        <Link className="dly-btn dly-btn--tinta" href="/panel/dia">
          Ir a Mi día <ArrowRight size={14} strokeWidth={1.8} />
        </Link>
        <button className="dly-btn" onClick={alRehacer}>
          Hacerla de nuevo
        </button>
      </div>
    </section>
  );
}

/* ── Dictar o escribir (lo usan los dos momentos) ────────────────────────── */

function Dictar({
  valor,
  alCambiar,
  alTerminar,
  placeholder,
  ocupado,
}: {
  valor: string;
  alCambiar: (t: string) => void;
  alTerminar?: (t: string) => void;
  placeholder: string;
  ocupado?: boolean;
}) {
  const caja = useRef<HTMLTextAreaElement>(null);
  const dictado = useDictado(
    (dicho) => {
      const junto = valor.trim() ? `${valor.trim()} ${dicho}` : dicho;
      alCambiar(junto);
      alTerminar?.(junto);
    },
    () => caja.current?.focus(),
  );
  return (
    <div className="dly-dictar">
      <textarea
        ref={caja}
        rows={2}
        value={dictado.escuchando ? dictado.parcial : valor}
        readOnly={dictado.escuchando || ocupado}
        onChange={(e) => alCambiar(e.target.value)}
        placeholder={dictado.escuchando ? 'Te escucho. Toca ■ cuando termines.' : placeholder}
      />
      {dictado.escuchando ? (
        <div className="dly-dictar__btns">
          <button className="dly-mic" onClick={dictado.cancelar} aria-label="Cancelar el dictado">
            <X size={17} strokeWidth={1.6} />
          </button>
          <button className="dly-mic is-on" onClick={dictado.terminar} aria-label="Terminar de dictar">
            <Square size={14} fill="currentColor" />
          </button>
        </div>
      ) : (
        <button className="dly-mic" onClick={dictado.empezar} aria-label="Dictar" disabled={ocupado}>
          <Mic size={18} strokeWidth={1.6} />
        </button>
      )}
      {dictado.aviso && (
        <button className="dly-nota dly-nota--boton" onClick={dictado.quitarAviso}>
          {dictado.aviso}
        </button>
      )}
    </div>
  );
}

function Borradores({ lista, alQuitar, nota }: { lista: Borrador[]; alQuitar: (id: number) => void; nota: (b: Borrador) => string }) {
  if (!lista.length) return null;
  return (
    <ul className="dly-borradores">
      {lista.map((b) => (
        <li key={b.id} className={`dly-borrador dly-pi--${b.color}`}>
          <span>{b.titulo}</span>
          <small>{nota(b)}</small>
          <button onClick={() => alQuitar(b.id)} aria-label={`Quitar «${b.titulo}»`}>
            <X size={13} />
          </button>
        </li>
      ))}
    </ul>
  );
}

function Escuchar({ texto }: { texto: () => string }) {
  const voz = useVoz();
  if (!voz.hay) return null;
  return (
    <button className="dly-btn" onClick={() => (voz.hablando ? voz.parar() : voz.decir(texto()))}>
      {voz.hablando ? <Pause size={14} strokeWidth={1.8} /> : <Play size={14} strokeWidth={1.8} />}
      {voz.hablando ? 'Parar' : 'Escucharlo'}
    </button>
  );
}

/* ── Inicio del día ──────────────────────────────────────────────────────── */

function Inicio({ companyId, d, tareas, alTerminar, mia, equipo }: { companyId: string; d: Abierta; tareas: Tarea[]; alTerminar: () => void; mia?: ReactNode; equipo?: ReactNode }) {
  const hoy = d.hoy;
  const manana = otroDia(hoy, 1);
  const delDia = useMemo(() => tareas.filter((t) => !t.hecha && t.fecha && t.fecha <= hoy), [tareas, hoy]);
  const sinFecha = useMemo(() => tareas.filter((t) => !t.hecha && !t.fecha).slice(0, 6), [tareas]);
  const [elegidas, setElegidas] = useState<Set<string>>(() => new Set(delDia.map((t) => t.id)));
  const [resuelto, setResuelto] = useState<boolean | null>(null);
  const [texto, setTexto] = useState('');
  const [borradores, setBorradores] = useState<Borrador[]>([]);
  const [ordenando, setOrdenando] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [listo, setListo] = useState<string[] | null>(null);
  const traba = d.ayer?.parte.trabas?.trim();

  const alternar = (id: string) =>
    setElegidas((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  const ordenar = async (t: string) => {
    const limpio = t.trim();
    if (!limpio || ordenando) return;
    setOrdenando(true);
    const nuevos = await ordenarDictado(companyId, limpio);
    setBorradores((b) => [...b, ...nuevos]);
    setTexto('');
    setOrdenando(false);
  };

  const sigueTrabado = async () => {
    setResuelto(false);
    if (!traba) return;
    const r = await guardarTarea(companyId, { titulo: `Destrabar: ${traba}`.slice(0, 120), detalle: traba, color: 'rojo', fecha: hoy, hora: null, avisoMin: null });
    if (typeof r === 'string') setError(r);
  };

  const n = elegidas.size + borradores.length;
  const cuenta =
    n === 0 ? 'Marca lo que va hoy.' : n > 6 ? `Son ${n}: es mucho para un día. Lo ideal son de 3 a 6.` : `${plural(n, 'cosa', 'cosas')} para hoy.`;

  const plan = () => [
    ...[...delDia, ...sinFecha].filter((t) => elegidas.has(t.id)).map((t) => t.titulo),
    ...borradores.filter((b) => !b.fecha || b.fecha === hoy).map((b) => b.titulo),
  ];

  const enVoz = () => {
    const p: string[] = [];
    if (d.citas.length) p.push(`Hoy tienes ${plural(d.citas.length, 'cosa', 'cosas')} en la agenda: ${juntar(d.citas.slice(0, 4).map((c) => `${hora12(c.hora)}, ${c.servicio || 'cita'} con ${c.cliente}`))}.`);
    const lo = plan();
    if (lo.length) p.push(`Lo de hoy: ${juntar(lo.map((t, i) => `${i + 1}, ${t}`))}.`);
    if (d.contestar.length) p.push(`Te toca contestar a ${juntar(d.contestar.slice(0, 3).map((c) => c.nombre))}.`);
    if (d.sinAgendar.length) p.push(`Ojo: ${juntar(d.sinAgendar.map((s) => s.nombre))} ${d.sinAgendar.length === 1 ? 'quedó' : 'quedaron'} en algo con fecha y no está en la agenda.`);
    return p.join(' ') || 'Hoy la agenda está libre. Elige lo importante y arranca.';
  };

  const terminar = async () => {
    setOcupado(true);
    setError(null);
    let fallo: string | null = null;
    for (const t of [...delDia, ...sinFecha]) {
      const va = elegidas.has(t.id);
      const r = va && t.fecha !== hoy ? await cambiarTarea(t, { fecha: hoy }) : !va && t.fecha ? await cambiarTarea(t, { fecha: manana }) : null;
      if (typeof r === 'string') fallo = r;
    }
    for (const b of borradores) {
      const fecha = b.fecha ?? hoy;
      const r = await guardarTarea(companyId, { titulo: b.titulo, detalle: b.detalle, color: b.color, fecha, hora: b.hora, avisoMin: b.hora ? b.avisoMin ?? 60 : null, ...delEvento(b) });
      if (typeof r === 'string') fallo = r;
    }
    const lo = plan();
    const e = await terminarDaily(companyId, 'inicio', { plan: lo, resuelto });
    setOcupado(false);
    if (e || fallo) setError(e ?? fallo);
    else setListo(lo);
  };

  if (listo) {
    return (
      <>
      {mia}
      <section className="dly-hecha">
        <p className="dly-eyebrow">Listo</p>
        <h2>{listo.length ? `Tu día quedó armado: ${plural(listo.length, 'cosa', 'cosas')}.` : 'Día sin pendientes. Aprovéchalo.'}</h2>
        <p className="dly-texto">Lo que tenga hora te aviso antes. A la tarde lo cerramos juntos.</p>
        <div className="dly-botones">
          <Link className="dly-btn dly-btn--tinta" href="/panel/dia">
            Ir a Mi día <ArrowRight size={14} strokeWidth={1.8} />
          </Link>
          <button className="dly-btn" onClick={alTerminar}>
            Ver la daily
          </button>
        </div>
      </section>
      {equipo}
      </>
    );
  }

  return (
    <>
      <div className="dly-columnas">
      <div className="dly-col dly-col--izq">
      {traba && (
        <section className="dly-bloque dly-bloque--ayer">
          <p className="dly-eyebrow">Ayer</p>
          <p className="dly-texto">
            Te trabó: «{traba}». ¿Se resolvió?
          </p>
          {resuelto === null ? (
            <div className="dly-botones">
              <button className="dly-btn" onClick={() => setResuelto(true)}>
                Sí, ya
              </button>
              <button className="dly-btn" onClick={() => void sigueTrabado()}>
                Sigue igual
              </button>
            </div>
          ) : (
            <p className="dly-nota">{resuelto ? 'Bien. Uno menos.' : 'Te dejé un post-it rojo para hoy: «Destrabar».'}</p>
          )}
        </section>
      )}
      {mia}

      <section className="dly-bloque">
        <p className="dly-eyebrow">Lo que trae el día</p>
        {d.citas.length === 0 && d.sinAgendar.length === 0 && d.contestar.length === 0 && (
          <p className="dly-texto">Agenda libre y ningún chat esperando respuesta.</p>
        )}
        {d.citas.length > 0 && (
          <ul className="dly-lista">
            {d.citas.map((c, i) => (
              <li key={i}>
                <span className="dly-hora">{hora12(c.hora)}</span>
                <span>
                  {c.servicio || 'Cita'} · {c.cliente}
                </span>
              </li>
            ))}
          </ul>
        )}
        {d.sinAgendar.length > 0 && (
          <div className="dly-grupo">
            <p className="dly-grupo__titulo">Quedaron en algo y no está en la agenda</p>
            <ul className="dly-lista">
              {d.sinAgendar.map((s) => (
                <li key={s.leadId}>
                  <span>
                    {s.nombre}: {s.que || 'cita'} el {diaCorto(s.fecha)}
                    {s.hora ? ` a las ${hora12(s.hora)}` : ''}
                  </span>
                  <Link className="dly-enlace" href={alChat(s.leadId)}>
                    Ver chat
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        )}
        {d.contestar.length > 0 && (
          <div className="dly-grupo">
            <p className="dly-grupo__titulo">Te toca contestar</p>
            <ul className="dly-lista">
              {d.contestar.map((c) => (
                <li key={c.leadId}>
                  <span>
                    <b>{c.nombre}</b> <small>{c.quedo}</small>
                  </span>
                  <Link className="dly-enlace" href={alChat(c.leadId)}>
                    Contestar
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>
      {equipo}
      </div>

      <div className="dly-col dly-col--der">
      <section className="dly-bloque">
        <p className="dly-eyebrow">¿Qué va hoy?</p>
        {delDia.length + sinFecha.length === 0 ? (
          <p className="dly-texto">No tienes post-its para hoy. Dicta abajo lo que tienes en la cabeza.</p>
        ) : (
          <>
            <ul className="dly-checks">
              {[...delDia, ...sinFecha].map((t) => (
                <li key={t.id}>
                  <label>
                    <input type="checkbox" checked={elegidas.has(t.id)} onChange={() => alternar(t.id)} />
                    <span>{t.titulo}</span>
                    {t.fecha && t.fecha < hoy ? <small className="dly-atrasado">del {diaCorto(t.fecha)}</small> : !t.fecha ? <small>sin día</small> : t.hora ? <small>{hora12(t.hora)}</small> : null}
                  </label>
                </li>
              ))}
            </ul>
            <p className="dly-nota">{cuenta} Lo que no marques de hoy pasa a mañana.</p>
          </>
        )}
      </section>

      <section className="dly-bloque">
        <p className="dly-eyebrow">¿Algo más?</p>
        <Dictar
          valor={texto}
          alCambiar={setTexto}
          alTerminar={(t) => void ordenar(t)}
          ocupado={ordenando}
          placeholder="«Hoy llamo a Nancy por la demo y a las 4 paso por el banco»"
        />
        {texto.trim() && !ordenando && (
          <button className="dly-btn" onClick={() => void ordenar(texto)}>
            Ordenar en post-its
          </button>
        )}
        {ordenando && <p className="dly-nota">Separando lo que dijiste en post-its…</p>}
        <Borradores
          lista={borradores}
          alQuitar={(id) => setBorradores((l) => l.filter((b) => b.id !== id))}
          nota={(b) => (b.fecha && b.fecha !== hoy ? diaCorto(b.fecha) : 'hoy') + (b.hora ? ` · ${hora12(b.hora)}` : '')}
        />
      </section>
      {error && <div className="dly-error">{error}</div>}
      <div className="dly-pie">
        <button className="dly-btn dly-btn--tinta dly-btn--grande" onClick={() => void terminar()} disabled={ocupado}>
          <Check size={15} strokeWidth={1.8} /> {ocupado ? 'Guardando…' : 'Listo, a trabajar'}
        </button>
        <Escuchar texto={enVoz} />
      </div>
      </div>
      </div>
    </>
  );
}

/* ── Cierre del día ──────────────────────────────────────────────────────── */

function Cierre({ companyId, d, tareas, alTerminar, mia, equipo }: { companyId: string; d: Abierta; tareas: Tarea[]; alTerminar: () => void; mia?: ReactNode; equipo?: ReactNode }) {
  const hoy = d.hoy;
  const manana = otroDia(hoy, 1);
  const hechas = useMemo(() => tareas.filter((t) => t.hecha && t.hechaEl === hoy), [tareas, hoy]);
  const quedaron = useMemo(() => tareas.filter((t) => !t.hecha && t.fecha && t.fecha <= hoy), [tareas, hoy]);
  const [pasar, setPasar] = useState<Set<string>>(() => new Set(quedaron.map((t) => t.id)));
  const [trabas, setTrabas] = useState('');
  const [borradores, setBorradores] = useState<Borrador[]>([]);
  const [ordenando, setOrdenando] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [listo, setListo] = useState(false);

  const planeado = d.plan?.plan ?? [];
  const cumplidas = planeado.filter((p) => hechas.some((h) => h.titulo === p)).length;
  const c = d.cifras;
  const cifras = [
    c.enviados ? plural(c.enviados, 'mensaje enviado', 'mensajes enviados') : '',
    c.atendidas ? plural(c.atendidas, 'cita atendida', 'citas atendidas') : '',
    c.nuevos ? plural(c.nuevos, 'contacto nuevo', 'contactos nuevos') : '',
  ].filter(Boolean);

  const alternar = (id: string) =>
    setPasar((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  const aPostits = async () => {
    const limpio = trabas.trim();
    if (!limpio || ordenando) return;
    setOrdenando(true);
    const nuevos = await ordenarDictado(companyId, `Para mañana, lo que hay que hacer por esto: ${limpio}`);
    setBorradores(nuevos.map((b) => ({ ...b, fecha: b.fecha && b.fecha > hoy ? b.fecha : manana })));
    setOrdenando(false);
  };

  const enVoz = () => {
    const p: string[] = [];
    p.push(hechas.length ? `Hoy hiciste ${plural(hechas.length, 'cosa', 'cosas')}.` : 'Hoy no marcaste nada como hecho.');
    if (cifras.length) p.push(`Además: ${juntar(cifras)}.`);
    if (pasar.size) p.push(`Paso ${plural(pasar.size, 'pendiente', 'pendientes')} a mañana.`);
    if (trabas.trim()) p.push(`Lo que te trabó: ${trabas.trim()}.`);
    return p.join(' ');
  };

  const terminar = async () => {
    setOcupado(true);
    setError(null);
    let fallo: string | null = null;
    for (const t of quedaron.filter((x) => pasar.has(x.id))) {
      const r = await cambiarTarea(t, { fecha: manana });
      if (typeof r === 'string') fallo = r;
    }
    for (const b of borradores) {
      const r = await guardarTarea(companyId, { titulo: b.titulo, detalle: b.detalle, color: b.color, fecha: b.fecha ?? manana, hora: b.hora, avisoMin: b.hora ? b.avisoMin ?? 60 : null, ...delEvento(b) });
      if (typeof r === 'string') fallo = r;
    }
    const e = await terminarDaily(companyId, 'cierre', {
      hecho: hechas.map((t) => t.titulo),
      quedo: quedaron.filter((x) => pasar.has(x.id)).map((t) => t.titulo),
      trabas: trabas.trim().slice(0, 1500) || undefined,
      cifras: d.cifras,
    });
    setOcupado(false);
    if (e || fallo) setError(e ?? fallo);
    else setListo(true);
  };

  if (listo) {
    return (
      <>
      {mia}
      <section className="dly-hecha">
        <p className="dly-eyebrow">Día cerrado</p>
        <h2>{pasar.size ? `Mañana empiezas con ${plural(pasar.size, 'pendiente', 'pendientes')}.` : 'Mañana empiezas limpio.'}</h2>
        <p className="dly-texto">{trabas.trim() ? 'Mañana te pregunto si lo que te trabó se resolvió.' : 'Descansa.'}</p>
        <div className="dly-botones">
          <Link className="dly-btn dly-btn--tinta" href="/panel/dia">
            Ir a Mi día <ArrowRight size={14} strokeWidth={1.8} />
          </Link>
          <button className="dly-btn" onClick={alTerminar}>
            Ver la daily
          </button>
        </div>
      </section>
      {equipo}
      </>
    );
  }

  return (
    <>
      <div className="dly-columnas">
      <div className="dly-col dly-col--izq">
      <section className="dly-bloque">
        <p className="dly-eyebrow">Lo que hiciste</p>
        <h2 className="dly-h2">
          {hechas.length ? `${plural(hechas.length, 'cosa hecha', 'cosas hechas')}.` : 'Hoy no marcaste nada como hecho.'}
          {planeado.length > 0 && <em> De lo que elegiste en la mañana, {cumplidas} de {planeado.length}.</em>}
        </h2>
        {hechas.length > 0 && (
          <ul className="dly-lista dly-lista--hechas">
            {hechas.map((t) => (
              <li key={t.id}>{t.titulo}</li>
            ))}
          </ul>
        )}
        {cifras.length > 0 && <p className="dly-nota">Además: {juntar(cifras)}.</p>}
      </section>
      {mia}
      {equipo}
      </div>

      <div className="dly-col dly-col--der">
      <section className="dly-bloque">
        <p className="dly-eyebrow">Lo que quedó</p>
        {quedaron.length ? (
          <>
            <ul className="dly-checks">
              {quedaron.map((t) => (
                <li key={t.id}>
                  <label>
                    <input type="checkbox" checked={pasar.has(t.id)} onChange={() => alternar(t.id)} />
                    <span>{t.titulo}</span>
                    {t.fecha && t.fecha < hoy && <small className="dly-atrasado">del {diaCorto(t.fecha)}</small>}
                  </label>
                </li>
              ))}
            </ul>
            <p className="dly-nota">Lo marcado pasa a mañana. Lo que desmarques se queda donde está.</p>
          </>
        ) : (
          <p className="dly-texto">No quedó nada pendiente.</p>
        )}
      </section>

      <section className="dly-bloque">
        <p className="dly-eyebrow">¿Qué te trabó hoy?</p>
        <Dictar valor={trabas} alCambiar={setTrabas} placeholder="«El proveedor no mandó el precio y no pude cotizar»" ocupado={ordenando} />
        {trabas.trim() && !borradores.length && (
          <button className="dly-btn" onClick={() => void aPostits()} disabled={ordenando}>
            {ordenando ? 'Pensando qué hacer…' : 'Sacar post-its para mañana'}
          </button>
        )}
        <Borradores lista={borradores} alQuitar={(id) => setBorradores((l) => l.filter((b) => b.id !== id))} nota={(b) => diaCorto(b.fecha ?? manana) + (b.hora ? ` · ${hora12(b.hora)}` : '')} />
        <p className="dly-nota">Si no hubo nada, déjalo en blanco.</p>
      </section>
      {error && <div className="dly-error">{error}</div>}
      <div className="dly-pie">
        <button className="dly-btn dly-btn--tinta dly-btn--grande" onClick={() => void terminar()} disabled={ocupado}>
          <Check size={15} strokeWidth={1.8} /> {ocupado ? 'Guardando…' : 'Cerrar el día'}
        </button>
        <Escuchar texto={enVoz} />
      </div>
      </div>
      </div>
    </>
  );
}

/* ── Cómo te aviso ───────────────────────────────────────────────────────── */

const DIAS = ['L', 'M', 'M', 'J', 'V', 'S', 'D'];

function Opciones<T extends string | number | null>({
  valor,
  opciones,
  alElegir,
  otro,
}: {
  valor: T;
  opciones: { v: T; t: string }[];
  alElegir: (v: T) => void;
  otro?: ReactNode;
}) {
  const esOtro = !opciones.some((o) => o.v === valor);
  return (
    <div className="dly-opciones">
      {opciones.map((o) => (
        <button key={String(o.v)} className={o.v === valor ? 'is-on' : ''} onClick={() => alElegir(o.v)} aria-pressed={o.v === valor}>
          {o.t}
        </button>
      ))}
      {otro && <span className={`dly-otro ${esOtro ? 'is-on' : ''}`}>{otro}</span>}
    </div>
  );
}

function Ajustes({
  inicial,
  nueva,
  waNegocio,
  alGuardar,
  alCerrar,
}: {
  inicial: Jornada;
  nueva: boolean;
  /** Datos 0061: el WhatsApp de Mia, encendido por negocio desde la base. */
  waNegocio: boolean | null;
  alGuardar: (j: Jornada) => Promise<string | null>;
  alCerrar: () => void;
}) {
  const [j, setJ] = useState<Jornada>(inicial);
  const [tel, setTel] = useState(inicial.whatsapp ?? '');
  const [conWa, setConWa] = useState(!!inicial.whatsapp);
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const cambiar = (c: Partial<Jornada>) => setJ((x) => ({ ...x, ...c }));
  const encendido = j.activa ? j.momentos : 'apagada';

  const guardar = async () => {
    const wa = conWa ? telefonoWhatsapp(tel) : null;
    if (conWa && !wa) return setError('Revisa el número de WhatsApp: por ejemplo 987 654 321.');
    if (!j.push && !wa) return setError('Elige al menos por dónde te aviso: celular o WhatsApp.');
    if (!j.dias.length) return setError('Elige al menos un día.');
    if (j.recordarMin !== null && j.recordarMin >= j.esperaMin) return setError('El recordatorio tiene que llegar antes de que la deje pasar.');
    if (j.horaInicio >= j.horaCierre) return setError('El cierre tiene que ser después del inicio.');
    setOcupado(true);
    setError(null);
    const e = await alGuardar({ ...j, whatsapp: wa, pausadas: [] });
    setOcupado(false);
    if (e) setError(e);
  };

  return (
    <div className="dly-velo" onClick={alCerrar}>
      <section className="dly-ajustes" role="dialog" aria-label="Cómo te aviso" onClick={(e) => e.stopPropagation()}>
        <button className="dly-ajustes__x" onClick={alCerrar} aria-label="Cerrar">
          <X size={16} />
        </button>
        <p className="dly-eyebrow">Cómo te aviso</p>
        <h2>{nueva ? 'Tu daily' : 'Tu jornada'}</h2>

        <div className="dly-campo">
          <span>¿Cuándo?</span>
          {inicial.bloqueada ? (
            <small>La apagó el dueño o un administrador: solo ellos la vuelven a encender.</small>
          ) : (
            <Opciones<string>
              valor={encendido}
              opciones={[
                { v: 'dos', t: 'Inicio y cierre' },
                { v: 'cierre', t: 'Solo al cierre' },
                { v: 'inicio', t: 'Solo al inicio' },
                { v: 'apagada', t: 'Apagada' },
              ]}
              alElegir={(v) => (v === 'apagada' ? cambiar({ activa: false }) : cambiar({ activa: true, momentos: v as Jornada['momentos'] }))}
            />
          )}
          {encendido === 'dos' && <small>Recomendado: en la mañana armas el día y en la tarde lo cierras.</small>}
        </div>

        {j.activa && j.momentos !== 'cierre' && (
          <div className="dly-campo">
            <span>Inicio</span>
            <Opciones<string>
              valor={j.horaInicio}
              opciones={['08:00', '08:30', '09:00', '10:00'].map((h) => ({ v: h, t: hora12(h) }))}
              alElegir={(v) => cambiar({ horaInicio: v })}
              otro={<input type="time" step={900} value={j.horaInicio} onChange={(e) => e.target.value && cambiar({ horaInicio: e.target.value })} aria-label="Otra hora de inicio" />}
            />
          </div>
        )}
        {j.activa && j.momentos !== 'inicio' && (
          <div className="dly-campo">
            <span>Cierre</span>
            <Opciones<string>
              valor={j.horaCierre}
              opciones={['17:30', '18:00', '18:30', '19:00'].map((h) => ({ v: h, t: hora12(h) }))}
              alElegir={(v) => cambiar({ horaCierre: v })}
              otro={<input type="time" step={900} value={j.horaCierre} onChange={(e) => e.target.value && cambiar({ horaCierre: e.target.value })} aria-label="Otra hora de cierre" />}
            />
          </div>
        )}

        {j.activa && (
          <>
            <div className="dly-campo">
              <span>Días</span>
              <div className="dly-dias">
                {DIAS.map((t, i) => {
                  const dia = i + 1;
                  const on = j.dias.includes(dia);
                  return (
                    <button key={dia} className={on ? 'is-on' : ''} aria-pressed={on} onClick={() => cambiar({ dias: on ? j.dias.filter((x) => x !== dia) : [...j.dias, dia] })}>
                      {t}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="dly-campo">
              <span>Por dónde</span>
              <label className="dly-check">
                <input type="checkbox" checked={j.push} onChange={(e) => cambiar({ push: e.target.checked })} /> Aviso en el celular
              </label>
              <label className="dly-check">
                <input type="checkbox" checked={conWa} onChange={(e) => setConWa(e.target.checked)} /> WhatsApp
              </label>
              {conWa && (
                <>
                  <input className="dly-input" inputMode="tel" placeholder="987 654 321" value={tel} onChange={(e) => setTel(e.target.value)} aria-label="Tu número de WhatsApp" />
                  <small>
                    {waNegocio === false
                      ? 'El WhatsApp de Mia todavía no está encendido para tu negocio: guardo tu número y, mientras, te aviso en el celular.'
                      : 'Te escribe el número de avisos de Vendemia, también con lo que Mia te propone. El recordatorio va solo por el celular, para no insistirte por los dos.'}
                  </small>
                </>
              )}
            </div>

            <div className="dly-campo">
              <span>Si no entras</span>
              <Opciones<number | null>
                valor={j.recordarMin}
                opciones={[
                  { v: null, t: 'No recordar' },
                  { v: 15, t: 'Recordar a los 15 min' },
                  { v: 30, t: 'A los 30 min' },
                  { v: 60, t: 'A la hora' },
                ]}
                alElegir={(v) => cambiar({ recordarMin: v })}
              />
              <Opciones<number>
                valor={j.esperaMin}
                opciones={[
                  { v: 60, t: 'Lo dejo pasar en 1 h' },
                  { v: 120, t: 'En 2 h' },
                  { v: 240, t: 'En 4 h' },
                ]}
                alElegir={(v) => cambiar({ esperaMin: v })}
                otro={
                  <>
                    <input
                      type="number"
                      min={1}
                      max={12}
                      value={Math.round(j.esperaMin / 60)}
                      onChange={(e) => {
                        const h = Math.min(12, Math.max(1, Number(e.target.value) || 1));
                        cambiar({ esperaMin: h * 60 });
                      }}
                      aria-label="Otras horas de espera"
                    />{' '}
                    h
                  </>
                }
              />
              <small>Pasado ese tiempo no vuelvo a preguntar ese día. Si no entras 3 días seguidos, la pauso; abrirla la retoma.</small>
            </div>
          </>
        )}

        <div className="dly-campo">
          <span>Cuando Mia quiera hacer algo por ti</span>
          <Opciones<Jornada['modoAprobacion']>
            valor={j.modoAprobacion}
            opciones={[
              { v: 'auto', t: 'Automático' },
              { v: 'pedir', t: 'Pedirme permiso siempre' },
            ]}
            alElegir={(v) => cambiar({ modoAprobacion: v })}
          />
          <small>
            {j.modoAprobacion === 'auto'
              ? 'Hace sola lo de rutina (post-its, pasar cosas a mañana, agendar lo que quedó acordado en un chat) y te avisa. Lo importante te lo pregunta siempre: mensajes a clientes, descartar contactos y mover o cancelar citas.'
              : 'Todo lo que proponga espera tu OK.'}
          </small>
        </div>

        {error && <div className="dly-error">{error}</div>}
        <div className="dly-botones">
          <button className="dly-btn dly-btn--tinta" onClick={() => void guardar()} disabled={ocupado}>
            {ocupado ? 'Guardando…' : 'Guardar'}
          </button>
          <button className="dly-btn" onClick={alCerrar}>
            Cancelar
          </button>
        </div>
      </section>
    </div>
  );
}
