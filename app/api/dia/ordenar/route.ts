/**
 * POST /api/dia/ordenar · { company_id, texto } → { status: 'ok', borradores, rutina, columnas } | { status: 'sin_ia' | … }
 *
 * Lo dictado o escrito en «Mi día», partido en post-its con título, descripción,
 * día, hora, aviso y color (lib/panel/dia/capturar.ts). No guarda nada.
 */
import { deUsuario } from '@/modules/fideliza/servidor/supabase';
import { jwtDe, limitar, log, subDe } from '@/modules/fideliza/servidor/http';
import { negocioDe } from '@/lib/panel/operador/servidor';
import { ordenar, puedeOrdenar } from '@/lib/panel/dia/capturar';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 40;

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
    texto = String(b.texto ?? '').replace(/\s+/g, ' ').trim();
  } catch {
    return responder({ status: 'datos_invalidos' }, 400);
  }
  if (!company || !texto || texto.length > 3000) return responder({ status: 'datos_invalidos' }, 400);
  if (!puedeOrdenar()) return responder({ status: 'sin_ia' }, 503);

  try {
    if (!(await limitar(`u:${subDe(jwt)}:dia_ordenar`, 80, 3600))) return responder({ status: 'demasiados' }, 429);
    // Que sea suyo: con su token, el RLS no devuelve un negocio ajeno.
    if (!(await negocioDe(deUsuario(jwt), company))) return responder({ status: 'sin_permiso' }, 403);
    const r = await ordenar(texto);
    return responder(r, r.status === 'ok' ? 200 : 503);
  } catch (e) {
    log('dia_ordenar_error', { tipo: e instanceof Error ? e.name : 'x' });
    return responder({ status: 'error' }, 503);
  }
}
