'use client';

/**
 * iPhone · cómo añadirla a la pantalla de inicio, con una animación (16-dic-2026, Alvaro eligió
 * la «C» entre flecha, pasos por versión y animación).
 *
 * Safari no deja instalar con un botón (no hay beforeinstallprompt ni navigator.install): solo
 * Compartir › «Añadir a pantalla de inicio». Así que se enseña: un teléfono chiquito hace los
 * toques solo, en bucle, y una flecha dorada rebota abajo, encima del botón de verdad de Safari.
 *
 * El botón cambia según la versión:
 *   · iOS 18 o antes: Compartir está en la barra de abajo, al centro.
 *   · iOS 26: la barra compacta lo esconde: primero «···» abajo a la derecha, luego Compartir.
 * Safari 26 congela el iOS del user agent en 18_6, así que la versión se lee de `Version/26`.
 */
import { Ellipsis, Share, SquarePlus } from 'lucide-react';

export type IosSafari = '18' | '26';

/** Safari de iPhone y su barra; null en Chrome, Firefox… de iPhone (ahí Compartir está arriba). */
export function versionSafari(ua: string): IosSafari | null {
  if (!/iPhone|iPod/i.test(ua) || !/Safari\//.test(ua) || /CriOS|FxiOS|EdgiOS|OPiOS|GSA\/|FBAN|FBAV|Instagram/i.test(ua)) return null;
  const v = Number(/Version\/(\d+)/.exec(ua)?.[1] ?? 0);
  return v >= 26 ? '26' : '18';
}

export default function AnimacionIos({ ios, negocio, logo }: { ios: IosSafari; negocio: string; logo: string | null }) {
  return (
    <>
      <div className="fz-anim" role="img"
        aria-label={ios === '26'
          ? 'Toca los tres puntos abajo a la derecha, luego Compartir y «Añadir a pantalla de inicio».'
          : 'Toca Compartir abajo al centro y luego «Añadir a pantalla de inicio».'}>
        <div className="fz-anim__tel" aria-hidden="true">
          <div className="fz-anim__pagina"><i /><i /><i /></div>
          <div className="fz-anim__hoja">
            {ios === '26' && <div className="fz-anim__fila"><Share size={13} /> Compartir</div>}
            <div className="fz-anim__fila fz-anim__fila--anadir"><SquarePlus size={13} /> Añadir a pantalla de inicio</div>
          </div>
          <div className="fz-anim__inicio">
            <span className="fz-anim__app">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              {logo ? <img src={logo} alt="" /> : negocio.slice(0, 1).toUpperCase()}
            </span>
          </div>
          <div className={`fz-anim__barra fz-anim__barra--${ios}`}>{ios === '26' ? <Ellipsis size={14} /> : <Share size={14} />}</div>
          <span className={`fz-anim__dedo fz-anim__dedo--${ios}`} />
        </div>
      </div>
      <p className="fz-anim__texto">
        {ios === '26'
          ? <><b>···</b> › <b>Compartir</b> › <b>Añadir a pantalla de inicio</b></>
          : <><b>Compartir</b> › <b>Añadir a pantalla de inicio</b></>}
      </p>
    </>
  );
}

/** Apunta al botón de verdad, en la barra de Safari, fuera de la página. Va fuera de la hoja
 *  (que se desplaza y está animada): directo dentro de `.fz-paso`, que ocupa toda la pantalla. */
export function FlechaSafari({ ios }: { ios: IosSafari }) {
  return (
    <div className={`fz-anim__flecha fz-anim__flecha--${ios}`} aria-hidden="true">
      <b>{ios === '26' ? 'Toca ···' : 'Toca Compartir'}</b>
      <span>↓</span>
    </div>
  );
}
