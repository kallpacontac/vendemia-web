'use client';

/**
 * PRIMEROS PASOS · /panel/empezar
 *
 * Lo que sigue al alta del negocio: qué vendes (dicho o pegado) → esto entendí
 * → prueba a Mia. Un negocio que ya tiene catálogo entra directo a la prueba
 * (?paso=vender para cargar más). Ver components/panel/empezar/Primeros.tsx.
 */
import Topbar from '@/components/panel/Topbar';
import Empezar from '@/components/panel/empezar/Empezar';

export default function Pagina() {
  return (
    <main className="main main--empezar">
      <div className="wrap">
        <Topbar />
        <Empezar />
      </div>
    </main>
  );
}
