/**
 * POST /api/crm/quedo · { company_id, lead_ids } → { status, quedo: Quedo[] }
 *
 * Lo que quedó en la conversación con cada contacto (máx. 12 por llamada).
 * Ver lib/panel/quedo/servidor.ts: aquí solo la sesión, el cupo y la llamada.
 */
import { deUsuario } from '@/modules/fideliza/servidor/supabase';
import { jwtDe, limitar, log, subDe } from '@/modules/fideliza/servidor/http';
import { loQueQuedo } from '@/lib/panel/quedo/servidor';
import { puedeOperar } from '@/lib/panel/operador/servidor';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const responder = (cuerpo: unknown, status = 200) =>
  new Response(JSON.stringify(cuerpo), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

export async function POST(req: Request) {
  const jwt = jwtDe(req);
  if (!jwt) return responder({ status: 'sin_sesion' }, 401);
  let company = '';
  let ids: string[] = [];
  try {
    const b = (await req.json()) as { company_id?: string; lead_ids?: unknown };
    company = String(b.company_id ?? '').slice(0, 80);
    ids = Array.isArray(b.lead_ids) ? b.lead_ids.filter((x): x is string => typeof x === 'string' && x.length <= 80).slice(0, 12) : [];
  } catch {
    return responder({ status: 'datos_invalidos' }, 400);
  }
  if (!company || !ids.length) return responder({ status: 'datos_invalidos' }, 400);
  if (!puedeOperar()) return responder({ status: 'sin_ia', quedo: [] }, 503);

  try {
    // Cada llamada resume como mucho 12 chats, y solo los que cambiaron.
    if (!(await limitar(`u:${subDe(jwt)}:quedo`, 240, 3600))) return responder({ status: 'demasiados', quedo: [] }, 429);
    const quedo = await loQueQuedo(deUsuario(jwt), company, ids);
    return responder({ status: 'ok', quedo });
  } catch (e) {
    log('quedo_ruta_error', { tipo: e instanceof Error ? e.name : 'x' });
    return responder({ status: 'error', quedo: [] }, 503);
  }
}
