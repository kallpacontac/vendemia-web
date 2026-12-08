/**
 * El vale en imagen: /n/<slug>/vale?de=<código> (PNG 1200×630, sql/0033). Es lo que enseña WhatsApp
 * al compartir la invitación (og:image de /n/<slug>/unirse?de=). Lleva lo mismo que esa página:
 * nombre de pila de quien invita, el regalo y la marca. Sin código válido, 404.
 *
 * `&envio=1` (8-dic-2026): la foto que se MANDA por WhatsApp desde la tarjeta (1080×1080), el vale con
 * el QR de la invitación debajo (dominio/vale.tsx, ValeEnvio). La tarjeta la comparte como archivo.
 *
 * Se guarda una hora; `v` cambia con el regalo y el color (versionVale), así que un vale nuevo no se
 * queda con la imagen vieja.
 */
import 'server-only';
import { createHash } from 'crypto';
import { ImageResponse } from 'next/og';
import sharp from 'sharp';
import QRCode from 'qrcode';
import { fotoEnCirculo } from '@/modules/fideliza/dominio/encuadre';
import { FIDELIZA_URL } from '@/modules/fideliza/dominio/config';
import { Vale, ValeEnvio, colorValeValido, type DatosVale } from '@/modules/fideliza/dominio/vale';
import { descargarLogo } from '@/modules/fideliza/servidor/logo';
import { huellaIp, limitar, log } from '@/modules/fideliza/servidor/http';
import { fuentesVale } from '@/modules/fideliza/servidor/fuentes';
import { rpc, servidor } from '@/modules/fideliza/servidor/supabase';
import type { Negocio } from '@/modules/fideliza/servidor/html';

const SLUG = /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/;
const CODIGO = /^[A-HJKMNP-Z2-9]{6}$/;

export interface Invitacion {
  status: string;
  invita?: string;
  regalo?: boolean;
  regalo_tipo?: string;
  regalo_texto?: string | null;
  regalo_dias?: number;
  vale_color?: string;
}

export const datosVale = (n: Negocio, i: Invitacion): DatosVale => ({
  negocio: n.brand.display_name,
  logo: n.brand.logo_url,
  quien: i.invita ?? 'Un cliente',
  // Antes de la 0033 solo se sabía si había sello.
  regalo: i.regalo_texto ?? (i.regalo ? '1 sello para empezar' : null),
  dias: i.regalo_tipo && i.regalo_tipo !== 'sello' ? i.regalo_dias : null,
  marca: n.brand.bg_color,
  color: colorValeValido(i.vale_color),
});

export const versionVale = (d: DatosVale) => createHash('sha256').update(JSON.stringify(d)).digest('hex').slice(0, 10);

const nada = (status: number) => new Response(null, { status, headers: { 'Cache-Control': 'no-store' } });

export async function GET(req: Request, { params }: { params: { slug: string } }) {
  const slug = params.slug.toLowerCase();
  const codigo = (new URL(req.url).searchParams.get('de') ?? '').toUpperCase();
  if (!SLUG.test(slug) || !CODIGO.test(codigo)) return nada(404);
  try {
    if (!(await limitar(`ip:${huellaIp(req)}:vale`, 60, 60))) return nada(429);
    const sb = servidor();
    const [n, i] = await Promise.all([
      rpc<Negocio>(sb, 'loyalty_srv_business', { p_slug: slug, p_event: null }),
      rpc<Invitacion>(sb, 'loyalty_srv_amigos_invita', { p_slug: slug, p_codigo: codigo }),
    ]);
    if (n.status !== 'ok' || i.status !== 'ok') return nada(404);
    const d = datosVale(n, i);
    const envio = new URL(req.url).searchParams.get('envio') === '1';
    // El mismo enlace que el botón «Copiar enlace» de la tarjeta.
    const png = envio ? await imagenEnvio(d, `${FIDELIZA_URL}/n/${slug}/unirse?de=${codigo}`) : await imagenVale(d);
    return new Response(png, {
      headers: {
        'Content-Type': 'image/png',
        'Cache-Control': 'public, max-age=3600, s-maxage=3600',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch (e) {
    log('vale_error', { mensaje: e instanceof Error ? e.message.slice(0, 160) : 'x' });
    return nada(503);
  }
}

/** Solo lo que trae la letra (latín): con un emoji, next/og saldría a internet a buscarlo. */
const soloLatin = (t: string) => t.normalize('NFC').replace(/[^\u0020-\u007e\u00a0-\u00ff\u2013\u2014\u2018\u2019\u201c\u201d\u2022\u2026]/g, '').replace(/\s+/g, ' ').trim();

const limpiar = async (d: DatosVale): Promise<DatosVale> => ({
  ...d,
  logo: await logoPng(d.logo),
  negocio: soloLatin(d.negocio) || 'Nuestro local',
  quien: soloLatin(d.quien) || 'Un cliente',
  regalo: d.regalo ? soloLatin(d.regalo) || 'Un regalo' : null,
});

export async function imagenVale(d: DatosVale): Promise<ArrayBuffer> {
  const r = new ImageResponse(<Vale d={await limpiar(d)} u={(n) => `${n}px`} />, { width: 1200, height: 630, fonts: fuentesVale() });
  return r.arrayBuffer();
}

export async function imagenEnvio(d: DatosVale, enlace: string): Promise<ArrayBuffer> {
  const [limpio, qr] = await Promise.all([
    limpiar(d),
    QRCode.toDataURL(enlace, { margin: 1, width: 660, errorCorrectionLevel: 'M', color: { dark: '#171412', light: '#FFFFFF' } }),
  ]);
  const r = new ImageResponse(<ValeEnvio d={limpio} qr={qr} u={(n) => `${n}px`} />, { width: 1080, height: 1080, fonts: fuentesVale() });
  return r.arrayBuffer();
}

/** El logo en PNG y cuadrado (satori no lee webp). Si algo falla, sale la inicial del negocio. */
async function logoPng(url: string | null): Promise<string | null> {
  if (!url) return null;
  try {
    const b = await descargarLogo(fotoEnCirculo(url));
    if (!b) return null;
    const png = await sharp(b, { limitInputPixels: 40_000_000 }).resize(220, 220, { fit: 'cover' }).flatten({ background: '#FFFFFF' }).png().toBuffer();
    return `data:image/png;base64,${png.toString('base64')}`;
  } catch {
    return null;
  }
}
