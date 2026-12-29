/**
 * POST /api/empezar/probar
 *   · { company_id, turnos }                         → { status: 'ok', texto }   (la respuesta de Mia)
 *   · { company_id, turnos, respuesta, nota }        → { status: 'ok', regla, donde } («¿Algo no estuvo bien?»)
 *
 * La prueba de Mia de los primeros pasos (lib/panel/empezar/probar.ts). Sin
 * tope de pruebas: solo un límite por hora contra el abuso. No guarda nada;
 * la regla la guarda la pantalla cuando el dueño la acepta.
 */
import { deUsuario } from '@/modules/fideliza/servidor/supabase';
import { jwtDe, limitar, log, subDe } from '@/modules/fideliza/servidor/http';
import { negocioDe } from '@/lib/panel/operador/servidor';
import { corregir, puedeProbar, responder as responderMia, type Turno } from '@/lib/panel/empezar/probar';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 30;

/** Una conversación de prueba larga cabe de sobra; más, se recorta por el principio. */
const MAX_TURNOS = 40;

const responder = (cuerpo: unknown, status = 200) =>
  new Response(JSON.stringify(cuerpo), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

function turnosDe(v: unknown): Turno[] {
  if (!Array.isArray(v)) return [];
  return v
    .filter((x): x is { de?: unknown; texto?: unknown } => !!x && typeof x === 'object')
    .map((x) => ({ de: x.de === 'mia' ? ('mia' as const) : ('cliente' as const), texto: String(x.texto ?? '').trim().slice(0, 1500) }))
    .filter((x) => x.texto)
    .slice(-MAX_TURNOS);
}

export async function POST(req: Request) {
  const jwt = jwtDe(req);
  if (!jwt) return responder({ status: 'sin_sesion' }, 401);
  let company = '';
  let turnos: Turno[] = [];
  let respuesta = '';
  let nota = '';
  try {
    const b = (await req.json()) as { company_id?: unknown; turnos?: unknown; respuesta?: unknown; nota?: unknown };
    company = String(b.company_id ?? '').slice(0, 80);
    turnos = turnosDe(b.turnos);
    respuesta = String(b.respuesta ?? '').trim().slice(0, 1500);
    nota = String(b.nota ?? '').trim().slice(0, 600);
  } catch {
    return responder({ status: 'datos_invalidos' }, 400);
  }
  if (!company || !turnos.length) return responder({ status: 'datos_invalidos' }, 400);
  if (!puedeProbar()) return responder({ status: 'sin_ia' }, 503);

  try {
    if (!(await limitar(`u:${subDe(jwt)}:empezar_probar`, 300, 3600))) return responder({ status: 'demasiados' }, 429);
    const sb = deUsuario(jwt);
    if (nota) {
      if (!(await negocioDe(sb, company))) return responder({ status: 'sin_permiso' }, 403);
      const r = await corregir(turnos, respuesta, nota);
      return responder(r, r.status === 'ok' ? 200 : 503);
    }
    const r = await responderMia(sb, company, turnos);
    return responder(r, r.status === 'ok' ? 200 : r.status === 'no_existe' ? 403 : 503);
  } catch (e) {
    log('empezar_probar_error', { tipo: e instanceof Error ? e.name : 'x' });
    return responder({ status: 'error' }, 503);
  }
}
