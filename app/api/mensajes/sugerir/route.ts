/**
 * POST /api/mensajes/sugerir · { company_id, lead_id, idea? } → { status, texto? }
 *
 * La respuesta sugerida para el chat abierto. Todo se lee con el token de
 * quien llama, así que nadie saca nada de un negocio que no es suyo. Ver
 * lib/panel/sugerirRespuesta.ts.
 */
import { deUsuario } from '@/modules/fideliza/servidor/supabase';
import { jwtDe, limitar, log, subDe } from '@/modules/fideliza/servidor/http';
import { puedeSugerir, sugerir } from '@/lib/panel/sugerirRespuesta';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 30;

const responder = (cuerpo: unknown, status = 200) =>
  new Response(JSON.stringify(cuerpo), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

export async function POST(req: Request) {
  const jwt = jwtDe(req);
  if (!jwt) return responder({ status: 'sin_sesion' }, 401);
  let company = '';
  let lead = '';
  let idea = '';
  try {
    const b = (await req.json()) as { company_id?: string; lead_id?: string; idea?: string };
    company = String(b.company_id ?? '').slice(0, 80);
    lead = String(b.lead_id ?? '').slice(0, 80);
    idea = String(b.idea ?? '').slice(0, 500);
  } catch {
    return responder({ status: 'datos_invalidos' }, 400);
  }
  if (!company || !lead) return responder({ status: 'datos_invalidos' }, 400);
  if (!puedeSugerir()) return responder({ status: 'sin_ia' }, 503);

  try {
    if (!(await limitar(`u:${subDe(jwt)}:sugerir-respuesta`, 120, 3600))) return responder({ status: 'demasiados' }, 429);
    const r = await sugerir(deUsuario(jwt), company, lead, idea);
    const codigo = r.status === 'ok' ? 200 : r.status === 'no_existe' ? 404 : r.status === 'sin_mensajes' ? 409 : 503;
    return responder(r, codigo);
  } catch (e) {
    log('sugerencia_ruta_error', { tipo: e instanceof Error ? e.name : 'x' });
    return responder({ status: 'error' }, 503);
  }
}
