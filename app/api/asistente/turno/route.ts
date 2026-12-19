/**
 * POST /api/asistente/turno · { company_id, mensajes } → { status, contenido?, parada? }
 *
 * Un paso del asistente del panel. Ver lib/panel/operador/servidor.ts: aquí
 * solo la sesión, el negocio, el cupo y la llamada.
 */
import { deUsuario } from '@/modules/fideliza/servidor/supabase';
import { jwtDe, limitar, log, subDe } from '@/modules/fideliza/servidor/http';
import { historialValido, negocioDe, puedeOperar, turno } from '@/lib/panel/operador/servidor';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const responder = (cuerpo: unknown, status = 200) =>
  new Response(JSON.stringify(cuerpo), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

export async function POST(req: Request) {
  const jwt = jwtDe(req);
  if (!jwt) return responder({ status: 'sin_sesion' }, 401);
  let company = '';
  let mensajes: unknown;
  try {
    const b = (await req.json()) as { company_id?: string; mensajes?: unknown };
    company = String(b.company_id ?? '').slice(0, 80);
    mensajes = b.mensajes;
  } catch {
    return responder({ status: 'datos_invalidos' }, 400);
  }
  if (!company || !historialValido(mensajes)) return responder({ status: 'datos_invalidos' }, 400);
  if (!puedeOperar()) return responder({ status: 'sin_ia' }, 503);

  try {
    // Cada pregunta son 1-4 pasos (uno por ronda de herramientas): 300 por hora da para ~100 preguntas.
    if (!(await limitar(`u:${subDe(jwt)}:operador`, 300, 3600))) return responder({ status: 'demasiados' }, 429);
    const negocio = await negocioDe(deUsuario(jwt), company);
    if (!negocio) return responder({ status: 'sin_permiso' }, 403);
    const r = await turno(negocio, mensajes);
    return responder(r, r.status === 'ok' ? 200 : 503);
  } catch (e) {
    log('operador_ruta_error', { tipo: e instanceof Error ? e.name : 'x' });
    return responder({ status: 'error' }, 503);
  }
}
