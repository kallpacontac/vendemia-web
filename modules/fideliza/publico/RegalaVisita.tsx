'use client';

/**
 * «Regálale a un amigo» en la tarjeta del cliente (3-dic-2026, sql/0033). Antes era «Invita a un
 * amigo» con un enlace pelado. Ahora va primero lo que recibe el amigo (es más fácil mandar un regalo
 * que pedir un favor) y después lo que gana quien lo manda.
 *
 *   · El vale se ve aquí igual que le llega al amigo por WhatsApp.
 *   · Un botón: WhatsApp con el mensaje escrito; solo hay que elegir a quién.
 *     8-dic-2026 (Alvaro): en el celular va como FOTO (el vale con «Para reclamarlo: toca el enlace…», /n/<slug>/vale?envio=1; sin QR desde el 8-dic) y
 *     el enlace con qué hacer en el texto, por el menú de compartir: no se depende de que WhatsApp
 *     arme la vista previa del enlace. La foto se baja antes (al ver el bloque) para compartirla al
 *     toque: el navegador solo deja compartir justo después de tocar. Sin compartir archivos
 *     (computadora), el WhatsApp de siempre con el texto.
 *   · «Está aquí conmigo»: el QR del mismo enlace, para el amigo que está al lado.
 *   · Sus amigos, con «Recordarle» a los que aún no vienen. Solo nombre de pila y si vino.
 */
import { useEffect, useRef, useState } from 'react';
import { Check, Copy, Gift, QrCode } from 'lucide-react';
import { fotoEnCirculo } from '@/modules/fideliza/dominio/encuadre';
import { ValeWeb, colorValeValido } from '@/modules/fideliza/dominio/vale';

export interface Amigos {
  codigo: string;
  cada: number;
  premio: string;
  regalo: boolean;
  invitados: number;
  vinieron: number;
  avance: number;
  ganados: number;
  /** 0033 */
  regalo_texto?: string | null;
  regalo_dias?: number | null;
  sello_amigo?: boolean;
  vale_color?: string;
  lista?: { nombre: string; vino: boolean }[];
}

const plural = (n: number, uno: string, varios: string) => (n === 1 ? uno : varios);
/** Sin la 0033 solo se sabe si hay un sello. */
export const regaloDe = (a: Amigos): string | null => a.regalo_texto ?? (a.regalo ? '1 sello para empezar' : null);

export function mensajeRegalo(a: Amigos, negocio: string, enlace: string) {
  const r = regaloDe(a);
  return r
    ? `Te regalo *${r}* en ${negocio} 🎁\nPara reclamarlo, saca tu tarjeta aquí 👉 ${enlace}`
    : `Te invito a ${negocio} 🙌\nSaca tu tarjeta aquí y junta premios 👉 ${enlace}`;
}

/** La foto que se manda: el vale con cómo reclamarlo (servidor/rutas/vale.tsx). */
function urlFoto(enlace: string, version: string) {
  try {
    const u = new URL(enlace);
    return `${u.pathname.replace(/\/unirse$/, '/vale')}?de=${u.searchParams.get('de') ?? ''}&envio=1&v=${version}`;
  } catch {
    return null;
  }
}
const huella = (t: string) => Array.from(t).reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7).toString(36);

/** La dirección de la foto del vale; cambia si cambia lo que dice (para no usar una vieja). */
export function fotoDelVale(a: Amigos, enlace: string, negocio: string, quien: string, marca: string) {
  return urlFoto(enlace, huella(`${quien}|${regaloDe(a)}|${a.regalo_dias}|${a.vale_color}|${marca}|${negocio}`));
}

/**
 * La foto, bajada de antemano (`cuando`): el navegador solo deja compartir justo después de tocar,
 * sin esperar a una descarga. null si el teléfono no comparte archivos o si no se pudo bajar.
 */
export function useFotoVale(url: string | null, cuando: boolean): File | null {
  const [foto, setFoto] = useState<File | null>(null);
  useEffect(() => {
    if (!url || !cuando || foto || typeof navigator === 'undefined' || typeof navigator.canShare !== 'function') return;
    let vivo = true;
    fetch(url)
      .then((r) => (r.ok ? r.blob() : null))
      .then((b) => {
        if (!vivo || !b) return;
        const f = new File([b], 'regalo.png', { type: 'image/png' });
        if (navigator.canShare({ files: [f] })) setFoto(f);
      })
      .catch(() => {}); // sin foto: el WhatsApp de siempre
    return () => { vivo = false; };
  }, [url, cuando, foto]);
  return foto;
}

const wa = (texto: string) => `https://wa.me/?text=${encodeURIComponent(texto)}`;

/**
 * Con foto: el menú de compartir (WhatsApp sale ahí) con el vale y el texto. Sin ella no hace nada
 * y el enlace a WhatsApp con el texto sigue su camino.
 */
export function compartirVale(e: React.MouseEvent<HTMLAnchorElement>, foto: File | null, texto: string) {
  if (!foto) return;
  e.preventDefault();
  navigator.share({ files: [foto], text: texto }).catch((err) => {
    // Cerró el menú: no pasa nada. Otro fallo: el WhatsApp de siempre.
    if ((err as DOMException)?.name !== 'AbortError') window.open(wa(texto), '_blank', 'noopener');
  });
}

export default function RegalaVisita({ a, enlace, negocio, logo, marca, quien }: {
  a: Amigos; enlace: string; negocio: string; logo: string | null; marca: string; quien: string;
}) {
  const [copiado, setCopiado] = useState(false);
  const [aqui, setAqui] = useState(false);
  const [qr, setQr] = useState('');
  const raiz = useRef<HTMLElement>(null);
  const regalo = regaloDe(a);
  const faltan = Math.max(a.cada - a.avance, 0);
  const enCamino = Math.max(a.invitados - a.vinieron, 0);

  useEffect(() => {
    if (!aqui || qr) return;
    let vivo = true;
    void import('qrcode').then((q) => q.default.toString(enlace, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' })).then((s) => vivo && setQr(s)).catch(() => {});
    return () => { vivo = false; };
  }, [aqui, qr, enlace]);

  // La foto se baja cuando el bloque se ve, solo si el teléfono sabe compartir archivos.
  const [visto, setVisto] = useState(false);
  const foto = useFotoVale(fotoDelVale(a, enlace, negocio, quien, marca), visto);
  useEffect(() => {
    if (!raiz.current || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(([e]) => {
      if (!e.isIntersecting) return;
      io.disconnect();
      setVisto(true);
    }, { rootMargin: '200px' });
    io.observe(raiz.current);
    return () => io.disconnect();
  }, []);

  /** Con foto: el menú de compartir (WhatsApp sale ahí). Sin ella, el enlace a WhatsApp hace lo suyo. */
  function regalar(e: React.MouseEvent<HTMLAnchorElement>) {
    compartirVale(e, foto, mensajeRegalo(a, negocio, enlace));
  }

  async function copiar() {
    try {
      await navigator.clipboard.writeText(enlace);
      setCopiado(true);
      setTimeout(() => setCopiado(false), 2500);
    } catch {
      /* el navegador no deja: quedan WhatsApp y el QR */
    }
  }
  return (
    <section ref={raiz} className="fz-caja fz-caja--flujo fz-amigos" aria-label="Regálale a un amigo">
      <p className="fz-amigos__titulo"><Gift size={19} aria-hidden="true" /> {regalo ? 'Regálale a un amigo' : 'Invita a un amigo'}</p>
      {/* 7-dic-2026: los dos lados del trato de entrada, antes del vale: el regalo y lo que gana quien lo manda. */}
      <p className="fz-amigos__trato">
        {regalo ? <>Tu amigo recibe <b>{regalo}</b>. </> : null}
        Tú ganas <b>{a.premio}</b> {a.cada === 1 ? 'cuando venga' : `por cada ${a.cada} amigos que vengan`}.
      </p>
      <ValeWeb d={{ negocio, logo: logo ? fotoEnCirculo(logo) : null, quien, regalo, dias: a.regalo_dias, marca, color: colorValeValido(a.vale_color) }} className="fz-amigos__vale" />
      <a className="fz-btn fz-amigos__wa" href={wa(mensajeRegalo(a, negocio, enlace))} target="_blank" rel="noopener noreferrer" onClick={regalar}>
        {regalo ? 'Regalar por WhatsApp' : 'Invitar por WhatsApp'}
      </a>
      {foto && <p className="fz-mini fz-amigos__como">Le llega el vale como foto, con el enlace para reclamarlo.</p>}
      <div className="fz-amigos__mas">
        <button type="button" className="fz-btn" aria-expanded={aqui} onClick={() => setAqui(!aqui)}><QrCode size={17} aria-hidden="true" /> Está aquí conmigo</button>
        <button type="button" className="fz-btn" onClick={() => void copiar()}>
          {copiado ? <><Check size={17} aria-hidden="true" /> Copiado</> : <><Copy size={17} aria-hidden="true" /> Copiar enlace</>}
        </button>
      </div>
      {aqui && (
        <div className="fz-amigos__qr">
          <div className="fz-qr" role="img" aria-label="QR para tu amigo" dangerouslySetInnerHTML={{ __html: qr }} />
          <p className="fz-nota">Que lo escanee con su cámara.</p>
        </div>
      )}

      <div className="fz-amigos__gana">
        <p>
          <b>Tus amigos</b>
          <span>
            {a.avance === 0
              ? `Por cada ${a.cada === 1 ? 'amigo que venga' : `${a.cada} amigos que vengan`}.`
              : `Te ${plural(faltan, 'falta', 'faltan')} ${faltan} ${plural(faltan, 'amigo', 'amigos')}.`}
            {a.sello_amigo ? ' Y 1 sello por cada uno.' : ''}
            {a.ganados > 0 ? ` Ya ganaste ${a.ganados} ${plural(a.ganados, 'premio', 'premios')} así.` : ''}
          </span>
        </p>
        <div className="fz-amigos__cupos" role="img" aria-label={`${a.avance} de ${a.cada} amigos`}>
          {Array.from({ length: a.cada }, (_, i) =>
            i < a.avance ? <span key={i} className="vino">vino</span>
            : i < a.avance + enCamino ? <span key={i} className="espera">en camino</span>
            : <span key={i}>amigo {i + 1}</span>,
          )}
        </div>
      </div>

      {(a.lista?.length ?? 0) > 0 && (
        <ul className="fz-amigos__lista" aria-label="Tus amigos">
          {a.lista!.map((x, i) => (
            <li key={i}>
              <span>{x.nombre}</span>
              {x.vino
                ? <small className="vino"><Check size={14} aria-hidden="true" /> Vino</small>
                : <a className="fz-link" href={wa(`${x.nombre === 'Tu amigo' ? 'Hola' : `Hola ${x.nombre}`}, ${regalo ? 'no te olvides de tu regalo' : 'te espero'} en ${negocio} 😉 Enseña tu tarjeta cuando vayas.`)} target="_blank" rel="noopener noreferrer">Recordarle</a>}
            </li>
          ))}
        </ul>
      )}
      <p className="fz-mini">Cuenta cuando tu amigo viene por primera vez y le ponen su sello.</p>
    </section>
  );
}
