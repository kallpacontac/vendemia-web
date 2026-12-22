/**
 * «Lo que quedó» desde el navegador: pide a /api/crm/quedo los resúmenes de
 * unos contactos y los recuerda un rato. Ver lib/panel/quedo/servidor.ts.
 */
import { supabase } from '@/lib/supabase/client';
import { demoActivo } from '@/lib/panel/demo';

export interface Quedo {
  lead_id: string;
  quedo: string;
  pendiente_de: 'cliente' | 'nosotros' | 'nadie';
  acordado: { que: string; fecha: string; hora: string } | null;
  hasta_ts: string;
}

/** Lo ya traído en esta pestaña: se vuelve a pedir pasado este tiempo (por si llegó algo). */
const VIGENCIA = 60_000;
const memoria = new Map<string, { q: Quedo | null; hasta: number }>();
const clave = (companyId: string, leadId: string) => `${companyId}:${leadId}`;

/** Los resúmenes de esos contactos (los que falten no vienen). Nunca lanza. */
export async function quedoDe(companyId: string, leadIds: string[]): Promise<Map<string, Quedo>> {
  const fuera = new Map<string, Quedo>();
  if (!companyId || !leadIds.length || demoActivo()) return fuera;
  const ahora = Date.now();
  const faltan: string[] = [];
  for (const id of new Set(leadIds)) {
    const m = memoria.get(clave(companyId, id));
    if (m && m.hasta > ahora) {
      if (m.q) fuera.set(id, m.q);
    } else faltan.push(id);
  }
  for (let i = 0; i < faltan.length; i += 12) {
    const tanda = faltan.slice(i, i + 12);
    try {
      const { data } = await supabase().auth.getSession();
      const r = await fetch('/api/crm/quedo', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${data.session?.access_token ?? ''}` },
        body: JSON.stringify({ company_id: companyId, lead_ids: tanda }),
      });
      const j = (await r.json()) as { quedo?: Quedo[] };
      const llegados = new Map((j.quedo ?? []).map((q) => [q.lead_id, q]));
      for (const id of tanda) {
        const q = llegados.get(id) ?? null;
        // Si el servidor no pudo (sin IA, sin la 0053), no insistir en cada render.
        memoria.set(clave(companyId, id), { q, hasta: Date.now() + (r.ok ? VIGENCIA : 5 * VIGENCIA) });
        if (q) fuera.set(id, q);
      }
    } catch {
      /* sin red: sin resumen */
    }
  }
  return fuera;
}

/** Tras un mensaje nuevo en ese chat: la próxima vez se pide otra vez. */
export function olvidarQuedo(companyId: string, leadId: string) {
  memoria.delete(clave(companyId, leadId));
}

/** «Esperas tú» / «Espera al cliente», para el chip. */
export const quienMueve = (q: Quedo): string =>
  q.pendiente_de === 'nosotros' ? 'Te toca a ti' : q.pendiente_de === 'cliente' ? 'Espera al cliente' : 'Nada pendiente';
