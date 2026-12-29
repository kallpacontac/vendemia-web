/**
 * PRIMEROS PASOS · de lo que el dueño confirmó a lo que se guarda.
 *
 * Funciones puras, sin red: arman el `patch` de la empresa y los productos que
 * la pantalla manda con encolar() (update_company / upsert_catalog_item, que en
 * un negocio de la nube van directo a las cfg_*). Ver components/panel/empezar.
 */
import type { Dia, Franja, Item, Modo, Pago } from './entender';

export interface ItemBorrador extends Item {
  clave: number;
  /** El producto que ya existía con ese nombre: se actualiza en vez de duplicarlo. */
  id: string | null;
}
export interface Borrador {
  modo: Modo;
  descripcion: string;
  items: ItemBorrador[];
  reglas: { clave: number; texto: string }[];
  horario: Franja[];
  pagos: Pago[];
  conHorario: boolean;
  conPagos: boolean;
}
export interface NegocioActual {
  nombre: string;
  modo: Modo | null;
  botName: string;
  descripcion: string;
  reglas: string;
  horario: string;
  pagos: string;
}
export interface Existente {
  id: string;
  nombre: string;
  precio: number;
}

const DIAS: Dia[] = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
export const normal = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();

/** Lo que ya estaba en las reglas no se repite. */
export function reglasJuntas(actuales: string, nuevas: string[]): string {
  const hay = new Set(actuales.split('\n').map((l) => normal(l.replace(/^[-•·]\s*/, ''))).filter(Boolean));
  const extra = nuevas.map((r) => r.replace(/\s+/g, ' ').trim()).filter((r) => r && !hay.has(normal(r)));
  return [actuales.trim(), ...extra].filter(Boolean).join('\n');
}

/** Los siete días, como los guarda Ajustes: lo que no se dijo queda cerrado. */
export function horarioDe(franjas: Franja[]): string {
  const h: Record<string, { open: string; close: string; capacity: number; closed: boolean }> = {};
  for (const d of DIAS) h[d] = { open: '09:00', close: '19:00', capacity: 1, closed: true };
  for (const f of franjas) for (const d of f.dias) h[d] = { open: f.abre, close: f.cierra, capacity: 1, closed: false };
  return JSON.stringify(h);
}

/** Yape, Plin o una transferencia sin número no sirven: el bot diría «Yape:  a nombre de». */
export const pagoSinNumero = (p: Pago) => (p.tipo === 'yape' || p.tipo === 'plin' || p.tipo === 'bank_transfer') && !p.numero.replace(/\D/g, '');

/** Los que ya había se quedan; se suman los nuevos que no estén repetidos (ni sin número). */
export function pagosDe(actuales: string, nuevos: Pago[]): string {
  let l: { type?: string; number?: string; name?: string }[] = [];
  try {
    const x = JSON.parse(actuales || '[]');
    if (Array.isArray(x)) l = x;
  } catch {
    /* vacío */
  }
  const solo = (n?: string) => (n ?? '').replace(/\D/g, '');
  for (const p of nuevos) {
    if (pagoSinNumero(p)) continue;
    if (l.some((m) => m.type === p.tipo && solo(m.number) === solo(p.numero))) continue;
    l.push({ type: p.tipo, ...(p.numero ? { number: p.numero } : {}), ...(p.titular ? { name: p.titular } : {}) });
  }
  return JSON.stringify(l);
}

export function patchDe(b: Borrador, n: NegocioActual): Record<string, unknown> {
  const patch: Record<string, unknown> = { business_mode: b.modo };
  if (b.descripcion.trim()) patch.business_description = b.descripcion.trim();
  const reglas = reglasJuntas(n.reglas, b.reglas.map((r) => r.texto));
  if (reglas !== n.reglas.trim()) patch.custom_rules = reglas;
  // El nombre de fábrica del bot es «Asistente»: el alta propia nace con Mia.
  if (!n.botName.trim() || n.botName.trim() === 'Asistente') patch.bot_name = 'Mia';
  if (b.conHorario && b.horario.length) patch.schedule = horarioDe(b.horario);
  if (b.conPagos && b.pagos.some((p) => !pagoSinNumero(p))) patch.payment_methods = pagosDe(n.pagos, b.pagos);
  return patch;
}

/** Cada item como lo manda el Catálogo (upsert_catalog_item es un PATCH). */
export function itemsDe(b: Borrador): Record<string, unknown>[] {
  return b.items
    .filter((i) => i.nombre.trim())
    .map((i, n) => ({
      ...(i.id ? { id: i.id } : { is_active: 1, currency: 'PEN', sort_order: n }),
      name: i.nombre.trim(),
      price: i.precio ?? 0,
      ...(i.detalle.trim() ? { description: i.detalle.trim() } : {}),
      ...(b.modo === 'appointment' && i.tipo === 'servicio' && i.duracionMin ? { duration_minutes: i.duracionMin } : {}),
      // En una tienda todo es producto y el tipo no se manda (como en el Catálogo).
      ...(b.modo === 'ecommerce' ? {} : { tipo: b.modo === 'appointment' ? i.tipo : 'servicio' }),
    }));
}
