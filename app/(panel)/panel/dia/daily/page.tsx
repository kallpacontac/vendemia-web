'use client';

/**
 * LA DAILY · inicio y cierre de la jornada con Mia (datos 0054).
 * Llega desde el aviso (push o WhatsApp) con ?m=inicio o ?m=cierre.
 * Ver components/panel/daily/Daily.tsx y docs/mia-proactiva-daily-y-disparadores.md.
 */
import { Suspense } from 'react';
import Topbar from '@/components/panel/Topbar';
import Daily from '@/components/panel/daily/Daily';

export default function Pagina() {
  return (
    <main className="main main--daily">
      <div className="wrap">
        <Topbar />
        <Suspense fallback={null}>
          <Daily />
        </Suspense>
      </div>
    </main>
  );
}
