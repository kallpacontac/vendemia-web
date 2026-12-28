/**
 * Rutas de los canales de Meta (ver meta.ts y sql/0001).
 *
 *   GET  /api/meta/webhook            verificación de Meta (hub.challenge)
 *   POST /api/meta/webhook            mensajes y estados → meta_eventos
 *
 *   POST /api/meta/<accion> + sesión del dueño o admin, { companyId, … }:
 *     whatsapp     { code, wabaId, phoneNumberId?, coexistencia }  tras el Embedded Signup
 *     paginas      { code }  → { sello, paginas: [{ id, nombre, instagram? }] }
 *     elegir       { sello, pageId, messenger, instagram }
 *     plantillas   { pedir? }  → estado de las plantillas; con pedir, manda a revisión las que falten
 *     probar       { para, texto }  un WhatsApp de prueba por la API (lo del día a día lo manda el bot)
 *     mensajes     {}  → { conversaciones }  lo último de Instagram y Messenger (sql/0002)
 *     responder    { canal, para, texto }  contestar por Instagram o Messenger desde el panel
 *     desconectar  { canal }
 *
 * Quién puede: lo decide Postgres (meta_panel → tu_pagina_autorizar) con la
 * sesión de quien llama. Lo que toca las tablas va después por las meta_srv_*.
 */
import 'server-only';
import { randomInt } from 'node:crypto';
import { deUsuario, rpc, servidor } from '@/modules/fideliza/servidor/supabase';
import { jwtDe, limitar, log, subDe } from '@/modules/fideliza/servidor/http';
import { IDIOMA_PLANTILLAS, PLANTILLAS } from '../dominio/plantillas';
import {
  abrirSello, canjearCodigo, cifrar, configMeta, descifrar, ErrorMeta, firmaValida, graph, sellar, tokenLargo, trocear,
} from './meta';

const json = (cuerpo: unknown, status = 200) =>
  new Response(JSON.stringify(cuerpo), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

const esId = (v: unknown) => typeof v === 'string' && /^\d{5,30}$/.test(v);

// ═════════════════════════════════════════════════════════════════════════════
// Webhook
// ═════════════════════════════════════════════════════════════════════════════

export async function webhookVerificar(req: Request) {
  const q = new URL(req.url).searchParams;
  const { verificar } = configMeta();
  if (q.get('hub.mode') === 'subscribe' && verificar && q.get('hub.verify_token') === verificar) {
    return new Response(q.get('hub.challenge') ?? '', { status: 200, headers: { 'content-type': 'text/plain' } });
  }
  return new Response('no', { status: 403 });
}

export async function webhookRecibir(req: Request) {
  const crudo = await req.text();
  if (crudo.length > 8_000_000) return new Response('grande', { status: 413 });
  if (!firmaValida(crudo, req.headers.get('x-hub-signature-256'))) {
    log('meta_webhook_firma', { largo: crudo.length });
    return new Response('firma', { status: 401 });
  }
  let cuerpo: unknown;
  try {
    cuerpo = JSON.parse(crudo);
  } catch {
    return new Response('ok', { status: 200 }); // firmado pero ilegible: reintentar no lo arregla
  }
  const t = trocear(cuerpo);
  if (!t || t.trozos.length === 0) return new Response('ok', { status: 200 });
  try {
    // De 200 en 200: un lote de historial puede traer muchos.
    for (let i = 0; i < t.trozos.length; i += 200) {
      await rpc(servidor(), 'meta_srv_eventos', { p_objeto: t.objeto, p_trozos: t.trozos.slice(i, i + 200) });
    }
    return new Response('ok', { status: 200 });
  } catch (e) {
    // 500 → Meta reintenta; la clave de cada trozo evita duplicados.
    log('meta_webhook_error', { objeto: t.objeto, mensaje: e instanceof Error ? e.message.slice(0, 120) : 'x' });
    return new Response('reintenta', { status: 500 });
  }
}

// ═════════════════════════════════════════════════════════════════════════════
// Conectar y desconectar (panel)
// ═════════════════════════════════════════════════════════════════════════════

async function autorizar(req: Request, accion: string): Promise<{ jwt: string; companyId: string; b: Record<string, unknown> } | Response> {
  const jwt = jwtDe(req);
  if (!jwt) return json({ error: 'Vuelve a entrar al panel.' }, 401);
  let b: Record<string, unknown>;
  try {
    b = (await req.json()) as Record<string, unknown>;
  } catch {
    return json({ error: 'Datos incompletos.' }, 400);
  }
  const companyId = String(b.companyId ?? '').slice(0, 80);
  if (!companyId) return json({ error: 'Datos incompletos.' }, 400);
  if (!(await limitar(`u:${subDe(jwt)}:meta-${accion}`, 30, 600))) return json({ error: 'Demasiados intentos. Espera unos minutos.' }, 429);
  try {
    await rpc(deUsuario(jwt), 'meta_panel', { p_company: companyId });
  } catch (e) {
    const m = e instanceof Error ? e.message : '';
    if (/meta_panel|schema cache|could not find/i.test(m)) return json({ error: 'Falta aplicar modules/canales-meta/sql/0001_canales_meta.sql.' }, 503);
    return json({ error: 'Solo el dueño o el administrador del negocio puede conectar canales.' }, 403);
  }
  return { jwt, companyId, b };
}

const usuarioDe = (jwt: string) => {
  const s = subDe(jwt);
  return /^[0-9a-f-]{36}$/i.test(s) ? s : null;
};

function mensajeMeta(e: unknown): string {
  if (e instanceof ErrorMeta) return `Meta respondió: ${e.message}`;
  return 'No se pudo hablar con Meta. Vuelve a intentarlo.';
}

export async function accion(req: Request, nombre: string) {
  const cfg = configMeta();
  if (!cfg.listo) return json({ error: 'Falta configurar la app de Meta en el servidor (META_APP_ID, META_APP_SECRET, META_CLAVE_TOKENS).' }, 503);
  const a = await autorizar(req, nombre);
  if (a instanceof Response) return a;
  try {
    switch (nombre) {
      case 'whatsapp': return await conectarWhatsapp(a.jwt, a.companyId, a.b);
      case 'paginas': return await listarPaginas(a.b);
      case 'elegir': return await elegirPagina(a.jwt, a.companyId, a.b);
      case 'plantillas': return await plantillas(a.companyId, Boolean(a.b.pedir));
      case 'probar': return await mensajePrueba(a.companyId, a.b);
      case 'mensajes': return await bandejaPaginas(a.companyId);
      case 'responder': return await responderPagina(a.companyId, a.b);
      case 'desconectar': return await desconectar(a.companyId, String(a.b.canal ?? ''));
      default: return json({ error: 'No existe.' }, 404);
    }
  } catch (e) {
    log('meta_accion_error', { accion: nombre, mensaje: e instanceof Error ? e.message.slice(0, 160) : 'x' });
    const m = e instanceof Error ? e.message : '';
    if (/meta_srv_mensajes/i.test(m)) return json({ error: 'Falta aplicar modules/canales-meta/sql/0002_bandeja_paginas.sql.' }, 503);
    if (/meta_srv_|schema cache|could not find/i.test(m)) {
      return json({ error: 'Falta aplicar modules/canales-meta/sql/0001_canales_meta.sql.' }, 503);
    }
    return json({ error: mensajeMeta(e) }, 502);
  }
}

// ── WhatsApp (Embedded Signup) ──────────────────────────────────────────────

interface Numero {
  id: string;
  display_phone_number?: string;
  verified_name?: string;
  quality_rating?: string;
  code_verification_status?: string;
  platform_type?: string;
}

async function conectarWhatsapp(jwt: string, companyId: string, b: Record<string, unknown>) {
  const codigo = String(b.code ?? '');
  const wabaId = b.wabaId;
  const coexistencia = b.coexistencia !== false;
  if (!codigo || !esId(wabaId)) return json({ error: 'Meta no devolvió la cuenta de WhatsApp. Vuelve a intentarlo.' }, 400);

  // 1. El token del negocio (usuario de sistema de integración: no caduca).
  const token = await canjearCodigo(codigo);

  // 2. El número. Si la ventana no lo dio, el único de la cuenta.
  const numeros = await graph<{ data?: Numero[] }>(`${wabaId}/phone_numbers`, {
    token,
    query: { fields: 'id,display_phone_number,verified_name,quality_rating,code_verification_status,platform_type,is_on_biz_app' },
  });
  const lista = numeros.data ?? [];
  const numero = esId(b.phoneNumberId) ? lista.find((n) => n.id === b.phoneNumberId) : lista.length === 1 ? lista[0] : undefined;
  if (!numero) return json({ error: lista.length ? 'Esa cuenta tiene varios números: vuelve a conectar y elige uno.' : 'La cuenta de WhatsApp no tiene número.' }, 409);

  // 3. Que los mensajes de esa cuenta lleguen a nuestro webhook.
  await graph(`${wabaId}/subscribed_apps`, { token, metodo: 'POST' });

  const detalle: Record<string, unknown> = {
    verificado: numero.verified_name ?? null,
    calidad: numero.quality_rating ?? null,
    plataforma: numero.platform_type ?? null,
  };

  // 4a. Número nuevo (sin la app): se registra en la Cloud API con un PIN de dos pasos.
  //     Si ya está en la Cloud API (p. ej. el número de prueba de Meta), no se toca.
  let pin: string | null = null;
  if (!coexistencia && numero.platform_type !== 'CLOUD_API') {
    const p = String(randomInt(0, 1_000_000)).padStart(6, '0');
    await graph(`${numero.id}/register`, { token, metodo: 'POST', cuerpo: { messaging_product: 'whatsapp', pin: p } });
    pin = cifrar(p);
  }

  // 4b. Coexistencia: pedir YA los contactos y el historial de la app (Meta da 24 h).
  //     Llegan por el webhook (campos smb_app_state_sync y history).
  if (coexistencia) {
    for (const tipo of ['smb_app_state_sync', 'history'] as const) {
      try {
        const r = await graph<{ request_id?: string }>(`${numero.id}/smb_app_data`, {
          token, metodo: 'POST', cuerpo: { messaging_product: 'whatsapp', sync_type: tipo },
        });
        detalle[`sync_${tipo}`] = r.request_id ?? 'pedido';
      } catch (e) {
        detalle[`sync_${tipo}`] = `error: ${e instanceof Error ? e.message.slice(0, 120) : 'x'}`;
      }
    }
    detalle.sync_pedido_at = new Date().toISOString();
  }

  const r = await rpc<{ status: string }>(servidor(), 'meta_srv_guardar', {
    p_company: companyId, p_usuario: usuarioDe(jwt), p_canal: 'whatsapp', p_cuenta: numero.id, p_waba: wabaId,
    p_page: null, p_nombre: numero.display_phone_number ?? numero.verified_name ?? null, p_coexistencia: coexistencia,
    p_token: cifrar(token), p_pin: pin, p_detalle: detalle,
  });
  if (r.status === 'de_otro') return json({ error: 'Ese número ya está conectado a otro negocio en Vendemia.' }, 409);
  if (r.status !== 'ok') return json({ error: 'No se pudo guardar la conexión.' }, 503);

  // 5. Las plantillas NO se piden solas: el dueño pulsa «Pedir aprobación» y ve
  //    cómo pasan a «En revisión» (es además lo que Meta quiere ver en el video
  //    de whatsapp_business_management).
  const pl = await plantillas(companyId, false).then((x) => x.json()).catch(() => null);
  return json({ ok: true, numero: numero.display_phone_number ?? null, plantillas: pl?.plantillas ?? null });
}

// ── Instagram y Messenger (Facebook Login for Business) ─────────────────────

interface Pagina {
  id: string;
  name?: string;
  access_token?: string;
  tasks?: string[];
  instagram_business_account?: { id: string; username?: string };
}

async function paginasDe(tokenUsuario: string): Promise<Pagina[]> {
  const r = await graph<{ data?: Pagina[] }>('me/accounts', {
    token: tokenUsuario,
    query: { fields: 'id,name,access_token,tasks,instagram_business_account{id,username}', limit: '100' },
  });
  return r.data ?? [];
}

async function listarPaginas(b: Record<string, unknown>) {
  const codigo = String(b.code ?? '');
  if (!codigo) return json({ error: 'Meta no devolvió el permiso. Vuelve a intentarlo.' }, 400);
  const token = await tokenLargo(await canjearCodigo(codigo));
  const paginas = await paginasDe(token);
  if (!paginas.length) return json({ error: 'No marcaste ninguna página de Facebook. Vuelve a conectar y elige la del negocio.' }, 409);
  return json({
    sello: sellar({ t: token }),
    paginas: paginas.map((p) => ({
      id: p.id,
      nombre: p.name ?? p.id,
      instagram: p.instagram_business_account ? { id: p.instagram_business_account.id, usuario: p.instagram_business_account.username ?? null } : null,
    })),
  });
}

async function elegirPagina(jwt: string, companyId: string, b: Record<string, unknown>) {
  const s = abrirSello<{ t: string }>(String(b.sello ?? ''));
  if (!s) return json({ error: 'Pasó demasiado tiempo. Vuelve a conectar.' }, 410);
  if (!esId(b.pageId)) return json({ error: 'Elige una página.' }, 400);
  const quiereMessenger = b.messenger !== false;
  const quiereInstagram = b.instagram !== false;
  const pagina = (await paginasDe(s.t)).find((p) => p.id === b.pageId);
  if (!pagina?.access_token) return json({ error: 'No tienes permiso para gestionar esa página.' }, 403);

  // Que los mensajes de la página (y de su Instagram) lleguen a nuestro webhook.
  await graph(`${pagina.id}/subscribed_apps`, {
    token: pagina.access_token, metodo: 'POST',
    query: { subscribed_fields: 'messages,messaging_postbacks,message_echoes,messaging_referrals,message_reads' },
  });

  const token = cifrar(pagina.access_token);
  const conectados: string[] = [];
  const guardar = async (canal: 'messenger' | 'instagram', cuenta: string, nombre: string) => {
    const r = await rpc<{ status: string }>(servidor(), 'meta_srv_guardar', {
      p_company: companyId, p_usuario: usuarioDe(jwt), p_canal: canal, p_cuenta: cuenta, p_waba: null,
      p_page: pagina.id, p_nombre: nombre, p_coexistencia: false, p_token: token, p_pin: null, p_detalle: {},
    });
    if (r.status === 'ok') conectados.push(canal);
    return r.status;
  };

  if (quiereMessenger && (await guardar('messenger', pagina.id, pagina.name ?? pagina.id)) === 'de_otro') {
    return json({ error: 'Esa página ya está conectada a otro negocio en Vendemia.' }, 409);
  }
  const ig = pagina.instagram_business_account;
  let sinInstagram = false;
  if (quiereInstagram) {
    if (!ig) sinInstagram = true;
    else if ((await guardar('instagram', ig.id, ig.username ? `@${ig.username}` : ig.id)) === 'de_otro') {
      return json({ error: 'Ese Instagram ya está conectado a otro negocio en Vendemia.' }, 409);
    }
  }
  return json({ ok: true, conectados, sinInstagram });
}

// ── Plantillas de WhatsApp ──────────────────────────────────────────────────

async function plantillas(companyId: string, pedir: boolean) {
  const c = await rpc<{ status: string; waba_id?: string; token?: string }>(servidor(), 'meta_srv_canal', { p_company: companyId, p_canal: 'whatsapp' });
  if (c.status !== 'ok' || !c.waba_id || !c.token) return json({ error: 'Primero conecta el WhatsApp.' }, 409);
  const token = descifrar(c.token);
  const leer = async () =>
    (await graph<{ data?: Array<{ name: string; status: string; category: string; language: string; rejected_reason?: string }> }>(
      `${c.waba_id}/message_templates`, { token, query: { fields: 'name,status,category,language,rejected_reason', limit: '200' } },
    )).data ?? [];

  let hay = await leer();
  const errores: Record<string, string> = {};
  if (pedir) {
    for (const p of PLANTILLAS) {
      if (hay.some((h) => h.name === p.nombre && h.language === IDIOMA_PLANTILLAS)) continue;
      try {
        await graph(`${c.waba_id}/message_templates`, {
          token, metodo: 'POST',
          cuerpo: {
            name: p.nombre, language: IDIOMA_PLANTILLAS, category: p.categoria,
            components: [{ type: 'BODY', text: p.cuerpo, example: { body_text: [p.ejemplo] } }],
          },
        });
      } catch (e) {
        errores[p.nombre] = e instanceof Error ? e.message.slice(0, 160) : 'x';
      }
    }
    hay = await leer();
  }
  const estado = PLANTILLAS.map((p) => {
    const h = hay.find((x) => x.name === p.nombre && x.language === IDIOMA_PLANTILLAS);
    return {
      nombre: p.nombre, para: p.para,
      estado: h?.status ?? (errores[p.nombre] ? 'ERROR' : 'SIN_PEDIR'),
      categoria: h?.category ?? p.categoria,
      motivo: h?.rejected_reason && h.rejected_reason !== 'NONE' ? h.rejected_reason : errores[p.nombre] ?? null,
    };
  });
  await rpc(servidor(), 'meta_srv_detalle', {
    p_company: companyId, p_canal: 'whatsapp',
    p_detalle: { plantillas: Object.fromEntries(estado.map((e) => [e.nombre, e.estado])), plantillas_at: new Date().toISOString() },
    p_error: null,
  }).catch(() => undefined);
  return json({ ok: true, plantillas: estado });
}

// ── Mensaje de prueba ───────────────────────────────────────────────────────
// Para comprobar la conexión (y para el video de la revisión de Meta): el dueño
// manda un WhatsApp a su propio celular desde el panel. El texto libre solo llega
// si ese número escribió en las últimas 24 h, y si no, Meta lo acepta igual y
// avisa del fallo después por el webhook (131047): por eso lo elige el dueño. La
// plantilla «hello_world» la crea Meta en toda cuenta nueva y llega siempre.

async function mensajePrueba(companyId: string, b: Record<string, unknown>) {
  const para = String(b.para ?? '').replace(/\D/g, '');
  const texto = String(b.texto ?? '').trim().slice(0, 1000) || 'Hola, este es un mensaje de prueba de Vendemia.';
  if (!/^\d{8,15}$/.test(para)) return json({ error: 'Escribe el número con código de país, por ejemplo 51987654321.' }, 400);
  const c = await rpc<{ status: string; cuenta_id?: string; token?: string }>(servidor(), 'meta_srv_canal', { p_company: companyId, p_canal: 'whatsapp' });
  if (c.status !== 'ok' || !c.cuenta_id || !c.token) return json({ error: 'Primero conecta el WhatsApp.' }, 409);
  const cuerpo = b.plantilla
    ? { type: 'template', template: { name: 'hello_world', language: { code: 'en_US' } } }
    : { type: 'text', text: { body: texto } };
  const r = await graph<{ messages?: Array<{ id: string }> }>(`${c.cuenta_id}/messages`, {
    token: descifrar(c.token), metodo: 'POST',
    cuerpo: { messaging_product: 'whatsapp', recipient_type: 'individual', to: para, ...cuerpo },
  });
  return json({ ok: true, id: r.messages?.[0]?.id ?? null });
}

// ── Bandeja de Instagram y Messenger ────────────────────────────────────────
// El dueño ve lo que entró por su página y su Instagram y contesta desde el
// panel (también es lo que Meta pide ver en el video de pages_messaging e
// instagram_manage_messages). Sin nombres: leer el perfil en Messenger exige
// otra revisión de Meta (Business Asset User Profile Access).

interface FilaMensaje {
  id: number;
  canal: 'instagram' | 'messenger';
  cuenta_id: string;
  at: string;
  eco: boolean;
  de: string | null;
  para: string | null;
  texto: string | null;
  adjuntos: string[] | null;
}

async function bandejaPaginas(companyId: string) {
  const filas = await rpc<FilaMensaje[]>(servidor(), 'meta_srv_mensajes', { p_company: companyId, p_limite: 120 });
  // Una conversación por cliente y canal: el cliente es quien escribe, o a quien se le contestó.
  const porCliente = new Map<string, { canal: FilaMensaje['canal']; cliente: string; ultimo: string; mensajes: Array<{ id: number; at: string; mio: boolean; texto: string | null; adjuntos: string[] }> }>();
  for (const f of filas ?? []) {
    const cliente = f.eco ? f.para : f.de;
    if (!cliente || cliente === f.cuenta_id) continue;
    const k = `${f.canal}:${cliente}`;
    let c = porCliente.get(k);
    if (!c) porCliente.set(k, (c = { canal: f.canal, cliente, ultimo: f.at, mensajes: [] }));
    if (c.mensajes.length < 12) c.mensajes.push({ id: f.id, at: f.at, mio: f.eco, texto: f.texto, adjuntos: f.adjuntos ?? [] });
  }
  const conversaciones = [...porCliente.values()].slice(0, 15).map((c) => ({ ...c, mensajes: c.mensajes.reverse() }));
  return json({ ok: true, conversaciones });
}

async function responderPagina(companyId: string, b: Record<string, unknown>) {
  const canal = String(b.canal ?? '');
  const para = String(b.para ?? '');
  const texto = String(b.texto ?? '').trim().slice(0, 1000);
  if (canal !== 'instagram' && canal !== 'messenger') return json({ error: 'Canal desconocido.' }, 400);
  if (!esId(para)) return json({ error: 'Falta a quién contestar.' }, 400);
  if (!texto) return json({ error: 'Escribe la respuesta.' }, 400);
  const c = await rpc<{ status: string; page_id?: string; token?: string }>(servidor(), 'meta_srv_canal', { p_company: companyId, p_canal: canal });
  if (c.status !== 'ok' || !c.page_id || !c.token) return json({ error: `Primero conecta ${canal === 'instagram' ? 'Instagram' : 'Messenger'}.` }, 409);
  // El mismo endpoint para los dos: con el id de Instagram (IGSID) va por Instagram.
  // RESPONSE solo vale dentro de las 24 h desde el último mensaje del cliente.
  const r = await graph<{ message_id?: string }>(`${c.page_id}/messages`, {
    token: descifrar(c.token), metodo: 'POST',
    cuerpo: { recipient: { id: para }, messaging_type: 'RESPONSE', message: { text: texto } },
  });
  return json({ ok: true, id: r.message_id ?? null });
}

// ── Desconectar ─────────────────────────────────────────────────────────────

async function desconectar(companyId: string, canal: string) {
  if (!['whatsapp', 'instagram', 'messenger'].includes(canal)) return json({ error: 'Canal desconocido.' }, 400);
  const c = await rpc<{ status: string; waba_id?: string; page_id?: string; token?: string }>(servidor(), 'meta_srv_canal', { p_company: companyId, p_canal: canal });
  if (c.status === 'ok' && c.token) {
    // Que Meta deje de mandarnos sus mensajes. Si falla, se desconecta igual.
    try {
      const token = descifrar(c.token);
      if (canal === 'whatsapp' && c.waba_id) await graph(`${c.waba_id}/subscribed_apps`, { token, metodo: 'DELETE' });
      // La página se des-suscribe solo si ya no queda ni Messenger ni Instagram en ella.
      if (canal !== 'whatsapp' && c.page_id) {
        const otro = await rpc<{ status: string }>(servidor(), 'meta_srv_canal', { p_company: companyId, p_canal: canal === 'messenger' ? 'instagram' : 'messenger' });
        if (otro.status !== 'ok') await graph(`${c.page_id}/subscribed_apps`, { token, metodo: 'DELETE' });
      }
    } catch (e) {
      log('meta_desconectar_aviso', { canal, mensaje: e instanceof Error ? e.message.slice(0, 120) : 'x' });
    }
  }
  await rpc(servidor(), 'meta_srv_desconectar', { p_company: companyId, p_canal: canal });
  return json({ ok: true });
}
