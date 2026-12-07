/**
 * El manifest de la PWA, acotado a /m/. start_url es la tarjeta de esta
 * persona: «Añadir a pantalla de inicio» abre SU tarjeta, no una genérica.
 */
import { fotoEnCirculo } from '@/modules/fideliza/dominio/encuadre';
import { rpc, servidor } from '@/modules/fideliza/servidor/supabase';


export async function GET(req: Request, { params }: { params: { token: string } }) {
  if (!/^[A-Za-z0-9_-]{30,64}$/.test(params.token)) return new Response('No encontrado', { status: 404 });
  let nombre = 'Mi tarjeta';
  let color = '#FF4900';
  let icono = '/wallet/logo-vendemia-1024.png';
  try {
    const d = await rpc<{ status: string; brand?: { display_name: string; bg_color: string; logo_url: string | null } }>(
      servidor(),
      'loyalty_srv_card',
      { p_card_token: params.token, p_log: false },
    );
    if (d.status === 'ok' && d.brand) {
      nombre = d.brand.display_name;
      color = d.brand.bg_color;
      if (d.brand.logo_url) icono = fotoEnCirculo(d.brand.logo_url, 512, 'png');
    }
  } catch {
    /* manifest genérico: la tarjeta sigue funcionando */
  }
  return Response.json(
    {
      name: `${nombre} · Mi tarjeta`,
      short_name: nombre.slice(0, 12),
      start_url: `/m/${params.token}`,
      scope: '/m/',
      display: 'standalone',
      background_color: '#F9F9F6',
      theme_color: color,
      icons: [{ src: icono, sizes: '512x512', type: 'image/png', purpose: 'any' }],
      // Se nombra a sí misma: así getInstalledRelatedApps() dice si ya está instalada
      // y el aviso de instalar no la vuelve a pedir (publico/AvisoInstalar.tsx).
      related_applications: [{ platform: 'webapp', url: new URL(`/m/${params.token}/manifest.webmanifest`, req.url).href }],
    },
    { headers: { 'Content-Type': 'application/manifest+json', 'Cache-Control': 'private, no-store' } },
  );
}
