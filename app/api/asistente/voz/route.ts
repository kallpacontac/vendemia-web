/**
 * POST /api/asistente/voz?company_id=… · cuerpo: el audio (audio/webm, audio/mp4…)
 * → { status: 'ok', texto } | { status: 'sin_voz' | 'vacio' | 'muy_largo' | … }
 *
 * La voz de Mia cuando el navegador no sabe dictar. Ver lib/panel/operador/vozServidor.ts.
 * Solo para quien es del negocio (el mismo control que /api/asistente/turno) y con cupo.
 */
import { deUsuario } from '@/modules/fideliza/servidor/supabase';
import { jwtDe, limitar, log, subDe } from '@/modules/fideliza/servidor/http';
import { negocioDe } from '@/lib/panel/operador/servidor';
import { MAX_AUDIO_BYTES, puedeTranscribir, tipoDeAudio, transcribir } from '@/lib/panel/operador/vozServidor';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const responder = (cuerpo: unknown, status = 200) =>
  new Response(JSON.stringify(cuerpo), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

export async function POST(req: Request) {
  const jwt = jwtDe(req);
  if (!jwt) return responder({ status: 'sin_sesion' }, 401);
  const company = String(new URL(req.url).searchParams.get('company_id') ?? '').slice(0, 80);
  const tipo = tipoDeAudio(req.headers.get('content-type'));
  if (!company || !tipo) return responder({ status: 'datos_invalidos' }, 400);
  if (!puedeTranscribir()) return responder({ status: 'sin_voz' }, 503);
  if (Number(req.headers.get('content-length') ?? 0) > MAX_AUDIO_BYTES) return responder({ status: 'muy_largo' }, 413);

  try {
    if (!(await limitar(`u:${subDe(jwt)}:mia_voz`, 120, 3600))) return responder({ status: 'demasiados' }, 429);
    if (!(await negocioDe(deUsuario(jwt), company))) return responder({ status: 'sin_permiso' }, 403);
    const audio = await req.arrayBuffer();
    if (audio.byteLength > MAX_AUDIO_BYTES) return responder({ status: 'muy_largo' }, 413);
    if (audio.byteLength < 500) return responder({ status: 'vacio' });
    const texto = await transcribir(audio, tipo);
    if (texto === null) return responder({ status: 'error' }, 503);
    return responder(texto ? { status: 'ok', texto: texto.slice(0, 1500) } : { status: 'vacio' });
  } catch (e) {
    log('mia_voz_ruta_error', { tipo: e instanceof Error ? e.name : 'x' });
    return responder({ status: 'error' }, 503);
  }
}
