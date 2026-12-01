/**
 * ══════════════════════════════════════════════════════════════════════════
 * EL SELLO NFC · fideliza.vendemias.com/s/<codigo>     (sql/0031, 30-nov-2026)
 * ══════════════════════════════════════════════════════════════════════════
 *
 * Es lo que va grabado en el fotocheck del profe (o en un QR, para quien no tiene NFC). El
 * cliente acerca SU celular y:
 *
 *   · con su tarjeta en este teléfono (localStorage `fz:card:<slug>`) → se suma la visita y sale
 *     «¡Sellado!» con lo que lleva, lo que le falta y su racha. Sin cámara ni buscar nombres.
 *   · sin tarjeta → el alta del negocio con ?sello=<codigo>. Al crearla, el alta suma el sello
 *     en el servidor y vuelve aquí (?k=<clave>#t=<token>): la misma clave da «replayed», así que se
 *     ve la celebración sin sumar dos veces, y luego abre su tarjeta nueva.
 *
 * EL QR QUE CAMBIA (sql/0031): la Caja enseña /s/<codigo>?q=<q> y q cambia cada 30 s. Si q es
 * vigente, el servidor da un PASE (una clave que vale 20 min) y la página la usa para sellar; con
 * ella se va también al alta (&sk=), así quien saca la tarjeta en ese momento queda sellado. Un q
 * viejo (una foto, un reenvío) dice «Este QR ya cambió».
 *
 * La página no sabe nada del cliente hasta que el script lee el teléfono: el token viaja en el
 * CUERPO del POST, nunca en la URL de una petición (el #t= del alta no llega al servidor).
 * La clave se guarda 2 minutos en sessionStorage: recargar no cuenta como otro toque.
 */
import { z } from 'zod';
import { noDisponible, pagina } from '@/modules/fideliza/servidor/html';
import { cuerpo, desdeError, fallo, huellaIp, limitar, log, NO_CACHE, ok } from '@/modules/fideliza/servidor/http';
import { rpc, servidor } from '@/modules/fideliza/servidor/supabase';
import { avisarOperacion, premioGanado, textoSello, type ResultadoOperacion } from '@/modules/fideliza/servidor/acciones';
import { avisarAmigos, fraseRacha, rachaDe } from '@/modules/fideliza/servidor/avisos';
import { conCookie, tarjetaDeCookie } from '@/modules/fideliza/servidor/cookieTarjeta';

export const CODIGO_SELLO = /^[A-Za-z0-9_-]{16,40}$/;
const CLAVE = /^[A-Za-z0-9_-]{16,40}$/;

interface Info {
  status: 'ok' | 'inactivo' | 'not_found';
  slug?: string;
  negocio?: string;
  logo?: string | null;
  color?: string;
  sello?: string;
}

const DIAS = ['', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado', 'domingo'];

/** «de lunes a sábado» / «lunes, miércoles y viernes» / «todos los días». */
export function frasDias(d: number[]): string {
  const x = [...new Set(d)].filter((n) => n >= 1 && n <= 7).sort();
  if (x.length === 7) return 'todos los días';
  const seguidos = x.length >= 3 && x.every((n, i) => i === 0 || n === x[i - 1] + 1);
  if (seguidos) return `de ${DIAS[x[0]]} a ${DIAS[x[x.length - 1]]}`;
  if (x.length === 1) return `los ${DIAS[x[0]]}${x[0] === 6 || x[0] === 7 ? 's' : ''}`;
  return `${x.slice(0, -1).map((n) => DIAS[n]).join(', ')} y ${DIAS[x[x.length - 1]]}`;
}

export async function GET(req: Request, { params }: { params: { codigo: string } }) {
  const codigo = params.codigo;
  if (!CODIGO_SELLO.test(codigo)) return noDisponible(null, 404);
  try {
    if (!(await limitar(`ip:${huellaIp(req)}:s`, 60, 60))) return new Response('Demasiadas peticiones', { status: 429, headers: NO_CACHE });
    const i = await rpc<Info>(servidor(), 'loyalty_srv_nfc_info', { p_codigo: codigo });
    if (i.status === 'not_found' || !i.slug) return noDisponible(null, 404);
    const marca = { display_name: i.negocio ?? '', logo_url: i.logo ?? null, bg_color: i.color ?? '#FF4900' };
    if (i.status !== 'ok') {
      return pagina({
        titulo: i.negocio ?? 'Sello',
        marca,
        cuerpo: `<section class="caja sello-msg"><p class="premio">Este sello está apagado</p><p class="nota">Pide en el local que te sumen la visita.</p></section>`,
      });
    }
    const consulta = new URL(req.url).searchParams;
    const k = consulta.get('k');
    const qv = consulta.get('q');
    if (qv) {
      const pase = await rpc<{ status: string; clave?: string }>(servidor(), 'loyalty_srv_nfc_pase', { p_codigo: codigo, p_q: qv });
      if (pase.status !== 'ok' || !pase.clave) {
        return pagina({
          titulo: i.negocio ?? 'Sello',
          marca,
          cuerpo: `<section class="caja"><p class="premio">Este QR ya cambió</p><p class="nota">Cambia cada 30 segundos. Escanea el que está ahora en la pantalla del profe.</p></section>`,
        });
      }
      return pagina({ titulo: `${i.sello} · ${i.negocio}`, marca, cuerpo: cuerpoSello(codigo, i.slug, pase.clave, tarjetaDeCookie(req, i.slug)) });
    }
    return pagina({ titulo: `${i.sello} · ${i.negocio}`, marca, cuerpo: cuerpoSello(codigo, i.slug, k && CLAVE.test(k) ? k : null, tarjetaDeCookie(req, i.slug)) });
  } catch (e) {
    log('sello_view_error', { mensaje: e instanceof Error ? e.message.slice(0, 120) : 'x' });
    return noDisponible(null, 503);
  }
}

/** `recordada`: la tarjeta de la cookie del servidor, por si el teléfono borró su localStorage. */
function cuerpoSello(codigo: string, slug: string, k: string | null, recordada: string | null) {
  return `
<style>
.sello{position:relative;text-align:center;padding:28px 20px 22px;overflow:hidden}
.sello__marca{width:132px;height:132px;margin:4px auto 14px;border-radius:50%;display:grid;place-items:center;border:5px dashed var(--marca);color:var(--marca);font:800 15px/1.1 system-ui,sans-serif;letter-spacing:.06em;text-transform:uppercase;opacity:.18;transform:rotate(-14deg)}
.sello--ok .sello__marca{opacity:1;animation:sellar .55s cubic-bezier(.2,1.6,.4,1) both}
.sello__marca svg{width:58px;height:58px}
@keyframes sellar{0%{transform:scale(2.4) rotate(-30deg);opacity:0}60%{transform:scale(.92) rotate(-12deg);opacity:1}100%{transform:scale(1) rotate(-14deg)}}
.sello__titulo{font-size:26px;font-weight:800;letter-spacing:-.02em;margin:0}
.sello__linea{font-weight:700;color:var(--marca);margin-top:4px}
.sello__cuerpo{margin-top:10px;font-size:16px}
.sello__racha{display:inline-block;margin-top:12px;padding:7px 12px;border-radius:999px;background:#FFF4E5;color:#8A4B00;font-weight:700;font-size:14px}
.sello__premio{margin-top:12px;padding:12px;border-radius:14px;background:#EAF7EF;color:#14532D;font-weight:700}
.sello__barra{height:10px;border-radius:99px;background:#EEEEE9;margin:14px 0 4px;overflow:hidden}
.sello__barra i{display:block;height:100%;background:var(--marca);border-radius:99px;transition:width .8s ease .3s}
.sello-cargando .sello__marca{animation:latir 1.1s ease-in-out infinite}
@keyframes latir{50%{opacity:.35}}
@media (prefers-reduced-motion:reduce){.sello--ok .sello__marca,.sello-cargando .sello__marca{animation:none}}
</style>
<section class="caja sello sello-cargando" id="s" aria-live="polite">
  <div class="sello__marca" id="s-marca">Sello</div>
  <p class="sello__titulo" id="s-titulo">Sellando…</p>
  <p class="sello__linea" id="s-linea"></p>
  <p class="sello__cuerpo" id="s-cuerpo"></p>
  <div class="sello__barra" id="s-barra" hidden><i style="width:0"></i></div>
  <p class="sello__racha" id="s-racha" hidden></p>
  <p class="sello__premio" id="s-premio" hidden></p>
  <a class="btn prim" id="s-ver" hidden href="#">Ver mi tarjeta</a>
  <p class="nota" id="s-nota"></p>
</section>
<noscript><p class="caja nota">Activa JavaScript para sellar.</p></noscript>
<script>
(function(){
var COD=${JSON.stringify(codigo)},SLUG=${JSON.stringify(slug)},KQ=${JSON.stringify(k)},TC=${JSON.stringify(recordada)};
var $=function(i){return document.getElementById(i)};
var kc='fz:card:'+SLUG,nuevo=false,t=null;
function txt(i,v){var e=$(i);e.textContent=v||'';e.hidden=!v;}
function clave(){
  if(KQ){try{sessionStorage.setItem('fz:sello:'+COD,JSON.stringify({k:KQ,t:Date.now()}))}catch(e){};return KQ;}
  try{var g=JSON.parse(sessionStorage.getItem('fz:sello:'+COD)||'null');if(g&&g.k&&Date.now()-g.t<120000)return g.k;}catch(e){}
  var a=new Uint8Array(16);crypto.getRandomValues(a);var k=btoa(String.fromCharCode.apply(null,a)).replace(/\\+/g,'-').replace(/\\//g,'_').replace(/=+$/,'');
  try{sessionStorage.setItem('fz:sello:'+COD,JSON.stringify({k:k,t:Date.now()}))}catch(e){}
  return k;
}
function alAlta(){location.replace('/n/'+encodeURIComponent(SLUG)+'/unirse?sello='+encodeURIComponent(COD)+'&sk='+encodeURIComponent(clave()));}
try{
  var h=new URLSearchParams(location.hash.slice(1)).get('t');
  if(h&&/^[A-Za-z0-9_-]{30,64}$/.test(h)){localStorage.setItem(kc,h);nuevo=true;}
  if(location.hash||KQ)history.replaceState(null,'',location.pathname);
  t=localStorage.getItem(kc);
}catch(e){}
/* Si el teléfono la olvidó (Safari borra a los 7 días), la cookie del servidor la recuerda. */
if((!t||!/^[A-Za-z0-9_-]{30,64}$/.test(t))&&TC){t=TC;try{localStorage.setItem(kc,TC)}catch(e){}}
if(!t||!/^[A-Za-z0-9_-]{30,64}$/.test(t)){alAlta();return;}
var ver=$('s-ver');ver.href='/m/'+t+(nuevo?'?nueva=1':'');
fetch('/api/fideliza/publico/sello',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({codigo:COD,token:t,clave:clave(),slug:SLUG})})
.then(function(r){return r.json().catch(function(){return {status:'error'}})})
.then(function(d){
  var s=$('s');s.classList.remove('sello-cargando');
  if(d.status==='sin_tarjeta'){try{localStorage.removeItem(kc)}catch(e){};alAlta();return;}
  if(d.status==='created'||d.status==='replayed'){
    s.classList.add('sello--ok');
    $('s-marca').innerHTML='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
    txt('s-titulo',d.premio?'¡Ganaste!':'¡Sellado!');
    txt('s-linea',d.titulo);txt('s-cuerpo',d.cuerpo);txt('s-racha',d.racha);
    txt('s-premio',d.premio?'🎉 '+d.premio+'. Enséñalo en el local para canjearlo.':'');
    if(d.avance!=null){var b=$('s-barra');b.hidden=false;setTimeout(function(){b.firstChild.style.width=Math.round(d.avance*100)+'%'},30);}
    try{navigator.vibrate&&navigator.vibrate([40,60,90])}catch(e){}
    ver.hidden=false;
    if(nuevo){txt('s-nota','Abriendo tu tarjeta…');setTimeout(function(){location.href=ver.href},4200);}
    try{sessionStorage.removeItem('fz:sello:'+COD)}catch(e){}
    return;
  }
  ver.hidden=false;
  if(d.status==='cooldown'){
    txt('s-titulo','Ya quedó registrado ✅');txt('s-linea','');
    txt('s-cuerpo',d.cuerpo?d.cuerpo:'');txt('s-nota',d.hasta?'Tu próxima visita cuenta desde el '+d.hasta.replace(' ',' a las ')+'.':'');
    if(d.racha)txt('s-racha',d.racha);
    return;
  }
  if(d.status==='fuera_de_horario'){txt('s-titulo','Fuera de horario');txt('s-cuerpo','El sello funciona '+d.horario+'. Pide en el local que te sumen la visita.');return;}
  if(d.status==='pide_qr'){txt('s-titulo','Escanea el QR del profe');txt('s-cuerpo','Este sello suma con el QR que el profe muestra en su celular: ábrelo con la cámara.');return;}
  if(d.status==='inactivo'){txt('s-titulo','Este sello está apagado');txt('s-cuerpo','Pide en el local que te sumen la visita.');return;}
  txt('s-titulo','No se pudo sellar');txt('s-cuerpo',d.status==='rate_limited'?'Demasiados intentos. Espera un minuto.':'Revisa tu conexión y vuelve a acercar el celular.');
})
.catch(function(){var s=$('s');s.classList.remove('sello-cargando');txt('s-titulo','Sin conexión');txt('s-cuerpo','Revisa tus datos o el wifi y vuelve a acercar el celular.');});
})();
</script>`;
}

// ── POST /api/fideliza/publico/sello ───────────────────────────────────────────
const esquema = z.object({
  codigo: z.string().regex(CODIGO_SELLO),
  token: z.string().regex(/^[A-Za-z0-9_-]{30,64}$/),
  clave: z.string().regex(CLAVE),
  /** Solo para nombrar la cookie de respaldo (cookieTarjeta.ts). */
  slug: z.string().regex(/^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/).optional(),
});

interface Sellado extends ResultadoOperacion {
  person_id?: string;
  company_id?: string;
  hasta?: string;
  desde?: string;
  dias?: number[];
}

export async function POST(req: Request) {
  try {
    const e = esquema.safeParse(await cuerpo(req, 2000));
    if (!e.success) return fallo('invalid_input');
    const ip = huellaIp(req);
    if (!(await limitar(`ip:${ip}:sello`, 20, 60))) return fallo('rate_limited', 429);
    const d = e.data;
    const r = await rpc<Sellado>(servidor(), 'loyalty_srv_nfc_sellar', { p_codigo: d.codigo, p_card_token: d.token, p_clave: d.clave });
    if (r.status === 'fuera_de_horario') {
      return ok({ status: r.status, horario: `${frasDias(r.dias ?? [])}, de ${r.desde} a ${r.hasta}` });
    }
    if (r.status !== 'created' && r.status !== 'replayed' && r.status !== 'cooldown') return ok({ status: r.status });
    // La base reconoció la tarjeta: se recuerda también en la cookie del servidor.
    return conCookie(ok(await respuesta(r)), d.slug, d.token);
  } catch (e) {
    return desdeError(e, 'publico/sello');
  }
}

/** Lo que enseña la página: los mismos textos que el aviso del sello, el avance y la racha. */
async function respuesta(r: Sellado) {
  const racha = r.company_id && r.person_id ? fraseRacha(await rachaDe(r.company_id, r.person_id, r)) : null;
  const m = r.member;
  const l = m?.lines?.find((x) => x.program_id === r.program_id) ?? m?.lines?.find((x) => x.main);
  const saldo = l?.balance ?? m?.balance ?? 0;
  const meta = l ? l.threshold : (m?.threshold ?? null);
  const avance = meta ? Math.min(1, saldo / meta) : null;
  if (r.status === 'cooldown') {
    return { status: 'cooldown', hasta: r.hasta ?? null, cuerpo: meta ? `Llevas ${saldo} de ${meta}.` : `Llevas ${saldo}.`, racha, avance };
  }
  // El push del amigo que lo invitó (0028). También con «replayed»: tras el alta, el sello lo dio
  // el servidor y aquí llega repetido; la base marca cada aviso como dado y no lo manda dos veces.
  // Y el aviso del propio cliente, igual que desde la Caja (con su racha), solo la primera vez:
  // así la racha le queda en las notificaciones aunque cierre esta página.
  if (r.company_id && r.person_id) {
    await Promise.all([
      avisarAmigos(r.company_id, r.person_id),
      r.status === 'created' ? avisarOperacion(r.company_id, r.person_id, r) : null,
    ]);
  }
  const premio = r.rewards_issued ? (premioGanado(r) ?? 'Tu premio') : null;
  const t = textoSello({ ...r, status: 'created' }, false);
  return {
    status: r.status,
    titulo: t?.titulo ?? null,
    cuerpo: t?.cuerpo ?? (premio ? null : `Llevas ${saldo}.`),
    racha,
    premio,
    avance: premio ? 1 : avance,
  };
}
