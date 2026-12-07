/**
 * ══════════════════════════════════════════════════════════════════════════
 * LA VISTA PREVIA DE LA TARJETA · /vista/tarjeta (solo dentro del panel)
 * ══════════════════════════════════════════════════════════════════════════
 *
 * 7-dic-2026 (Alvaro: «la previsualización se ve así»): la vista de Mi club era un dibujo
 * aparte y se quedaba atrás cada vez que cambiaba la tarjeta. Ahora el panel la enmarca
 * (ui/VistaTarjeta.tsx) y aquí se pinta la tarjeta DE VERDAD (Tarjeta.tsx en modo muestra)
 * con los datos de ejemplo que el panel manda por postMessage.
 *
 * Va en el dominio del panel (no en /m/): /m/ prohíbe que la enmarquen y aquí basta con
 * el SAMEORIGIN de siempre. No lee nada de nadie: solo pinta lo que le manda su propio sitio.
 */
import type { Metadata } from 'next';
import QRCode from 'qrcode';
import '@/modules/fideliza/estilos/tarjeta.css';
import VistaReal from './VistaReal';

export const metadata: Metadata = {
  title: 'Vista previa de la tarjeta',
  robots: { index: false, follow: false },
};

export default async function PaginaVista() {
  const qr = await QRCode.toString('vista-previa-de-la-tarjeta', { type: 'svg', margin: 1, errorCorrectionLevel: 'M' });
  return <VistaReal qrSvg={qr} />;
}
