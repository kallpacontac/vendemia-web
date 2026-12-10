// La lógica vive en modules/canales-meta. Aquí solo la ruta y su configuración.
import { accion } from '@/modules/canales-meta/servidor/rutas';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export function POST(req: Request, { params }: { params: { accion: string } }) {
  return accion(req, params.accion);
}
