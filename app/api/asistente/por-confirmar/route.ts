/**
 * POST /api/asistente/por-confirmar · { company_id, n, endpoint } → { status }
 *
 * 19-dic-2026, Alvaro: si dicté y me fui sin confirmar, que me llegue un aviso
 * y que me lleve directo a confirmar o editar.
 *
 * El navegador la llama al quedar en segundo plano (o al llegarle las tarjetas
 * estando en segundo plano) con propuestas de Mia sin confirmar. El aviso va
 * SOLO al celular desde el que se dictó: su suscripción (`endpoint`) se lee
 * con el token de quien llama, y el RLS solo deja ver las propias, así que no
 * se le puede mandar nada a otro. Abre `/panel?asistente=confirmar`, donde Mia
 * enseña lo que quedó pendiente (guardado en este navegador).
 *
 * No lleva qué se dictó: el aviso se ve en la pantalla bloqueada.
 */
import { deUsuario } from '@/modules/fideliza/servidor/supabase';
import { jwtDe, limitar, log, subDe } from '@/modules/fideliza/servidor/http';
import { enviarPush, pushConfigurado } from '@/modules/fideliza/servidor/push';
import { iconosDeAviso } from '@/lib/panel/marcaPropia';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const responder = (cuerpo: unknown, status = 200) =>
  new Response(JSON.stringify(cuerpo), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

export async function POST(req: Request) {
  const jwt = jwtDe(req);
  if (!jwt) return responder({ status: 'sin_sesion' }, 401);
  let company = '';
  let n = 0;
  let endpoint = '';
  try {
    const b = (await req.json()) as { company_id?: string; n?: number; endpoint?: string };
    company = String(b.company_id ?? '').slice(0, 80);
    n = Math.min(20, Math.max(1, Math.floor(Number(b.n) || 0)));
    endpoint = String(b.endpoint ?? '').slice(0, 1000);
  } catch {
    return responder({ status: 'datos_invalidos' }, 400);
  }
  if (!company || !endpoint.startsWith('https://')) return responder({ status: 'datos_invalidos' }, 400);
  if (!pushConfigurado()) return responder({ status: 'push_no_configurado' }, 503);

  try {
    const yo = subDe(jwt);
    if (!(await limitar(`u:${yo}:mia_por_confirmar`, 12, 3600))) return responder({ status: 'demasiados' }, 429);
    const { data, error } = await deUsuario(jwt)
      .from('panel_push_subscriptions')
      .select('endpoint, p256dh, auth, auth_user_id')
      .eq('endpoint', endpoint)
      .eq('company_id', company)
      .is('revoked_at', null)
      .limit(1)
      .maybeSingle();
    if (error) throw error;
    const fila = data as { endpoint: string; p256dh: string; auth: string; auth_user_id: string } | null;
    if (!fila || fila.auth_user_id !== yo) return responder({ status: 'sin_suscripcion' }, 404);

    const r = await enviarPush([fila], {
      title: 'Mia',
      body: n === 1 ? 'Te dejé 1 cosa por confirmar. Tócala para revisarla o editarla.' : `Te dejé ${n} cosas por confirmar. Tócalas para revisarlas o editarlas.`,
      url: '/panel?asistente=confirmar',
      tag: 'mia-por-confirmar',
      ...iconosDeAviso(company),
    });
    return responder({ status: r.aceptados ? 'ok' : 'no_aceptado' });
  } catch (e) {
    log('mia_por_confirmar_error', { tipo: e instanceof Error ? e.name : 'x' });
    return responder({ status: 'error' }, 503);
  }
}
