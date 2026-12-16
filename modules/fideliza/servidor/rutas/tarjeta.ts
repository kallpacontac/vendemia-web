/**
 * Lo que el titular hace con SU tarjeta: ver el saldo actualizado, completar su
 * perfil, consentimiento, avisos push y pedir el enlace de Google Wallet. Nada
 * cambia saldos, salvo el sello de regalo por guardarla (sql/0035): uno por tarjeta y por
 * celular, lo decide la base, y en Wallet solo después de que Google confirme el pase.
 *
 * 3-dic-2026: sin `contacto`, `alias` ni `borrar`. Ninguna pantalla los usaba desde el 25-nov, y
 * por aquí se podía poner el celular de otra persona, o borrarse y volver por otro regalo de
 * bienvenida. Se hace en el local, desde la ficha.
 *
 * El token va en el CUERPO, no en la URL de esta llamada: así no acaba en los
 * logs de acceso de cada petición.
 */
import { z } from 'zod';
import { cuerpo, desdeError, fallo, huellaIp, limitar, log, ok } from '@/modules/fideliza/servidor/http';
import { rpc, servidor } from '@/modules/fideliza/servidor/supabase';
import { enlaceParaTarjeta, tarjetaGuardadaEnWallet } from '@/modules/fideliza/servidor/wallet/sincronizar';
import { FIDELIZA_URL } from '@/modules/fideliza/dominio/config';
import { configGoogleTarjeta } from '@/modules/fideliza/servidor/google';
import { celularRegistroValido } from '@/modules/fideliza/dominio/registro';
import { conCookie } from '@/modules/fideliza/servidor/cookieTarjeta';


const token = z.string().regex(/^[A-Za-z0-9_-]{30,64}$/);
const esquema = z.discriminatedUnion('accion', [
  z.object({ accion: z.literal('ver'), token }),
  z.object({ accion: z.literal('wallet'), token }),
  z.object({ accion: z.literal('wallet_estado'), token }),
  // sql/0035: el paso «Guarda tu tarjeta» (¿hay sello de regalo?) y «se abrió desde el icono».
  z.object({ accion: z.literal('guardar_estado'), token }),
  z.object({ accion: z.literal('guardada_app'), token }),
  // 0028: «Trae a un amigo» y si está guardada con Google.
  z.object({ accion: z.literal('extras'), token }),
  z.object({
    accion: z.literal('registro_perfil'),
    token,
    nombre: z.string().trim().min(2).max(40).regex(/^[^<>\u0000-\u001f\u007f]+$/).optional(),
    celular: z.string().trim().max(20).refine(celularRegistroValido).optional(),
  }),
  z.object({ accion: z.literal('consentimiento'), token, granted: z.boolean(), textVersion: z.string().max(20) }),
  z.object({
    accion: z.literal('push'),
    token,
    endpoint: z.string().url().max(800).regex(/^https:\/\//),
    p256dh: z.string().min(20).max(200),
    auth: z.string().min(8).max(100),
    installationId: z.string().max(64).optional(),
  }),
  z.object({ accion: z.literal('push_baja'), token, endpoint: z.string().max(800) }),
  z.object({ accion: z.literal('clic'), token, campaignId: z.string().uuid() }),
]);

export async function POST(req: Request) {
  try {
    const e = esquema.safeParse(await cuerpo(req, 4000));
    if (!e.success) return fallo('invalid_input');
    const d = e.data;
    const ip = huellaIp(req);
    const [cubo, max] = d.accion === 'wallet' ? ['w', 10] : d.accion === 'wallet_estado' ? ['we', 20] : d.accion === 'ver' ? ['v', 60] : ['a', 30];
    if (!(await limitar(`ip:${ip}:card:${cubo}`, max, 60))) return fallo('rate_limited', 429);

    const sb = servidor();
    if (d.accion === 'ver') {
      const r = await rpc<{ status?: string; brand?: { slug?: string } }>(sb, 'loyalty_srv_card', { p_card_token: d.token, p_log: false });
      // 01-dic-2026: respaldo del localStorage (Safari lo borra a los 7 días sin entrar). cookieTarjeta.ts
      return r?.status === 'ok' ? conCookie(ok(r), r.brand?.slug, d.token) : ok(r);
    }
    if (d.accion === 'wallet') {
      const url = await enlaceParaTarjeta(d.token, new URL(FIDELIZA_URL).origin);
      return ok({ url });
    }
    if (d.accion === 'wallet_estado') {
      const guardada = await tarjetaGuardadaEnWallet(d.token);
      // Google lo confirmó: queda anotada (Números) y, si el negocio lo regala, su sello.
      const r = guardada ? await anotarGuardada(d.token, 'wallet') : null;
      return ok({ guardada, regalo: r?.regalo === true });
    }
    if (d.accion === 'guardada_app') {
      const r = await anotarGuardada(d.token, 'app');
      return ok({ regalo: r?.regalo === true });
    }
    if (d.accion === 'guardar_estado') {
      try {
        return ok(await rpc(sb, 'loyalty_srv_guardar_estado', { p_card_token: d.token }));
      } catch {
        // Sin sql/0035: el paso sale igual, sin regalo.
        return ok({ status: 'ok', regalo: false, regalo_dado: false, guardada: [] });
      }
    }
    if (d.accion === 'extras') {
      const google = configGoogleTarjeta().listo;
      try {
        return ok({ ...(await rpc<Record<string, unknown>>(sb, 'loyalty_srv_tarjeta_extras', { p_card_token: d.token })), google_disponible: google });
      } catch {
        // Sin sql/0028 la tarjeta sigue igual: sin amigos ni Google.
        return ok({ status: 'ok', google: false, amigos: null, google_disponible: false });
      }
    }
    if (d.accion === 'registro_perfil') {
      if (!d.nombre && !d.celular) return fallo('invalid_input');
      return ok(await rpc(sb, 'loyalty_srv_registro_completar', {
        p_card_token: d.token, p_nombre: d.nombre ?? null, p_celular: d.celular ?? null,
      }));
    }
    const [accion, args] = (() => {
      switch (d.accion) {
        case 'consentimiento':
          return ['consent', { channel: 'push', granted: d.granted, text_version: d.textVersion }];
        case 'push':
          return ['push_subscribe', { endpoint: d.endpoint, p256dh: d.p256dh, auth: d.auth, installation_id: d.installationId }];
        case 'push_baja':
          return ['push_unsubscribe', { endpoint: d.endpoint }];
        case 'clic':
          return ['campaign_click', { campaign_id: d.campaignId }];
      }
    })();
    const r = await rpc(sb, 'loyalty_srv_card_action', { p_card_token: d.token, p_action: accion, p_args: args });
    return ok(r);
  } catch (e) {
    return desdeError(e, 'publico/tarjeta');
  }
}

/**
 * sql/0035: anota la tarjeta como guardada y da el sello de regalo si toca. Si falla (sin la 0035,
 * red), la tarjeta sigue igual: no se le dice al cliente que ganó nada.
 */
async function anotarGuardada(token: string, via: 'wallet' | 'app'): Promise<{ regalo?: boolean } | null> {
  try {
    return await rpc<{ regalo?: boolean }>(servidor(), 'loyalty_srv_tarjeta_guardada', { p_card_token: token, p_via: via });
  } catch (e) {
    log('tarjeta_guardada_error', { via, mensaje: e instanceof Error ? e.message.slice(0, 120) : 'x' });
    return null;
  }
}

// Que nadie construya enlaces a esta ruta con GET y el token en la URL.
export async function GET() {
  return fallo('invalid_action', 405);
}

