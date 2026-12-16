/**
 * ══════════════════════════════════════════════════════════════════════════
 * EL ALTA · fideliza.vendemias.com/n/<slug>/unirse
 * ══════════════════════════════════════════════════════════════════════════
 *
 * Primero el beneficio, luego un solo botón. Sin contraseña ni casillas.
 * 13-nov-2026 (Alvaro): NOMBRE y CELULAR obligatorios, para que el negocio sepa
 * quién es y pueda encontrarlo por su número en la caja. El celular queda como
 * contacto sin verificar (srv_card_action 'contact').
 * 24-nov-2026 (Alvaro): y un CORREO opcional, para avisarle de sus premios y pedirle su opinión
 * (fideliza 0026). Solo aquí: la Caja no lo pide.
 *
 * Avisos al registrarse: el toque en «Crear mi tarjeta» pide el permiso de
 * notificaciones del navegador (la única forma: exige un toque). La tarjeta, al
 * abrirse con el permiso ya dado, se suscribe sola (Tarjeta.tsx). En iPhone sin
 * instalar no existe: allí se ofrece después, al instalarla.
 *
 * «Ya tienes una tarjeta aquí» sale solo si la que recuerda este teléfono
 * (localStorage `fz:card:<slug>`) SIGUE EXISTIENDO: tras reiniciar el negocio o
 * borrar la tarjeta, el teléfono la olvida y se ve el alta como la primera vez.
 *
 * Es un <form> normal: funciona sin JavaScript. El POST crea la tarjeta y
 * redirige (303) a /m/<token>. El token solo aparece en esa redirección.
 *
 * 30-nov-2026 (sql/0031): ?sello=<codigo> = vino del sello NFC sin tarjeta. Se avisa arriba, el
 * código viaja en el formulario y, al crear la tarjeta, se sella y se vuelve a /s/<codigo>.
 */
import { randomBytes } from 'crypto';
import { fraseRegla } from '@/modules/fideliza/dominio/formato';
import { codigoDe, mensajeDe } from '@/modules/fideliza/dominio/errores';
import { esc, noDisponible, pagina, type Negocio } from '@/modules/fideliza/servidor/html';
import { huellaIp, limitar, log, NO_CACHE } from '@/modules/fideliza/servidor/http';
import { rpc, servidor } from '@/modules/fideliza/servidor/supabase';
import { entorno } from '@/modules/fideliza/servidor/entorno';
import { configGoogleTarjeta } from '@/modules/fideliza/servidor/google';
import { celularRegistroValido, registroDe } from '@/modules/fideliza/dominio/registro';
import { conCookie, tarjetaDeCookie } from '@/modules/fideliza/servidor/cookieTarjeta';
import { datosVale, versionVale, type Invitacion } from '@/modules/fideliza/servidor/rutas/vale';
import { FIDELIZA_URL } from '@/modules/fideliza/dominio/config';


const SLUG = /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/;

/**
 * Celular de Perú (9 dígitos que empiezan por 9) o uno con código de país (10 a 15
 * dígitos). Más estricto que loyalty_norm_phone, que también aceptaría 8: aquí un
 * dígito de menos es un error al escribir, no un número de otro país.
 */
/** Un correo con forma de correo. Vacío vale: es opcional. */
export const correoValido = (v: string) => v === '' || /^[^@\s<>"']{1,64}@[^@\s<>"']+\.[^@\s<>"']{2,}$/.test(v);

export function celularValido(v: string): boolean {
  return celularRegistroValido(v);
}

/*
 * 26-nov-2026 (sql/0028):
 *   · ?de=<código>: «Diego te invitó». Al crear la tarjeta se anota la invitación; cuenta cuando
 *     el amigo recibe su primer sello. Si Diego abre su propia invitación, el script de abajo lo
 *     lleva a SU tarjeta (este teléfono ya la recuerda).
 *   · Si ese celular ya tiene tarjeta aquí, NO se crea otra (3-dic-2026, Alvaro: «eso debería
 *     hacerlo desde caja»). Antes «Es de otra persona» creaba una segunda con el número de otro.
 *     Si es suya, la abre con Google o se la pasan en la Caja a este teléfono; si la sacó otra
 *     persona, en la Caja liberan su número. La mamá que saca la del hijo, también en la Caja.
 *     La base lo exige igual (sql/0033): por aquí nadie pone un celular ajeno.
 *   · El vale (sql/0033): la imagen de rutas/vale.tsx arriba de la página y en la vista previa de
 *     WhatsApp. Un teléfono que ya tiene su tarjeta no gana regalos con otro número.
 *   · «¿Cambiaste de celular? Recupérala con Google», si Google está configurado.
 */
interface Extra {
  /** ?de= válido: quién invita. */
  invita?: (Invitacion & { codigo: string }) | null;
  codigo?: string;
  /** Ese celular ya tiene tarjeta aquí. */
  enUso?: boolean;
  /** Vuelta de «Recuperar con Google». */
  google?: string | null;
  /** 0031: vino de acercar el celular a un sello NFC sin tener tarjeta. Al crearla, se sella. */
  sello?: string | null;
  /** 0031: la clave de la página del sello (el pase del QR que cambia, si vino de ahí). */
  selloClave?: string | null;
  /** 01-dic: la tarjeta que recuerda la cookie del servidor (si el localStorage se borró). */
  recordada?: string | null;
}

/** El código del sello NFC (0031), igual que en rutas/sello.ts. */
const SELLO = /^[A-Za-z0-9_-]{16,40}$/;

const CODIGO = /^[A-HJKMNP-Z2-9]{6}$/;

function formulario(n: Negocio, slug: string, placa: string | null, aviso?: string, nombre = '', telefono = '', correo = '', x: Extra = {}) {
  const conAvisos = Boolean(entorno.vapidPublica());
  const conGoogle = configGoogleTarjeta().listo;
  const registro = registroDe(n.brand.registro);
  const conFormulario = registro.modo === 'nombre-celular';
  const recuperar = `/api/fideliza/publico/google?ir=recuperar&amp;slug=${esc(slug)}`;
  const qGoogle = new URLSearchParams({ ir: 'entrar', slug });
  if (placa) qGoogle.set('d', placa);
  if (x.codigo) qGoogle.set('de', x.codigo);
  const entrar = `/api/fideliza/publico/google?${esc(qGoogle.toString())}`;
  const p = n.program!;
  // sql/0035: el sello de regalo por guardarla se anuncia desde aquí (lo da la base, no esta página).
  const estiloMarca = n.brand.style && typeof n.brand.style === 'object' ? n.brand.style : null;
  const regaloGuardar = estiloMarca?.regalo_guardar === true && (p.rule_type === 'stamps' || p.rule_type === 'visits')
    ? `1 ${p.rule_type === 'visits' ? 'visita' : 'sello'}` : null;
  const vueltaGoogle =
    x.google === 'sin'
      ? 'Esa cuenta de Google no tiene una tarjeta guardada aquí. Si ya tenías una, pídela en el local.'
      : x.google === 'inactiva'
        ? 'Tu tarjeta está suspendida o dada de baja. Pide ayuda en el local.'
      : x.google === 'modo'
        ? 'El negocio cambió su método de registro. Usa la opción que ves ahora.'
      : x.google === 'cancelado' || x.google === 'error'
        ? 'No se pudo con Google. Inténtalo otra vez.'
        : '';
  const vale = x.invita ? datosVale(n, x.invita) : null;
  const imagen = vale && x.invita ? `/n/${slug}/vale?de=${x.invita.codigo}&v=${versionVale(vale)}` : '';
  const tituloVale = vale ? (vale.regalo ? `${vale.quien} te regala ${vale.regalo}` : `${vale.quien} te invita a ${vale.negocio}`) : '';
  return pagina({
    titulo: `${p.name} · ${n.brand.display_name}`,
    marca: n.brand,
    compartir: vale && x.invita ? {
      titulo: tituloVale,
      texto: vale.regalo ? `Saca tu tarjeta de ${vale.negocio} y úsalo en tu primera visita.` : `Saca tu tarjeta de ${vale.negocio} y junta premios.`,
      imagen: `${FIDELIZA_URL}${imagen}`,
      url: `${FIDELIZA_URL}/n/${slug}/unirse?de=${x.invita.codigo}`,
    } : undefined,
    cuerpo: `
${vale ? `<section class="caja" style="padding:0;overflow:hidden"><img src="${esc(imagen)}" alt="${esc(tituloVale)}" width="1200" height="630" style="display:block;width:100%;height:auto"><p class="nota" style="margin:0;padding:14px 18px 16px">${vale.regalo ? 'Crea tu tarjeta y el regalo queda guardado en ella. La enseñas en tu primera visita y listo.' : 'Crea tu tarjeta y junta sellos desde tu primera visita.'}</p></section>` : ''}
${x.sello ? '<section class="caja"><p class="premio">Crea tu tarjeta y queda sellada tu visita de hoy</p><p class="nota">Solo esta vez. Las próximas, acercas el celular y listo.</p></section>' : ''}
${vueltaGoogle ? `<p class="caja nota" role="alert"><b>${esc(vueltaGoogle)}</b></p>` : ''}
${x.enUso ? `<section class="caja" role="alert"><p class="premio">Ese celular ya tiene una tarjeta aquí</p>
  <p class="nota"><b>¿Es tuya?</b> Tus sellos están en esa. Pídela en el local y te la pasan a este teléfono.</p>${
      conGoogle ? `<p class="fz-google"><a class="btn" href="${recuperar}">La guardé con Google: abrirla</a></p>` : ''
    }
  <p class="nota"><b>¿No la sacaste tú?</b> Avisa en el local: liberan tu número y creas la tuya.</p>
  <p class="nota"><b>¿Lo escribiste mal?</b> Corrígelo aquí abajo.</p></section>` : ''}
<section class="caja">
  <p class="nota">${esc(p.name)}</p>
  <p class="premio">${esc(fraseRegla(p))}</p>
  ${p.description ? `<p class="nota">${esc(p.description)}</p>` : ''}
  ${regaloGuardar ? `<p class="nota"><b>🎁 Guárdala en tu teléfono al crearla y llévate ${regaloGuardar} de regalo.</b></p>` : ''}
</section>
<p id="ya" class="caja" hidden><a class="btn" id="ya-a" href="#">Ya tienes una tarjeta aquí: ábrela</a></p>
${conFormulario ? `<form class="caja" method="post" action="/n/${esc(slug)}/unirse" id="f">
  ${aviso ? `<p class="nota" role="alert"><b>${esc(aviso)}</b></p>` : ''}
  <input type="hidden" name="k" value="${randomBytes(16).toString('base64url')}">
  ${placa ? `<input type="hidden" name="d" value="${esc(placa)}">` : ''}
  ${x.invita ? `<input type="hidden" name="de" value="${esc(x.invita.codigo)}">` : ''}
  ${x.sello ? `<input type="hidden" name="s" value="${esc(x.sello)}">` : ''}
  ${x.sello && x.selloClave ? `<input type="hidden" name="sk" value="${esc(x.selloClave)}">` : ''}
  <label for="alias">Tu nombre</label>
  <input type="text" id="alias" name="alias" maxlength="40" minlength="2" required autocomplete="name"${nombre ? ` value="${esc(nombre)}"` : ''}>
  <label for="tel">Tu celular</label>
  <input type="tel" id="tel" name="tel" maxlength="20" required inputmode="tel" autocomplete="tel" placeholder="987 654 321" pattern="[+0-9 ()-]{8,20}"${telefono ? ` value="${esc(telefono)}"` : ''}>
  ${registro.correo ? `<label for="correo">Tu correo <span class="opcional">(opcional)</span></label>
  <input type="email" id="correo" name="correo" maxlength="120" inputmode="email" autocomplete="email" placeholder="para avisarte de tus premios"${correo ? ` value="${esc(correo)}"` : ''}>` : ''}
  <button class="btn prim" type="submit" id="b">Crear mi tarjeta</button>
  <p class="nota">Sin contraseña. Con tu celular te encuentran en caja.${conAvisos ? ' Te pediremos permiso para avisarte cuando ganes un premio.' : ''} Tu tarjeta queda en este teléfono y puedes guardarla en Google Wallet o en tu pantalla de inicio.</p>
</form>` : `<section class="caja">
  ${aviso ? `<p class="nota" role="alert"><b>${esc(aviso)}</b></p>` : ''}
  ${conGoogle ? `<div class="fz-google"><a class="btn prim" href="${entrar}">Continuar con Google</a></div>
  <p class="nota">${registro.modo === 'google-perfil' && (registro.nombre || registro.celular) ? 'Puedes agregar tus datos después desde tu tarjeta.' : 'Abre tu tarjeta y muestra el QR en caja para acumular.'}</p>
  <p class="nota">¿Ya tienes una tarjeta? Usa la cuenta con la que la guardaste o pide ayuda en el local.</p>`
  : '<p class="nota" role="alert">El acceso con Google no está disponible ahora. Pide ayuda en el local.</p>'}
</section>`}
${conFormulario && conGoogle && !x.enUso ? `<p class="caja nota fz-google"><a href="${recuperar}">¿Ya tenías tarjeta y cambiaste de celular? Recupérala con Google</a></p>` : ''}
<script>
/* Google no deja iniciar sesión dentro de Instagram o Facebook: ahí se pide abrir el navegador. */
try{if(/Instagram|FBAN|FBAV|FB_IAB|Line\\//.test(navigator.userAgent)){var gs=document.querySelectorAll('.fz-google');for(var i=0;i<gs.length;i++){gs[i].innerHTML='<span class="nota">Para usar Google, abre esta página en Chrome o Safari (menú ··· › Abrir en el navegador).</span>';}}}catch(e){}
try{var kc='fz:card:${esc(slug)}',t=localStorage.getItem(kc)||${JSON.stringify(x.recordada ?? '')};if(t&&/^[A-Za-z0-9_-]{30,64}$/.test(t)){fetch('/api/fideliza/publico/tarjeta',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({accion:'ver',token:t})}).then(function(r){return r.ok?r.json():null}).then(function(d){if(!d)return;if(d.status==='ok'){if(!/[?&]nueva=1(&|$)/.test(location.search)){location.replace(${x.sello ? `'/s/${esc(x.sello)}'` : "'/m/'+t"});return;}document.getElementById('ya').hidden=false;document.getElementById('ya-a').href='/m/'+t;}else{localStorage.removeItem(kc);}}).catch(function(){});}}catch(e){}
(function(){var f=document.getElementById('f'),b=document.getElementById('b'),pide=${conAvisos ? 'true' : 'false'},ya=false;
if(!f||!b)return;
function enviar(){if(ya)return;ya=true;b.disabled=true;b.textContent='Creando…';f.submit();}
f.addEventListener('submit',function(e){
  /* Avisos: el permiso se pide en ESTE toque (el navegador lo exige). Diga lo que diga, la tarjeta se crea. */
  var puede=pide&&'Notification' in window&&'serviceWorker' in navigator&&'PushManager' in window&&Notification.permission==='default';
  if(!puede){b.disabled=true;b.textContent='Creando…';return;}
  e.preventDefault();b.disabled=true;b.textContent='Creando…';
  try{var p=Notification.requestPermission();if(p&&p.then){p.then(enviar,enviar);setTimeout(enviar,20000);}else enviar();}catch(x){enviar();}
});})();
</script>`,
  });
}

/** «Diego te invitó» (sql/0028). Sin la 0028, con el código inválido o apagado: nada. */
async function invitacion(slug: string, codigo: string): Promise<Extra['invita']> {
  if (!CODIGO.test(codigo)) return null;
  try {
    const r = await rpc<Invitacion>(servidor(), 'loyalty_srv_amigos_invita', { p_slug: slug, p_codigo: codigo });
    return r.status === 'ok' && r.invita ? { ...r, codigo } : null;
  } catch {
    return null;
  }
}

/** ¿Ese celular ya tiene tarjeta aquí? Sin la 0028, se crea como siempre. */
async function celularEnUso(slug: string, tel: string): Promise<boolean> {
  try {
    const r = await rpc<{ existe: boolean }>(servidor(), 'loyalty_srv_celular_en_uso', { p_slug: slug, p_phone: tel });
    return Boolean(r.existe);
  } catch {
    return false;
  }
}

/** ¿Este teléfono ya tiene su tarjeta aquí? Entonces el regalo de «amigo nuevo» no es para él. */
async function yaTieneTarjeta(req: Request, slug: string): Promise<boolean> {
  const suya = tarjetaDeCookie(req, slug);
  if (!suya) return false;
  try {
    const r = await rpc<{ status: string }>(servidor(), 'loyalty_srv_card', { p_card_token: suya, p_log: false });
    return r.status === 'ok';
  } catch {
    return false;
  }
}

async function negocio(slug: string, evento: string | null) {
  return rpc<Negocio>(servidor(), 'loyalty_srv_business', { p_slug: slug, p_event: evento });
}

export async function GET(req: Request, { params }: { params: { slug: string } }) {
  const slug = params.slug.toLowerCase();
  if (!SLUG.test(slug)) return noDisponible(null, 404);
  const consulta = new URL(req.url).searchParams;
  const placa = consulta.get('d');
  const codigo = (consulta.get('de') ?? '').toUpperCase();
  // ?nombre=: viene de «Crear mi tarjeta» al terminar una reserva en Mi página. Solo rellena
  // el campo; la tarjeta no se crea hasta que la clienta pulsa el botón.
  const nombre = (consulta.get('nombre') ?? '').replace(/[\u0000-\u001f\u007f<>]/g, '').trim().slice(0, 40);
  try {
    if (!(await limitar(`ip:${huellaIp(req)}:jv`, 60, 60))) return new Response('Demasiadas peticiones', { status: 429 });
    const n = await negocio(slug, 'join_view');
    if (n.status !== 'ok') return noDisponible(null, 404);
    if (!n.program) return noDisponible(n.brand);
    return formulario(n, slug, placa && /^[A-Za-z0-9_-]{22,64}$/.test(placa) ? placa : null, undefined, nombre, '', '', {
      invita: await invitacion(slug, codigo),
      codigo: CODIGO.test(codigo) ? codigo : undefined,
      google: consulta.get('google'),
      sello: SELLO.test(consulta.get('sello') ?? '') ? consulta.get('sello') : null,
      selloClave: SELLO.test(consulta.get('sk') ?? '') ? consulta.get('sk') : null,
      recordada: tarjetaDeCookie(req, slug),
    });
  } catch (e) {
    log('join_view_error', { mensaje: e instanceof Error ? e.message.slice(0, 120) : 'x' });
    return noDisponible(null, 503);
  }
}

export async function POST(req: Request, { params }: { params: { slug: string } }) {
  const slug = params.slug.toLowerCase();
  if (!SLUG.test(slug)) return noDisponible(null, 404);
  let n: Negocio | null = null;
  try {
    // 10 tarjetas por IP cada 10 minutos: una familia en la misma wifi cabe,
    // un script que llena la base de miembros falsos no.
    if (!(await limitar(`ip:${huellaIp(req)}:join`, 10, 600))) {
      n = await negocio(slug, null);
      return n.status === 'ok' && n.program ? formulario(n, slug, null, mensajeDe('rate_limited')) : noDisponible(null, 429);
    }
    const f = await req.formData();
    const k = String(f.get('k') ?? '');
    const d = String(f.get('d') ?? '');
    const alias = String(f.get('alias') ?? '').replace(/[\u0000-\u001f\u007f<>]/g, '').trim().slice(0, 40);
    const tel = String(f.get('tel') ?? '').trim().slice(0, 20);
    const de = String(f.get('de') ?? '').toUpperCase();
    const sello = SELLO.test(String(f.get('s') ?? '')) ? String(f.get('s')) : null;
    const selloClave = sello && SELLO.test(String(f.get('sk') ?? '')) ? String(f.get('sk')) : null;
    if (!/^[A-Za-z0-9_-]{16,40}$/.test(k)) return noDisponible(null, 400);
    n = await negocio(slug, null);
    if (n.status !== 'ok' || !n.program) return noDisponible(n.status === 'ok' ? n.brand : null, 404);
    const registro = registroDe(n.brand.registro);
    const placa = /^[A-Za-z0-9_-]{22,64}$/.test(d) ? d : null;
    if (registro.modo !== 'nombre-celular') {
      return formulario(n, slug, placa, 'Este negocio usa Google para las altas nuevas.', '', '', '', {
        invita: await invitacion(slug, de), codigo: CODIGO.test(de) ? de : undefined, sello, selloClave,
      });
    }
    const correo = registro.correo ? String(f.get('correo') ?? '').trim().toLowerCase().slice(0, 120) : '';
    // Obligatorios (el navegador ya lo exige; esto cubre al que no lo hace).
    if (alias.length < 2 || !celularValido(tel) || !correoValido(correo)) {
      return formulario(
        n,
        slug,
        placa,
        alias.length < 2 ? 'Escribe tu nombre.' : !celularValido(tel) ? 'Revisa tu celular: 9 dígitos, por ejemplo 987 654 321.' : 'Revisa tu correo, o déjalo vacío: es opcional.',
        alias,
        tel,
        correo,
        { invita: await invitacion(slug, de), sello, selloClave },
      );
    }
    // Ese celular ya tiene tarjeta aquí: no se crea otra. Lo arreglan en la Caja (o con Google).
    if (await celularEnUso(slug, tel)) {
      return formulario(n, slug, placa, undefined, alias, tel, correo, {
        invita: await invitacion(slug, de),
        enUso: true,
        sello,
        selloClave,
      });
    }
    const alta = n.brand.registro === undefined ? 'loyalty_srv_join' : 'loyalty_srv_registro_formulario';
    const r = await rpc<{ card_token: string; public_code: string }>(servidor(), alta, {
      p_slug: slug,
      p_alias: alias,
      p_device_token: placa,
      p_creation_key: k,
    });
    // El celular (y el correo, si lo dio), como contactos sin verificar. Si fallara, la tarjeta ya existe: se sigue.
    await rpc(servidor(), 'loyalty_srv_card_action', {
      p_card_token: r.card_token,
      p_action: 'contact',
      p_args: { phone: tel, ...(correo ? { email: correo } : {}) },
    }).catch((e) => log('join_phone_error', { mensaje: e instanceof Error ? e.message.slice(0, 120) : 'x' }));
    // Quién la invitó (después del celular: la base mira que no sea el mismo número).
    if (CODIGO.test(de) && !(await yaTieneTarjeta(req, slug))) {
      await rpc(servidor(), 'loyalty_srv_amigo_anotar', { p_card_token: r.card_token, p_codigo: de })
        .catch((e) => log('join_amigo_error', { mensaje: e instanceof Error ? e.message.slice(0, 120) : 'x' }));
    }
    // 0031: vino del sello NFC → se sella YA en el servidor (con la misma clave del alta) y se
    // vuelve a la página del sello, que con esa clave enseña «¡Sellado!» sin sumar otra vez.
    if (sello) {
      // Con la clave de la página del sello (el pase del QR, si vino de ahí); si no, la del alta.
      const sk = selloClave ?? k;
      await rpc(servidor(), 'loyalty_srv_nfc_sellar', { p_codigo: sello, p_card_token: r.card_token, p_clave: sk })
        .catch((e) => log('join_sello_error', { mensaje: e instanceof Error ? e.message.slice(0, 120) : 'x' }));
      return conCookie(new Response(null, {
        status: 303,
        headers: { Location: `/s/${sello}?k=${sk}#t=${r.card_token}`, ...NO_CACHE, 'Referrer-Policy': 'no-referrer' },
      }), slug, r.card_token);
    }
    return conCookie(new Response(null, {
      status: 303,
      headers: { Location: `/m/${r.card_token}?nueva=1`, ...NO_CACHE, 'Referrer-Policy': 'no-referrer' },
    }), slug, r.card_token);
  } catch (e) {
    const codigo = codigoDe(e instanceof Error ? e.message : '');
    if (!codigo) log('join_error', { mensaje: e instanceof Error ? e.message.slice(0, 120) : 'x' });
    try {
      n = codigo === 'modo_registro' ? await negocio(slug, null) : n ?? (await negocio(slug, null));
      if (n.status === 'ok' && n.program) {
        return formulario(
          n,
          slug,
          null,
          codigo === 'join_replayed'
            ? 'Tu tarjeta ya se creó. Si no se abrió, pide ayuda en el local para recuperarla.'
            : mensajeDe(codigo),
        );
      }
    } catch {
      /* cae al genérico */
    }
    return noDisponible(null, 503);
  }
}
