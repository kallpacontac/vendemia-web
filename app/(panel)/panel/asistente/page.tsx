'use client';

/**
 * ══════════════════════════════════════════════════════════════════════════
 * MIA · el dueño le habla o le escribe sobre su negocio
 * ══════════════════════════════════════════════════════════════════════════
 *
 * 19-dic-2026, Alvaro: «hazla nomás, dejemos de usar la del bot». Esta página
 * ya no le pregunta al bot por la cola de comandos: enseña a Mia, la misma que
 * flota en todo el panel (components/panel/operador/Operador.tsx), a página
 * entera. Vive en la web, así que funciona aunque el bot esté apagado: no hay
 * más «Mia se está activando para tu negocio».
 *
 * Solo decide quién entra: el dueño y el administrador sí; el empleado ve la
 * tarjeta de «no es para ti» (la entrada del menú ya no la ve).
 *
 * La Mia anterior (components/panel/asistente/*: conversación con el bot,
 * bloqueo de 10 min, audio que transcribía el bot) queda sin usar.
 */
import '@/components/panel/asistente/asistente.css';
import { Lock } from 'lucide-react';
import Topbar from '@/components/panel/Topbar';
import { useSesion } from '@/components/panel/Sesion';
import { MiaPagina } from '@/components/panel/operador/Operador';
import { puedeUsarAsistente } from '@/lib/panel/asistente';
import { rolDeNegocio } from '@/lib/panel/roles';

export default function Asistente() {
  const { session, companyId, compania } = useSesion();
  if (!session || !companyId) return null;

  return (
    <main className="main main--asistente">
      <div className="wrap">
        {/* Sin título: Mia ya dice lo que es, y en el celular cada línea cuenta. */}
        <Topbar />

        {!puedeUsarAsistente(rolDeNegocio(compania?.rol)) ? (
          <section className="asis-tarjeta">
            <span className="asis-tarjeta__ico">
              <Lock size={22} />
            </span>
            <h2>Mia es para el dueño y el administrador del negocio</h2>
            <p>Aquí Mia contesta con los datos del negocio. Si necesitas algo, pídeselo a quien lo administra.</p>
          </section>
        ) : (
          <MiaPagina />
        )}
      </div>
    </main>
  );
}
