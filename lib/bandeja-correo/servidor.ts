/**
 * ══════════════════════════════════════════════════════════════════════════
 * CORREO EN LA BANDEJA · leer por IMAP, responder por SMTP (datos 0041)
 * ══════════════════════════════════════════════════════════════════════════
 *
 * 5-dic-2026, Alvaro: correo y WhatsApp en un solo sitio, como Kommo/HighLevel.
 *
 *   · probar(): entra por IMAP y por SMTP con los datos que dio el dueño. Si una falla, no se guarda.
 *   · revisar(): trae lo nuevo del INBOX desde el último UID. La primera vez, solo lo de los
 *     últimos 14 días (como mucho 30), para no llenar la bandeja de historia.
 *   · enviar(): responde desde la dirección del negocio, en el mismo hilo (In-Reply-To).
 *
 * Lo AUTOMÁTICO no entra (boletines, «no-reply», avisos de sistemas): la bandeja es para
 * personas. Se mira la cabecera List-Unsubscribe / Precedence / Auto-Submitted y el remitente.
 *
 * ⚠️ Ni el contenido de un correo ni la contraseña van al log. Al log, solo el tipo de error.
 *
 * ⚠️ `sb` es servidor() (clave anon + x-fideliza-key), NO la service_role: no puede tocar las
 * tablas del correo. Todo va por las correo_srv_* (datos 0042), que comprueban esa clave.
 */
import 'server-only';
import { ImapFlow } from 'imapflow';
import nodemailer from 'nodemailer';
import { simpleParser, type ParsedMail } from 'mailparser';
import type { SupabaseClient } from '@supabase/supabase-js';
import { log } from '@/modules/fideliza/servidor/http';
import { rpc } from '@/modules/fideliza/servidor/supabase';
import { descifrar } from './cifrado';
import type { Servidores } from './proveedores';

export interface Credenciales extends Servidores {
  email: string;
  usuario: string;
  clave: string;
}

export interface Cuenta extends Servidores {
  company_id: string;
  email: string;
  usuario: string;
  clave_cifrada: string;
  uidvalidity: number | null;
  ultimo_uid: number;
}

const PRIMERA_VEZ_DIAS = 14;
const PRIMERA_VEZ_MAX = 30;
const POR_VUELTA_MAX = 40;
const TEXTO_MAX = 20_000;
const FUENTE_MAX = 1_500_000;

const imap = (c: Credenciales) =>
  new ImapFlow({
    host: c.imap_host,
    port: c.imap_port,
    secure: c.imap_port === 993,
    auth: { user: c.usuario, pass: c.clave },
    logger: false,
    socketTimeout: 30_000,
    greetingTimeout: 15_000,
  });

const smtp = (c: Credenciales) =>
  nodemailer.createTransport({
    host: c.smtp_host,
    port: c.smtp_port,
    secure: c.smtp_port === 465,
    auth: { user: c.usuario, pass: c.clave },
    connectionTimeout: 15_000,
    socketTimeout: 30_000,
  });

/** El error en palabras del dueño. Nunca el mensaje crudo del servidor (puede repetir datos). */
export function errorLegible(e: unknown, donde: 'imap' | 'smtp'): string {
  const x = e as { authenticationFailed?: boolean; code?: string; responseCode?: number; message?: string };
  const m = String(x?.message ?? '').toLowerCase();
  if (x?.authenticationFailed || x?.code === 'EAUTH' || x?.responseCode === 535 || /invalid credentials|authenticat/.test(m)) {
    return 'El correo o la contraseña de aplicación no son correctos. Revisa que sea una contraseña de APLICACIÓN, no la normal.';
  }
  if (x?.code === 'ENOTFOUND' || x?.code === 'EDNS') return `No se encuentra el servidor ${donde === 'imap' ? 'IMAP' : 'SMTP'}. Revisa la dirección.`;
  if (x?.code === 'ETIMEDOUT' || x?.code === 'ECONNREFUSED' || /timeout/.test(m)) {
    return `El servidor ${donde === 'imap' ? 'IMAP' : 'SMTP'} no responde. Revisa el puerto.`;
  }
  return donde === 'imap' ? 'No se pudo leer el correo. Prueba otra vez en un rato.' : 'No se pudo enviar desde ese correo.';
}

/** Entra por los dos lados. null = todo bien; si no, qué falló. */
export async function probar(c: Credenciales): Promise<string | null> {
  const cli = imap(c);
  try {
    await cli.connect();
    await cli.logout();
  } catch (e) {
    log('correo_probar_error', { lado: 'imap', codigo: String((e as { code?: string })?.code ?? 'x') });
    return errorLegible(e, 'imap');
  }
  try {
    await smtp(c).verify();
  } catch (e) {
    log('correo_probar_error', { lado: 'smtp', codigo: String((e as { code?: string })?.code ?? 'x') });
    return errorLegible(e, 'smtp');
  }
  return null;
}

const credenciales = (c: Cuenta): Credenciales => ({ ...c, clave: descifrar(c.clave_cifrada) });

/** ¿Lo mandó una máquina? Boletines, avisos de sistemas y rebotes no son conversaciones. */
export function esAutomatico(remitente: string, cabeceras: Map<string, unknown>): boolean {
  if (/(^|[._-])(no-?reply|noreply|mailer-daemon|postmaster|notifications?|notificaciones|bounce)/i.test(remitente.split('@')[0] ?? '')) return true;
  if (cabeceras.has('list-unsubscribe') || cabeceras.has('list-id')) return true;
  const precedencia = String(cabeceras.get('precedence') ?? '').toLowerCase();
  if (['bulk', 'list', 'junk'].includes(precedencia)) return true;
  const auto = String(cabeceras.get('auto-submitted') ?? 'no').toLowerCase();
  return auto !== 'no' && auto !== '';
}

/** Solo el texto: sin el hilo citado de abajo («El lun, … escribió:» / «> …»). */
export function textoLimpio(p: Pick<ParsedMail, 'text' | 'html'>): string {
  let t = p.text ?? '';
  if (!t.trim() && typeof p.html === 'string') {
    t = p.html.replace(/<(br|\/p|\/div)\s*\/?>/gi, '\n').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ');
  }
  const lineas = t.replace(/\r/g, '').split('\n');
  const corte = lineas.findIndex((l, i) =>
    /^\s*(El|On)\s.+(escribió|wrote):\s*$/i.test(l) || /^-{2,}\s*(Mensaje original|Original Message)/i.test(l)
    || (/^\s*>/.test(l) && lineas.slice(i).every((x) => /^\s*(>|$)/.test(x))));
  return (corte > 0 ? lineas.slice(0, corte) : lineas).join('\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, TEXTO_MAX);
}

/** Trae lo nuevo de una cuenta y lo guarda. Devuelve cuántos correos entraron. */
export async function revisar(sb: SupabaseClient, cuenta: Cuenta): Promise<number> {
  let c: Credenciales;
  try {
    c = credenciales(cuenta);
  } catch {
    await marcar(sb, cuenta.company_id, { estado: 'error', error: 'Vuelve a conectar el correo: la contraseña guardada ya no se puede leer.' });
    return 0;
  }
  const propio = cuenta.email.toLowerCase();
  const cli = imap(c);
  let guardados = 0;
  try {
    await cli.connect();
    const candado = await cli.getMailboxLock('INBOX');
    try {
      const buzon = cli.mailbox || null;
      const validez = buzon ? Number(buzon.uidValidity) : null;
      const desdeCero = !cuenta.ultimo_uid || (cuenta.uidvalidity !== null && validez !== cuenta.uidvalidity);

      let uids: number[];
      if (desdeCero) {
        const encontrados = await cli.search({ since: new Date(Date.now() - PRIMERA_VEZ_DIAS * 86400_000) }, { uid: true });
        uids = (encontrados || []).slice(-PRIMERA_VEZ_MAX);
      } else {
        const encontrados = await cli.search({ uid: `${cuenta.ultimo_uid + 1}:*` }, { uid: true });
        // `N:*` devuelve siempre el último aunque sea viejo: se filtra.
        uids = (encontrados || []).filter((u) => u > cuenta.ultimo_uid).slice(0, POR_VUELTA_MAX);
      }

      let maximo = desdeCero ? 0 : cuenta.ultimo_uid;
      if (desdeCero && buzon?.uidNext) maximo = Math.max(0, Number(buzon.uidNext) - 1);

      if (uids.length) {
        const filas: Record<string, unknown>[] = [];
        for await (const m of cli.fetch(uids.join(','), { uid: true, source: { maxLength: FUENTE_MAX } }, { uid: true })) {
          maximo = Math.max(maximo, m.uid);
          if (!m.source) continue;
          let p: ParsedMail;
          try {
            p = await simpleParser(m.source, { skipImageLinks: true, skipTextToHtml: true });
          } catch {
            continue;
          }
          const de = p.from?.value?.[0];
          const direccion = (de?.address ?? '').toLowerCase().trim();
          if (!direccion || direccion === propio) continue;
          if (esAutomatico(direccion, p.headers as Map<string, unknown>)) continue;
          filas.push({
            company_id: cuenta.company_id,
            direccion: 'entrada',
            contacto: direccion,
            contacto_nombre: (de?.name ?? '').trim().slice(0, 120),
            asunto: (p.subject ?? '').trim().slice(0, 300),
            texto: textoLimpio(p),
            message_id: (p.messageId ?? `uid-${validez}-${m.uid}@${propio}`).slice(0, 500),
            en_respuesta_a: (p.inReplyTo ?? '').slice(0, 500),
            fecha: (p.date ?? new Date()).toISOString(),
          });
        }
        if (filas.length) guardados = await rpc<number>(sb, 'correo_srv_guardar', { p_company: cuenta.company_id, p_filas: filas });
      }
      await marcar(sb, cuenta.company_id, { ultimo_uid: maximo, uidvalidity: validez, estado: 'ok', error: '' });
    } finally {
      candado.release();
    }
    await cli.logout();
  } catch (e) {
    log('correo_revisar_error', { codigo: String((e as { code?: string })?.code ?? 'x') });
    try { cli.close(); } catch { /* ya cerrada */ }
    await marcar(sb, cuenta.company_id, { estado: 'error', error: errorLegible(e, 'imap') });
  }
  return guardados;
}

/** Responde a `contacto` en su hilo. Devuelve el error en palabras, o null si salió. */
export async function enviar(
  sb: SupabaseClient,
  cuenta: Cuenta,
  negocio: string,
  contacto: string,
  texto: string,
  quien: string | null,
): Promise<string | null> {
  const ultima = await rpc<{ asunto: string; message_id: string } | null>(sb, 'correo_srv_ultima', {
    p_company: cuenta.company_id, p_contacto: contacto,
  });
  const base = (ultima?.asunto as string | undefined)?.trim() || `Mensaje de ${negocio}`;
  const asunto = /^re:/i.test(base) ? base : `Re: ${base}`;
  const enRespuesta = (ultima?.message_id as string | undefined) || undefined;

  let info: { messageId?: string };
  try {
    info = await smtp(credenciales(cuenta)).sendMail({
      from: { name: negocio, address: cuenta.email },
      to: contacto,
      subject: asunto,
      text: texto,
      inReplyTo: enRespuesta,
      references: enRespuesta,
    });
  } catch (e) {
    log('correo_enviar_error', { codigo: String((e as { code?: string })?.code ?? 'x') });
    return errorLegible(e, 'smtp');
  }
  try {
    await rpc<number>(sb, 'correo_srv_guardar', { p_company: cuenta.company_id, p_filas: [{
    direccion: 'salida',
    contacto,
    asunto,
    texto: texto.slice(0, TEXTO_MAX),
    message_id: (info.messageId ?? `salida-${Date.now()}@${cuenta.email}`).slice(0, 500),
    en_respuesta_a: enRespuesta ?? '',
    fecha: new Date().toISOString(),
    enviado_por: quien,
    }] });
  } catch (e) {
    // Ya salió: si no se pudo anotar, se dice en el log pero no se le dice al dueño que falló.
    log('correo_anotar_salida_error', { codigo: String((e as { code?: string })?.code ?? 'x') });
  }
  return null;
}

/** Anota hasta dónde se leyó y si hubo error. Si ni eso se puede, queda en el log. */
async function marcar(sb: SupabaseClient, company: string, datos: Record<string, unknown>): Promise<void> {
  try {
    await rpc(sb, 'correo_srv_marcar', { p_company: company, p: datos });
  } catch (e) {
    log('correo_marcar_error', { codigo: String((e as { code?: string })?.code ?? 'x') });
  }
}
