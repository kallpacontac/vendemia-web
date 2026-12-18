/**
 * ══════════════════════════════════════════════════════════════════════════
 * EL SELLO DE LA TARJETA, SOLO, AL COBRAR
 * ══════════════════════════════════════════════════════════════════════════
 *
 * Alvaro (17-nov-2026, The 24/7): «ya tiene la cita… ¿es automático? Se registra con su número y
 * se suma un sello, ¿correcto?». Hasta hoy no: la cita y la tarjeta no se hablaban, y el cajero
 * tenía que ir a Fideliza a buscarlo. Ahora, al cobrar en la Caja una atención de un cliente con
 * celular, si ese celular tiene tarjeta en este negocio se le suma su sello (o sus puntos) solo.
 *
 *   · Una vez por cita, pase lo que pase: la clave de idempotencia es la cita
 *     (`cita-<id>`). Cobrar dos veces, reintentar o cobrar en dos partes no suma dos sellos.
 *   · Por el mismo camino que la Caja de Fideliza (caja.buscar + caja.registrar), con sus
 *     permisos y sus reglas: la base decide cuánto suma y si sale premio.
 *   · Sin tarjeta, o con dos tarjetas en el mismo celular, no se suma nada y se dice por qué.
 *   · Lo que salió gratis con un premio (S/ 0, datos 0039) no suma: un premio no regala otro.
 *   · Nunca tumba el cobro: si algo falla, el cobro ya está hecho y solo se avisa.
 */
import { supabase } from '@/lib/supabase/client';
import { accion, mensaje } from '@/modules/fideliza/cliente/api';
import { unidades, type TipoRegla } from '@/modules/fideliza/dominio/formato';

interface Miembro {
  id: string;
  alias: string | null;
  balance: number;
  threshold: number | null;
  rule_type: TipoRegla | null;
}

interface Resultado {
  status?: string;
  units?: number;
  rewards_issued?: number;
  member: Miembro;
}

export type SelloResultado = { tono: 'ok' | 'espera'; texto: string } | null;

/** Suma el sello de esta cita a la tarjeta de ese celular. null = no había a quién (sin celular). */
export async function sumarSelloDeCita(
  companyId: string,
  telefono: string | null | undefined,
  citaId: string,
  totalSoles: number,
): Promise<SelloResultado> {
  const tel = (telefono ?? '').replace(/\D/g, '');
  if (tel.length < 9) return null;
  try {
    if (totalSoles <= 0) {
      const { data } = await supabase().rpc('caja_premios', { p_company: companyId, p_citas: [citaId] });
      if ((data as { citas?: Record<string, { usado: unknown }> } | null)?.citas?.[citaId]?.usado) {
        return { tono: 'espera', texto: 'Salió gratis con su premio: esta visita no suma sello.' };
      }
    }
    const encontrados = await accion<Miembro[]>('caja.buscar', { companyId, q: tel.slice(-9) });
    if (encontrados.length === 0) {
      return { tono: 'espera', texto: 'Ese cliente aún no tiene tarjeta: créala en «Escanear tarjeta» › Nuevo cliente.' };
    }
    if (encontrados.length > 1) {
      return { tono: 'espera', texto: 'Ese celular tiene más de una tarjeta: suma el sello en «Escanear tarjeta», eligiendo la suya.' };
    }
    return await registrar(companyId, encontrados[0], citaId, totalSoles);
  } catch (e) {
    return { tono: 'espera', texto: `Cobrado, pero el sello no se sumó: ${mensaje(e)}. Súmalo en «Escanear tarjeta».` };
  }
}

/** El sello en sí: por caja.registrar, con la cita como clave (una vez, la cobre quien la cobre). */
async function registrar(companyId: string, m: Pick<Miembro, 'id' | 'rule_type'>, citaId: string, totalSoles: number): Promise<SelloResultado> {
    const r = await accion<Resultado>('caja.registrar', {
      companyId,
      memberId: m.id,
      kind: m.rule_type === 'visits' ? 'visit' : 'purchase',
      amountCents: Math.max(0, Math.round(totalSoles * 100)),
      locationId: null,
      externalRef: null,
      idempotencyKey: `cita-${citaId}`.slice(0, 80),
    });
    const quien = r.member.alias?.trim() || 'su tarjeta';
    if (r.status === 'replayed') return { tono: 'espera', texto: `Esta atención ya había sumado en la tarjeta de ${quien}.` };
    const tipo = r.member.rule_type;
    const saldo = r.member.threshold ? `${unidades(r.member.balance, tipo)} de ${unidades(r.member.threshold, tipo)}` : unidades(r.member.balance, tipo);
    return {
      tono: 'ok',
      texto: r.rewards_issued
        ? `¡${quien} ganó su premio! Queda en su tarjeta: en su próxima visita sale «Usar» al cobrar.`
        : r.units
          ? `Tarjeta de ${quien}: +${unidades(r.units, tipo)} (lleva ${saldo}).`
          : `Tarjeta de ${quien}: registrada, sin sumar (por debajo del mínimo).`,
    };
}

/**
 * 17-dic-2026 (datos 0051): lo mismo al cobrar desde Mi agenda. El barbero no ve el celular del
 * cliente: la base busca la tarjeta por la cita (ya cobrada y suya) y solo dice de quién es.
 * Callado si no hay a quién sumar (sin celular, sin tarjeta, sin la 0051): no es asunto del barbero.
 */
export async function sumarSelloDeCobro(companyId: string, citaId: string): Promise<SelloResultado> {
  type Tarjeta = { status?: string; miembros?: Pick<Miembro, 'id' | 'rule_type'>[]; total?: number; gratis?: boolean };
  const t = await supabase().rpc('mi_tarjeta_de_cita', { p_company: companyId, p_cita: citaId })
    .then(({ data, error }) => (error ? null : (data as Tarjeta | null)), () => null);
  if (t?.status !== 'ok' || !t.miembros?.length) return null;
  if (t.gratis) return { tono: 'espera', texto: 'Salió gratis con su premio: esta visita no suma sello.' };
  if (t.miembros.length > 1) return { tono: 'espera', texto: 'Su celular tiene más de una tarjeta: que la caja le sume el sello.' };
  try {
    return await registrar(companyId, t.miembros[0], citaId, Number(t.total ?? 0));
  } catch (e) {
    return { tono: 'espera', texto: `Cobrado, pero el sello no se sumó: ${mensaje(e)}. Avisa a la caja.` };
  }
}
