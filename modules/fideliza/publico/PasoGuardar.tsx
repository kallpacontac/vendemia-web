'use client';

/**
 * ══════════════════════════════════════════════════════════════════════════
 * EL PASO «GUARDA TU TARJETA» · justo después de crearla
 * ══════════════════════════════════════════════════════════════════════════
 *
 * 15-dic-2026, Alvaro: «es muy sutil y omitible el instalar… hagamos un paso adicional y
 * asegurarnos de que instale o le dé clic a instalar, y activar los avisos luego». El aviso de
 * abajo (AvisoInstalar) se cerraba con la X sin leerlo. Ahora, recién creada (?nueva=1), la
 * tarjeta abre ESTA pantalla encima, con un solo botón grande:
 *
 *   1 · Guardar   · Android: «Instalar mi tarjeta» es el botón grande (16-dic-2026, Alvaro: los
 *                   avisos de la app los maneja el negocio; los de Wallet, Google). Debajo, más
 *                   chico, «¿Prefieres Google Wallet?» si el negocio lo tiene.
 *                 · Android fuera de Chrome (Mi Browser, Facebook…): instalar solo en Chrome →
 *                   «Abrir en Chrome para instalarla»; Wallet sí funciona ahí.
 *                 · iPhone: Safari no deja instalar con un botón. En Safari, una animación hace los
 *                   toques (Compartir › Añadir a pantalla de inicio; en iOS 26 antes «···») y una
 *                   flecha señala el botón de la barra (AnimacionIos.tsx, 16-dic-2026). En otros
 *                   navegadores de iPhone, los pasos en texto. Dentro de Instagram o Facebook no
 *                   se puede: se pide abrirla en Safari.
 *   2 · Avisos    · Solo si no quedaron activos solos (el permiso se pide en «Crear mi tarjeta»
 *                   y la tarjeta se suscribe sola, Tarjeta.tsx). En iPhone sin instalar no existe.
 *   3 · Listo     · Y, si el negocio regala un sello por guardarla (sql/0035), se dice aquí.
 *
 * «Seguir sin guardarla» aparece a los 5 s: no se puede cerrar sin verla, pero nadie queda
 * atrapado (un Wallet que falla, un teléfono sin espacio…). Los avisos sí se saltan al momento:
 * son un permiso y tienen que ser libres.
 *
 * Wallet SALE de la página (pay.google.com) y vuelve: lo que iba a pasar después se recuerda
 * 30 minutos en el teléfono (`fz:paso-guardar:<slug>`) y, al volver, Tarjeta ya sabe por Google
 * si quedó guardada (wallet_estado): si sí, sigue con los avisos; si la canceló, vuelve al paso 1.
 *
 * El sello de regalo nunca lo decide este componente: lo da la base cuando Google confirma el
 * pase, o cuando la tarjeta se abre desde el icono (o Chrome avisa `appinstalled`).
 *
 * Para probarlo en un teléfono sin crear otra tarjeta: abrir la tarjeta con `?paso=1` (paso 1),
 * `?paso=avisos` o `?paso=listo`.
 */
import { useEffect, useRef, useState } from 'react';
import { Bell, Check, Download, EllipsisVertical, ExternalLink, Gift, Share, SquarePlus } from 'lucide-react';
import { enlaceChrome } from './navegador';
import AnimacionIos, { FlechaSafari, versionSafari, type IosSafari } from './AnimacionIos';
import type { EventoInstalar } from './AvisoInstalar';

type Fase = 'guardar' | 'wallet' | 'ios-listo' | 'avisos' | 'listo';

const clave = (slug: string) => `fz:paso-guardar:${slug}`;
const MEDIA_HORA = 30 * 60 * 1000;

/** Lo que quedó pendiente al irse a Google Wallet. */
function leerPendiente(slug: string): boolean {
  try {
    const m = JSON.parse(localStorage.getItem(clave(slug)) ?? 'null') as { en?: number } | null;
    return Boolean(m?.en && Date.now() - m.en < MEDIA_HORA);
  } catch {
    return false;
  }
}
function recordarPendiente(slug: string, si: boolean) {
  try {
    if (si) localStorage.setItem(clave(slug), JSON.stringify({ en: Date.now() }));
    else localStorage.removeItem(clave(slug));
  } catch {
    /* ventana privada: al volver de Wallet no se retoma; la tarjeta sigue igual */
  }
}

/** `?paso=`: se lee al cargar, antes de que Tarjeta limpie la URL. */
const FORZADO: Fase | null = (() => {
  if (typeof window === 'undefined') return null;
  const v = new URLSearchParams(location.search).get('paso');
  return v === 'avisos' || v === 'listo' || v === 'ios-listo' ? v : v ? 'guardar' : null;
})();

/** iPhone dentro de Instagram, Facebook…: ahí no hay «Añadir a pantalla de inicio». */
const iosDentroDeApp = (ua: string) => /iPhone|iPad|iPod/i.test(ua) && /FBAN|FBAV|Instagram|Line\/|TikTok|musical_ly|GSA\//i.test(ua);

export default function PasoGuardar(props: {
  slug: string;
  negocio: string;
  logo: string | null;
  /** Recién creada (?nueva=1): el paso sale. */
  nueva: boolean;
  plataforma: 'ios' | 'android' | 'otra';
  enApp: boolean;
  sinApp: string | null;
  instalar: EventoInstalar | null;
  alUsarInstalar: () => void;
  /** Chrome aceptó instalarla: Tarjeta lo anota (y da el regalo si toca). */
  alInstalar: () => void;
  /** `vez`: cuántas veces Tarjeta le preguntó ya a Google (sube con cada respuesta). */
  wallet: { disponible: boolean; ocupado: boolean; vez: number; guardada: boolean; abrir: () => void };
  avisos: { posibles: boolean; activos: boolean; ocupado: boolean; activar: () => Promise<void> };
  /** «1 sello», si el negocio regala por guardarla y esta tarjeta aún no lo recibió. */
  regalo: string | null;
  /** El regalo ya se sumó (la base lo confirmó): «1 sello». */
  regaloGanado: string | null;
  premio: string | null;
  /** El negocio manda avisos (hay clave VAPID): en iPhone se activan desde la app instalada. */
  conAvisos: boolean;
  /** Lo que salió mal al preparar Wallet: se dice aquí, no debajo del paso. */
  error: string | null;
  alCambiar: (abierto: boolean) => void;
}) {
  const { slug, plataforma, enApp, sinApp, instalar, wallet, avisos, alCambiar } = props;
  const [fase, setFase] = useState<Fase | null>(null);
  const [pasosManual, setPasosManual] = useState(false);
  const [salida, setSalida] = useState(false);
  const [dentroDeApp, setDentroDeApp] = useState(false);
  /** Safari de iPhone y su versión de barra (null: otro navegador, o no es iPhone). */
  const [safari, setSafari] = useState<IosSafari | null>(null);
  /** La pregunta a Google de antes de irse a Wallet: al volver vale solo una más nueva. */
  const desde = useRef(-1);

  useEffect(() => alCambiar(fase !== null), [fase, alCambiar]);

  // Recién creada → paso 1. Vuelta de Google Wallet → se espera a saber si quedó guardada.
  useEffect(() => {
    setDentroDeApp(iosDentroDeApp(navigator.userAgent));
    setSafari(versionSafari(navigator.userAgent));
    if (FORZADO) return setFase(FORZADO);
    if (enApp) return;
    if (leerPendiente(slug)) setFase('wallet');
    else if (props.nueva) setFase('guardar');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug, props.nueva, enApp]);

  // Sin nada que ofrecer (una computadora sin Wallet): no hay paso.
  const puedeGuardar = plataforma === 'ios' || plataforma === 'android' || wallet.disponible;
  useEffect(() => { if (fase === 'guardar' && !puedeGuardar) setFase(null); }, [fase, puedeGuardar]);

  // «Seguir sin guardarla» tarda 5 s en salir.
  useEffect(() => {
    if (fase !== 'guardar') return;
    setSalida(false);
    const reloj = setTimeout(() => setSalida(true), 5000);
    return () => clearTimeout(reloj);
  }, [fase]);

  /** Tras guardarla: los avisos si faltan, si no, listo. */
  const despues = () => setFase(avisos.posibles && !avisos.activos ? 'avisos' : 'listo');

  // De vuelta de Google Wallet: con una respuesta de Google posterior a irse.
  useEffect(() => {
    if (fase !== 'wallet' || wallet.vez <= desde.current) return;
    recordarPendiente(slug, false);
    if (wallet.guardada) despues();
    else setFase('guardar');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fase, wallet.vez, wallet.guardada, slug]);

  // Google tarda un poco y Tarjeta vuelve a preguntar: si la segunda dice que sí, se sigue.
  useEffect(() => {
    if (fase === 'guardar' && wallet.guardada) despues();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fase, wallet.guardada]);

  // No se pudo preparar Wallet: de vuelta al paso 1, con el error a la vista.
  useEffect(() => {
    if (fase === 'wallet' && props.error) {
      recordarPendiente(slug, false);
      setFase('guardar');
    }
  }, [fase, props.error, slug]);

  // Instalada desde el menú del navegador mientras estaba abierto el paso.
  useEffect(() => {
    if (fase !== 'guardar') return;
    const alInstalar = () => despues();
    window.addEventListener('appinstalled', alInstalar);
    return () => window.removeEventListener('appinstalled', alInstalar);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fase, avisos.posibles, avisos.activos]);

  // Los avisos quedaron activos solos (o desde aquí): no se piden.
  useEffect(() => { if (fase === 'avisos' && avisos.activos) setFase('listo'); }, [fase, avisos.activos]);

  if (!fase) return null;
  const cerrar = () => {
    recordarPendiente(slug, false);
    setFase(null);
  };

  function irAWallet() {
    desde.current = wallet.vez;
    recordarPendiente(slug, true);
    setFase('wallet');
    wallet.abrir();
  }

  async function instalarApp() {
    if (sinApp) {
      location.href = enlaceChrome(location.href);
      return;
    }
    if (!instalar) {
      setPasosManual(true);
      return;
    }
    await instalar.prompt().catch(() => {});
    const r = await instalar.userChoice?.catch(() => null);
    props.alUsarInstalar();
    if (r?.outcome === 'dismissed') return; // sigue en el paso 1
    props.alInstalar();
    despues();
  }

  const regalo = props.regalo;
  /** iPhone en Safari: la animación y la flecha a su barra. */
  const conAnimacion = plataforma === 'ios' && !dentroDeApp ? safari : null;
  const conWallet = wallet.disponible && plataforma !== 'ios';
  const marca = (
    <span className="fz-paso__marca" aria-hidden="true">
      {props.logo ? <img src={props.logo} alt="" /> : <b>{props.negocio.slice(0, 1).toUpperCase()}</b>}
    </span>
  );

  let cuerpo: React.ReactNode;
  if (fase === 'wallet') {
    cuerpo = (
      <>
        {marca}
        <h2 id="fz-paso-t">{wallet.ocupado ? 'Abriendo Google Wallet…' : 'Comprobando tu tarjeta…'}</h2>
        <p>{wallet.ocupado ? 'Toca «Guardar» en la pantalla de Google y vuelve aquí.' : 'Un momento: le preguntamos a Google Wallet si quedó guardada.'}</p>
      </>
    );
  } else if (fase === 'guardar') {
    cuerpo = (
      <>
        <small className="fz-paso__num">Paso 1 de 2 · tu tarjeta ya está creada</small>
        {/* Con la animación de iPhone no hay sitio: sin icono y con el texto corto. */}
        {conAnimacion ? null : regalo ? <span className="fz-paso__icono fz-paso__icono--regalo" aria-hidden="true"><Gift /></span> : marca}
        <h2 id="fz-paso-t">{regalo ? `Guárdala y llévate ${regalo} de regalo` : 'Guarda tu tarjeta en tu teléfono'}</h2>
        {conAnimacion ? (
          <p>Queda como una app y te avisamos cuando ganes {props.premio ?? 'un premio'}. Mira cómo:</p>
        ) : (
          <p>
            {plataforma === 'otra' ? 'La abres con un toque al llegar a ' : 'Queda como una app: la abres con un toque al llegar a '}
            {props.negocio}
            {props.premio ? ` y te avisamos cuando ganes ${props.premio}.` : ' y te avisamos de tus premios.'}
            {' '}Si cierras esta página sin guardarla, es fácil perderla.
          </p>
        )}

        {plataforma === 'ios' ? (
          dentroDeApp ? (
            <div className="fz-paso__pasos">
              <p><b>Ábrela en Safari para guardarla:</b> toca <b>···</b> arriba y elige <b>«Abrir en el navegador»</b>.</p>
            </div>
          ) : (
            <>
              {safari ? <AnimacionIos ios={safari} negocio={props.negocio} logo={props.logo} /> : (
                <ol className="fz-paso__pasos">
                  <li><span>1</span> Toca <Share size={17} aria-label="Compartir" /> <b>Compartir</b> en la barra del navegador <small>(o ··· y luego Compartir)</small></li>
                  <li><span>2</span> Elige <SquarePlus size={17} aria-hidden="true" /> <b>«Añadir a pantalla de inicio»</b></li>
                  <li><span>3</span> Ábrela desde el icono de {props.negocio}{regalo ? ': ahí se suma tu regalo' : ''}</li>
                </ol>
              )}
              <button type="button" className="fz-paso__ir" onClick={() => setFase('ios-listo')}>
                <Check size={18} aria-hidden="true" /> Ya la añadí
              </button>
            </>
          )
        ) : (
          <>
            {/* 16-dic-2026 (Alvaro: «tengo más control con que instalen la app»): en Android lo grande
                es instalarla; Google Wallet queda debajo, para quien no puede instalar. */}
            {plataforma === 'android' && (pasosManual && !instalar && !sinApp ? (
              <>
                <ol className="fz-paso__pasos">
                  <li><span>1</span> Toca <EllipsisVertical size={17} aria-label="menú" /> arriba a la derecha</li>
                  <li><span>2</span> Elige <b>«Instalar app»</b> o <b>«Agregar a pantalla principal»</b></li>
                </ol>
                {/* Sin señal del navegador: no se anota ni se regala aquí; eso pasa al abrirla desde el icono. */}
                <button type="button" className="fz-paso__ir" onClick={despues}>
                  <Check size={18} aria-hidden="true" /> Ya la instalé
                </button>
              </>
            ) : (
              <button type="button" className="fz-paso__ir" onClick={() => void instalarApp()}>
                {sinApp ? <><ExternalLink size={18} aria-hidden="true" /> Abrir en Chrome para instalarla</>
                  : <><Download size={18} aria-hidden="true" /> Instalar mi tarjeta</>}
              </button>
            ))}
            {conWallet && (
              <div className={plataforma === 'android' ? 'fz-paso__alterna' : undefined}>
                {plataforma === 'android' && <small>¿Prefieres Google Wallet?</small>}
                <button type="button" className="fz-paso__wallet" onClick={irAWallet} disabled={wallet.ocupado} aria-label="Agregar a Google Wallet">
                  {wallet.ocupado ? 'Preparando…' : (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src="/wallet/es419_add_to_google_wallet_wallet-button.svg" alt="" width={378} height={50} />
                  )}
                </button>
              </div>
            )}
          </>
        )}
        {props.error && <p className="fz-paso__error" role="alert">{props.error}</p>}
        <button type="button" className={`fz-paso__no${salida ? '' : ' fz-paso__no--espera'}`} onClick={cerrar} disabled={!salida}>
          Seguir sin guardarla
        </button>
      </>
    );
  } else if (fase === 'ios-listo') {
    cuerpo = (
      <>
        <span className="fz-paso__icono" aria-hidden="true"><Check /></span>
        <h2 id="fz-paso-t">Ahora ábrela desde tu pantalla de inicio</h2>
        <p>
          Busca el icono de {props.negocio} y ábrelo.
          {regalo ? ` Al abrirla ahí se suma tu ${regalo} de regalo.` : ''}
          {props.conAvisos ? ' Desde ahí también activas los avisos de tus premios.' : ''}
        </p>
        <button type="button" className="fz-paso__ir" onClick={cerrar}>Entendido</button>
        <button type="button" className="fz-paso__no" onClick={() => setFase('guardar')}>Volver a ver los pasos</button>
      </>
    );
  } else if (fase === 'avisos') {
    cuerpo = (
      <>
        <small className="fz-paso__num">Paso 2 de 2</small>
        <span className="fz-paso__icono fz-paso__icono--campana" aria-hidden="true"><Bell /></span>
        <h2 id="fz-paso-t">Último paso: activa tus avisos</h2>
        <p>
          Te avisamos cuando ganes {props.premio ? props.premio : 'un premio'}. Las promociones de {props.negocio} solo les llegan a quienes los activan.
        </p>
        <button type="button" className="fz-paso__ir" disabled={avisos.ocupado}
          onClick={() => void avisos.activar().finally(() => setFase('listo'))}>
          <Bell size={18} aria-hidden="true" /> {avisos.ocupado ? 'Activando…' : 'Activar mis avisos'}
        </button>
        <p className="fz-paso__fino">Solo a ti, en este teléfono. Te das de baja cuando quieras.</p>
        <button type="button" className="fz-paso__no" onClick={() => setFase('listo')}>Ahora no</button>
      </>
    );
  } else {
    cuerpo = (
      <>
        <span className={`fz-paso__icono${props.regaloGanado ? ' fz-paso__icono--regalo' : ''}`} aria-hidden="true">{props.regaloGanado ? <Gift /> : <Check />}</span>
        <h2 id="fz-paso-t">{props.regaloGanado ? '¡Ganaste tu regalo!' : '¡Todo listo!'}</h2>
        <p>
          {props.regaloGanado ? `Ya tienes ${props.regaloGanado} en tu tarjeta por guardarla. ` : ''}
          Muéstrala en caja en cada visita para seguir sumando.
        </p>
        <button type="button" className="fz-paso__ir" onClick={cerrar}>Ver mi tarjeta</button>
      </>
    );
  }

  const flecha = fase === 'guardar' ? conAnimacion : null;
  return (
    <div className="fz-paso" role="dialog" aria-modal="true" aria-labelledby="fz-paso-t">
      <div className={`fz-paso__hoja${flecha ? ' fz-paso__hoja--flecha' : ''}`}>{cuerpo}</div>
      {flecha && <FlechaSafari ios={flecha} />}
    </div>
  );
}
