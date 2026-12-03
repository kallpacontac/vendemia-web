/** Los colores del vale de «Regala una visita» (dominio/vale.tsx): salen solos y siempre se leen. */
import { colorValido, mezcla, tintaSobre } from './estilo';

export const COLORES_VALE = [
  { id: 'marca', nombre: 'Tu color' },
  { id: 'claro', nombre: 'Claro' },
  { id: 'oscuro', nombre: 'Oscuro' },
  { id: 'dorado', nombre: 'Dorado' },
] as const;

export const colorValeValido = (c: unknown): string =>
  typeof c === 'string' && /^(marca|claro|oscuro|dorado|#[0-9A-Fa-f]{6})$/.test(c) ? c : 'marca';

const luz = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
export const contraste = (a: string, b: string) => {
  const [x, y] = [luz(a), luz(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};
/** El color llevado hacia `meta` hasta que se lea sobre `fondo` (4,5:1). */
function legible(color: string, fondo: string, meta: string) {
  for (let t = 0; t < 1; t += 0.1) {
    const c = mezcla(color, meta, t);
    if (contraste(c, fondo) >= 4.5) return c;
  }
  return meta;
}

export interface PaletaVale {
  /** Detrás del vale (y el color de los cortes). */
  fondo: string;
  papel: string;
  tinta: string;
  suave: string;
  /** El regalo, en grande. */
  acento: string;
  borde: string;
  /** El círculo con la inicial, si el negocio no tiene logo. */
  inicial: string;
}

/** La paleta del vale: sale sola del color del negocio, o del que elija el dueño. Siempre se lee. */
export function paletaVale(marca: string, color: string): PaletaVale {
  const c = colorValeValido(color);
  const m = colorValido(c.startsWith('#') ? c : marca);
  if (c === 'claro') {
    const papel = '#FFFFFF';
    return { fondo: mezcla(m, '#FFFFFF', 0.82), papel, tinta: '#171412', suave: '#5E5852', acento: legible(m, papel, '#000000'), borde: mezcla(m, '#FFFFFF', 0.6), inicial: mezcla(m, '#FFFFFF', 0.82) };
  }
  if (c === 'oscuro') {
    const papel = '#1B1917';
    return { fondo: '#0D0C0B', papel, tinta: '#FFFFFF', suave: '#BDB7B0', acento: legible(m, papel, '#FFFFFF'), borde: '#4A4541', inicial: '#FFFFFF' };
  }
  if (c === 'dorado') return { fondo: '#17130C', papel: '#E8C468', tinta: '#2A1D02', suave: '#5B4510', acento: '#2A1D02', borde: '#A17F2B', inicial: '#FFFFFF' };
  const tinta = tintaSobre(m);
  return {
    fondo: mezcla(m, '#FFFFFF', 0.84), papel: m, tinta,
    suave: legible(mezcla(tinta, m, 0.18), m, tinta), acento: tinta, borde: legible(mezcla(tinta, m, 0.45), m, tinta), inicial: '#FFFFFF',
  };
}
