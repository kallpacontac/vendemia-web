'use client';

/**
 * «Regálale a un amigo» en la tarjeta del cliente (3-dic-2026, sql/0033). Antes era «Invita a un
 * amigo» con un enlace pelado. Ahora va primero lo que recibe el amigo (es más fácil mandar un regalo
 * que pedir un favor) y después lo que gana quien lo manda.
 *
 *   · El vale se ve aquí igual que le llega al amigo por WhatsApp.
 *   · Un botón: WhatsApp con el mensaje escrito; solo hay que elegir a quién.
 *   · «Está aquí conmigo»: el QR del mismo enlace, para el amigo que está al lado.
 *   · Sus amigos, con «Recordarle» a los que aún no vienen. Solo nombre de pila y si vino.
 */
import { useEffect, useState } from 'react';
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
    ? `Te regalo esto en ${negocio}: *${r}* 🎁 Ábrelo y queda guardado para tu primera visita: ${enlace}`
    : `Te invito a ${negocio}. Saca tu tarjeta con mi enlace y junta premios: ${enlace}`;
}

export default function RegalaVisita({ a, enlace, negocio, logo, marca, quien }: {
  a: Amigos; enlace: string; negocio: string; logo: string | null; marca: string; quien: string;
}) {
  const [copiado, setCopiado] = useState(false);
  const [aqui, setAqui] = useState(false);
  const [qr, setQr] = useState('');
  const regalo = regaloDe(a);
  const faltan = Math.max(a.cada - a.avance, 0);
  const enCamino = Math.max(a.invitados - a.vinieron, 0);

  useEffect(() => {
    if (!aqui || qr) return;
    let vivo = true;
    void import('qrcode').then((q) => q.default.toString(enlace, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' })).then((s) => vivo && setQr(s)).catch(() => {});
    return () => { vivo = false; };
  }, [aqui, qr, enlace]);

  async function copiar() {
    try {
      await navigator.clipboard.writeText(enlace);
      setCopiado(true);
      setTimeout(() => setCopiado(false), 2500);
    } catch {
      /* el navegador no deja: quedan WhatsApp y el QR */
    }
  }
  const wa = (texto: string) => `https://wa.me/?text=${encodeURIComponent(texto)}`;

  return (
    <section className="fz-caja fz-caja--flujo fz-amigos" aria-label="Regálale a un amigo">
      <p className="fz-amigos__titulo"><Gift size={19} aria-hidden="true" /> {regalo ? 'Regálale a un amigo' : 'Invita a un amigo'}</p>
      {/* 7-dic-2026: los dos lados del trato de entrada, antes del vale: el regalo y lo que gana quien lo manda. */}
      <p className="fz-amigos__trato">
        {regalo ? <>Tu amigo recibe <b>{regalo}</b>. </> : null}
        Tú ganas <b>{a.premio}</b> {a.cada === 1 ? 'cuando venga' : `por cada ${a.cada} amigos que vengan`}.
      </p>
      <ValeWeb d={{ negocio, logo: logo ? fotoEnCirculo(logo) : null, quien, regalo, dias: a.regalo_dias, marca, color: colorValeValido(a.vale_color) }} className="fz-amigos__vale" />
      <a className="fz-btn fz-amigos__wa" href={wa(mensajeRegalo(a, negocio, enlace))} target="_blank" rel="noopener noreferrer">
        {regalo ? 'Regalar por WhatsApp' : 'Invitar por WhatsApp'}
      </a>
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
