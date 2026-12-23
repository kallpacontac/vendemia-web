/**
 * POST /api/mia/servidor · lo llama la BASE cada 15 min (datos 0056: pg_cron + pg_net,
 * `Authorization: Bearer <CRON_SECRET>`). Resume los chats con mensajes nuevos («Lo que
 * quedó») y redacta los seguimientos de R4 para aprobar. Ver lib/panel/quedo/lote.ts.
 */
import { timingSafeEqual } from 'node:crypto';
import { entorno } from '@/modules/fideliza/servidor/entorno';
import { desdeError, fallo, log, ok } from '@/modules/fideliza/servidor/http';
import { quedoDelServidor, seguimientosDelServidor } from '@/lib/panel/quedo/lote';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

function autorizado(req: Request): boolean {
  const secreto = entorno.cronSecret();
  const dado = req.headers.get('authorization')?.replace(/^Bearer\s+/i, '') ?? '';
  if (secreto.length < 16 || dado.length !== secreto.length) return false;
  return timingSafeEqual(Buffer.from(dado), Buffer.from(secreto));
}

export async function POST(req: Request) {
  if (!autorizado(req)) return fallo('forbidden', 401);
  if (!process.env.ANTHROPIC_API_KEY) return fallo('sin_ia', 503);
  try {
    // Primero lo que quedó: R4 decide con eso.
    const quedo = await quedoDelServidor();
    const r4 = await seguimientosDelServidor();
    const balance = { ...quedo, ...r4 };
    log('mia.servidor', balance);
    return ok(balance);
  } catch (e) {
    return desdeError(e, 'mia.servidor');
  }
}
