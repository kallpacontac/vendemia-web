'use client';

/**
 * Cada cuánto se le puede sumar a la misma persona (cooldown_hours, 0015) y cuántas veces dentro de
 * ese tiempo (cooldown_max, 0032). 03-dic-2026, Alvaro: «configurable: las opciones más comunes y
 * una opción Otro para ingresar».
 *
 * Solo enseña y avisa del cambio: guarda quien lo usa. Vive en UN sitio por tipo de club: las
 * tarjetas de sellos, en Tu tarjeta; las de visitas, en el paso 4 de sus reglas (Alvaro, 3-dic:
 * «perdemos un orden» cuando salía en los dos).
 * Sin la 0032 (`veces` undefined) sale solo la espera, como antes.
 */
import { useState } from 'react';

const ESPERAS = [
  { h: 6, label: '6 horas' },
  { h: 12, label: '12 horas' },
  { h: 24, label: '1 día' },
  { h: 48, label: '2 días' },
  { h: 168, label: '7 días' },
];
const VECES = [1, 2, 3];
const MAX_HORAS = 168;
const MAX_VECES = 20;

export const textoHoras = (h: number) => (h % 24 === 0 ? (h === 24 ? '1 día' : `${h / 24} días`) : h === 1 ? '1 hora' : `${h} horas`);

/** «sin espera» / «1 vez cada 12 horas» / «hasta 3 veces en 12 horas». */
export const textoEspera = (horas: number | null | undefined, veces = 1) =>
  !horas ? 'sin espera' : veces > 1 ? `hasta ${veces} veces en ${textoHoras(horas)}` : `1 vez cada ${textoHoras(horas)}`;

/** El entero escrito si está entre 1 y `max`; si no, null. */
const entero = (t: string, max: number) => (/^\d{1,3}$/.test(t.trim()) && Number(t) >= 1 && Number(t) <= max ? Number(t) : null);

export default function EsperaRegistros({
  horas, veces, cosa, editable, alInstante, alCambiar,
}: {
  /** null = sin espera. */
  horas: number | null;
  veces?: number;
  cosa: 'visita' | 'sello';
  editable: boolean;
  /** Vale al guardar, sin publicar: se dice, porque lo demás de ese paso sí espera a publicar. */
  alInstante?: boolean;
  alCambiar: (horas: number | null, veces: number) => void;
}) {
  // «Otro…» abierto: lo que se va escribiendo. null = cerrado.
  const [escritaEspera, setOtraEspera] = useState<{ n: string; unidad: 'h' | 'd' } | null>(null);
  const [escritasVeces, setOtrasVeces] = useState<string | null>(null);
  const n = veces ?? 1;
  // Si el valor cambió por fuera («Descartar»), lo escrito ya no cuenta.
  const enHoras = (o: { n: string; unidad: 'h' | 'd' }) => {
    const x = entero(o.n, o.unidad === 'd' ? MAX_HORAS / 24 : MAX_HORAS);
    return x && (o.unidad === 'd' ? x * 24 : x);
  };
  const otraEspera = escritaEspera && [null, horas].includes(enHoras(escritaEspera)) ? escritaEspera : null;
  const otrasVeces = escritasVeces !== null && [null, n].includes(entero(escritasVeces, MAX_VECES)) ? escritasVeces : null;

  // Un valor guardado que no está en la lista se ve como «Otro…» con su número puesto.
  const espera = otraEspera ?? (horas !== null && !ESPERAS.some((e) => e.h === horas)
    ? horas % 24 === 0 ? { n: String(horas / 24), unidad: 'd' as const } : { n: String(horas), unidad: 'h' as const }
    : null);
  const cuantas = otrasVeces ?? (VECES.includes(n) ? null : String(n));
  const topeEspera = espera?.unidad === 'd' ? MAX_HORAS / 24 : MAX_HORAS;
  const malaEspera = espera !== null && entero(espera.n, topeEspera) === null;
  const malasVeces = cuantas !== null && entero(cuantas, MAX_VECES) === null;

  const elegirEspera = (h: number | null) => {
    setOtraEspera(null);
    if (h === null) setOtrasVeces(null);
    alCambiar(h, h === null ? 1 : n);
  };
  const escribirEspera = (texto: string, unidad: 'h' | 'd') => {
    setOtraEspera({ n: texto, unidad });
    const x = enHoras({ n: texto, unidad });
    if (x) alCambiar(x, n);
  };
  const escribirVeces = (texto: string) => {
    setOtrasVeces(texto);
    const x = entero(texto, MAX_VECES);
    if (x) alCambiar(horas, x);
  };
  const boton = (clave: string, label: string, activo: boolean, alTocar: () => void) => (
    <button key={clave} type="button" role="radio" aria-checked={activo} disabled={!editable}
      className={`btn btn-sm ${activo ? 'btn-primary' : 'btn-ghost'}`} onClick={alTocar}>
      {label}
    </button>
  );

  return (
    <div className="fz-espera">
      <div className="fz-espera__ops" role="radiogroup" aria-label="Espera">
        {boton('0', 'Sin espera', espera === null && horas === null, () => elegirEspera(null))}
        {ESPERAS.map((e) => boton(String(e.h), e.label, espera === null && horas === e.h, () => elegirEspera(e.h)))}
        {boton('otro', 'Otro…', espera !== null, () => setOtraEspera(espera ?? { n: '', unidad: 'h' }))}
      </div>
      {espera !== null && (
        <div className="fz-espera__otro">
          <input className="input" inputMode="numeric" maxLength={3} aria-label="Cuánto esperar" placeholder="8" autoFocus={otraEspera !== null}
            aria-invalid={malaEspera} disabled={!editable} value={espera.n} onChange={(e) => escribirEspera(e.target.value, espera.unidad)} />
          <select className="select" aria-label="Horas o días" disabled={!editable} value={espera.unidad}
            onChange={(e) => escribirEspera(espera.n, e.target.value as 'h' | 'd')}>
            <option value="h">horas</option>
            <option value="d">días</option>
          </select>
          {malaEspera && <small>Escribe un número de 1 a {topeEspera}.</small>}
        </div>
      )}

      {veces !== undefined && horas !== null && (
        <>
          <span className="field-label fz-espera__sub">¿Cuántas veces en {textoHoras(horas)}?</span>
          <div className="fz-espera__ops" role="radiogroup" aria-label="Cuántas veces">
            {VECES.map((x) => boton(String(x), x === 1 ? '1 vez' : `${x} veces`, cuantas === null && n === x, () => { setOtrasVeces(null); alCambiar(horas, x); }))}
            {boton('otro', 'Otro…', cuantas !== null, () => setOtrasVeces(cuantas ?? ''))}
          </div>
          {cuantas !== null && (
            <div className="fz-espera__otro">
              <input className="input" inputMode="numeric" maxLength={2} aria-label="Cuántas veces" placeholder="4" autoFocus={otrasVeces !== null}
                aria-invalid={malasVeces} disabled={!editable} value={cuantas} onChange={(e) => escribirVeces(e.target.value)} />
              <span>veces</span>
              {malasVeces && <small>Escribe un número de 1 a {MAX_VECES}.</small>}
            </div>
          )}
        </>
      )}

      <small className="fz-def">
        {horas === null
          ? 'Se le puede sumar en cualquier momento, incluso varias veces seguidas.'
          : n === 1
            ? `Después de una ${cosa === 'sello' ? 'vez' : cosa}, hay que esperar ${textoHoras(horas)} para sumarle otra. La Caja avisa desde qué hora puede.`
            : `Se le puede sumar hasta ${n} veces en ${textoHoras(horas)}, incluso seguidas. A la siguiente se bloquea y la Caja avisa desde qué hora puede. Con el sello NFC o el QR cuenta además la espera de ese sello (en QR y placas).`}
        {alInstante && ' Esto vale apenas guardas: no hace falta publicar.'}
      </small>
    </div>
  );
}
