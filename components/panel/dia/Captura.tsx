'use client';

/**
 * Capturar en «Mi día»: se dicta o se escribe todo junto y la IA lo ordena
 * (/api/dia/ordenar) en tres cosas que se revisan y se guardan con un toque:
 *
 *   · post-its: tarea, reunión, llamada o evento, con día, hora, duración, lugar,
 *     invitados y Meet; las reuniones y eventos con hora van a Google Calendar;
 *   · la rutina: lo que se repite («de lunes a viernes a las 9 abrir caja»);
 *   · columnas nuevas para el tablero («quiero una columna de Compras»).
 *
 * En modo «rutina» (dentro de «Mi rutina») el texto se manda como la semana
 * normal de la persona: todo lo que diga se repite.
 */
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Check, Mic, Repeat, Square, X } from 'lucide-react';
import { supabase } from '@/lib/supabase/client';
import { useDictado } from '@/lib/panel/operador/useDictado';
import {
  COLORES,
  DURACION_TIPO,
  NOMBRE_TIPO,
  SIGNIFICADO,
  TIPOS,
  guardarColumnas,
  guardarRutina,
  guardarTarea,
  idRutina,
  leerColumnas,
  leerRutina,
  type Color,
  type DiaSemana,
  type Tarea,
  type TipoTarea,
} from '@/lib/panel/operador/tareas';
import { llevarAGoogle, motivoGoogle, type EstadoGoogle } from '@/lib/panel/dia/evento';

const hoyLima = () => new Date(Date.now() - 5 * 3600_000).toISOString().slice(0, 10);
const otroDia = (iso: string, n: number) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const plural = (n: number, uno: string, varios: string) => `${n} ${n === 1 ? uno : varios}`;

/** Lo que devuelve el servidor (lib/panel/dia/capturar.ts), con un id de pantalla. */
interface Borrador {
  id: number;
  titulo: string;
  detalle: string;
  fecha: string | null;
  hora: string | null;
  avisoMin: number | null;
  color: Color;
  tipo: TipoTarea;
  duracionMin: number | null;
  lugar: string;
  invitados: string[];
  meet: boolean;
  /** Llevarlo a Google Calendar al guardar. */
  calendario: boolean;
}
interface BorradorRutina {
  id: number;
  titulo: string;
  detalle: string;
  dias: DiaSemana[];
  hora: string | null;
  duracionMin: number | null;
  tipo: TipoTarea;
  color: Color;
  avisoMin: number | null;
}
type DelServidor<T> = Omit<T, 'id' | 'calendario'>;

let siguienteId = 1;
/** Sin IA (o si falla): lo escrito, tal cual, en un post-it sin día. */
const comoEsta = (texto: string): Borrador => ({
  id: siguienteId++,
  titulo: texto.slice(0, 120),
  detalle: texto.length > 120 ? texto : '',
  fecha: null,
  hora: null,
  avisoMin: null,
  color: 'amarillo',
  tipo: 'tarea',
  duracionMin: null,
  lugar: '',
  invitados: [],
  meet: false,
  calendario: false,
});

export const DIAS_CORTOS: { d: DiaSemana; corto: string; nombre: string }[] = [
  { d: 1, corto: 'L', nombre: 'lunes' },
  { d: 2, corto: 'M', nombre: 'martes' },
  { d: 3, corto: 'M', nombre: 'miércoles' },
  { d: 4, corto: 'J', nombre: 'jueves' },
  { d: 5, corto: 'V', nombre: 'viernes' },
  { d: 6, corto: 'S', nombre: 'sábado' },
  { d: 7, corto: 'D', nombre: 'domingo' },
];
export function diasTexto(dias: DiaSemana[]): string {
  const k = [...dias].sort().join('');
  if (k === '1234567') return 'Todos los días';
  if (k === '12345') return 'De lunes a viernes';
  if (k === '123456') return 'De lunes a sábado';
  if (k === '67') return 'Fines de semana';
  const n = dias.map((d) => DIAS_CORTOS[d - 1].nombre);
  if (n.length === 1) return `Los ${n[0]}${n[0].endsWith('s') ? '' : 's'}`;
  const lista = `${n.slice(0, -1).join(', ')} y ${n[n.length - 1]}`;
  return lista.charAt(0).toUpperCase() + lista.slice(1);
}

/** Los siete días como botones. */
export function DiasDeSemana({ dias, cambiar }: { dias: DiaSemana[]; cambiar: (d: DiaSemana[]) => void }) {
  return (
    <div className="dia-semana" role="group" aria-label="Días que se repite">
      {DIAS_CORTOS.map((x) => {
        const on = dias.includes(x.d);
        return (
          <button
            key={x.d}
            className={on ? 'is-on' : ''}
            aria-pressed={on}
            title={x.nombre}
            onClick={() => {
              const n = on ? dias.filter((d) => d !== x.d) : [...dias, x.d].sort();
              if (n.length) cambiar(n as DiaSemana[]);
            }}
          >
            {x.corto}
          </button>
        );
      })}
    </div>
  );
}

const DURACIONES = [15, 30, 45, 60, 90, 120, 180];
const textoDuracion = (m: number) => (m < 60 ? `${m} min` : m % 60 ? `${Math.floor(m / 60)} h ${m % 60}` : `${m / 60} h`);

/** Lo más común y «Otro…» para escribirlo (la regla de los ajustes). */
export function Duracion({ min, cambiar }: { min: number | null; cambiar: (m: number | null) => void }) {
  const [otro, setOtro] = useState(min !== null && !DURACIONES.includes(min));
  if (otro) {
    return (
      <label className="dia-campo">
        <span>Dura</span>
        <input
          type="number"
          min={5}
          max={1440}
          step={5}
          value={min ?? ''}
          onChange={(e) => cambiar(e.target.value ? Math.min(1440, Math.max(5, Number(e.target.value))) : null)}
          aria-label="Minutos"
        />
        <em>min</em>
      </label>
    );
  }
  return (
    <label className="dia-campo">
      <span>Dura</span>
      <select
        value={min ?? ''}
        onChange={(e) => {
          if (e.target.value === 'otro') setOtro(true);
          else cambiar(e.target.value ? Number(e.target.value) : null);
        }}
      >
        <option value="">—</option>
        {DURACIONES.map((m) => (
          <option key={m} value={m}>
            {textoDuracion(m)}
          </option>
        ))}
        <option value="otro">Otro…</option>
      </select>
    </label>
  );
}

export function TiposDeTarea({ tipo, cambiar }: { tipo: TipoTarea; cambiar: (t: TipoTarea) => void }) {
  return (
    <div className="dia-tipos" role="radiogroup" aria-label="Qué es">
      {TIPOS.map((t) => (
        <button key={t} role="radio" aria-checked={t === tipo} className={t === tipo ? 'is-on' : ''} onClick={() => cambiar(t)}>
          {NOMBRE_TIPO[t]}
        </button>
      ))}
    </div>
  );
}

function Colores({ color, cambiar }: { color: Color; cambiar: (c: Color) => void }) {
  return (
    <div className="dia-colores" role="radiogroup" aria-label="Color">
      {COLORES.map((c) => (
        <button
          key={c}
          role="radio"
          aria-checked={c === color}
          title={SIGNIFICADO[c]}
          className={`op-punto op-punto--${c} ${c === color ? 'is-on' : ''}`}
          onClick={() => cambiar(c)}
        />
      ))}
    </div>
  );
}

const correoValido = (x: string) => /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(x);

export default function Captura({
  companyId,
  usuario,
  google,
  modo = 'todo',
  alGuardar,
  alRutina,
  alColumnas,
}: {
  companyId: string;
  usuario: string;
  google: EstadoGoogle | null;
  /** 'rutina': lo dicho es la semana normal; todo se repite. */
  modo?: 'todo' | 'rutina';
  alGuardar: (t: Tarea[]) => void;
  /** Cambió la rutina: hay post-its nuevos de hoy y mañana. */
  alRutina?: () => void;
  alColumnas?: () => void;
}) {
  const [texto, setTexto] = useState('');
  const [borradores, setBorradores] = useState<Borrador[]>([]);
  const [rutina, setRutina] = useState<BorradorRutina[]>([]);
  const [columnas, setColumnas] = useState<string[]>([]);
  const [ocupado, setOcupado] = useState<'ordenando' | 'guardando' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [hecho, setHecho] = useState<string | null>(null);
  const caja = useRef<HTMLTextAreaElement>(null);
  const conGoogle = google === 'conectado';

  useEffect(() => {
    if (!hecho) return;
    const t = setTimeout(() => setHecho(null), 9000);
    return () => clearTimeout(t);
  }, [hecho]);

  const ordenarTexto = async (crudo: string) => {
    const limpio = crudo.trim();
    if (!limpio || ocupado) return;
    setOcupado('ordenando');
    setError(null);
    setHecho(null);
    const pedido = modo === 'rutina' ? `Así es mi semana normal; todo esto se repite: ${limpio}` : limpio;
    try {
      const jwt = (await supabase().auth.getSession()).data.session?.access_token;
      const r = await fetch('/api/dia/ordenar', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${jwt ?? ''}` },
        body: JSON.stringify({ company_id: companyId, texto: pedido.slice(0, 3000) }),
      });
      const j = (await r.json().catch(() => ({}))) as {
        status?: string;
        borradores?: DelServidor<Borrador>[];
        rutina?: DelServidor<BorradorRutina>[];
        columnas?: string[];
      };
      const b = j.borradores ?? [];
      const ru = j.rutina ?? [];
      const co = j.columnas ?? [];
      if (j.status === 'ok' && b.length + ru.length + co.length > 0) {
        setBorradores((l) => [
          ...l,
          ...b.map((x) => ({
            ...x,
            id: siguienteId++,
            calendario: conGoogle && !!x.hora && (x.tipo === 'reunion' || x.tipo === 'evento' || x.meet || x.invitados.length > 0),
          })),
        ]);
        setRutina((l) => [...l, ...ru.map((x) => ({ ...x, id: siguienteId++ }))]);
        setColumnas((l) => [...new Set([...l, ...co])]);
      } else {
        if (j.status === 'demasiados') setError('Muchas seguidas: espera unos minutos. Mientras, lo dejé tal cual.');
        setBorradores((l) => [...l, comoEsta(limpio)]);
      }
      setTexto('');
    } catch {
      setBorradores((l) => [...l, comoEsta(limpio)]);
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
  const cambiarR = (id: number, c: Partial<BorradorRutina>) => setRutina((l) => l.map((b) => (b.id === id ? { ...b, ...c } : b)));
  const cuantos = borradores.length + rutina.length + columnas.length;

  const guardarTodos = async () => {
    setOcupado('guardando');
    setError(null);
    const fallos: string[] = [];
    const partes: string[] = [];

    // 1 · Los post-its, y los que van a Google Calendar.
    const hechas: Tarea[] = [];
    const quedan: Borrador[] = [];
    let enGoogle = 0;
    for (const b of borradores) {
      const conHora = !!(b.fecha && b.hora);
      const r = await guardarTarea(companyId, {
        titulo: b.titulo,
        detalle: b.detalle,
        color: b.color,
        fecha: b.fecha,
        hora: b.hora,
        avisoMin: conHora ? b.avisoMin ?? 60 : null,
        invitados: b.invitados.filter(correoValido),
        tipo: b.tipo,
        duracionMin: conHora ? b.duracionMin ?? DURACION_TIPO[b.tipo] : null,
        lugar: b.lugar || null,
      });
      if (typeof r === 'string') {
        fallos.push(r);
        quedan.push(b);
        continue;
      }
      let t = r;
      if (b.calendario && conHora && conGoogle) {
        const g = await llevarAGoogle(companyId, t, b.meet);
        if (g.status === 'ok' && g.tarea) {
          t = g.tarea;
          enGoogle++;
        } else fallos.push(motivoGoogle(g));
      }
      hechas.push(t);
    }
    if (hechas.length) {
      alGuardar(hechas);
      partes.push(`${plural(hechas.length, 'post-it', 'post-its')}${enGoogle ? `, ${enGoogle} en tu Google Calendar` : ''}`);
    }

    // 2 · La rutina: se suma a la que había.
    let rutinaQueda = rutina;
    if (rutina.length) {
      const antes = await leerRutina(companyId);
      if (typeof antes === 'string') fallos.push(antes);
      else {
        const nuevos = rutina.map((x) => ({
          id: idRutina(x.titulo),
          titulo: x.titulo,
          detalle: x.detalle,
          dias: x.dias,
          hora: x.hora,
          duracionMin: x.hora ? x.duracionMin : null,
          tipo: x.tipo,
          color: x.color,
          avisoMin: x.hora ? x.avisoMin ?? 10 : null,
        }));
        const e = await guardarRutina(companyId, usuario, [...antes, ...nuevos]);
        if (e) fallos.push(e);
        else {
          rutinaQueda = [];
          partes.push(`${plural(rutina.length, 'cosa', 'cosas')} a tu rutina`);
          alRutina?.();
        }
      }
    }

    // 3 · Las columnas, antes de «Hecho».
    let columnasQuedan = columnas;
    if (columnas.length) {
      const cols = await leerColumnas(companyId);
      const ya = new Set(cols.map((c) => c.nombre.trim().toLowerCase()));
      const nuevas = columnas.filter((n) => !ya.has(n.trim().toLowerCase()));
      const l = [...cols];
      nuevas.forEach((nombre, i) => {
        const antesDeHecho = l.findIndex((c) => c.tipo === 'hecho');
        l.splice(antesDeHecho < 0 ? l.length : antesDeHecho, 0, { id: `c_${(Date.now() + i).toString(36)}`, nombre, tipo: 'propia' });
      });
      const e = nuevas.length ? await guardarColumnas(companyId, usuario, l) : null;
      if (e) fallos.push(e);
      else {
        columnasQuedan = [];
        if (nuevas.length) partes.push(nuevas.length === 1 ? `la columna «${nuevas[0]}»` : `${nuevas.length} columnas`);
        alColumnas?.();
      }
    }

    setBorradores(quedan);
    setRutina(rutinaQueda);
    setColumnas(columnasQuedan);
    setError(fallos.length ? [...new Set(fallos)].join(' ') : null);
    if (partes.length) setHecho(`Listo: ${partes.join(', ')}.`);
    setOcupado(null);
  };

  const hoy = hoyLima();
  const manana = otroDia(hoy, 1);
  const placeholder = dictado.escuchando
    ? 'Te escucho. Toca ■ cuando termines.'
    : modo === 'rutina'
      ? 'Cuéntame tu semana normal: «de lunes a sábado abro a las 9, a las 11 reviso los pedidos, los lunes a las 6 reunión con el equipo, los viernes pago a los chicos»'
      : 'Dicta o escribe todo junto: «el jueves de 4 a 5 reunión con el distribuidor en su local, llevar la lista de precios; mañana pagar la luz; todos los lunes a las 9 revisar el stock»';

  return (
    <section
      className={`dia-captura ${modo === 'rutina' ? 'dia-captura--rutina' : ''}`}
      aria-label={modo === 'rutina' ? 'Dictar tu rutina' : 'Anotar pendientes'}
    >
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
          placeholder={placeholder}
          aria-label={modo === 'rutina' ? 'Tu semana normal' : 'Lo que tienes pendiente'}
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
      {ocupado === 'ordenando' && <p className="dia-captura__nota">Ordenando lo que dijiste…</p>}
      {dictado.aviso && (
        <button className="dia-captura__nota dia-captura__nota--aviso" onClick={dictado.quitarAviso}>
          {dictado.aviso}
        </button>
      )}
      {error && <p className="dia-captura__nota dia-captura__nota--mal">{error}</p>}
      {hecho && <p className="dia-captura__nota dia-captura__nota--ok">{hecho}</p>}

      {cuantos > 0 && (
        <div className="dia-borradores">
          <div className="dia-borradores__cab">
            <span>{cuantos === 1 ? 'Revisa y guarda' : `Salieron ${cuantos}. Revisa y guarda`}</span>
            <button className="dia-btn dia-btn--tinta" onClick={() => void guardarTodos()} disabled={ocupado === 'guardando'}>
              <Check size={14} strokeWidth={1.8} /> {ocupado === 'guardando' ? 'Guardando…' : cuantos === 1 ? 'Guardar' : 'Guardar todo'}
            </button>
            <button
              className="dia-btn"
              onClick={() => {
                setBorradores([]);
                setRutina([]);
                setColumnas([]);
              }}
              disabled={ocupado === 'guardando'}
            >
              Descartar
            </button>
          </div>

          {columnas.length > 0 && (
            <p className="dia-columnas-nuevas">
              <em>Columnas nuevas en tu tablero</em>
              {columnas.map((n) => (
                <span key={n}>
                  {n}
                  <button onClick={() => setColumnas((l) => l.filter((x) => x !== n))} aria-label={`No crear ${n}`}>
                    <X size={11} />
                  </button>
                </span>
              ))}
            </p>
          )}

          {(borradores.length > 0 || rutina.length > 0) && (
            <div className="dia-borradores__lista">
              {borradores.map((b) => {
                const conHora = !!(b.fecha && b.hora);
                return (
                  <article key={b.id} className={`dia-borrador op-postit--${b.color}`}>
                    <button className="dia-borrador__quitar" onClick={() => setBorradores((l) => l.filter((x) => x.id !== b.id))} aria-label="Quitar este">
                      <X size={13} />
                    </button>
                    <TiposDeTarea
                      tipo={b.tipo}
                      cambiar={(tipo) =>
                        cambiar(b.id, {
                          tipo,
                          duracionMin: b.duracionMin ?? DURACION_TIPO[tipo],
                          meet: tipo === 'tarea' ? false : b.meet,
                          calendario: tipo === 'tarea' ? false : b.calendario || (conGoogle && conHora && tipo !== 'llamada'),
                        })
                      }
                    />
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
                        { f: manana, t: 'Mañana' },
                      ].map((o) => (
                        <button key={o.t} className={b.fecha === o.f ? 'is-on' : ''} onClick={() => cambiar(b.id, { fecha: o.f })}>
                          {o.t}
                        </button>
                      ))}
                      <input
                        type="date"
                        min={hoy}
                        value={b.fecha ?? ''}
                        onChange={(e) => cambiar(b.id, { fecha: e.target.value || null, ...(e.target.value ? {} : { hora: null, calendario: false }) })}
                        aria-label="Día"
                        className={b.fecha && b.fecha > manana ? 'is-on' : ''}
                      />
                      <button className={!b.fecha ? 'is-on' : ''} onClick={() => cambiar(b.id, { fecha: null, hora: null, calendario: false })}>
                        Sin día
                      </button>
                    </div>
                    <div className="dia-borrador__pie">
                      {b.fecha && (
                        <input
                          type="time"
                          step={300}
                          value={b.hora ?? ''}
                          onChange={(e) => cambiar(b.id, { hora: e.target.value || null, ...(e.target.value ? {} : { calendario: false }) })}
                          aria-label="Hora"
                        />
                      )}
                      {conHora && b.tipo !== 'tarea' && <Duracion min={b.duracionMin} cambiar={(m) => cambiar(b.id, { duracionMin: m })} />}
                    </div>
                    {b.tipo !== 'tarea' && (
                      <div className="dia-evento">
                        <input
                          className="dia-linea"
                          value={b.lugar}
                          maxLength={200}
                          placeholder={b.meet ? 'Lugar (va por Meet)' : 'Lugar (opcional)'}
                          onChange={(e) => cambiar(b.id, { lugar: e.target.value })}
                          aria-label="Lugar"
                        />
                        {b.tipo !== 'llamada' && (
                          <input
                            className="dia-linea"
                            value={b.invitados.join(', ')}
                            placeholder="Correos de invitados (opcional)"
                            onChange={(e) =>
                              cambiar(b.id, {
                                invitados: e.target.value
                                  .split(/[,;\s]+/)
                                  .map((x) => x.trim().toLowerCase())
                                  .filter(Boolean)
                                  .slice(0, 10),
                              })
                            }
                            aria-label="Invitados"
                          />
                        )}
                        <div className="dia-marcas">
                          {b.tipo !== 'evento' && (
                            <label>
                              <input
                                type="checkbox"
                                checked={b.meet}
                                onChange={(e) => cambiar(b.id, { meet: e.target.checked, calendario: e.target.checked ? true : b.calendario })}
                              />
                              Con Meet
                            </label>
                          )}
                          {google !== 'no_disponible' && (
                            <label className={!conGoogle || !conHora ? 'is-apagado' : ''}>
                              <input
                                type="checkbox"
                                checked={b.calendario && conGoogle && conHora}
                                disabled={!conGoogle || !conHora}
                                onChange={(e) => cambiar(b.id, { calendario: e.target.checked })}
                              />
                              A mi Google Calendar
                            </label>
                          )}
                        </div>
                        {(b.meet || b.invitados.length > 0) && !conHora && <p className="dia-pista">Ponle día y hora para crear el evento{b.meet ? ' y el Meet' : ''}.</p>}
                        {(b.meet || b.calendario) && conHora && google === 'sin_conectar' && (
                          <p className="dia-pista">
                            Para el Meet y el calendario, <Link href="/panel/configuracion">conecta Google Calendar</Link>.
                          </p>
                        )}
                        {b.invitados.some((x) => !correoValido(x)) && <p className="dia-pista dia-pista--mal">Hay un correo que no se entiende: no se invitará.</p>}
                      </div>
                    )}
                    <Colores color={b.color} cambiar={(c) => cambiar(b.id, { color: c })} />
                  </article>
                );
              })}

              {rutina.map((r) => (
                <article key={`r${r.id}`} className={`dia-borrador dia-borrador--rutina op-postit--${r.color}`}>
                  <button className="dia-borrador__quitar" onClick={() => setRutina((l) => l.filter((x) => x.id !== r.id))} aria-label="Quitar este">
                    <X size={13} />
                  </button>
                  <p className="dia-borrador__se-repite">
                    <Repeat size={11} /> Se repite · {diasTexto(r.dias).toLowerCase()}
                  </p>
                  <textarea
                    className="dia-borrador__titulo"
                    value={r.titulo}
                    rows={r.titulo.length > 30 ? 2 : 1}
                    maxLength={120}
                    onChange={(e) => cambiarR(r.id, { titulo: e.target.value.replace(/\n/g, ' ') })}
                    aria-label="Título"
                  />
                  {r.detalle && <p className="dia-borrador__detalle">{r.detalle}</p>}
                  <DiasDeSemana dias={r.dias} cambiar={(dias) => cambiarR(r.id, { dias })} />
                  <div className="dia-borrador__pie">
                    <input
                      type="time"
                      step={300}
                      value={r.hora ?? ''}
                      onChange={(e) => cambiarR(r.id, { hora: e.target.value || null, avisoMin: e.target.value ? r.avisoMin ?? 10 : null })}
                      aria-label="Hora"
                    />
                    {r.tipo !== 'tarea' && <span className="dia-borrador__tipo">{NOMBRE_TIPO[r.tipo]}</span>}
                  </div>
                  <Colores color={r.color} cambiar={(c) => cambiarR(r.id, { color: c })} />
                </article>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
