import 'server-only';
import { log } from './http';
import { enviarPush, pushConfigurado, type Suscripcion } from './push';
import { rpc, servidor } from './supabase';
import { desactivarPase, mensajeWallet } from './wallet/google';
import { enviarCorreo } from '@/lib/correo';

/**
 * El aviso al cliente cuando gana o canjea un premio: push (si lo activó en su
 * tarjeta) y mensaje en su pase de Google Wallet (si lo guardó). Nunca hace
 * fallar la operación de la caja y no la retrasa más de unos segundos.
 */
interface DatosAviso {
  status: string;
  negocio?: string;
  logo?: string | null;
  subscriptions?: Suscripcion[];
  wallet_object_id?: string | null;
}

export type TipoAviso = 'ganado' | 'canjeado';

function textoAviso(tipo: TipoAviso, premio: string, negocio: string) {
  return tipo === 'canjeado'
    ? { titulo: '¡Premio canjeado!', cuerpo: `${premio} · Gracias por venir a ${negocio}.` }
    : { titulo: '¡Ganaste un premio!', cuerpo: `${premio} · Enseña tu tarjeta en ${negocio} para canjearlo.` };
}

async function enviar(companyId: string, memberId: string, tipo: TipoAviso, premio: string) {
  return enviarTexto(companyId, memberId, tipo, (negocio) => textoAviso(tipo, premio, negocio), true);
}

/**
 * Manda el texto por push y, si `conWallet`, también como mensaje del pase.
 * Los sellos van sin Wallet: el pase ya enseña el saldo nuevo solo, y Google
 * limita los mensajes por pase (uno por sello los gastaría).
 */
async function enviarTexto(
  companyId: string,
  memberId: string,
  tipo: string,
  texto: (negocio: string) => { titulo: string; cuerpo: string },
  conWallet: boolean,
) {
  const sb = servidor();
  const d = await rpc<DatosAviso>(sb, 'loyalty_srv_aviso_datos', { p_company: companyId, p_member: memberId });
  if (d.status !== 'ok') return;
  if (!conWallet && !d.subscriptions?.length) return;
  const { titulo, cuerpo } = texto(d.negocio ?? 'tu negocio');
  const envios: Promise<unknown>[] = [];
  if (d.subscriptions?.length && pushConfigurado()) {
    envios.push(
      enviarPush(d.subscriptions, { title: titulo, body: cuerpo, icon: d.logo ?? undefined }).then((r) =>
        r.caducados.length || r.error
          ? rpc(sb, 'loyalty_srv_push_result', { p_member: memberId, p_campaign: null, p_accepted: 0, p_gone: r.caducados.length ? r.caducados : null, p_error: r.error })
          : null,
      ),
    );
  }
  if (conWallet && d.wallet_object_id) envios.push(mensajeWallet(d.wallet_object_id, titulo, cuerpo));
  const r = await Promise.allSettled(envios);
  for (const x of r) if (x.status === 'rejected') log('aviso_premio_fallo', { tipo, mensaje: String(x.reason).slice(0, 160) });
}

/**
 * 13-nov-2026 (Kallpa): el aviso de CADA sello o visita, con lo que lleva y lo que
 * le falta. Solo push y solo a quien activó los avisos en su tarjeta. Es de la
 * operación, no una campaña: no cuenta para el tope de avisos al mes.
 */
export async function avisarSello(companyId: string, memberId: string, titulo: string, cuerpo: string) {
  try {
    await Promise.race([
      enviarTexto(companyId, memberId, 'sello', (negocio) => ({ titulo: `${titulo} · ${negocio}`, cuerpo }), false),
      new Promise((listo) => setTimeout(listo, 3500)),
    ]);
  } catch (e) {
    log('aviso_sello_omitido', { mensaje: e instanceof Error ? e.message.slice(0, 160) : 'x' });
  }
}

/**
 * 26-nov-2026 (sql/0028, «Trae a un amigo»): tras un sello en la caja, a quien invitó a esa
 * persona. «Carla vino» (solo push) o «¡Tus amigos vinieron! Ganaste…» (push y Wallet). La base
 * marca cada aviso como dado: un reintento no lo repite. Sin la 0028, no hace nada.
 */
interface AvisoAmigo {
  invitador_id: string;
  aviso: 'vino' | 'premio';
  invitado: string;
  premio: string | null;
  premio_siguiente: string;
  faltan: number;
  /** 0033: además ganó 1 sello por este amigo. */
  sello?: boolean;
}
export async function avisarAmigos(companyId: string, memberId: string) {
  let lista: AvisoAmigo[];
  try {
    lista = await rpc<AvisoAmigo[]>(servidor(), 'loyalty_srv_amigo_avisos', { p_company: companyId, p_member: memberId });
  } catch {
    return;
  }
  if (!lista?.length) return;
  const envios = lista.map((a) =>
    a.aviso === 'premio'
      ? enviarTexto(companyId, a.invitador_id, 'amigos', (negocio) => ({ titulo: '¡Tus amigos vinieron!', cuerpo: `Ganaste ${a.premio ?? 'tu premio'}. Enséñalo en ${negocio} para canjearlo.` }), true)
      : enviarTexto(companyId, a.invitador_id, 'amigos', (negocio) => ({
          titulo: `${a.invitado} vino a ${negocio}`,
          cuerpo: a.faltan > 0
            ? `${a.sello ? 'Ganaste 1 sello.' : 'Gracias por invitarle.'} Te ${a.faltan === 1 ? 'falta 1 amigo' : `faltan ${a.faltan} amigos`} para ganar ${a.premio_siguiente}.`
            : a.sello ? 'Ganaste 1 sello. ¡Gracias!' : 'Gracias por invitarle.',
        }), false),
  );
  try {
    await Promise.race([Promise.allSettled(envios), new Promise((listo) => setTimeout(listo, 3500))]);
  } catch (e) {
    log('aviso_amigos_omitido', { mensaje: e instanceof Error ? e.message.slice(0, 160) : 'x' });
  }
}

/**
 * 3-dic-2026 (sql/0033): la tarjeta pasó a otro celular. Se avisa al de ANTES (la base ya soltó sus
 * avisos y los devuelve aquí) y se apaga su pase de Google Wallet. Si alguien la pidió haciéndose
 * pasar por su dueño, el dueño se entera en el momento. Nunca frena a la caja.
 */
export async function avisarTarjetaMovida(antes: { wallet?: string | null; push?: Suscripcion[] } | undefined) {
  if (!antes) return;
  const envios: Promise<unknown>[] = [];
  if (antes.push?.length && pushConfigurado()) {
    envios.push(enviarPush(antes.push, {
      title: 'Tu tarjeta se pasó a otro celular',
      body: 'Si no fuiste tú, avisa en el local.',
      url: undefined,
      tipo: 'movida',
    }));
  }
  if (antes.wallet) envios.push(desactivarPase(antes.wallet));
  if (!envios.length) return;
  const r = await Promise.race([Promise.allSettled(envios), new Promise<null>((listo) => setTimeout(() => listo(null), 4000))]);
  for (const x of r ?? []) if (x.status === 'rejected') log('tarjeta_movida_aviso', { mensaje: String(x.reason).slice(0, 160) });
}

/**
 * 30-nov-2026 (sql/0031): la línea de la racha para el aviso del sello o la página del sello NFC.
 * Solo si el negocio prendió la racha y la visita fue en la línea PRINCIPAL. Sin la 0031, nada.
 *   «Semana cumplida ✅ Racha: 4 semanas.» · «Esta semana: 2 de 3 · racha de 4 semanas.»
 */
export interface RachaHoy {
  activa: boolean;
  semana?: number;
  meta?: number;
  racha?: number;
}
interface ConLineas {
  program_id?: string;
  member?: { lines?: { program_id: string; main: boolean }[] };
}
const semanas = (n: number) => `${n} ${n === 1 ? 'semana' : 'semanas'}`;

export async function rachaDe(companyId: string, personId: string, r: ConLineas): Promise<RachaHoy | null> {
  const principal = r.member?.lines?.find((l) => l.main);
  if (principal && r.program_id && principal.program_id !== r.program_id) return null;
  try {
    const d = await rpc<RachaHoy>(servidor(), 'loyalty_srv_racha', { p_company: companyId, p_member: personId });
    return d?.activa ? d : null;
  } catch {
    return null;
  }
}

export function fraseRacha(d: RachaHoy | null): string | null {
  if (!d?.activa || !d.meta || d.semana == null) return null;
  const antes = d.racha ?? 0;
  if (d.semana === d.meta) return `Semana cumplida ✅ Racha: ${semanas(antes + 1)}.`;
  if (d.semana < d.meta) return `Esta semana: ${d.semana} de ${d.meta}${antes > 0 ? ` · racha de ${semanas(antes)}` : ''}.`;
  return null;
}

/**
 * 30-nov-2026 (sql/0031): los avisos de constancia que elige el cron (racha en riesgo, se cortó,
 * comodín, nivel cerca). Solo push y solo a quien aceptó avisos. La base ya los marcó como dados.
 */
export async function avisarConstancia(companyId: string, memberId: string, titulo: string, cuerpo: string) {
  try {
    await Promise.race([
      enviarTexto(companyId, memberId, 'constancia', (negocio) => ({ titulo: `${titulo} · ${negocio}`, cuerpo }), false),
      new Promise((listo) => setTimeout(listo, 5000)),
    ]);
  } catch (e) {
    log('aviso_constancia_omitido', { mensaje: e instanceof Error ? e.message.slice(0, 160) : 'x' });
  }
}

export async function avisarPremio(companyId: string, memberId: string, tipo: TipoAviso, premio: string | null | undefined) {
  try {
    await Promise.race([
      enviar(companyId, memberId, tipo, premio?.trim() || 'Tu premio'),
      new Promise((listo) => setTimeout(listo, 3500)),
    ]);
  } catch (e) {
    log('aviso_premio_omitido', { tipo, mensaje: e instanceof Error ? e.message.slice(0, 160) : 'x' });
  }
}

/**
 * 14-nov-2026 (The 24/7): el saludo de cumpleaños con el regalo del negocio (sql/0019). Lo manda
 * el cron una vez al año por persona: push (si activó los avisos) y mensaje en su pase de Google
 * Wallet (si lo guardó). Es de la tarjeta, no una campaña: no cuenta para el tope de avisos.
 */
export async function avisarCumple(companyId: string, memberId: string, regalo: string) {
  try {
    await Promise.race([
      enviarTexto(companyId, memberId, 'cumple', (negocio) => ({
        titulo: `🎂 ¡Feliz cumpleaños! · ${negocio}`,
        cuerpo: `Hoy te toca: ${regalo.trim().replace(/[.!]+$/, '')}. Enseña tu tarjeta al llegar. ¡Te esperamos!`,
      }), true),
      new Promise((listo) => setTimeout(listo, 5000)),
    ]);
  } catch (e) {
    log('aviso_cumple_omitido', { mensaje: e instanceof Error ? e.message.slice(0, 160) : 'x' });
  }
}

/**
 * 24-nov-2026 (Alvaro): pedir la reseña de Google, una sola vez, al día siguiente de su 1.ª (o
 * 2.ª) visita (sql/0026: el cron elige a quién y lo marca). Por aviso al celular, que al tocarlo
 * abre DIRECTO la ventana de reseña (public/m/sw.js), y por correo si lo dejó. Sin premio por
 * reseñar y a todos por igual, como pide Google. No cuenta para el tope de avisos al mes.
 */
export interface PedidoResena {
  company_id: string;
  member_id: string;
  negocio: string;
  titulo: string;
  texto: string;
  url: string;
  email: string | null;
  push: boolean;
}

const escHtml = (t: string) => t.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export async function pedirResena(p: PedidoResena): Promise<{ push: boolean; correo: boolean }> {
  const hecho = { push: false, correo: false };
  // El enlace ya lo validó la base (solo Google); se vuelve a mirar aquí por si acaso.
  if (!/^https:\/\/([a-z0-9-]+\.)*(google\.(com|[a-z]{2})(\.[a-z]{2})?|g\.page|goo\.gl|g\.co)\//i.test(p.url)) return hecho;
  try {
    if (p.push && pushConfigurado()) {
      const sb = servidor();
      const d = await rpc<DatosAviso>(sb, 'loyalty_srv_aviso_datos', { p_company: p.company_id, p_member: p.member_id });
      if (d.status === 'ok' && d.subscriptions?.length) {
        const r = await enviarPush(d.subscriptions, { title: p.titulo, body: p.texto, icon: d.logo ?? undefined, url: p.url, tipo: 'resena' });
        hecho.push = r.aceptados > 0;
        if (r.caducados.length || r.error) {
          await rpc(sb, 'loyalty_srv_push_result', { p_member: p.member_id, p_campaign: null, p_accepted: 0, p_gone: r.caducados.length ? r.caducados : null, p_error: r.error });
        }
      }
    }
  } catch (e) {
    log('resena_push_fallo', { mensaje: e instanceof Error ? e.message.slice(0, 160) : 'x' });
  }
  if (p.email) {
    const negocio = escHtml(p.negocio || 'tu negocio');
    hecho.correo = await enviarCorreo({
      para: p.email,
      nombre: `${p.negocio || 'Tu negocio'} vía Vendemia`,
      asunto: p.titulo,
      texto: `${p.texto}\n\nDejar mi reseña en Google: ${p.url}\n\nTe escribimos una sola vez porque tienes la tarjeta de ${p.negocio}.`,
      html: `<div style="font-family:system-ui,-apple-system,'Segoe UI',sans-serif;max-width:480px;margin:0 auto;padding:24px 16px;color:#1b1a17">
<p style="font-size:13px;color:#6b6c66;margin:0 0 8px">${negocio}</p>
<h1 style="font-size:22px;line-height:1.25;margin:0 0 10px">${escHtml(p.titulo)}</h1>
<p style="font-size:15px;line-height:1.5;margin:0 0 20px">${escHtml(p.texto)}</p>
<a href="${escHtml(p.url)}" style="display:inline-block;background:#1a73e8;color:#fff;text-decoration:none;font-weight:700;padding:13px 20px;border-radius:12px">Dejar mi reseña en Google</a>
<p style="font-size:12px;color:#8a8983;margin:24px 0 0">Te escribimos una sola vez porque tienes la tarjeta de ${negocio}.</p>
</div>`,
    });
  }
  return hecho;
}

/**
 * 8-dic-2026 (datos 0049): el recordatorio de mantenimiento por la TARJETA. Aviso al celular (si
 * aceptó los avisos) y mensaje en su pase de Google Wallet (si lo guardó). Al tocar el aviso se abre
 * la página de reservas del negocio, si la tiene. Lo encola la base (loyalty_outbox,
 * 'aviso.directo') y lo manda el worker. Devuelve por dónde salió.
 */
export async function avisoDirecto(
  companyId: string,
  memberId: string,
  titulo: string,
  cuerpo: string,
  url?: string | null,
): Promise<{ push: boolean; wallet: boolean; sinDestino: boolean }> {
  const sb = servidor();
  const d = await rpc<DatosAviso>(sb, 'loyalty_srv_aviso_datos', { p_company: companyId, p_member: memberId });
  if (d.status !== 'ok') return { push: false, wallet: false, sinDestino: true };
  const t = titulo.trim() || d.negocio || 'Tu negocio';
  const hecho = { push: false, wallet: false, sinDestino: false };
  if (d.subscriptions?.length && pushConfigurado()) {
    const r = await enviarPush(d.subscriptions, { title: t, body: cuerpo, icon: d.logo ?? undefined, url: url || undefined, tipo: 'recordatorio' });
    hecho.push = r.aceptados > 0;
    if (r.caducados.length || r.error) {
      await rpc(sb, 'loyalty_srv_push_result', { p_member: memberId, p_campaign: null, p_accepted: 0, p_gone: r.caducados.length ? r.caducados : null, p_error: r.error });
    }
  }
  if (d.wallet_object_id) {
    try {
      await mensajeWallet(d.wallet_object_id, t, cuerpo);
      hecho.wallet = true;
    } catch (e) {
      log('recordatorio_wallet_fallo', { mensaje: e instanceof Error ? e.message.slice(0, 160) : 'x' });
    }
  }
  hecho.sinDestino = !d.subscriptions?.length && !d.wallet_object_id;
  return hecho;
}

/**
 * 8-dic-2026 (datos 0049): el recordatorio de mantenimiento por CORREO, con un botón a la página de
 * reservas si el negocio la tiene. Lo encola la base ('correo.directo') y lo manda el worker.
 */
export interface CorreoRecordatorio {
  email: string;
  negocio: string;
  asunto: string;
  texto: string;
  url?: string | null;
}

export async function correoRecordatorio(c: CorreoRecordatorio): Promise<boolean> {
  const negocio = escHtml(c.negocio || 'tu negocio');
  const boton = c.url
    ? `<a href="${escHtml(c.url)}" style="display:inline-block;background:#1b1a17;color:#fff;text-decoration:none;font-weight:700;padding:13px 20px;border-radius:12px">Reservar mi cita</a>`
    : '';
  return enviarCorreo({
    para: c.email,
    nombre: `${c.negocio || 'Tu negocio'} vía Vendemia`,
    asunto: c.asunto,
    texto: `${c.texto}${c.url ? `\n\nReservar mi cita: ${c.url}` : ''}\n\nTe escribimos porque eres cliente de ${c.negocio}.`,
    html: `<div style="font-family:system-ui,-apple-system,'Segoe UI',sans-serif;max-width:480px;margin:0 auto;padding:24px 16px;color:#1b1a17">
<p style="font-size:13px;color:#6b6c66;margin:0 0 8px">${negocio}</p>
<p style="font-size:16px;line-height:1.5;margin:0 0 20px">${escHtml(c.texto)}</p>
${boton}
<p style="font-size:12px;color:#8a8983;margin:24px 0 0">Te escribimos porque eres cliente de ${negocio}.</p>
</div>`,
  });
}
