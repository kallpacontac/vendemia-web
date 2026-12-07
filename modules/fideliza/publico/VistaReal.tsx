'use client';

/**
 * Dentro del marco de la vista previa (PaginaVista): recibe del panel los datos de ejemplo,
 * pinta la tarjeta real y le devuelve su alto y dónde quedó lo que el dueño está editando.
 * Solo escucha a su propio sitio (`origin`): nadie de fuera le puede mandar qué pintar.
 */
import { useEffect, useRef, useState } from 'react';
import Tarjeta, { type DatosTarjeta } from './Tarjeta';
import type { Extras } from './ExtrasTarjeta';

export interface MensajeVista {
  tipo: 'fz-vista';
  datos: DatosTarjeta;
  extras: Extras | null;
  wallet: boolean;
  foco: string | null;
}

/** Dónde cae cada zona del editor (ui/VistaTarjeta) en la tarjeta de verdad. */
const ZONAS: Record<string, string> = {
  color: '.fz-carnet',
  logo: '.fz-cab .fz-logo',
  negocio: '.fz-cab h1',
  frase: '.fz-cab p',
  programa: '.fz-carnet__programa',
  umbral: '.fz-sellos, .fz-carnet .fz-barra',
  premio: '.fz-meta-premio',
  wallet: '.fz-wallet-caja',
  avisos: '.fz-avisos-caja',
  visitas: '.fz-movs-caja',
};

const CSS = `html,body{overflow:hidden}.fz{min-height:0!important;padding-bottom:16px!important}
.vz-foco{outline:3px solid #FFB800!important;outline-offset:3px;box-shadow:0 0 0 8px rgba(255,184,0,.3)!important;border-radius:14px}`;

const alPanel = (m: Record<string, unknown>) => window.parent.postMessage(m, window.location.origin);

export default function VistaReal({ qrSvg }: { qrSvg: string }) {
  const [m, setM] = useState<MensajeVista | null>(null);
  const [leido] = useState(() => new Date().toISOString());
  const raiz = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const alMensaje = (e: MessageEvent) => {
      if (e.origin !== window.location.origin || e.source !== window.parent) return;
      if ((e.data as MensajeVista | null)?.tipo === 'fz-vista') setM(e.data as MensajeVista);
    };
    window.addEventListener('message', alMensaje);
    alPanel({ tipo: 'fz-vista-lista' });
    return () => window.removeEventListener('message', alMensaje);
  }, []);

  useEffect(() => {
    if (!raiz.current) return;
    const medir = () => alPanel({ tipo: 'fz-vista-alto', alto: raiz.current?.scrollHeight ?? 0 });
    const ro = new ResizeObserver(medir);
    ro.observe(raiz.current);
    medir();
    return () => ro.disconnect();
  }, [m !== null]); // eslint-disable-line react-hooks/exhaustive-deps

  // Lo que se está editando: resaltado, y al panel dónde quedó para traerlo a la vista.
  useEffect(() => {
    document.querySelectorAll('.vz-foco').forEach((el) => el.classList.remove('vz-foco'));
    const sel = m?.foco ? ZONAS[m.foco] : undefined;
    const el = sel ? document.querySelector<HTMLElement>(sel) : null;
    if (!el) return;
    el.classList.add('vz-foco');
    const r = el.getBoundingClientRect();
    alPanel({ tipo: 'fz-vista-foco', arriba: r.top + window.scrollY, alto: r.height });
  }, [m]);

  return (
    <div ref={raiz}>
      <style>{CSS}</style>
      {m && (
        <Tarjeta
          token="vista-previa"
          inicial={m.datos}
          leidoEn={leido}
          qrSvg={qrSvg}
          vapid="vista"
          walletDisponible={m.wallet}
          walletDemo={false}
          muestra={{ extras: m.extras }}
        />
      )}
    </div>
  );
}
