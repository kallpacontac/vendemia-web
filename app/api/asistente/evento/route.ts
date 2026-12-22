/**
 * POST /api/asistente/evento · { company_id, clave, titulo, descripcion, inicio, fin, invitados, meet, aviso_google?, lugar? }
 *   → { status: 'ok', meet?, enlace? } | { status: 'sin_google' | 'sin_permiso' | 'error', motivo? }
 *
 * El evento de Google Calendar de una demo/cita que la persona CONFIRMÓ en la
 * tarjeta del asistente. La cita ya está en la agenda de Vendemia: esto es el
 * aviso en el calendario, con Meet e invitados. Si Google falla, la cita sigue.
 */
import { z } from 'zod';
import { deUsuario, rpc } from '@/modules/fideliza/servidor/supabase';
import { jwtDe, limitar, log, subDe } from '@/modules/fideliza/servidor/http';
import { crearEventoDelPanel } from '@/modules/agenda-google/servidor/google';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const responder = (cuerpo: unknown, status = 200) =>
  new Response(JSON.stringify(cuerpo), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

const local = z.string().regex(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
const Cuerpo = z.object({
  company_id: z.string().min(1).max(80),
  clave: z.string().min(1).max(120),
  titulo: z.string().min(1).max(200),
  descripcion: z.string().max(2000),
  inicio: local,
  fin: local,
  invitados: z.array(z.string().email().max(200)).max(20),
  meet: z.boolean(),
  /** Minutos del aviso de Google; null = ninguno (el post-it ya avisa por el panel). */
  aviso_google: z.number().int().min(0).max(10080).nullable().default(60),
  /** Dónde, si no es por Meet («Mi día», 0009). */
  lugar: z.string().max(200).optional(),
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
  if (c.fin <= c.inicio) return responder({ status: 'datos_invalidos' }, 400);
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
    const r = await crearEventoDelPanel(c.company_id, {
      clave: c.clave,
      titulo: c.titulo,
      descripcion: c.descripcion,
      inicio: c.inicio,
      fin: c.fin,
      invitados: [...new Set(c.invitados.map((e) => e.trim().toLowerCase()))],
      meet: c.meet,
      avisoMin: c.aviso_google,
      lugar: c.lugar?.trim() || undefined,
    });
    return responder(r);
  } catch (e) {
    log('operador_evento_error', { tipo: e instanceof Error ? e.name : 'x' });
    return responder({ status: 'error' }, 503);
  }
}
