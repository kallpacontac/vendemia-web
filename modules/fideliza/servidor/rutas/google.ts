/**
 * «Guardar con Google» y «Recuperar con Google» (ver servidor/google.ts y sql/0028).
 *
 *   POST /api/fideliza/publico/google  { accion: 'guardar', token }  → { url } de Google
 *        (el enlace de la tarjeta va en el CUERPO y en la cookie cifrada, nunca en una URL)
 *   GET  /api/fideliza/publico/google?ir=recuperar&slug=<negocio>   → a Google
 *   GET  /api/fideliza/publico/google?code&state                    → la vuelta:
 *        guardar   → /m/<token>?google=ok
 *        recuperar → /m/<enlace nuevo>?google=recuperada, o al alta con ?google=sin
 */
import 'server-only';
import { z } from 'zod';
import { pagina, type Negocio } from '@/modules/fideliza/servidor/html';
import { cuerpo as leerCuerpo, fallo, huellaIp, limitar, log, NO_CACHE, ok } from '@/modules/fideliza/servidor/http';
import { rpc, servidor } from '@/modules/fideliza/servidor/supabase';
import { borrarCookie, configGoogleTarjeta, cookieDe, firmarReserva, huellaDeCodigo, leerIda, nuevaIda, urlAutorizar } from '@/modules/fideliza/servidor/google';
import { AGENDA_URL } from '@/modules/tu-pagina/dominio/config';
import { registroDe } from '@/modules/fideliza/dominio/registro';
import { tarjetaDeCookie } from '@/modules/fideliza/servidor/cookieTarjeta';

const SLUG = /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/;
const TOKEN = /^[A-Za-z0-9_-]{30,64}$/;
const PLACA = /^[A-Za-z0-9_-]{22,64}$/;
const INVITACION = /^[A-HJKMNP-Z2-9]{6}$/;
const SERVICIO = /^[A-Za-z0-9_-]{1,64}$/;

const Guardar = z.object({ accion: z.literal('guardar'), token: z.string().regex(TOKEN) });

function ir(destino: string, cookie: string, status = 302) {
  return new Response(null, {
    status,
    headers: { Location: destino, 'Set-Cookie': cookie, ...NO_CACHE, 'Referrer-Policy': 'no-referrer' },
  });
}

function aviso(texto: string, status = 400) {
  const r = pagina({
    titulo: 'Tu tarjeta',
    status,
    cuerpo: `<div class="caja"><p class="premio">${texto}</p><p class="nota">Vuelve a abrir tu tarjeta e inténtalo otra vez. Si sigue sin funcionar, pide ayuda en el local.</p></div>`,
  });
  r.headers.append('Set-Cookie', borrarCookie());
  return r;
}

function volverAlAlta(slug: string, estado: string, placa?: string, invitacion?: string) {
  const q = new URLSearchParams({ google: estado });
  if (placa) q.set('d', placa);
  if (invitacion) q.set('de', invitacion);
  return ir(`/n/${slug}/unirse?${q}`, borrarCookie(), 303);
}

export async function POST(req: Request) {
  try {
    if (!configGoogleTarjeta().listo) return fallo('google_off', 503);
    if (!(await limitar(`ip:${huellaIp(req)}:google`, 20, 600))) return fallo('rate_limited', 429);
    const d = Guardar.safeParse(await leerCuerpo(req, 1000));
    if (!d.success) return fallo('invalid_input');
    // La tarjeta tiene que existir antes de mandar a nadie a Google.
    const t = await rpc<{ status: string }>(servidor(), 'loyalty_srv_tarjeta_extras', { p_card_token: d.data.token });
    if (t.status !== 'ok') return fallo('not_found', 404);
    const ida = nuevaIda('guardar', { t: d.data.token });
    const r = ok({ url: urlAutorizar(ida.n) });
    r.headers.append('Set-Cookie', cookieDe(ida));
    return r;
  } catch (e) {
    log('google_ida_error', { mensaje: e instanceof Error ? e.message.slice(0, 120) : 'x' });
    return fallo('unavailable', 503);
  }
}

export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  if (!configGoogleTarjeta().listo) return aviso('Esta opción no está disponible ahora.', 503);
  if (!(await limitar(`ip:${huellaIp(req)}:google`, 20, 600))) return aviso('Demasiados intentos. Espera unos minutos.', 429);

  // La ida para recuperar: no lleva nada secreto.
  if (q.get('ir') === 'recuperar') {
    const slug = (q.get('slug') ?? '').toLowerCase();
    if (!SLUG.test(slug)) return aviso('Ese enlace no es válido.', 404);
    const ida = nuevaIda('recuperar', { s: slug });
    return ir(urlAutorizar(ida.n), cookieDe(ida));
  }
  if (q.get('ir') === 'entrar') {
    const slug = (q.get('slug') ?? '').toLowerCase();
    if (!SLUG.test(slug)) return aviso('Ese enlace no es válido.', 404);
    const placa = q.get('d') ?? '';
    const invitacion = (q.get('de') ?? '').toUpperCase();
    const d = PLACA.test(placa) ? placa : undefined;
    const de = INVITACION.test(invitacion) ? invitacion : undefined;
    try {
      const n = await rpc<Negocio>(servidor(), 'loyalty_srv_business', { p_slug: slug, p_event: null });
      if (n.status !== 'ok' || !n.program || registroDe(n.brand.registro).modo === 'nombre-celular') {
        return volverAlAlta(slug, 'modo', d, de);
      }
      const ida = nuevaIda('entrar', { s: slug, d, de });
      return ir(urlAutorizar(ida.n, ida.nonce), cookieDe(ida));
    } catch {
      return volverAlAlta(slug, 'error', d, de);
    }
  }

  // 30-nov-2026 (tu-pagina 0041): el descuento de la reserva con Google. Vuelve a la agenda.
  if (q.get('ir') === 'reserva') {
    const slug = (q.get('pagina') ?? '').toLowerCase();
    if (!SLUG.test(slug)) return aviso('Ese enlace no es válido.', 404);
    const servicio = q.get('servicio') ?? '';
    const ida = nuevaIda('reserva', { s: slug, v: SERVICIO.test(servicio) ? servicio : undefined });
    return ir(urlAutorizar(ida.n, ida.nonce), cookieDe(ida));
  }

  // La vuelta de Google.
  const ida = leerIda(req.headers.get('cookie'), q.get('state'));
  if (!ida) return aviso('Se cortó la conexión con Google.');
  if (ida.m === 'reserva') {
    if (!ida.s || !SLUG.test(ida.s) || !ida.nonce) return aviso('Ese enlace no es válido.');
    const base = `${AGENDA_URL}/${ida.s}/reservar?${ida.v ? `servicio=${encodeURIComponent(ida.v)}&` : ''}`;
    const codigo = q.get('code');
    if (q.get('error') || !codigo) return ir(`${base}google=cancelado`, borrarCookie(), 303);
    try {
      const h = await huellaDeCodigo(codigo, ida.nonce);
      // En el «#»: no llega a ningún servidor ni a los registros; la página lo guarda y lo quita.
      return ir(`${base}google=ok#g=${firmarReserva(h, ida.s)}`, borrarCookie(), 303);
    } catch (e) {
      log('google_vuelta_error', { modo: ida.m, mensaje: e instanceof Error ? e.message.slice(0, 120) : 'x' });
      return ir(`${base}google=error`, borrarCookie(), 303);
    }
  }
  if (ida.m === 'entrar') {
    if (!ida.s || !SLUG.test(ida.s) || !ida.nonce) return aviso('Ese enlace no es válido.');
    const codigo = q.get('code');
    if (q.get('error') || !codigo) return volverAlAlta(ida.s, 'cancelado', ida.d, ida.de);
    try {
      const h = await huellaDeCodigo(codigo, ida.nonce);
      const sb = servidor();
      const r = await rpc<{ status: string; card_token?: string; creada?: boolean }>(sb, 'loyalty_srv_google_entrar',
        { p_slug: ida.s, p_huella: h, p_device_token: ida.d ?? null });
      if (r.status !== 'ok' || !r.card_token || !TOKEN.test(r.card_token)) {
        const motivo = r.status === 'member_inactive' ? 'inactiva' : r.status === 'modo_registro' ? 'modo' : 'error';
        return volverAlAlta(ida.s, motivo, ida.d, ida.de);
      }
      if (r.creada && ida.de && !tarjetaDeCookie(req, ida.s)) {
        await rpc(sb, 'loyalty_srv_amigo_anotar', { p_card_token: r.card_token, p_codigo: ida.de })
          .catch(() => log('join_amigo_error', { modo: 'google' }));
      }
      return ir(`/m/${r.card_token}?${r.creada ? 'nueva=1&google=creada' : 'google=recuperada'}`, borrarCookie(), 303);
    } catch (e) {
      log('google_vuelta_error', { modo: ida.m, mensaje: e instanceof Error ? e.message.slice(0, 120) : 'x' });
      return volverAlAlta(ida.s, 'error', ida.d, ida.de);
    }
  }
  const volver = ida.m === 'guardar' ? `/m/${ida.t}` : `/n/${ida.s}/unirse`;
  if (q.get('error') || !q.get('code')) return ir(`${volver}?google=cancelado`, borrarCookie());
  try {
    const h = await huellaDeCodigo(q.get('code')!);
    if (ida.m === 'guardar' && ida.t && TOKEN.test(ida.t)) {
      const r = await rpc<{ status: string }>(servidor(), 'loyalty_srv_google_vincular', { p_card_token: ida.t, p_huella: h });
      return ir(`${volver}?google=${r.status === 'ok' ? 'ok' : 'error'}`, borrarCookie(), 303);
    }
    if (ida.m === 'recuperar' && ida.s && SLUG.test(ida.s)) {
      const r = await rpc<{ status: string; card_token?: string }>(servidor(), 'loyalty_srv_google_recuperar', { p_slug: ida.s, p_huella: h });
      if (r.status === 'ok' && r.card_token) return ir(`/m/${r.card_token}?google=recuperada`, borrarCookie(), 303);
      return ir(`${volver}?google=sin`, borrarCookie(), 303);
    }
    return aviso('Ese enlace no es válido.');
  } catch (e) {
    log('google_vuelta_error', { modo: ida.m, mensaje: e instanceof Error ? e.message.slice(0, 120) : 'x' });
    return ir(`${volver}?google=error`, borrarCookie(), 303);
  }
}
