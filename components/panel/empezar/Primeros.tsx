'use client';

/**
 * ══════════════════════════════════════════════════════════════════════════
 * PRIMEROS PASOS · qué vendes → esto entendí → prueba a Mia
 * ══════════════════════════════════════════════════════════════════════════
 *
 * Lo que sigue a «¿Cómo se llama tu negocio?» (AltaNegocio). Copiado de Ventor
 * lo que funciona —dos preguntas en un chat, «Esto entendí» con Corregir, un
 * simulador con «¿Algo no estuvo bien?»— y arreglado lo que no:
 *   · lo pegado sale como catálogo de verdad, no como un texto de «objetivo»;
 *   · la prueba no se corta a los seis mensajes;
 *   · una corrección se vuelve una regla que el dueño lee antes de guardarla,
 *     y Mia vuelve a responder con ella;
 *   · sin banners, tours ni mascota.
 *
 * Esta pieza solo pinta: lo que habla con el servidor llega en `acciones`
 * (Empezar.tsx), así se puede probar en local sin sesión.
 *
 * Diseño (21-dic, «nada de negritas que parecen de IA»): papel y tinta, la
 * fecha y los títulos en Instrument Serif, lo demás en Instrument Sans 400/500,
 * y UN acento —el naranja de la marca— solo en el botón que avanza.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, ArrowRight, Check, Mic, Plus, RotateCcw, Send, Square, X } from 'lucide-react';
import { useDictado } from '@/lib/panel/operador/useDictado';
import { sans, serif } from '@/components/panel/dia/fuentes';
import type { Dia, Entendido, Modo, Pago } from '@/lib/panel/empezar/entender';
import type { Turno } from '@/lib/panel/empezar/probar';
import { normal, pagoSinNumero, type Borrador, type Existente, type ItemBorrador, type NegocioActual } from '@/lib/panel/empezar/guardar';
import './empezar.css';

export type Paso = 'vender' | 'revisar' | 'probar';
export type Donde = 'catalogo' | 'horario' | 'pagos';

export interface Acciones {
  entender(texto: string): Promise<Entendido | 'demasiados' | null>;
  responder(turnos: Turno[]): Promise<string | 'demasiados' | null>;
  corregir(turnos: Turno[], respuesta: string, nota: string): Promise<{ regla: string; donde: Donde | null } | null>;
  /** Devuelve el error en palabras del panel, o null si se guardó. */
  guardar(b: Borrador): Promise<string | null>;
  guardarRegla(regla: string): Promise<string | null>;
  salir(): void;
}

const MODOS: { modo: Modo; titulo: string; pista: string }[] = [
  { modo: 'appointment', titulo: 'Citas', pista: 'barbería, salón, consultorio' },
  { modo: 'recurring_appointment', titulo: 'Clases o membresías', pista: 'academia, gimnasio, talleres' },
  { modo: 'ecommerce', titulo: 'Productos', pista: 'tienda, comida, delivery' },
];

const DIA_CORTO: Record<Dia, string> = {
  monday: 'Lun', tuesday: 'Mar', wednesday: 'Mié', thursday: 'Jue', friday: 'Vie', saturday: 'Sáb', sunday: 'Dom',
};
const ORDEN: Dia[] = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
const PAGO: Record<Pago['tipo'], string> = { yape: 'Yape', plin: 'Plin', bank_transfer: 'Transferencia', cash: 'Efectivo', cod: 'Contra entrega' };

const PREGUNTAS: Record<Modo, string[]> = {
  appointment: ['Hola', '¿Qué precios tienen?', '¿Tienen para hoy?', 'Está un poco caro', '¿Cómo pago?'],
  recurring_appointment: ['Hola, quiero info de las clases', '¿Hay horario en la tarde?', 'Es para mi hijo de 6 años', 'Está un poco caro', '¿Cómo pago?'],
  ecommerce: ['Hola, ¿qué tienen?', '¿Hacen delivery?', 'Quiero dos', 'Está un poco caro', '¿Cómo pago?'],
};

const EJEMPLO =
  'Academia de natación en Surco, para niños desde 4 años y adultos.\n' +
  'Paquete de 8 clases S/270, 12 clases S/320, mensual libre S/380.\n' +
  'No hay clases sueltas. De lunes a viernes de 4 a 9 pm y sábados de 8 a 1.\n' +
  'Yape al 987 654 321 a nombre de Rosa Díaz.';

/**
 * Lo que guía el paso 1: se va marcando solo mientras el dueño escribe, y lo que
 * falta se toca para empezar la frase. Detectarlo es aproximado a propósito
 * (sin IA, al teclear): solo orienta; lo que cuenta es lo que entienda después.
 */
const PISTAS: { clave: string; texto: string; inicio: string; opcional: boolean; hay: (t: string) => boolean }[] = [
  { clave: 'que', texto: 'Qué vendes y para quién', inicio: '', opcional: false, hay: (t) => t.trim().split(/\s+/).length >= 3 },
  { clave: 'precios', texto: 'Los precios, también paquetes y promos', inicio: 'Precios: ', opcional: false, hay: (t) => /\d{2,}/.test(t) },
  {
    clave: 'horario',
    texto: 'Tu horario',
    inicio: 'Horario: ',
    opcional: true,
    hay: (t) => /(lunes|martes|mi[eé]rcoles|jueves|viernes|s[aá]bado|domingo|\d\s*(am|pm)\b|\bde \d{1,2} a \d{1,2}\b|horario|24 ?h)/i.test(t),
  },
  {
    clave: 'pagos',
    texto: 'Cómo te pagan',
    inicio: 'Pagos: Yape al ',
    opcional: true,
    hay: (t) => /(yape|plin|efectivo|transferencia|tarjeta|bcp|interbank|bbva|scotiabank|contra ?entrega|\bpos\b)/i.test(t),
  },
  {
    clave: 'condiciones',
    texto: 'Tus condiciones',
    inicio: 'Condiciones: ',
    opcional: true,
    hay: (t) => /(m[ií]nimo|adelanto|delivery|env[ií]o|reserva|no (se )?(vende|hace|acepta|atiende)|solo con|cancela)/i.test(t),
  },
];

/** Lo que se va diciendo mientras la IA lee: que se note que avanza y en qué. */
const LEYENDO = [
  'Leyendo lo que escribiste…',
  'Separando cada cosa con su precio…',
  'Anotando tu horario y cómo te pagan…',
  'Escribiendo las reglas para vender…',
  'Casi listo…',
];

const ORDEN_PASOS: Paso[] = ['vender', 'revisar', 'probar'];

/** Enfoca una sola vez y sin mover la página (autoFocus la desplaza hasta el campo). */
const enfocar = (el: HTMLTextAreaElement | null) => {
  if (el && !el.dataset.enfocado) {
    el.dataset.enfocado = '1';
    el.focus({ preventScroll: true });
  }
};

let siguiente = 1;
const clave = () => siguiente++;

/** Días seguidos se escriben como rango: «Lun a Vie». */
function dias(l: Dia[]): string {
  const i = l.map((d) => ORDEN.indexOf(d)).sort((a, b) => a - b);
  const seguidos = i.length > 2 && i.every((x, n) => n === 0 || x === i[n - 1] + 1);
  return seguidos ? `${DIA_CORTO[ORDEN[i[0]]]} a ${DIA_CORTO[ORDEN[i[i.length - 1]]]}` : i.map((x) => DIA_CORTO[ORDEN[x]]).join(', ');
}

function borradorDe(e: Entendido, existentes: Existente[], modoActual: Modo | null): Borrador {
  const porNombre = new Map(existentes.map((x) => [normal(x.nombre), x.id]));
  return {
    // Un negocio que ya tenía catálogo conserva su tipo: cambiarlo cambia cómo vende Mia.
    modo: existentes.length && modoActual ? modoActual : e.modo,
    descripcion: e.descripcion,
    items: e.items.map((i) => ({ ...i, clave: clave(), id: porNombre.get(normal(i.nombre)) ?? null })),
    reglas: e.reglas.map((texto) => ({ clave: clave(), texto })),
    horario: e.horario,
    pagos: e.pagos,
    conHorario: e.horario.length > 0,
    conPagos: e.pagos.length > 0,
  };
}

interface Mensaje extends Turno {
  clave: number;
  /** Respondida otra vez después de guardar una regla. */
  corregida?: boolean;
}
interface Arreglo {
  nota: string;
  estado: 'escribiendo' | 'pensando' | 'propuesta' | 'guardando';
  regla: string;
  donde: Donde | null;
  error: string | null;
}

export default function Primeros({
  negocio,
  existentes,
  pasoInicial,
  acciones,
}: {
  negocio: NegocioActual;
  existentes: Existente[];
  pasoInicial: Paso;
  acciones: Acciones;
}) {
  const [paso, setPaso] = useState<Paso>(pasoInicial);
  /** Hacia dónde se va: el paso nuevo entra desde ese lado. */
  const [dir, setDir] = useState<'adelante' | 'atras'>('adelante');
  const ir = (p: Paso) => {
    setDir(ORDEN_PASOS.indexOf(p) >= ORDEN_PASOS.indexOf(paso) ? 'adelante' : 'atras');
    setPaso(p);
  };
  const [frase, setFrase] = useState(0);
  const [texto, setTexto] = useState('');
  const [borrador, setBorrador] = useState<Borrador | null>(null);
  const [ocupado, setOcupado] = useState<'entendiendo' | 'guardando' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [modoPrueba, setModoPrueba] = useState<Modo>(negocio.modo ?? 'appointment');
  const [cargados, setCargados] = useState(existentes.length);
  const [aprendidas, setAprendidas] = useState<string[]>([]);
  const [conHorario, setConHorario] = useState(Boolean(negocio.horario && negocio.horario !== '{}'));
  const [conPagos, setConPagos] = useState(Boolean(negocio.pagos && negocio.pagos !== '[]'));
  const caja = useRef<HTMLTextAreaElement>(null);
  const raiz = useRef<HTMLDivElement>(null);

  // Cada paso empieza arriba: el anterior podía quedar con la página bajada (la barra de guardar está al final).
  useEffect(() => {
    const r = raiz.current?.getBoundingClientRect();
    if (r && r.top < 0) raiz.current?.scrollIntoView({ block: 'start' });
  }, [paso]);

  useEffect(() => {
    if (ocupado !== 'entendiendo') return setFrase(0);
    const t = setInterval(() => setFrase((n) => Math.min(n + 1, LEYENDO.length - 1)), 1600);
    return () => clearInterval(t);
  }, [ocupado]);

  const visto = texto;
  const listo = PISTAS.filter((x) => !x.opcional).every((x) => x.hay(visto));
  const agregar = (inicio: string) => {
    const base = texto.replace(/\s+$/, '');
    const nuevo = inicio ? (base ? `${base}\n${inicio}` : inicio) : texto;
    setTexto(nuevo);
    requestAnimationFrame(() => {
      const c = caja.current;
      if (!c) return;
      c.focus({ preventScroll: true });
      c.setSelectionRange(nuevo.length, nuevo.length);
    });
  };

  const dictado = useDictado(
    (dicho) => setTexto((t) => (t.trim() ? `${t.trim()}\n${dicho}` : dicho)),
    () => caja.current?.focus(),
  );

  const entender = async () => {
    const limpio = texto.trim();
    if (limpio.length < 3 || ocupado) return;
    setOcupado('entendiendo');
    setError(null);
    const r = await acciones.entender(limpio.slice(0, 6000));
    setOcupado(null);
    if (r === 'demasiados') return setError('Muchas seguidas. Espera unos minutos y vuelve a intentarlo.');
    if (!r) return setError('No pude leerlo esta vez. Vuelve a intentarlo en un momento.');
    if (!r.items.length && !r.descripcion) return setError('No encontré qué vendes. Escribe al menos un servicio o producto con su precio.');
    setBorrador(borradorDe(r, existentes, negocio.modo));
    ir('revisar');
  };

  const guardar = async () => {
    if (!borrador || ocupado) return;
    setOcupado('guardando');
    setError(null);
    const e = await acciones.guardar(borrador);
    setOcupado(null);
    if (e) return setError(e);
    setModoPrueba(borrador.modo);
    setCargados((n) => n + borrador.items.filter((i) => !i.id && i.nombre.trim()).length);
    if (borrador.conHorario && borrador.horario.length) setConHorario(true);
    if (borrador.conPagos && borrador.pagos.some((p) => !pagoSinNumero(p))) setConPagos(true);
    ir('probar');
  };

  const puedeProbar = cargados > 0;

  return (
    <div ref={raiz} className={`emp ${serif.variable} ${sans.variable}`}>
      <header className="emp-cab">
        <ol className="emp-pasos" aria-label="Primeros pasos">
          <li className="is-hecho">
            <span className="emp-pasos__nombre">
              <Check size={13} aria-hidden /> Tu negocio
            </span>
            <i aria-hidden />
          </li>
          <li className={paso === 'probar' ? 'is-hecho' : paso === 'revisar' ? 'is-actual is-mitad' : 'is-actual'} aria-current={paso !== 'probar' ? 'step' : undefined}>
            <button type="button" className="emp-pasos__nombre" onClick={() => ir(borrador && paso === 'probar' ? 'revisar' : 'vender')} disabled={ocupado !== null}>
              {paso === 'probar' && <Check size={13} aria-hidden />} Qué vendes
            </button>
            <i aria-hidden />
          </li>
          <li className={paso === 'probar' ? 'is-actual' : ''} aria-current={paso === 'probar' ? 'step' : undefined}>
            <button type="button" className="emp-pasos__nombre" onClick={() => ir('probar')} disabled={!puedeProbar || ocupado !== null}>
              Prueba a Mia
            </button>
            <i aria-hidden />
          </li>
        </ol>
        <button type="button" className="emp-despues" onClick={acciones.salir}>
          {paso === 'probar' ? 'Ir a mi panel' : 'Hacerlo después'}
        </button>
      </header>

      {paso === 'vender' && (
        <section className={`emp-paso emp-paso--vender is-${dir}`} key="vender">
          <div className="emp-izq">
            <p className="emp-eyebrow">{negocio.nombre}</p>
            <h1>¿Qué vendes y a cuánto?</h1>
            <p className="emp-sub">
              Cuéntalo como se lo dirías a un cliente, o pega tu lista de precios tal cual. Mia lo ordena y tú lo revisas antes de guardar.
            </p>
            <ul className="emp-pistas" aria-label="Qué conviene contar">
              {PISTAS.map((x) => {
                const hay = x.hay(visto);
                return (
                  <li key={x.clave} className={hay ? 'is-hecho' : ''}>
                    <button type="button" onClick={() => agregar(x.inicio)} disabled={hay || ocupado === 'entendiendo'} aria-pressed={hay}>
                      <span className="emp-pistas__marca" aria-hidden>
                        {hay ? <Check size={12} strokeWidth={2.5} /> : <Plus size={12} />}
                      </span>
                      <span className="emp-pistas__texto">{x.texto}</span>
                      {x.opcional && !hay && <small>opcional</small>}
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
          <div className="emp-der">
            <div className={`emp-caja${dictado.escuchando ? ' is-escuchando' : ''}${ocupado === 'entendiendo' ? ' is-leyendo' : ''}`}>
              <textarea
                ref={caja}
                aria-label="Qué vendes y a cuánto"
                value={dictado.escuchando ? [texto.trim(), dictado.parcial].filter(Boolean).join('\n') : texto}
                readOnly={dictado.escuchando || ocupado === 'entendiendo'}
                onChange={(e) => setTexto(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) void entender();
                }}
                placeholder={
                  dictado.escuchando
                    ? 'Te escucho…'
                    : 'Barbería en Los Olivos. Corte S/25, corte y barba S/35, solo barba S/15. Atendemos de martes a domingo de 10 a 9. Yape o efectivo.'
                }
              />
              <div className="emp-caja__pie">
                {dictado.escuchando ? (
                  <>
                    <button type="button" className="emp-icono" onClick={dictado.cancelar} aria-label="Cancelar el dictado">
                      <X size={18} />
                    </button>
                    <button type="button" className="emp-icono is-on" onClick={dictado.terminar} aria-label="Terminar de dictar">
                      <Square size={15} />
                    </button>
                  </>
                ) : (
                  <button type="button" className="emp-icono" onClick={dictado.empezar} aria-label="Dictar" disabled={ocupado === 'entendiendo'}>
                    <Mic size={18} />
                  </button>
                )}
                {!texto.trim() && !dictado.escuchando && (
                  <button type="button" className="emp-enlace" onClick={() => setTexto(EJEMPLO)}>
                    Ver un ejemplo
                  </button>
                )}
                <button
                  type="button"
                  className={`emp-primario${listo && !ocupado ? ' is-listo' : ''}`}
                  onClick={() => void entender()}
                  disabled={texto.trim().length < 3 || ocupado !== null || dictado.escuchando}
                >
                  {ocupado === 'entendiendo' ? 'Leyendo…' : 'Seguir'}
                  {ocupado !== 'entendiendo' && <ArrowRight size={16} aria-hidden />}
                </button>
              </div>
            </div>
            <p className="emp-estado" aria-live="polite">
              {ocupado === 'entendiendo' ? (
                <span key={frase} className="emp-estado__frase">
                  {LEYENDO[frase]}
                </span>
              ) : listo ? (
                'Con esto Mia ya puede atender. Lo opcional suma, pero puedes seguir.'
              ) : texto.trim() ? (
                'Falta algo de lo que está a la izquierda; tócalo para agregarlo.'
              ) : (
                'Escribe, dicta 🎤 o pega tu lista de precios.'
              )}
            </p>
            {dictado.aviso && <p className="emp-nota">{dictado.aviso}</p>}
            {error && <p className="emp-error">{error}</p>}
          </div>
        </section>
      )}

      {paso === 'revisar' && borrador && (
        <Revisar
          borrador={borrador}
          cambiar={setBorrador}
          volver={() => ir('vender')}
          dir={dir}
          guardar={() => void guardar()}
          guardando={ocupado === 'guardando'}
          error={error}
        />
      )}

      {paso === 'probar' && (
        <Probar
          modo={modoPrueba}
          cargados={cargados}
          conHorario={conHorario}
          conPagos={conPagos}
          aprendidas={aprendidas}
          aprender={(r) => setAprendidas((l) => [...l, r])}
          cambiarVenta={() => ir('vender')}
          dir={dir}
          acciones={acciones}
        />
      )}
    </div>
  );
}

/* ── 2 · Esto entendí ─────────────────────────────────────────────────── */

function Revisar({
  borrador: b,
  cambiar,
  volver,
  guardar,
  guardando,
  error,
  dir,
}: {
  borrador: Borrador;
  cambiar: (b: Borrador) => void;
  volver: () => void;
  guardar: () => void;
  guardando: boolean;
  error: string | null;
  dir: 'adelante' | 'atras';
}) {
  /** Solo lo que llegó de la IA entra en cascada; lo que se agrega a mano aparece sin esperar. */
  const iniciales = useRef(new Map(b.items.map((i, n) => [i.clave, n])));
  const poner = (c: Partial<Borrador>) => cambiar({ ...b, ...c });
  const ponerItem = (k: number, c: Partial<ItemBorrador>) => poner({ items: b.items.map((i) => (i.clave === k ? { ...i, ...c } : i)) });
  const conNombre = b.items.filter((i) => i.nombre.trim()).length;
  const sinPrecio = b.items.filter((i) => i.nombre.trim() && i.precio === null).length;
  const conDuracion = b.modo === 'appointment';
  const cosa = b.modo === 'ecommerce' ? 'producto' : b.modo === 'recurring_appointment' ? 'clase o paquete' : 'servicio';
  const encontrado = [
    `${conNombre} ${conNombre === 1 ? 'cosa que vendes' : 'cosas que vendes'}`,
    b.reglas.length ? `${b.reglas.length} ${b.reglas.length === 1 ? 'regla' : 'reglas'}` : '',
    b.horario.length ? 'tu horario' : '',
    b.pagos.length ? 'cómo te pagan' : '',
  ].filter(Boolean);
  const resumen = encontrado.length > 1 ? `${encontrado.slice(0, -1).join(', ')} y ${encontrado[encontrado.length - 1]}` : encontrado[0];

  return (
    <section className={`emp-paso emp-paso--revisar is-${dir}`} key="revisar">
      <div className="emp-izq">
        <p className="emp-eyebrow">Revisa antes de guardar</p>
        <h1>Esto entendí de tu negocio</h1>
        <p className="emp-sub">
          Encontré {resumen}. Toca cualquier dato para cambiarlo; todo se puede ajustar después en Catálogo y Ajustes.
        </p>

        <p className="emp-etiqueta" id="emp-modo">Cómo vendes</p>
        <div className="emp-modos" role="radiogroup" aria-labelledby="emp-modo">
          {MODOS.map((m) => (
            <button
              key={m.modo}
              type="button"
              role="radio"
              aria-checked={b.modo === m.modo}
              className={b.modo === m.modo ? 'is-on' : ''}
              onClick={() => poner({ modo: m.modo })}
            >
              <span>{m.titulo}</span>
              <small>{m.pista}</small>
            </button>
          ))}
        </div>

        <label className="emp-etiqueta" htmlFor="emp-desc">
          Qué le cuenta Mia de ti
        </label>
        <textarea id="emp-desc" className="emp-campo emp-campo--desc" value={b.descripcion} maxLength={400} onChange={(e) => poner({ descripcion: e.target.value })} />

        {(b.horario.length > 0 || b.pagos.length > 0) && (
          <div className="emp-datos">
            {b.horario.length > 0 && (
              <label className="emp-dato">
                <input type="checkbox" checked={b.conHorario} onChange={(e) => poner({ conHorario: e.target.checked })} />
                <span>
                  <em>Horario</em>
                  {b.horario.map((f) => `${dias(f.dias)} ${f.abre}–${f.cierra}`).join(' · ')}
                </span>
              </label>
            )}
            {b.pagos.length > 0 && (
              <label className="emp-dato">
                <input type="checkbox" checked={b.conPagos} onChange={(e) => poner({ conPagos: e.target.checked })} />
                <span>
                  <em>Pagos</em>
                  {b.pagos
                    .map((p) => [PAGO[p.tipo], pagoSinNumero(p) ? '(sin número: ponlo en Ajustes › Cobros)' : p.numero, p.titular && `a nombre de ${p.titular}`].filter(Boolean).join(' '))
                    .join(' · ')}
                </span>
              </label>
            )}
          </div>
        )}
      </div>

      <div className="emp-der">
        <div className="emp-lista">
          <div className="emp-lista__cab">
            <h2>Lo que vendes</h2>
            <span>{conNombre}</span>
          </div>
          <ul>
            {b.items.map((i) => (
              <li
                key={i.clave}
                className={`emp-item${conDuracion ? '' : ' emp-item--sin-min'}`}
                style={{ '--i': iniciales.current.get(i.clave) ?? -2 } as React.CSSProperties}
              >
                <input
                  className="emp-campo emp-item__nombre"
                  aria-label="Nombre"
                  value={i.nombre}
                  maxLength={80}
                  placeholder={`Nombre del ${cosa}`}
                  onChange={(e) => ponerItem(i.clave, { nombre: e.target.value })}
                />
                <label className={`emp-precio${i.precio === null ? ' is-vacio' : ''}`}>
                  <span>S/</span>
                  <input
                    inputMode="decimal"
                    aria-label={`Precio de ${i.nombre || 'este'}`}
                    value={i.precio ?? ''}
                    placeholder="—"
                    onChange={(e) => {
                      const v = e.target.value.replace(',', '.').replace(/[^\d.]/g, '');
                      ponerItem(i.clave, { precio: v === '' ? null : Number(v) });
                    }}
                  />
                </label>
                {conDuracion && i.tipo === 'servicio' ? (
                  <label className="emp-min">
                    <input
                      inputMode="numeric"
                      aria-label={`Minutos de ${i.nombre || 'este'}`}
                      value={i.duracionMin ?? ''}
                      placeholder="—"
                      onChange={(e) => {
                        const v = e.target.value.replace(/\D/g, '').slice(0, 3);
                        ponerItem(i.clave, { duracionMin: v ? Number(v) : null });
                      }}
                    />
                    <span>min</span>
                  </label>
                ) : conDuracion ? (
                  <span className="emp-min emp-min--vacio" aria-hidden />
                ) : null}
                <button
                  type="button"
                  className="emp-icono emp-icono--chico"
                  aria-label={`Quitar ${i.nombre || 'este'}`}
                  onClick={() => poner({ items: b.items.filter((x) => x.clave !== i.clave) })}
                >
                  <X size={15} />
                </button>
                {(i.detalle || i.id || (conDuracion && i.tipo === 'producto')) && (
                  <p className="emp-item__nota">
                    {[i.id && 'Ya estaba: se actualiza', conDuracion && i.tipo === 'producto' && 'Producto', i.detalle].filter(Boolean).join(' · ')}
                  </p>
                )}
              </li>
            ))}
          </ul>
          <button
            type="button"
            className="emp-anadir"
            onClick={() => poner({ items: [...b.items, { clave: clave(), id: null, nombre: '', precio: null, duracionMin: null, tipo: b.modo === 'ecommerce' ? 'producto' : 'servicio', detalle: '' }] })}
          >
            <Plus size={15} aria-hidden /> Agregar otro
          </button>
          {sinPrecio > 0 && (
            <p className="emp-nota">
              {sinPrecio === 1 ? 'Uno no tiene precio' : `${sinPrecio} no tienen precio`}: Mia no lo inventará, dirá que lo confirmas tú.
            </p>
          )}
        </div>

        <div className="emp-lista emp-lista--reglas">
          <div className="emp-lista__cab">
            <h2>Reglas para vender</h2>
            <span>{b.reglas.length || ''}</span>
          </div>
          {b.reglas.length === 0 && <p className="emp-nota">Ninguna. Las agregas aquí o cuando pruebes a Mia.</p>}
          <ul>
            {b.reglas.map((r) => (
              <li key={r.clave} className="emp-regla">
                <textarea
                  className="emp-campo"
                  aria-label="Regla"
                  value={r.texto}
                  maxLength={240}
                  onChange={(e) => poner({ reglas: b.reglas.map((x) => (x.clave === r.clave ? { ...x, texto: e.target.value } : x)) })}
                />
                <button
                  type="button"
                  className="emp-icono emp-icono--chico"
                  aria-label="Quitar la regla"
                  onClick={() => poner({ reglas: b.reglas.filter((x) => x.clave !== r.clave) })}
                >
                  <X size={15} />
                </button>
              </li>
            ))}
          </ul>
          <button type="button" className="emp-anadir" onClick={() => poner({ reglas: [...b.reglas, { clave: clave(), texto: '' }] })}>
            <Plus size={15} aria-hidden /> Agregar una regla
          </button>
        </div>

      </div>

      <div className="emp-barra">
        {error && <p className="emp-error">{error}</p>}
        <button type="button" className="emp-secundario emp-volver" onClick={volver} disabled={guardando} aria-label="Volver a escribir">
          <ArrowLeft size={16} aria-hidden /> <span>Volver a escribir</span>
        </button>
        <button type="button" className="emp-primario" onClick={guardar} disabled={guardando || conNombre === 0}>
          {guardando ? 'Guardando…' : 'Guardar y probar a Mia'}
          {!guardando && <ArrowRight size={16} aria-hidden />}
        </button>
      </div>
    </section>
  );
}

/* ── 3 · Prueba a Mia ─────────────────────────────────────────────────── */

/** Si lo corregido parece un DATO, se dice dónde cambiarlo: una regla que lo repita se contradiría con él. */
const DONDE: Record<Donde, { texto: string; ruta: string }> = {
  catalogo: { texto: 'Si lo que está mal es un precio o algo que vendes, mejor cámbialo en Catálogo.', ruta: '/panel/catalogo' },
  horario: { texto: 'Si lo que está mal es tu horario de atención, mejor cámbialo en Ajustes.', ruta: '/panel/configuracion' },
  pagos: { texto: 'Si lo que está mal es una forma de pago, mejor cámbiala en Ajustes › Cobros.', ruta: '/panel/configuracion' },
};

function Probar({
  modo,
  cargados,
  conHorario,
  conPagos,
  aprendidas,
  aprender,
  cambiarVenta,
  acciones,
  dir,
}: {
  dir: 'adelante' | 'atras';
  modo: Modo;
  cargados: number;
  conHorario: boolean;
  conPagos: boolean;
  aprendidas: string[];
  aprender: (regla: string) => void;
  cambiarVenta: () => void;
  acciones: Acciones;
}) {
  const [mensajes, setMensajes] = useState<Mensaje[]>([]);
  const [escribiendo, setEscribiendo] = useState('');
  const [esperando, setEsperando] = useState(false);
  const [fallo, setFallo] = useState<string | null>(null);
  const [arreglos, setArreglos] = useState<Record<number, Arreglo>>({});
  const hilo = useRef<HTMLDivElement>(null);
  const fila = useRef<HTMLOListElement>(null);
  const entrada = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    hilo.current?.scrollTo({ top: hilo.current.scrollHeight, behavior: 'smooth' });
  }, [mensajes, esperando, arreglos]);

  const turnos = (l: Mensaje[]): Turno[] => l.map(({ de, texto }) => ({ de, texto }));

  /** Pide la respuesta de Mia a la conversación `base` (que termina en el cliente). */
  const pedir = async (base: Mensaje[], corregida = false) => {
    setEsperando(true);
    setFallo(null);
    const r = await acciones.responder(turnos(base));
    setEsperando(false);
    if (r === 'demasiados') return setFallo('Muchas pruebas seguidas. Espera unos minutos.');
    if (!r) return setFallo('Mia no pudo responder esta vez.');
    setMensajes([...base, { clave: clave(), de: 'mia', texto: r, corregida }]);
  };

  const enviar = (t: string) => {
    const limpio = t.trim();
    if (!limpio || esperando) return;
    const base = [...mensajes, { clave: clave(), de: 'cliente' as const, texto: limpio.slice(0, 1500) }];
    setMensajes(base);
    setEscribiendo('');
    void pedir(base);
  };

  const ponerArreglo = (k: number, c: Partial<Arreglo>) =>
    setArreglos((a) => ({ ...a, [k]: { ...(a[k] ?? { nota: '', estado: 'escribiendo', regla: '', donde: null, error: null }), ...c } }));

  const convertir = async (m: Mensaje) => {
    const a = arreglos[m.clave];
    if (!a?.nota.trim()) return;
    ponerArreglo(m.clave, { estado: 'pensando', error: null });
    const i = mensajes.findIndex((x) => x.clave === m.clave);
    const r = await acciones.corregir(turnos(mensajes.slice(0, i)), m.texto, a.nota.trim());
    if (!r) return ponerArreglo(m.clave, { estado: 'escribiendo', error: 'No pude convertirlo en regla. Vuelve a intentarlo.' });
    ponerArreglo(m.clave, { estado: 'propuesta', regla: r.regla, donde: r.donde });
  };

  const guardarRegla = async (m: Mensaje) => {
    const a = arreglos[m.clave];
    if (!a?.regla.trim()) return;
    ponerArreglo(m.clave, { estado: 'guardando', error: null });
    const e = await acciones.guardarRegla(a.regla.trim());
    if (e) return ponerArreglo(m.clave, { estado: 'propuesta', error: e });
    aprender(a.regla.trim());
    setArreglos((x) => {
      const { [m.clave]: _, ...resto } = x;
      return resto;
    });
    // Desde esa respuesta la conversación cambia: lo que venía detrás ya no vale.
    const i = mensajes.findIndex((x) => x.clave === m.clave);
    void pedir(mensajes.slice(0, i), true);
  };

  const reintentar = () => {
    if (mensajes.length && mensajes[mensajes.length - 1].de === 'cliente') void pedir(mensajes);
  };

  const sugeridas = useMemo(() => PREGUNTAS[modo], [modo]);
  const ultimaMia = [...mensajes].reverse().find((m) => m.de === 'mia')?.clave;

  /**
   * La misión: lo que hay que ver para saber que Mia vende bien. Se marca sola
   * con la conversación, y cada paso que falta se toca para probarlo.
   */
  const deMia = mensajes.filter((m) => m.de === 'mia').map((m) => m.texto);
  const delCliente = mensajes.filter((m) => m.de === 'cliente').length;
  const quiere = modo === 'ecommerce' ? 'Quiero comprar uno' : modo === 'recurring_appointment' ? 'Quiero inscribirme' : 'Quiero reservar';
  /** Ya pidió comprar: el paso no se vuelve a mandar, se invita a seguir la conversación. */
  const yaPidio = mensajes.some((m) => m.de === 'cliente' && m.texto === quiere);
  /** Cerrar = Mia pide el pago o la captura, o da por hecha la reserva o el pedido. Preguntar «¿cuál prefieres?» no cuenta. */
  const cerro = deMia.some((t) =>
    /(captura|yape al|plin al|transferencia|te esperamos|(qued[oó]|est[aá]) (reservad|anotad|inscrit|registrad|confirmad)|ya (tengo|est[aá]s?) (anotad|inscrit|registrad|reservad)|te (anoto|reservo|inscribo|registro))/i.test(t),
  );
  const mision = [
    { texto: 'Salúdala como cliente', hecho: deMia.length > 0, probar: () => enviar(sugeridas[0]) },
    { texto: 'Pídele precios', hecho: deMia.some((t) => /S\/\s?\d|\d{2,}\s?soles/i.test(t)), probar: () => enviar('¿Qué precios tienen?') },
    {
      texto: modo === 'ecommerce' ? 'Intenta comprar' : modo === 'recurring_appointment' ? 'Intenta inscribirte' : 'Intenta reservar',
      hecho: delCliente >= 2 && cerro,
      probar: () => (yaPidio ? entrada.current?.focus({ preventScroll: true }) : enviar(quiere)),
      despues: 'Contesta lo que te pida hasta cerrar',
    },
    {
      texto: 'Si algo no te gustó, corrígelo',
      hecho: aprendidas.length > 0,
      probar: () => ultimaMia !== undefined && ponerArreglo(ultimaMia, {}),
      opcional: true,
    },
  ];
  const actual = mision.findIndex((x) => !x.hecho);

  // En el celular la misión es una fila que se desliza: el paso actual, siempre a la vista.
  useEffect(() => {
    const ol = fila.current;
    const li = ol?.querySelector<HTMLElement>('.is-actual');
    if (ol && li && ol.scrollWidth > ol.clientWidth) ol.scrollTo({ left: li.offsetLeft - ol.offsetLeft - 8, behavior: 'smooth' });
  }, [actual]);
  const vende = mision.slice(0, 3).every((x) => x.hecho);

  return (
    <section className={`emp-paso emp-paso--probar is-${dir}`} key="probar">
      <div className="emp-izq">
        <p className="emp-eyebrow">Sin límite de pruebas</p>
        <h1>Prueba a Mia</h1>
        <p className="emp-sub">Hazte pasar por un cliente. Sigue estos pasos (tócalos y se escriben solos) o escríbele lo que quieras.</p>

        <ol className="emp-mision" ref={fila}>
          {mision.map((x, n) => (
            <li key={x.texto} className={x.hecho ? 'is-hecho' : n === actual ? 'is-actual' : ''}>
              <button
                type="button"
                onClick={x.probar}
                disabled={x.hecho || esperando || (n === 3 && ultimaMia === undefined)}
              >
                <span className="emp-mision__n" aria-hidden>
                  {x.hecho ? <Check size={14} strokeWidth={2.4} /> : n + 1}
                </span>
                <span>{n === 2 && yaPidio && !x.hecho ? x.despues : x.texto}</span>
                {x.opcional && !x.hecho && <small>opcional</small>}
              </button>
            </li>
          ))}
        </ol>

        {vende && (
          <div className="emp-listo" role="status">
            <p>
              <em>Mia ya vende como tú.</em> <span>Sigue probando lo que quieras o entra a tu panel.</span>
            </p>
            <button type="button" className="emp-primario" onClick={acciones.salir}>
              Ir a mi panel <ArrowRight size={16} aria-hidden />
            </button>
          </div>
        )}

        <dl className="emp-sabe">
          <div>
            <dt>Catálogo</dt>
            <dd>
              {cargados} {cargados === 1 ? 'cosa cargada' : 'cosas cargadas'} · <Link href="/panel/catalogo">Ver</Link>
            </dd>
          </div>
          <div className={conHorario ? '' : 'is-falta'}>
            <dt>Horario</dt>
            <dd>{conHorario ? 'Cargado' : <>Falta · <Link href="/panel/configuracion">Ponerlo</Link></>}</dd>
          </div>
          <div className={conPagos ? '' : 'is-falta'}>
            <dt>Pagos</dt>
            <dd>{conPagos ? 'Cargados' : <>Faltan · <Link href="/panel/configuracion">Ponerlos</Link></>}</dd>
          </div>
        </dl>

        {aprendidas.length > 0 && (
          <div className="emp-aprendidas">
            <p className="emp-etiqueta">Aprendió en esta prueba</p>
            <ul>
              {aprendidas.map((r, n) => (
                <li key={n}>{r}</li>
              ))}
            </ul>
          </div>
        )}

        <div className="emp-acciones">
          <button type="button" className="emp-secundario" onClick={() => { setMensajes([]); setArreglos({}); setFallo(null); }} disabled={!mensajes.length || esperando}>
            <RotateCcw size={15} aria-hidden /> Otra conversación
          </button>
          <button type="button" className="emp-secundario" onClick={cambiarVenta}>
            Cargar más de lo que vendo
          </button>
        </div>
        <p className="emp-nota emp-nota--pie">La prueba no mira tu agenda: los horarios libres que ofrezca son de ejemplo.</p>
      </div>

      <div className="emp-der">
        <div className="emp-chat">
          <div className="emp-chat__hilo" ref={hilo} aria-live="polite">
            {!mensajes.length && (
              <p className="emp-chat__vacio">
                Aquí verás lo que tu cliente vería en WhatsApp.
                <br />
                Empieza saludando: toca <b>«{sugeridas[0]}»</b> abajo.
              </p>
            )}
            {mensajes.map((m) => {
              const a = arreglos[m.clave];
              return (
                <div key={m.clave} className={`emp-msj emp-msj--${m.de}`}>
                  <p className="emp-msj__burbuja">{m.texto}</p>
                  {m.de === 'mia' && (
                    <div className="emp-msj__pie">
                      {m.corregida && <span className="emp-msj__marca">Con la regla nueva</span>}
                      {!a && !esperando && (
                        <button
                          type="button"
                          className={`emp-enlace emp-msj__mal${m.clave === ultimaMia ? ' is-ultima' : ''}${m.clave === ultimaMia && !aprendidas.length && deMia.length <= 2 ? ' is-pista' : ''}`}
                          onClick={() => ponerArreglo(m.clave, {})}
                        >
                          ¿Algo no estuvo bien?
                        </button>
                      )}
                    </div>
                  )}
                  {a && (
                    <div className="emp-arreglo">
                      {a.estado === 'escribiendo' || a.estado === 'pensando' ? (
                        <>
                          <textarea
                            className="emp-campo"
                            ref={enfocar}
                            aria-label="Qué debió decir o hacer"
                            placeholder="¿Qué debió decir o hacer? Ej.: el mínimo son 8 clases, ofrécelas"
                            value={a.nota}
                            maxLength={600}
                            readOnly={a.estado === 'pensando'}
                            onChange={(e) => ponerArreglo(m.clave, { nota: e.target.value })}
                          />
                          <div className="emp-arreglo__pie">
                            <button type="button" className="emp-enlace" onClick={() => setArreglos(({ [m.clave]: _, ...r }) => r)}>
                              Cancelar
                            </button>
                            <button type="button" className="emp-secundario" disabled={!a.nota.trim() || a.estado === 'pensando'} onClick={() => void convertir(m)}>
                              {a.estado === 'pensando' ? 'Pensando…' : 'Convertir en regla'}
                            </button>
                          </div>
                        </>
                      ) : (
                        <>
                          <p className="emp-etiqueta">Regla nueva para Mia</p>
                          <textarea
                            className="emp-campo"
                            aria-label="Regla nueva"
                            value={a.regla}
                            maxLength={300}
                            readOnly={a.estado === 'guardando'}
                            onChange={(e) => ponerArreglo(m.clave, { regla: e.target.value })}
                          />
                          {a.donde && (
                            <p className="emp-arreglo__texto">
                              {DONDE[a.donde].texto} <Link href={DONDE[a.donde].ruta}>Abrir</Link>
                            </p>
                          )}
                          <div className="emp-arreglo__pie">
                            <button type="button" className="emp-enlace" onClick={() => ponerArreglo(m.clave, { estado: 'escribiendo' })} disabled={a.estado === 'guardando'}>
                              Cambiar
                            </button>
                            <button type="button" className="emp-primario emp-primario--chico" disabled={!a.regla.trim() || a.estado === 'guardando'} onClick={() => void guardarRegla(m)}>
                              {a.estado === 'guardando' ? 'Guardando…' : 'Guardar y volver a responder'}
                            </button>
                          </div>
                        </>
                      )}
                      {a.error && <p className="emp-error">{a.error}</p>}
                    </div>
                  )}
                </div>
              );
            })}
            {esperando && (
              <div className="emp-msj emp-msj--mia">
                <p className="emp-msj__burbuja emp-msj__burbuja--escribe" aria-label="Mia está escribiendo">
                  <i />
                  <i />
                  <i />
                </p>
              </div>
            )}
            {fallo && (
              <p className="emp-error emp-chat__fallo">
                {fallo}{' '}
                <button type="button" className="emp-enlace" onClick={reintentar}>
                  Reintentar
                </button>
              </p>
            )}
          </div>

          <div className="emp-chat__sugeridas">
            {sugeridas.map((s, n) => (
              <button key={s} type="button" className={n === 0 && !mensajes.length ? 'is-sugerida' : ''} onClick={() => enviar(s)} disabled={esperando}>
                {s}
              </button>
            ))}
          </div>
          <form
            className="emp-chat__escribir"
            onSubmit={(e) => {
              e.preventDefault();
              enviar(escribiendo);
            }}
          >
            <textarea
              ref={entrada}
              aria-label="Escríbele a Mia como cliente"
              placeholder="Escribe como cliente…"
              rows={1}
              value={escribiendo}
              maxLength={1500}
              onChange={(e) => setEscribiendo(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  enviar(escribiendo);
                }
              }}
            />
            <button type="submit" className="emp-enviar" aria-label="Enviar" disabled={!escribiendo.trim() || esperando}>
              <Send size={17} />
            </button>
          </form>
        </div>
      </div>
    </section>
  );
}
