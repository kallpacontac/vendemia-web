'use client';

/**
 * Botones con lo más común y «Otro…» para escribir el número. Guarda al tocar; lo escrito, con
 * «Guardar» o Enter. 03-dic-2026, Alvaro: «siempre deja las opciones más comunes y una opción Otro».
 * Un valor guardado que no está en la lista se ve en el último botón («Otro: 10 días»).
 */
import { useState } from 'react';

export default function OpcionesYOtro({
  etiqueta, opciones, valor, min, max, unidad, editable, ocupado, alElegir,
}: {
  etiqueta: string;
  opciones: number[];
  valor: number | undefined;
  min: number;
  max: number;
  /** «días», «por semana»: va detrás del número. */
  unidad: string;
  editable: boolean;
  ocupado: boolean;
  alElegir: (n: number) => void;
}) {
  // Lo que se va escribiendo en «Otro…». null = cerrado.
  const [escrito, setEscrito] = useState<string | null>(null);
  const propio = valor !== undefined && !opciones.includes(valor);
  const n = escrito !== null && /^\d{1,3}$/.test(escrito.trim()) ? Number(escrito) : null;
  const vale = n !== null && n >= min && n <= max;

  const elegir = (x: number) => {
    setEscrito(null);
    if (x !== valor) alElegir(x);
  };

  return (
    <div className="fz-otro">
      <div className="chip-tabs fz-avisos__dias fz-otro__ops" role="group" aria-label={etiqueta}>
        {opciones.map((x) => (
          <button key={x} type="button" className={escrito === null && valor === x ? 'active' : ''} aria-pressed={escrito === null && valor === x}
            disabled={!editable || ocupado} onClick={() => elegir(x)}>
            {x} {unidad}
          </button>
        ))}
        <button type="button" className={escrito !== null || propio ? 'active' : ''} aria-pressed={escrito !== null || propio} aria-expanded={escrito !== null}
          disabled={!editable || ocupado} onClick={() => setEscrito(escrito !== null ? null : propio ? String(valor) : '')}>
          {propio && escrito === null ? `Otro: ${valor} ${unidad}` : 'Otro…'}
        </button>
      </div>
      {escrito !== null && (
        <form className="fz-espera__otro" onSubmit={(e) => { e.preventDefault(); if (vale && !ocupado) elegir(n); }}>
          <input className="input" inputMode="numeric" maxLength={3} autoFocus aria-label={`${etiqueta}: escribe el número`}
            aria-invalid={escrito.trim() !== '' && !vale} value={escrito} onChange={(e) => setEscrito(e.target.value)} />
          <span>{unidad}</span>
          <button type="submit" className="btn btn-primary btn-sm" disabled={!vale || ocupado}>Guardar</button>
          {escrito.trim() !== '' && !vale ? <small>Escribe un número de {min} a {max}.</small> : <span className="muted">De {min} a {max}.</span>}
        </form>
      )}
    </div>
  );
}
