/**
 * ══════════════════════════════════════════════════════════════════════════
 * CANALES DE META · WhatsApp oficial (coexistencia), Instagram y Messenger
 * ══════════════════════════════════════════════════════════════════════════
 *
 * La web hace dos cosas (y una excepción):
 *   1. Conectar: el dueño pulsa «Conectar» en Configuración, pasa por la ventana
 *      de Meta (Embedded Signup para WhatsApp; Facebook Login for Business para
 *      Instagram y Messenger) y aquí se canjea el código por el token, se
 *      suscribe la app a su cuenta y se guarda todo cifrado (sql/0001).
 *   2. Recibir: Meta manda los mensajes a /api/meta/webhook; se comprueba la
 *      firma y se guardan en meta_eventos. El bot los lee de ahí y contesta
 *      directo a graph.facebook.com (docs/prompt-bot-meta-cloud-api.md).
 *   La excepción: en Instagram y Messenger el dueño ve lo último y contesta a
 *   mano desde el panel (acciones «mensajes» y «responder», sql/0002).
 *
 * Variables (Vercel):
 *   META_APP_ID / NEXT_PUBLIC_META_APP_ID   el id de la app de Meta (el mismo)
 *   META_APP_SECRET                         firma del webhook y canje de códigos
 *   META_WEBHOOK_VERIFY_TOKEN               lo que se pega en «Verify token» de Meta
 *   META_CLAVE_TOKENS                       ≥ 32 caracteres; LA MISMA en el .env del bot
 *   NEXT_PUBLIC_META_CONFIG_WHATSAPP        config_id del Embedded Signup
 *   NEXT_PUBLIC_META_CONFIG_PAGINAS         config_id del Login for Business (páginas + IG)
 *   META_GRAPH_VERSION                      opcional, v27.0 por defecto
 *
 * Cifrado de tokens (el bot lo replica tal cual):
 *   clave = sha256(utf8(META_CLAVE_TOKENS)); AES-256-GCM, iv de 12 bytes;
 *   guardado = 'v1.' + b64url(iv) + '.' + b64url(tag) + '.' + b64url(cifrado)
 */
import 'server-only';
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

const leer = (n: string) => (process.env[n] ?? '').trim();

export function configMeta() {
  const appId = leer('META_APP_ID') || leer('NEXT_PUBLIC_META_APP_ID');
  const secreto = leer('META_APP_SECRET');
  const claveTokens = leer('META_CLAVE_TOKENS');
  return {
    appId,
    secreto,
    verificar: leer('META_WEBHOOK_VERIFY_TOKEN'),
    version: leer('META_GRAPH_VERSION') || 'v27.0',
    claveTokens,
    /** Lo mínimo para conectar canales. El webhook solo necesita el secreto. */
    listo: Boolean(appId && secreto && claveTokens.length >= 32),
  };
}

// ── Tokens cifrados ─────────────────────────────────────────────────────────
const clave = () => createHash('sha256').update(configMeta().claveTokens, 'utf8').digest();

export function cifrar(texto: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', clave(), iv);
  const datos = Buffer.concat([c.update(texto, 'utf8'), c.final()]);
  return ['v1', iv.toString('base64url'), c.getAuthTag().toString('base64url'), datos.toString('base64url')].join('.');
}

export function descifrar(guardado: string): string {
  const [v, iv, tag, datos] = guardado.split('.');
  if (v !== 'v1' || !iv || !tag || !datos) throw new Error('meta:token_invalido');
  const d = createDecipheriv('aes-256-gcm', clave(), Buffer.from(iv, 'base64url'));
  d.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([d.update(Buffer.from(datos, 'base64url')), d.final()]).toString('utf8');
}

/** Un dato que va al navegador y vuelve (la lista de páginas): cifrado y con caducidad. */
export function sellar(datos: Record<string, unknown>, minutos = 15): string {
  return cifrar(JSON.stringify({ ...datos, exp: Date.now() + minutos * 60_000 }));
}
export function abrirSello<T>(sello: string): T | null {
  try {
    const d = JSON.parse(descifrar(sello)) as T & { exp?: number };
    return d.exp && d.exp > Date.now() ? d : null;
  } catch {
    return null;
  }
}

// ── Firma del webhook ───────────────────────────────────────────────────────
/** X-Hub-Signature-256 = 'sha256=' + hex(HMAC-SHA256(app secret, cuerpo crudo)). */
export function firmaValida(cuerpo: string, cabecera: string | null): boolean {
  const { secreto } = configMeta();
  if (!secreto || !cabecera?.startsWith('sha256=')) return false;
  const esperada = createHmac('sha256', secreto).update(cuerpo, 'utf8').digest();
  const recibida = Buffer.from(cabecera.slice(7), 'hex');
  return recibida.length === esperada.length && timingSafeEqual(recibida, esperada);
}

// ── Graph API ───────────────────────────────────────────────────────────────
export class ErrorMeta extends Error {
  constructor(message: string, public codigo?: number, public subcodigo?: number) {
    super(message);
  }
}

export async function graph<T = Record<string, unknown>>(
  ruta: string,
  opciones: { token?: string; metodo?: 'GET' | 'POST' | 'DELETE'; query?: Record<string, string>; cuerpo?: unknown } = {},
): Promise<T> {
  const { version } = configMeta();
  const url = new URL(`https://graph.facebook.com/${version}/${ruta.replace(/^\/+/, '')}`);
  for (const [k, v] of Object.entries(opciones.query ?? {})) url.searchParams.set(k, v);
  const r = await fetch(url, {
    method: opciones.metodo ?? 'GET',
    cache: 'no-store',
    headers: {
      ...(opciones.token ? { authorization: `Bearer ${opciones.token}` } : {}),
      ...(opciones.cuerpo !== undefined ? { 'content-type': 'application/json' } : {}),
    },
    body: opciones.cuerpo !== undefined ? JSON.stringify(opciones.cuerpo) : undefined,
    signal: AbortSignal.timeout(15_000),
  });
  const j = (await r.json().catch(() => ({}))) as T & { error?: { message?: string; code?: number; error_subcode?: number; error_user_msg?: string } };
  if (!r.ok || j.error) {
    const e = j.error ?? {};
    throw new ErrorMeta((e.error_user_msg || e.message || `HTTP ${r.status}`).slice(0, 280), e.code, e.error_subcode);
  }
  return j;
}

/** Canjea el código que devuelve FB.login (flujo del SDK: sin redirect_uri). */
export async function canjearCodigo(codigo: string): Promise<string> {
  const { appId, secreto } = configMeta();
  const r = await graph<{ access_token?: string }>('oauth/access_token', {
    query: { client_id: appId, client_secret: secreto, code: codigo },
  });
  if (!r.access_token) throw new ErrorMeta('Meta no devolvió el token.');
  return r.access_token;
}

/** Token de usuario de 60 días. Los de página sacados de él no caducan. */
export async function tokenLargo(token: string): Promise<string> {
  const { appId, secreto } = configMeta();
  try {
    const r = await graph<{ access_token?: string }>('oauth/access_token', {
      query: { grant_type: 'fb_exchange_token', client_id: appId, client_secret: secreto, fb_exchange_token: token },
    });
    return r.access_token || token;
  } catch {
    return token; // ya era largo (los del Login for Business suelen serlo)
  }
}

// ── Trocear el webhook ──────────────────────────────────────────────────────
export type Objeto = 'whatsapp_business_account' | 'page' | 'instagram';
export interface Trozo {
  canal: 'whatsapp' | 'instagram' | 'messenger';
  cuenta_id: string;
  campo: string | null;
  clave: string;
  payload: unknown;
}

const huella = (...partes: string[]) => createHash('sha256').update(partes.join('|')).digest('hex');

function campoMensajeria(ev: Record<string, unknown>): string {
  const m = ev.message as Record<string, unknown> | undefined;
  if (m) return m.is_echo ? 'echo' : 'message';
  for (const k of ['postback', 'read', 'delivery', 'reaction', 'referral', 'optin', 'message_edit']) if (k in ev) return k;
  return 'otro';
}

/**
 * Una fila por «change» (WhatsApp) o por evento de «messaging» (Messenger e
 * Instagram). Cada trozo lleva el id de la cuenta a la que va, para que la base
 * sepa de qué negocio es.
 */
export function trocear(cuerpo: unknown): { objeto: Objeto; trozos: Trozo[] } | null {
  const b = cuerpo as { object?: string; entry?: Array<Record<string, unknown>> };
  const objeto = b?.object;
  if (objeto !== 'whatsapp_business_account' && objeto !== 'page' && objeto !== 'instagram') return null;
  const canal = objeto === 'whatsapp_business_account' ? 'whatsapp' : objeto === 'page' ? 'messenger' : 'instagram';
  const trozos: Trozo[] = [];
  for (const entrada of b.entry ?? []) {
    const id = String(entrada.id ?? '');
    for (const cambio of (entrada.changes as Array<{ field?: string; value?: Record<string, unknown> }>) ?? []) {
      const meta = cambio.value?.metadata as { phone_number_id?: string } | undefined;
      const cuenta = String(meta?.phone_number_id ?? id);
      const payload = { entry_id: id, time: entrada.time ?? null, field: cambio.field ?? null, value: cambio.value ?? null };
      trozos.push({ canal, cuenta_id: cuenta, campo: cambio.field ?? null, clave: huella(objeto, cuenta, JSON.stringify(payload)), payload });
    }
    for (const ev of (entrada.messaging as Array<Record<string, unknown>>) ?? []) {
      const payload = { entry_id: id, time: entrada.time ?? null, field: 'messaging', value: ev };
      trozos.push({ canal, cuenta_id: id, campo: campoMensajeria(ev), clave: huella(objeto, id, JSON.stringify(ev)), payload });
    }
  }
  return { objeto, trozos };
}
