'use client';

/**
 * ══════════════════════════════════════════════════════════════════════════
 * EL AVISO DE ABAJO · instalar la tarjeta como app (gemelo de BannerApp)
 * ══════════════════════════════════════════════════════════════════════════
 *
 * El mismo aviso tipo notificación que el panel, con el aspecto del de «Tu
 * tarjeta de puntos» de la página del negocio (paginaPublica.ts, `.mt`): así
 * el cliente reconoce las dos notificaciones como de la misma tarjeta.
 *
 *   · Chrome ofreció instalar (Android o computadora) → «Instalar» (diálogo nativo).
 *   · iPhone sin instalar → Compartir → «Añadir a pantalla de inicio».
 *   · Android sin oferta de Chrome → a mano, desde el menú ⋮.
 *
 * Sale a los 2,5 s. 7-dic-2026 (Alvaro: «es importantísimo»): «Ahora no» descansa 3, 7,
 * 14 y desde ahí 30 días, y no deja de volver mientras no esté instalada. Instalada, nunca:
 *   · abierta desde el icono (`enApp`);
 *   · instalada desde aquí o desde el menú del navegador (`appinstalled` → `hecho`);
 *   · Chrome dice que ya está (getInstalledRelatedApps, el manifest se nombra a sí mismo).
 * Lo recordado sobrevive a desinstalar: si Chrome vuelve a ofrecerla es que ya no está
 * instalada, y `hecho` no cuenta. La memoria es por negocio: cada tarjeta es su propia app.
 *
 * El texto engancha con SU premio (`gancho`): cuánto le falta o que ya tiene uno.
 *
 * 12-dic-2026 (Alvaro: «nunca me apareció… el link lo van a perder»):
 *   · Recién creada (`ahora`, ?nueva=1) sale SIEMPRE, sin mirar descansos ni lo recordado: es el
 *     momento en que más importa y otra tarjeta instalada antes no es esta.
 *   · En Android fuera de Chrome (`sinApp`: Mi Browser, el de Facebook…) no se puede instalar:
 *     la variante 'chrome' tiene un botón que abre esta misma página en Chrome.
 *
 * Para probarlo (scripts/fideliza-aviso-instalar.mjs):
 *   · `?app=1`                      → olvida lo recordado y lo evalúa ya.
 *   · `?app=ios|android|instalar`   → enseña esa variante en cualquier equipo.
 *   · consola: dispatchEvent(new CustomEvent('fz:aviso-instalar', { detail: 'ios' }))
 */
import { useEffect, useState } from 'react';
import { Download, EllipsisVertical, ExternalLink, Gift, Share, X } from 'lucide-react';
import { enlaceChrome } from './navegador';

export type Variante = 'instalar' | 'ios' | 'android-manual' | 'chrome';
export interface EventoInstalar {
  prompt: () => Promise<void>;
  userChoice?: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

const DIA = 24 * 3600 * 1000;
const SIETE_DIAS = 7 * DIA;
const DESCANSOS = [3, 7, 14, 30];
export const EVENTO = 'fz:aviso-instalar';

/** Lo que engancha: su premio y cuánto le falta (lo calcula Tarjeta). */
export interface Gancho {
  premio: string | null;
  tienePremio: boolean;
  /** «2 sellos», «1 sello»… o null si no aplica (por mes, sin meta, ya completa). */
  faltan: string | null;
  unoSolo: boolean;
  /** sql/0035: «1 sello» de regalo por guardarla, si el negocio lo da y aún no lo recibió. */
  regalo?: string | null;
}

interface Memoria {
  veces: number;
  hasta: number;
  hecho?: boolean;
}

const clave = (slug: string) => `fz:aviso-instalar:${slug}`;
function leer(slug: string): Memoria {
  try {
    return { veces: 0, hasta: 0, ...JSON.parse(localStorage.getItem(clave(slug)) ?? '{}') };
  } catch {
    return { veces: 0, hasta: 0 };
  }
}
function escribir(slug: string, m: Memoria) {
  try {
    localStorage.setItem(clave(slug), JSON.stringify(m));
  } catch {
    /* ventana privada: solo dura esta visita */
  }
}
const permitido = (m: Memoria, ofrecida: boolean) => (!m.hecho || ofrecida) && Date.now() >= m.hasta;

/** Chrome (Android y computadora) sabe si esta tarjeta ya está instalada. */
async function yaInstalada(): Promise<boolean> {
  const nav = navigator as unknown as { getInstalledRelatedApps?: () => Promise<unknown[]> };
  try {
    return ((await nav.getInstalledRelatedApps?.()) ?? []).length > 0;
  } catch {
    return false;
  }
}

/** `?app=` → variante forzada, o 'evaluar' para olvidar lo recordado. */
function leerForzado(valor: string | null): Variante | 'evaluar' | null {
  if (valor === null) return null;
  if (valor === 'ios' || valor === 'instalar') return valor;
  if (valor === 'android') return 'android-manual';
  return 'evaluar';
}
// Se lee al cargar, antes de que Tarjeta limpie la URL: si React vuelve a
// montar la tarjeta (p. ej. tras un error de hidratación), no se pierde.
const FORZADO = typeof window === 'undefined' ? null : leerForzado(new URLSearchParams(location.search).get('app'));

export default function AvisoInstalar(props: {
  slug: string;
  plataforma: 'ios' | 'android' | 'otra';
  enApp: boolean;
  instalar: EventoInstalar | null;
  /** Android fuera de Chrome: el nombre del navegador (navegador.ts). */
  sinApp?: string | null;
  /** Recién creada: sale siempre. */
  ahora?: boolean;
  conAvisos: boolean;
  gancho: Gancho;
  alCambiar: (visible: boolean) => void;
  /** El evento de Chrome sirve una sola vez: tras usarlo se suelta. */
  alUsarInstalar: () => void;
}) {
  const { slug, plataforma, enApp, instalar, alCambiar, sinApp = null, ahora = false } = props;
  const forzado = FORZADO;
  const [variante, setVariante] = useState<Variante | null>(null);
  /** Sin el «Instalar» de un toque (iPhone, o Chrome que no lo ofreció): tras tocar Instalar, los pasos. */
  const [pasos, setPasos] = useState(false);

  useEffect(() => alCambiar(variante !== null), [variante, alCambiar]);

  // Disparo a mano desde la consola, sin recargar.
  useEffect(() => {
    const alPedir = (e: Event) => {
      const v = leerForzado(String((e as CustomEvent).detail ?? '1'));
      if (v === 'evaluar') escribir(slug, { veces: 0, hasta: 0 });
      setVariante(v === 'evaluar' ? elegir() ?? 'instalar' : v);
    };
    window.addEventListener(EVENTO, alPedir);
    return () => window.removeEventListener(EVENTO, alPedir);
  });

  function elegir(): Variante | null {
    if (enApp) return null;
    if (plataforma === 'ios') return 'ios';
    if (sinApp) return 'chrome';
    if (instalar) return 'instalar';
    if (plataforma === 'android') return 'android-manual';
    return null;
  }

  useEffect(() => {
    if (forzado && forzado !== 'evaluar') {
      const reloj = setTimeout(() => setVariante(forzado), 600);
      return () => clearTimeout(reloj);
    }
    if (forzado === 'evaluar') escribir(slug, { veces: 0, hasta: 0 });
    if (!ahora && !permitido(leer(slug), instalar !== null)) return;
    let vivo = true;
    const reloj = setTimeout(async () => {
      // Si Chrome la ofrece, no está instalada; si no, se le pregunta antes de pedirla otra vez.
      if (!ahora && !instalar && !sinApp && (await yaInstalada())) {
        escribir(slug, { ...leer(slug), hecho: true });
        return;
      }
      if (vivo) setVariante(elegir());
    }, forzado ? 600 : 2500);
    return () => {
      vivo = false;
      clearTimeout(reloj);
    };
    // `instalar` llega tarde (el evento de Chrome): se vuelve a evaluar entonces.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug, plataforma, enApp, instalar, sinApp, ahora]);

  // Instalada desde el menú del navegador (o desde aquí): no se vuelve a pedir.
  useEffect(() => {
    const alInstalar = () => {
      escribir(slug, { ...leer(slug), hecho: true });
      setVariante(null);
    };
    window.addEventListener('appinstalled', alInstalar);
    return () => window.removeEventListener('appinstalled', alInstalar);
  }, [slug]);

  if (!variante) return null;

  /** «Listo» tras los pasos: vuelve en 7 días si no la instaló, sin contar como un «Ahora no». */
  const listo = () => {
    escribir(slug, { ...leer(slug), hasta: Date.now() + SIETE_DIAS });
    setPasos(false);
    setVariante(null);
  };
  const ahoraNo = () => {
    const m = leer(slug);
    const dias = DESCANSOS[Math.min(m.veces, DESCANSOS.length - 1)];
    escribir(slug, { ...m, veces: m.veces + 1, hasta: Date.now() + dias * DIA });
    setVariante(null);
  };

  async function principal() {
    // El botón siempre dice «Instalar». Si el navegador no deja hacerlo de un
    // toque (iPhone nunca; Android si Chrome no lo ofreció), enseña los 2 pasos.
    if (!instalar) return setPasos(true);
    await instalar.prompt().catch(() => {});
    const r = await instalar.userChoice?.catch(() => null);
    props.alUsarInstalar();
    if (r?.outcome === 'dismissed') ahoraNo();
    else {
      escribir(slug, { ...leer(slug), hecho: true });
      setVariante(null);
    }
  }

  // Si Chrome ofrece instalar mientras se leen los pasos, el botón vuelve a ser de un toque.
  const enPasos = pasos && !instalar;

  const g = props.gancho;
  const premio = g.premio ? `tu ${g.premio}` : 'tu premio';
  // En iPhone, instalarla es la ÚNICA forma de recibir avisos: se dice.
  const conAvisos = props.conAvisos ? (plataforma === 'ios' ? ` En iPhone, así te llega el aviso cuando ganes${g.tienePremio ? ' otro' : ''}.` : ` Y te avisamos cuando ganes${g.tienePremio ? ' otro' : ''}.`) : '';
  const titulo = g.regalo
    ? `Instálala y llévate ${g.regalo} de regalo`
    : g.tienePremio
    ? '¡Tienes un premio! Tenlo a un toque'
    : g.faltan
      ? `${g.unoSolo ? '¡Solo te falta' : 'Te faltan'} ${g.faltan} para ${premio}${g.unoSolo ? '!' : ''}`
      : 'Ten tu tarjeta a un toque';
  const texto = g.regalo
    ? `${plataforma === 'ios' ? 'Añádela a tu pantalla de inicio y ábrela desde el icono' : 'Instálala y ábrela desde el icono'}: ahí se suma tu regalo.${conAvisos}`
    : g.tienePremio
    ? `Ábrela desde tu pantalla, como una app, y muéstrala al llegar.${conAvisos}`
    : g.faltan
      ? `Instala tu tarjeta y ábrela con un toque, sin buscar el enlace.${conAvisos}`
      : `Tenla en tu pantalla de inicio, como una app.${conAvisos}`;

  if (variante === 'chrome') {
    return (
      <div className="fz-aviso-app fz-aviso-app--llama" role="dialog" aria-live="polite" aria-label="Abrir tu tarjeta en Chrome">
        <span className="fz-aviso-app__ico" aria-hidden="true"><Download size={22} /></span>
        <div className="fz-aviso-app__tx">
          <b>Ábrela en Chrome y tenla a un toque</b>
          <small>{sinApp ?? 'Este navegador'} no deja instalarla{props.conAvisos ? ' ni recibir avisos de tus premios' : ''}. En Chrome, sí.</small>
        </div>
        <a className="fz-aviso-app__ir" href={enlaceChrome(location.href)}>
          <ExternalLink size={16} aria-hidden="true" /> Abrir en Chrome
        </a>
        <button type="button" className="fz-aviso-app__x" onClick={ahoraNo} aria-label="Ahora no">
          <X size={16} />
        </button>
      </div>
    );
  }

  return (
    <div className="fz-aviso-app fz-aviso-app--llama" role="dialog" aria-live="polite" aria-label="Instalar tu tarjeta">
      <span className="fz-aviso-app__ico" aria-hidden="true">{g.regalo || g.tienePremio || g.faltan ? <Gift size={22} /> : <Download size={22} />}</span>
      <div className="fz-aviso-app__tx">
        <b>{enPasos ? 'Instala tu tarjeta en 2 pasos' : titulo}</b>
        {!enPasos && <small>{texto}</small>}
        {enPasos && plataforma === 'ios' && (
          <small>
            1. Toca <Share size={13} aria-label="Compartir" /> <b>Compartir</b>, abajo.
            <br />
            2. Elige <b>«Añadir a pantalla de inicio»</b>.
          </small>
        )}
        {enPasos && plataforma !== 'ios' && (
          <small>
            1. Toca <EllipsisVertical size={13} aria-label="menú" /> arriba a la derecha.
            <br />
            2. Elige <b>«Instalar app»</b> o <b>«Agregar a pantalla principal»</b>.
          </small>
        )}
      </div>
      {enPasos ? (
        <button type="button" className="fz-aviso-app__ir" onClick={listo}>
          Listo
        </button>
      ) : (
        <button type="button" className="fz-aviso-app__ir" onClick={() => void principal()}>
          <Download size={16} aria-hidden="true" /> Instalar gratis
        </button>
      )}
      <button type="button" className="fz-aviso-app__x" onClick={ahoraNo} aria-label="Ahora no">
        <X size={16} />
      </button>
    </div>
  );
}
