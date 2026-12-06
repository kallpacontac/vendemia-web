/**
 * /api/correo/<accion> · el correo del negocio en la bandeja (datos 0041, lib/bandeja-correo).
 *
 *   conectar     { company_id, proveedor, email, clave, imap_host?, imap_port?, smtp_host?, smtp_port? }
 *                Prueba IMAP y SMTP; solo si entran los dos, guarda (contraseña cifrada).
 *   desconectar  { company_id }  Borra la cuenta. Los correos ya guardados se quedan.
 *   revisar      { company_id }  «Revisar ahora» desde el panel. Sin sesión y con el secreto del
 *                cron (pg_cron cada 2 min, correo_disparar), revisa todas las cuentas.
 *   enviar       { company_id, contacto, texto }  Responde en el hilo, desde el correo del negocio.
 *
 * Quién: el dueño o el administrador. Se comprueba con correo_estado y el token de quien llama
 * (la base dice que no a los demás); lo que toca la tabla va después con la clave de servidor.
 */
import { timingSafeEqual } from 'crypto';
import { deUsuario, servidor } from '@/modules/fideliza/servidor/supabase';
import { jwtDe, limitar, log, subDe } from '@/modules/fideliza/servidor/http';
import { entorno } from '@/modules/fideliza/servidor/entorno';
import { cifrar } from '@/lib/bandeja-correo/cifrado';
import { enviar, probar, revisar, type Cuenta } from '@/lib/bandeja-correo/servidor';
import { esCorreo, proveedor } from '@/lib/bandeja-correo/proveedores';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const responder = (cuerpo: unknown, status = 200) =>
  new Response(JSON.stringify(cuerpo), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

function esCron(req: Request): boolean {
  const secreto = entorno.cronSecret();
  const dado = req.headers.get('authorization')?.replace(/^Bearer\s+/i, '') ?? '';
  if (secreto.length < 16 || dado.length !== secreto.length) return false;
  return timingSafeEqual(Buffer.from(dado), Buffer.from(secreto));
}

/** ¿Es dueño o administrador de ese negocio? Lo decide la base con su token. */
async function autorizar(jwt: string, company: string): Promise<'ok' | 'no' | 'falta_sql'> {
  const { error } = await deUsuario(jwt).rpc('correo_estado', { p_company: company });
  if (!error) return 'ok';
  if (error.code === 'PGRST202' || /correo_estado/.test(error.message ?? '')) return 'falta_sql';
  return 'no';
}

async function cuentaDe(company: string): Promise<Cuenta | null> {
  const { data } = await servidor().from('correo_cuentas').select('*').eq('company_id', company).maybeSingle();
  return (data as Cuenta | null) ?? null;
}

export async function POST(req: Request, { params }: { params: { accion: string } }) {
  const accion = params.accion;
  let b: Record<string, unknown> = {};
  try {
    b = (await req.json()) as Record<string, unknown>;
  } catch {
    /* revisar del cron llega con {} */
  }

  // El cron: todas las cuentas, una tras otra, con tope de tiempo.
  if (accion === 'revisar' && esCron(req)) {
    const sb = servidor();
    const { data } = await sb.from('correo_cuentas').select('*').order('revisado_at', { ascending: true, nullsFirst: true });
    const fin = Date.now() + 45_000;
    let nuevos = 0;
    for (const c of (data ?? []) as Cuenta[]) {
      if (Date.now() > fin) break;
      nuevos += await revisar(sb, c);
    }
    return responder({ status: 'ok', nuevos });
  }

  const jwt = jwtDe(req);
  if (!jwt) return responder({ status: 'sin_sesion' }, 401);
  const company = String(b.company_id ?? '').slice(0, 80);
  if (!company) return responder({ status: 'datos_invalidos' }, 400);

  try {
    if (!(await limitar(`u:${subDe(jwt)}:correo-${accion}`, accion === 'enviar' ? 120 : 30, 3600))) {
      return responder({ status: 'demasiados' }, 429);
    }
    const permiso = await autorizar(jwt, company);
    if (permiso === 'falta_sql') return responder({ status: 'falta_sql' }, 503);
    if (permiso === 'no') return responder({ status: 'sin_permiso' }, 403);
    const sb = servidor();

    if (accion === 'conectar') {
      const prov = proveedor(String(b.proveedor ?? 'otro'));
      const email = String(b.email ?? '').trim().toLowerCase().slice(0, 200);
      const clave = String(b.clave ?? '').replace(/\s+/g, prov.id === 'gmail' ? '' : ' ').trim().slice(0, 300);
      const s = prov.servidores ?? {
        imap_host: String(b.imap_host ?? '').trim().slice(0, 200),
        imap_port: Number(b.imap_port) || 993,
        smtp_host: String(b.smtp_host ?? '').trim().slice(0, 200),
        smtp_port: Number(b.smtp_port) || 465,
      };
      if (!esCorreo(email) || !clave || !s.imap_host || !s.smtp_host) return responder({ status: 'datos_invalidos' }, 400);
      const error = await probar({ ...s, email, usuario: email, clave });
      if (error) return responder({ status: 'no_entra', error }, 422);
      const { error: e } = await sb.from('correo_cuentas').upsert({
        company_id: company, email, proveedor: prov.id, ...s, usuario: email, clave_cifrada: cifrar(clave),
        uidvalidity: null, ultimo_uid: 0, estado: 'ok', error: '', revisado_at: null, creado_por: subDe(jwt),
      });
      if (e) throw Object.assign(new Error('guardar'), { code: e.code });
      // Lo primero, ya: así el dueño ve sus correos sin esperar al cron.
      const cuenta = await cuentaDe(company);
      const nuevos = cuenta ? await revisar(sb, cuenta) : 0;
      return responder({ status: 'ok', nuevos });
    }

    if (accion === 'desconectar') {
      await sb.from('correo_cuentas').delete().eq('company_id', company);
      return responder({ status: 'ok' });
    }

    const cuenta = await cuentaDe(company);
    if (!cuenta) return responder({ status: 'sin_cuenta' }, 409);

    if (accion === 'revisar') {
      const nuevos = await revisar(sb, cuenta);
      return responder({ status: 'ok', nuevos });
    }

    if (accion === 'enviar') {
      const contacto = String(b.contacto ?? '').trim().toLowerCase().slice(0, 200);
      const texto = String(b.texto ?? '').trim().slice(0, 20_000);
      if (!esCorreo(contacto) || !texto) return responder({ status: 'datos_invalidos' }, 400);
      const { data: neg } = await sb.from('companies').select('name').eq('id', company).maybeSingle();
      const error = await enviar(sb, cuenta, String(neg?.name ?? '').trim() || cuenta.email, contacto, texto, subDe(jwt));
      return error ? responder({ status: 'no_salio', error }, 502) : responder({ status: 'ok' });
    }

    return responder({ status: 'no_existe' }, 404);
  } catch (e) {
    log('correo_ruta_error', { accion, codigo: String((e as { code?: string })?.code ?? (e instanceof Error ? e.name : 'x')) });
    return responder({ status: 'error' }, 503);
  }
}
