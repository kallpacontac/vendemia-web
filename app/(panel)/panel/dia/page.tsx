'use client';

/**
 * MI DÍA · el tablero de pendientes de cada persona, a pantalla entera.
 *
 * 21-dic-2026, Alvaro: «en Mia no creo que sea el lugar correcto… un tablero que
 * abarque y aproveche la pantalla». Mia sigue creando post-its y diciendo qué
 * hacer hoy; aquí se ven, se dictan y se ordenan. Ver components/panel/dia/MiDia.tsx
 * y docs/mi-dia-organizar-el-trabajo.md.
 */
import Topbar from '@/components/panel/Topbar';
import MiDia from '@/components/panel/dia/MiDia';

export default function Pagina() {
  return (
    <main className="main main--dia">
      <div className="wrap">
        <Topbar />
        <MiDia />
      </div>
    </main>
  );
}
