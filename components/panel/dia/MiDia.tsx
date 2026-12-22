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
 *      guardan con un toque. Como Todoist Ramble, sin formularios. Reuniones,
 *      llamadas y eventos llevan duración, lugar, invitados y Meet (Captura.tsx);
 *      lo que se repite va a «Mi rutina» (Rutina.tsx, avisos 0009).
 *   2. Planear: el tablero por días (TableroPostits), arrastrando.
 *   3. Hacer: el primero de Hoy es «Ahora».
 *   4. Cerrar el día: lo que hiciste y lo que quedó pasa a mañana (Sunsama).
 *
 * Cada persona ve solo sus post-its (RLS de avisos 0007).
 */
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { CalendarPlus, Moon, Repeat, Video, X } from 'lucide-react';
import { useSesion } from '@/components/panel/Sesion';
import TableroPostits from '@/components/panel/operador/TableroPostits';
import { Postit, sePrepara } from '@/components/panel/operador/Operador';
import { preguntarAlAsistente } from '@/components/panel/operador/abrir';
import { DURACION_TIPO, cambiarTarea, eventosListos, guardarTarea, leerTareas, type Tarea, type TipoTarea } from '@/lib/panel/operador/tareas';
import { cambiarInvitados, correoValido, estadoGoogle, llevarAGoogle, motivoGoogle, rangoHoras, type EstadoGoogle } from '@/lib/panel/dia/evento';
import Captura, { Duracion, TiposDeTarea } from './Captura';
import Rutina from './Rutina';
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
  const [rutina, setRutina] = useState(false);
  const [google, setGoogle] = useState<EstadoGoogle | null>(null);
  const [versionColumnas, setVersionColumnas] = useState(0);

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
  useEffect(() => {
    if (companyId) void estadoGoogle(companyId).then(setGoogle);
  }, [companyId]);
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
              <button className="dia-btn" onClick={() => setRutina(true)}>
                <Repeat size={14} strokeWidth={1.6} /> Mi rutina
              </button>
              <button className="dia-btn" onClick={() => setCierre(true)}>
                <Moon size={14} strokeWidth={1.6} /> Cerrar el día
              </button>
            </div>
          )}
        </div>
        <Captura
          companyId={companyId}
          usuario={usuario}
          google={google}
          alGuardar={agregar}
          alRutina={() => void cargar()}
          alColumnas={() => setVersionColumnas((v) => v + 1)}
        />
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
          versionColumnas={versionColumnas}
          ficha={(t, cerrar) => (
            <>
              <FichaEvento key={`e${t.id}`} companyId={companyId} t={t} google={google} alCambiar={cambiar} />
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
            </>
          )}
        />
      )}

      {rutina && <Rutina companyId={companyId} usuario={usuario} google={google} alCambiar={() => void cargar()} alCerrar={() => setRutina(false)} />}
      {cierre && tareas && <CierreDelDia tareas={lista} hoy={hoy} manana={manana} alCambiar={cambiar} alCerrar={() => setCierre(false)} />}
    </div>
  );
}

/* ── La ficha de una reunión, llamada o evento ─────────────────────────── */

export function FichaEvento({ companyId, t, google, alCambiar }: { companyId: string; t: Tarea; google: EstadoGoogle | null; alCambiar: (t: Tarea) => void }) {
  const [lugar, setLugar] = useState(t.lugar ?? '');
  const [meet, setMeet] = useState(t.tipo === 'reunion');
  const [ocupado, setOcupado] = useState(false);
  const [aviso, setAviso] = useState<string | null>(null);
  useEffect(() => setLugar(t.lugar ?? ''), [t.lugar]);
  if (!eventosListos() || t.hecha) return null;
  const conHora = !!(t.fecha && t.hora && t.avisoMin !== null);

  const guardar = async (c: { tipo?: TipoTarea; duracionMin?: number | null; lugar?: string | null }) => {
    setOcupado(true);
    setAviso(null);
    const r = await guardarTarea(companyId, {
      id: t.id,
      titulo: t.titulo,
      detalle: t.detalle,
      color: t.color,
      fecha: t.fecha,
      hora: t.hora,
      avisoMin: t.avisoMin,
      leadId: t.leadId,
      invitados: t.invitados,
      ...c,
    });
    setOcupado(false);
    if (typeof r === 'string') setAviso(r);
    else alCambiar(r);
  };
  const aGoogle = async () => {
    setOcupado(true);
    setAviso(null);
    const r = await llevarAGoogle(companyId, t, meet && t.tipo !== 'evento');
    setOcupado(false);
    if (r.status === 'ok' && r.tarea) alCambiar(r.tarea);
    else setAviso(motivoGoogle(r));
  };

  return (
    <section className="dia-ficha-evento" aria-label="Reunión o evento">
      <TiposDeTarea tipo={t.tipo} cambiar={(tipo) => void guardar({ tipo, duracionMin: t.duracionMin ?? DURACION_TIPO[tipo] })} />
      {t.tipo !== 'tarea' && (
        <>
          <p className="dia-ficha-evento__cuando">
            {t.fecha ? conMayuscula(enLima(t.fecha, { weekday: 'long', day: 'numeric', month: 'long' })) : 'Sin día'}
            {conHora && t.hora ? ` · ${rangoHoras(t.hora, t.duracionMin)}` : ''}
          </p>
          {conHora && (
            <div className="dia-borrador__pie">
              <Duracion min={t.duracionMin} cambiar={(m) => void guardar({ duracionMin: m })} />
            </div>
          )}
          <input
            className="dia-linea"
            value={lugar}
            maxLength={200}
            placeholder="Lugar (opcional)"
            onChange={(e) => setLugar(e.target.value)}
            onBlur={() => lugar.trim() !== (t.lugar ?? '') && void guardar({ lugar: lugar.trim() || null })}
            aria-label="Lugar"
          />
          {t.tipo !== 'llamada' && <Participantes companyId={companyId} t={t} google={google} alCambiar={alCambiar} />}
          <div className="dia-ficha-evento__enlaces">
            {t.enlace && (
              <a className="dia-btn dia-btn--tinta" href={t.enlace} target="_blank" rel="noopener noreferrer">
                <Video size={14} strokeWidth={1.6} /> Entrar al Meet
              </a>
            )}
            {t.googleEvento ? (
              <a className="dia-btn" href={t.googleEvento} target="_blank" rel="noopener noreferrer">
                <CalendarPlus size={14} strokeWidth={1.6} /> Ver en Google Calendar
              </a>
            ) : (
              conHora &&
              google === 'conectado' && (
                <>
                  {t.tipo !== 'evento' && (
                    <label className="dia-marcas">
                      <input type="checkbox" checked={meet} onChange={(e) => setMeet(e.target.checked)} /> Con Meet
                    </label>
                  )}
                  <button className="dia-btn" onClick={() => void aGoogle()} disabled={ocupado}>
                    <CalendarPlus size={14} strokeWidth={1.6} /> {ocupado ? 'Creando…' : 'Llevar a Google Calendar'}
                  </button>
                </>
              )
            )}
          </div>
          {!t.googleEvento && conHora && google === 'sin_conectar' && (
            <p className="dia-pista">
              Para el Meet y el calendario, <Link href="/panel/configuracion">conecta Google Calendar</Link>.
            </p>
          )}
          {!conHora && <p className="dia-pista">Ponle hora (Editar, abajo) para llevarlo al calendario.</p>}
        </>
      )}
      {aviso && <p className="dia-captura__nota dia-captura__nota--mal">{aviso}</p>}
    </section>
  );
}

/** Quién va: correos. Si el evento ya está en Google, los nuevos reciben la invitación con el Meet. */
function Participantes({ companyId, t, google, alCambiar }: { companyId: string; t: Tarea; google: EstadoGoogle | null; alCambiar: (t: Tarea) => void }) {
  const [nuevo, setNuevo] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const [nota, setNota] = useState<{ texto: string; mal?: boolean } | null>(null);

  const cambiar = async (lista: string[], que: string) => {
    setOcupado(true);
    setNota(null);
    const r = await cambiarInvitados(companyId, t, lista);
    setOcupado(false);
    alCambiar(r.tarea);
    if (r.aviso) setNota({ texto: r.aviso, mal: true });
    else if (r.enGoogle) setNota({ texto: que });
  };
  const agregar = () => {
    const correos = nuevo
      .split(/[,;\s]+/)
      .map((x) => x.trim().toLowerCase())
      .filter(Boolean);
    if (!correos.length) return;
    const malos = correos.filter((x) => !correoValido(x));
    if (malos.length) {
      setNota({ texto: `«${malos[0]}» no parece un correo.`, mal: true });
      return;
    }
    const nuevos = correos.filter((x) => !t.invitados.includes(x));
    setNuevo('');
    if (nuevos.length) void cambiar([...t.invitados, ...nuevos], nuevos.length === 1 ? `Invitación enviada a ${nuevos[0]}.` : `Invitación enviada a ${nuevos.length} personas.`);
  };

  return (
    <div className="dia-participantes">
      <p className="dia-participantes__titulo">Participantes</p>
      {t.invitados.length > 0 && (
        <ul>
          {t.invitados.map((e) => (
            <li key={e}>
              {e}
              <button
                onClick={() => void cambiar(t.invitados.filter((x) => x !== e), `${e} ya no está invitado.`)}
                disabled={ocupado}
                aria-label={`Quitar a ${e}`}
                title="Quitar"
              >
                <X size={12} />
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="dia-participantes__nuevo">
        <input
          className="dia-linea"
          type="email"
          inputMode="email"
          value={nuevo}
          placeholder="correo@ejemplo.com"
          onChange={(e) => setNuevo(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              agregar();
            }
          }}
          aria-label="Correo del participante"
          disabled={ocupado}
        />
        <button className="dia-btn" onClick={agregar} disabled={ocupado || !nuevo.trim()}>
          {ocupado ? 'Guardando…' : 'Agregar'}
        </button>
      </div>
      {nota ? (
        <p className={`dia-pista ${nota.mal ? 'dia-pista--mal' : ''}`}>{nota.texto}</p>
      ) : (
        !t.googleEvento &&
        t.invitados.length > 0 && <p className="dia-pista">{google === 'conectado' ? 'Reciben la invitación cuando lo lleves a Google Calendar.' : 'Para mandarles la invitación, conecta Google Calendar.'}</p>
      )}
    </div>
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
