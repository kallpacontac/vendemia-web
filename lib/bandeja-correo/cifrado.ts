/**
 * La contraseña del correo, cifrada con AES-256-GCM antes de tocar la base.
 *
 * La llave: CORREO_CLAVE (32 bytes en base64) si está; si no, se deriva (HKDF) de la clave de
 * servidor de Supabase que ya usa la web, para no pedir otra variable en Vercel. Si esa clave se
 * rota, las contraseñas guardadas ya no se leen: el panel pide volver a conectar el correo, nada más.
 */
import 'server-only';
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'crypto';
import { entorno } from '@/modules/fideliza/servidor/entorno';

function llave(): Buffer {
  const propia = process.env.CORREO_CLAVE?.trim();
  if (propia) {
    const b = Buffer.from(propia, 'base64');
    if (b.length === 32) return b;
  }
  const base = entorno.claveServidor();
  if (base.length < 32) throw new Error('Falta la clave de servidor para cifrar el correo.');
  return Buffer.from(hkdfSync('sha256', base, 'vendemia', 'correo-en-bandeja-v1', 32));
}

/** «v1.<iv>.<tag>.<cifrado>», todo en base64url. */
export function cifrar(texto: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', llave(), iv);
  const datos = Buffer.concat([c.update(texto, 'utf8'), c.final()]);
  return ['v1', iv.toString('base64url'), c.getAuthTag().toString('base64url'), datos.toString('base64url')].join('.');
}

export function descifrar(guardado: string): string {
  const [v, iv, tag, datos] = guardado.split('.');
  if (v !== 'v1' || !iv || !tag || !datos) throw new Error('Contraseña guardada con un formato desconocido.');
  const d = createDecipheriv('aes-256-gcm', llave(), Buffer.from(iv, 'base64url'));
  d.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([d.update(Buffer.from(datos, 'base64url')), d.final()]).toString('utf8');
}
