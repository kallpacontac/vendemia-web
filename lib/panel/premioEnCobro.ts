/**
 * ══════════════════════════════════════════════════════════════════════════
 * UN PREMIO DE FIDELIZA, DENTRO DEL COBRO (datos 0039)
 * ══════════════════════════════════════════════════════════════════════════
 *
 * El premio es un texto («S/ 10 de descuento», «20 % de descuento», «Corte gratis»). Aquí se lee
 * cuánto baja ESTE ticket para proponerlo con un toque. Si no se puede saber («Corte gratis» con dos
 * cortes distintos, «Bebida gratis»), se pregunta qué le sale gratis.
 *
 * Los topes son los mismos que v2_premio_usar en la base, que es quien manda: si algo no cuadra,
 * el cobro no se hace.
 */

export interface PremioDeCliente {
  id: string;
  descripcion: string;
  vence: string | null;
  quien: string;
}
export interface LineaDeTicket {
  id: string;
  nombre: string;
  precio: number;
  producto: boolean;
}
/** Lo elegido por el cajero. `linea` = lo que sale gratis; `aparte` = se entrega sin tocar el precio. */
export interface PremioElegido {
  premio: PremioDeCliente;
  linea?: string;
  aparte?: boolean;
}

/** S/ 12.50 no es S/ 13 cuando se está cobrando. */
export const solesJustos = (n: number) => (Number.isInteger(redondear(n)) ? `S/ ${redondear(n).toLocaleString('es-PE')}` : `S/ ${n.toFixed(2)}`);

const redondear = (n: number) => Math.round(n * 100) / 100;
const llano = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9ñ+ ]/g, ' ').replace(/\s+/g, ' ').trim();

/** «S/ 10 de descuento · regalo de Diego» → qué es y de quién. */
export function partesDelPremio(descripcion: string): { que: string; de: string | null } {
  const [que, de] = descripcion.split(' · regalo de ');
  return { que, de: de ?? null };
}

export const totalDe = (lineas: LineaDeTicket[]) => redondear(lineas.reduce((t, l) => t + l.precio, 0));

/**
 * Cuánto baja el ticket. `null` = hay que preguntar qué le sale gratis.
 * `falta` = lo que queda por pagar (con una seña, menos que el total): nunca se descuenta más.
 * `desde` = un descuento en soles que hoy no se puede usar: la cuenta no llega a lo que vale (sin saldo).
 */
export function descuentoDe(e: PremioElegido, lineas: LineaDeTicket[], falta = totalDe(lineas)): { monto: number; linea?: string; desde?: number } | null {
  const tope = (n: number) => redondear(Math.max(0, Math.min(n, falta)));
  if (e.aparte) return { monto: 0 };
  const { que } = partesDelPremio(e.premio.descripcion);
  const servicios = lineas.filter((l) => !l.producto);
  const base = totalDe(servicios) || totalDe(lineas);

  const monto = /S\/\.?\s*(\d{1,5}(?:[.,]\d{1,2})?)\s*(?:de\s+)?(?:descuento|dscto|dcto|menos)/i.exec(que);
  if (monto) {
    // «S/ 10 de descuento» en un agua de S/ 3 no se ofrece (14-dic-2026, Alvaro: «solo se aplica con un
    // monto mínimo… no guardemos saldo»): se usa cuando lo que falta pagar llega a lo que vale.
    const vale = Number(monto[1].replace(',', '.'));
    return redondear(Math.min(falta, totalDe(lineas))) >= vale ? { monto: tope(vale) } : { monto: 0, desde: vale };
  }
  const pct = /(\d{1,3})\s*%/.exec(que);
  if (pct) return { monto: tope((base * Math.min(Number(pct[1]), 100)) / 100) };

  if (e.linea) {
    const l = lineas.find((x) => x.id === e.linea);
    return l ? { monto: tope(l.precio), linea: l.id } : null;
  }
  // «Corte clásico» o «Corte gratis»: si en el ticket solo puede ser una cosa, es esa.
  const palabras = llano(que).replace(/\b(gratis|de regalo|un|una|tu|el|la)\b/g, ' ').split(' ').filter(Boolean);
  if (!palabras.length) return null;
  const exacta = lineas.find((l) => llano(l.nombre) === palabras.join(' '));
  const parecidas = exacta ? [exacta] : lineas.filter((l) => {
    const suyas = llano(l.nombre).split(' ');
    return palabras.every((p) => suyas.includes(p));
  });
  const distintas = new Set(parecidas.map((l) => l.nombre));
  return distintas.size === 1 && parecidas[0].precio > 0 ? { monto: tope(parecidas[0].precio), linea: parecidas[0].id } : null;
}

/** Lo que se manda a la base. */
export const paraLaBase = (e: PremioElegido, d: { monto: number; linea?: string }) =>
  ({ reward_id: e.premio.id, monto: d.monto, ...(d.linea ? { linea: d.linea } : {}) });
