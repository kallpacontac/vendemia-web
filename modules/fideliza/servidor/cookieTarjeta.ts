/**
 * 01-dic-2026 (Alvaro: «crea su tarjeta y cuando vuelve a entrar sigue pidiendo crear»).
 *
 * El teléfono recuerda su tarjeta en localStorage (`fz:card:<slug>`). Eso falla en dos casos:
 *   · iPhone/Safari BORRA lo que guarda una página (localStorage y cookies puestas por script) si
 *     pasan 7 días sin entrar al sitio (Intelligent Tracking Prevention).
 *   · Hay lectores de QR que abren su propio navegador; la tarjeta queda en el otro.
 * Respaldo: una cookie PUESTA POR EL SERVIDOR (HttpOnly), que Safari no borra a los 7 días. Se pone al
 * crear la tarjeta, al abrirla y al sellar. El sello y el alta la leen si no hay localStorage.
 * Es la misma llave que ya da el enlace /m/<token>, en el mismo navegador: no abre nada nuevo.
 */
import 'server-only';

const TOKEN = /^[A-Za-z0-9_-]{30,64}$/;
const SLUG = /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/;
const UN_ANIO = 60 * 60 * 24 * 400;

const nombre = (slug: string) => `fz_c_${slug.replace(/-/g, '_')}`;

/** Cabecera Set-Cookie para recordar la tarjeta de este negocio. Null si algo no tiene forma. */
export function cookieTarjeta(slug: string | null | undefined, token: string | null | undefined): string | null {
  if (!slug || !token || !SLUG.test(slug) || !TOKEN.test(token)) return null;
  return `${nombre(slug)}=${token}; Path=/; Max-Age=${UN_ANIO}; HttpOnly; Secure; SameSite=Lax`;
}

/** La tarjeta recordada en la cookie de este negocio, si hay. */
export function tarjetaDeCookie(req: Request, slug: string | null | undefined): string | null {
  if (!slug || !SLUG.test(slug)) return null;
  const buscada = `${nombre(slug)}=`;
  for (const parte of (req.headers.get('cookie') ?? '').split(';')) {
    const p = parte.trim();
    if (p.startsWith(buscada)) {
      const v = p.slice(buscada.length);
      return TOKEN.test(v) ? v : null;
    }
  }
  return null;
}

/** Añade la cookie a una respuesta (si se puede). */
export function conCookie<T extends Response>(res: T, slug: string | null | undefined, token: string | null | undefined): T {
  const c = cookieTarjeta(slug, token);
  if (c) {
    try {
      res.headers.append('Set-Cookie', c);
    } catch {
      /* cabeceras inmutables: sin respaldo, sigue funcionando con localStorage */
    }
  }
  return res;
}
