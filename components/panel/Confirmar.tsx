'use client';

/**
 * ══════════════════════════════════════════════════════════════════════════
 * «¿SEGURO?» · el paso antes de tocar la cita de alguien
 * ══════════════════════════════════════════════════════════════════════════
 *
 * Mover o cancelar una cita le cambia el día a una persona real, y con
 * `window.confirm` el navegador enseña un cuadro del sistema donde no cabe
 * decir QUÉ se va a cambiar: ni el nombre, ni el antes y el después. Aquí sí.
 *
 * Importa el doble desde que se puede arrastrar en la rejilla: soltar es un
 * gesto fácil de hacer sin querer, y sin este paso un resbalón movería la cita
 * de un cliente sin que nadie se enterase.
 *
 * Se cierra con Escape o pulsando fuera —igual que el menú de la cuenta—, y
 * NUNCA al confirmar por accidente: el botón de confirmar no recibe el foco de
 * entrada, así que un Enter suelto no dispara nada.
 */
import { useEffect, useRef } from 'react';
import { AlertTriangle } from 'lucide-react';

export default function Confirmar({
  titulo,
  detalle,
  textoConfirmar = 'Confirmar',
  textoCerrar = 'Dejarlo',
  peligro = false,
  ocupado = false,
  alConfirmar,
  alCerrar,
}: {
  titulo: string;
  /** Qué va a pasar exactamente. Sale en el cuerpo, no en el botón. */
  detalle: React.ReactNode;
  textoConfirmar?: string;
  textoCerrar?: string;
  /** true pinta el botón en rojo: lo que se va a hacer no se deshace solo. */
  peligro?: boolean;
  ocupado?: boolean;
  alConfirmar: () => void;
  alCerrar: () => void;
}) {
  const caja = useRef<HTMLDivElement>(null);

  useEffect(() => {
    // En captura y sin propagar: si hay una hoja abierta debajo (tablero de canchas), Escape
    // cierra solo este cuadro y no también la hoja.
    const tecla = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      alCerrar();
    };
    window.addEventListener('keydown', tecla, true);
    return () => window.removeEventListener('keydown', tecla, true);
  }, [alCerrar]);

  return (
    <div
      className="modal-fondo"
      role="presentation"
      // Solo si el clic empieza Y acaba en el fondo: arrastrar texto desde
      // dentro y soltar fuera no puede cerrar el cuadro.
      onClick={(e) => {
        if (e.target === e.currentTarget) alCerrar();
      }}
    >
      <div className="modal" role="dialog" aria-modal="true" aria-label={titulo} ref={caja}>
        <div className="modal__cab">
          <AlertTriangle size={16} />
          <b>{titulo}</b>
        </div>
        <div className="modal__cuerpo">{detalle}</div>
        <div className="modal__pie">
          <button type="button" className="btn btn-ghost" onClick={alCerrar} disabled={ocupado}>
            {textoCerrar}
          </button>
          <button
            type="button"
            className={`btn ${peligro ? 'btn-peligro' : 'btn-primary'}`}
            onClick={alConfirmar}
            disabled={ocupado}
          >
            {ocupado ? 'Aplicando…' : textoConfirmar}
          </button>
        </div>
      </div>
    </div>
  );
}
