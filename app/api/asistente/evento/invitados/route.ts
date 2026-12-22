/**
 * POST /api/asistente/evento/invitados · { company_id, clave, invitados }
 *   → { status: 'ok' | 'no_existe' | 'sin_google' | 'sin_permiso' | 'error', motivo? }
 *
 * Cambia los participantes de un evento que el panel ya llevó a Google Calendar
 * (una reunión de «Mi día»). Los nuevos reciben la invitación con el Meet.
 */
import { z } from 'zod';
import { deUsuario, rpc } from '@/modules/fideliza/servidor/supabase';
import { jwtDe, limitar, log, subDe } from '@/modules/fideliza/servidor/http';
import { invitadosDelEventoDelPanel } from '@/modules/agenda-google/servidor/google';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const responder = (cuerpo: unknown, status = 200) =>
  new Response(JSON.stringify(cuerpo), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

const Cuerpo = z.object({
  company_id: z.string().min(1).max(80),
  clave: z.string().min(1).max(120),
  invitados: z.array(z.string().email().max(200)).max(20),
});

export async function POST(req: Request) {
  const jwt = jwtDe(req);
  if (!jwt) return responder({ status: 'sin_sesion' }, 401);
  let c: z.infer<typeof Cuerpo>;
  try {
    c = Cuerpo.parse(await req.json());
  } catch {
    return responder({ status: 'datos_invalidos' }, 400);
  }
  if (!(await limitar(`u:${subDe(jwt)}:operador-evento`, 30, 3600))) return responder({ status: 'demasiados' }, 429);

  // Dueño o administrador de ESE negocio (tu_pagina_autorizar dentro de gcal_panel).
  let conectado = false;
  try {
    const p = await rpc<{ conectado?: boolean }>(deUsuario(jwt), 'gcal_panel', { p_company: c.company_id });
    conectado = Boolean(p.conectado);
  } catch {
    return responder({ status: 'sin_permiso' }, 403);
  }
  if (!conectado) return responder({ status: 'sin_google' });

  try {
    return responder(await invitadosDelEventoDelPanel(c.company_id, c.clave, c.invitados));
  } catch (e) {
    log('operador_invitados_error', { tipo: e instanceof Error ? e.name : 'x' });
    return responder({ status: 'error' }, 503);
  }
}
