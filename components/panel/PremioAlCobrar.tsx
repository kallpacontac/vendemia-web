'use client';

/**
 * El premio de la tarjeta, en el mismo sitio donde se cobra (3-dic-2026, Alvaro: «lo más práctico
 * tanto para el cliente como el cajero / barbero»; datos 0039).
 *
 *   · «Luis tiene: S/ 10 de descuento» y un botón que dice lo que va a pasar: «Usar · −S/ 10».
 *   · Si el premio no dice de qué es («Corte gratis» con dos cortes), pregunta qué le sale gratis.
 *   · Usado, se lee en verde y se puede quitar mientras no se cobre.
 *
 * Solo pinta y avisa de lo elegido: quien baja el precio y canjea es la base, en una operación.
 * Sale en «Cobrar», en «Por cobrar en caja» y en Mi agenda del barbero.
 */
import { useState } from 'react';
import { Check, Gift, X } from 'lucide-react';
import { descuentoDe, partesDelPremio, solesJustos as monto, type LineaDeTicket, type PremioDeCliente, type PremioElegido } from '@/lib/panel/premioEnCobro';

export default function PremioAlCobrar({ premios, lineas, falta, usado, ocupado, alUsar, alQuitar }: {
  premios: PremioDeCliente[];
  lineas: LineaDeTicket[];
  /** Lo que queda por pagar, si ya dejó una seña. */
  falta?: number;
  usado?: { descripcion: string; descuento: number } | null;
  ocupado?: boolean;
  /** Sin esto, solo informa (el barbero que no cobra). */
  alUsar?: (e: PremioElegido) => void;
  alQuitar?: () => void;
}) {
  /** El premio del que se está preguntando «¿qué le sale gratis?». */
  const [pregunta, setPregunta] = useState<string | null>(null);

  if (usado) {
    const { que, de } = partesDelPremio(usado.descripcion);
    return (
      <div className="premio-cobro premio-cobro--usado" role="status">
        <Check size={17} aria-hidden="true" />
        <span><b>{que}</b>{de ? ` · regalo de ${de}` : ''}{usado.descuento > 0 ? <small>Descuento: −{monto(usado.descuento)}</small> : <small>Entrégaselo ahora.</small>}</span>
        {alQuitar && <button type="button" className="btn btn-ghost btn-sm" disabled={ocupado} onClick={alQuitar}><X size={14} /> Quitar</button>}
      </div>
    );
  }
  if (!premios.length) return null;

  return (
    <div className="premio-cobro" role="group" aria-label="Premios de su tarjeta">
      {premios.slice(0, 4).map((p) => {
        const { que, de } = partesDelPremio(p.descripcion);
        const d = descuentoDe({ premio: p }, lineas, falta);
        const unicas = lineas.filter((l, i) => l.precio > 0 && lineas.findIndex((x) => x.nombre === l.nombre) === i);
        return (
          <div key={p.id} className="premio-cobro__fila">
            <Gift size={19} aria-hidden="true" />
            <span>{p.quien} tiene: <b>{que}</b>{de && <small>Regalo de {de}</small>}</span>
            {d?.desde && <small className="premio-cobro__desde">Se usa en una cuenta desde {monto(d.desde)}</small>}
            {alUsar && lineas.length > 0 && pregunta !== p.id && !d?.desde && (
              <button type="button" className="btn btn-sm premio-cobro__usar" disabled={ocupado || (d !== null && d.monto <= 0)}
                onClick={() => (d ? alUsar({ premio: p, linea: d.linea }) : setPregunta(p.id))}>
                {d ? `Usar · −${monto(d.monto)}` : 'Usar'}
              </button>
            )}
            {alUsar && pregunta === p.id && (
              <div className="premio-cobro__pregunta">
                <span>¿Qué le sale gratis?</span>
                {unicas.map((l) => (
                  <button key={l.id} type="button" className="btn btn-ghost btn-sm" disabled={ocupado} onClick={() => { setPregunta(null); alUsar({ premio: p, linea: l.id }); }}>
                    {l.nombre} · −{monto(l.precio)}
                  </button>
                ))}
                <button type="button" className="btn btn-ghost btn-sm" disabled={ocupado} onClick={() => { setPregunta(null); alUsar({ premio: p, aparte: true }); }}>Se lo doy aparte</button>
                <button type="button" className="nc-link" onClick={() => setPregunta(null)}>Cancelar</button>
              </div>
            )}
          </div>
        );
      })}
      {premios.length > 1 && alUsar && <small className="premio-cobro__nota">Uno por ticket. Los demás se quedan en su tarjeta.</small>}
    </div>
  );
}
