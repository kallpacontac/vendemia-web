/**
 * POST /api/empezar/entender · { company_id, texto } → { status: 'ok', modo, descripcion, items, reglas, horario, pagos }
 *
 * Primeros pasos: lo que el dueño escribe o dicta de su negocio, ordenado en un
 * borrador (lib/panel/empezar/entender.ts). No guarda nada: lo guarda la
 * pantalla, con las cfg_* de siempre, cuando el dueño lo confirma.
 */
import { deUsuario } from '@/modules/fideliza/servidor/supabase';
import { jwtDe, limitar, log, subDe } from '@/modules/fideliza/servidor/http';
import { negocioDe } from '@/lib/panel/operador/servidor';
import { entender, puedeEntender } from '@/lib/panel/empezar/entender';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 45;

const responder = (cuerpo: unknown, status = 200) =>
  new Response(JSON.stringify(cuerpo), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

export async function POST(req: Request) {
  const jwt = jwtDe(req);
  if (!jwt) return responder({ status: 'sin_sesion' }, 401);
  let company = '';
  let texto = '';
  try {
    const b = (await req.json()) as { company_id?: unknown; texto?: unknown };
    company = String(b.company_id ?? '').slice(0, 80);
    // Se conservan los saltos de línea: una lista de precios pegada se lee por líneas.
    texto = String(b.texto ?? '').replace(/[ \t]+/g, ' ').trim();
  } catch {
    return responder({ status: 'datos_invalidos' }, 400);
  }
  if (!company || texto.length < 3 || texto.length > 6000) return responder({ status: 'datos_invalidos' }, 400);
  if (!puedeEntender()) return responder({ status: 'sin_ia' }, 503);

  try {
    if (!(await limitar(`u:${subDe(jwt)}:empezar_entender`, 40, 3600))) return responder({ status: 'demasiados' }, 429);
    // Que sea suyo: con su token, el RLS no devuelve un negocio ajeno.
    if (!(await negocioDe(deUsuario(jwt), company))) return responder({ status: 'sin_permiso' }, 403);
    const r = await entender(texto);
    return responder(r, r.status === 'ok' ? 200 : 503);
  } catch (e) {
    log('empezar_entender_error', { tipo: e instanceof Error ? e.name : 'x' });
    return responder({ status: 'error' }, 503);
  }
}
