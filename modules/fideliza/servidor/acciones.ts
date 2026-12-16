import 'server-only';
import { z } from 'zod';
import type { SupabaseClient } from '@supabase/supabase-js';
import { estadoConfiguracion } from './entorno';
import { rpc, servidor } from './supabase';
import { comprobarLogo } from './logo';
import { configGoogleTarjeta } from './google';
import { buscarLugares } from './lugares';
import { avisarAmigos, avisarPremio, avisarSello, avisarTarjetaMovida, fraseRacha, rachaDe } from './avisos';
import { drenar } from './worker';
import { urlAyuda, urlSuelta } from '../dominio/botones';
import { IDS_SELLO } from '../dominio/sellos';
import { IDS_ELECCION_VISITA, MAX_VISITA, esTokenQr } from '../dominio/tarjetaOpciones';
import { MAX_POSICION, MAX_TRABAJOS } from '../dominio/portafolio';
import { MODOS_REGISTRO, registroDe } from '../dominio/registro';

/**
 * ══════════════════════════════════════════════════════════════════════════
 * LAS ACCIONES DEL PANEL · /api/fideliza/panel/<acción>
 * ══════════════════════════════════════════════════════════════════════════
 *
 * Cada una: esquema de entrada → RPC con la sesión del usuario. La RPC decide
 * si puede; aquí solo se valida la forma y se pone un límite. Nada de lo que
 * pasa por aquí tiene más poder que el usuario desde su navegador.
 */
const compania = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
const uuid = z.string().uuid();
const idem = z.string().min(8).max(80).regex(/^[A-Za-z0-9_-]+$/);
const textoCorto = (max: number) => z.string().trim().max(max);
/** Con o sin https:// (se completa solo; http se sube a https). Vacío sigue siendo vacío. */
const urlHttps = z.preprocess(
  (v) => (typeof v === 'string' && v.trim() ? urlSuelta(v) : v),
  z.string().trim().max(600).regex(/^https:\/\/\S+$/, 'https'),
);

const borrador = z
  .object({
    rule_type: z.enum(['stamps', 'points', 'visits']).optional(),
    stamps_per_purchase: z.number().int().min(1).max(100).optional(),
    points_per_unit: z.number().int().min(1).max(10000).optional(),
    unit_cents: z.number().int().min(1).max(10_000_000).optional(),
    rounding: z.enum(['floor', 'round', 'ceil']).optional(),
    min_purchase_cents: z.number().int().min(0).max(10_000_000_000).optional(),
    reward_threshold: z.number().int().min(1).max(1_000_000).optional(),
    reward_description: textoCorto(80).optional(),
    reward_valid_days: z.number().int().min(1).max(3650).nullable().optional(),
    valid_to: z.string().datetime({ offset: true }).nullable().optional(),
    location_ids: z.array(uuid).max(50).nullable().optional(),
    // 0015: niveles del mes, espera entre operaciones y bono. La base vuelve a validarlo.
    period: z.enum(['none', 'month']).optional(),
    tiers: z
      .array(
        z
          .object({
            at: z.number().int().min(1).max(1000),
            level: textoCorto(80).min(1),
            gift: textoCorto(60).nullable().optional(),
            gift_count: z.number().int().min(0).max(10).optional(),
          })
          .strict(),
      )
      .min(1)
      .max(6)
      .nullable()
      .optional(),
    cooldown_hours: z.number().int().min(1).max(168).nullable().optional(),
    // 0032: cuántas veces dentro de la espera. Se aplica al publicar.
    cooldown_max: z.number().int().min(1).max(20).optional(),
    bonus_label: textoCorto(40).nullable().optional(),
    bonus_units: z.number().int().min(1).max(100).nullable().optional(),
  })
  .strict();

/** Lo que devuelven loyalty_record y loyalty_bonus (lo que usa el servidor). */
export interface ResultadoOperacion {
  status: string;
  rewards_issued?: number;
  units?: number;
  /** 0017: de qué línea fue (la tarjeta que vuelve es siempre la de la persona). */
  program_id?: string;
  member?: {
    balance?: number;
    threshold?: number | null;
    rule_type?: string | null;
    period?: string | null;
    bonus_label?: string | null;
    reward_description?: string | null;
    rewards?: { description: string }[];
    lines?: {
      program_id: string;
      main: boolean;
      label: string;
      balance: number;
      threshold: number | null;
      rule_type: string | null;
      period: string | null;
      bonus_label?: string | null;
      reward: string | null;
      rewards: { description: string }[];
    }[];
  };
}

/**
 * El aviso de un sello o visita: «+1 sello en Compra» / «Llevas 3 de 12. Te faltan
 * 9 para un kekito o un batido.». Si con eso ganó un premio no sale este: sale el
 * de «¡Ganaste un premio!». Con niveles del mes, la meta es el SIGUIENTE nivel.
 */
export function textoSello(r: ResultadoOperacion, bono: boolean): { titulo: string; cuerpo: string } | null {
  const m = r.member;
  const u = r.units ?? 0;
  if (!m || u <= 0 || r.rewards_issued) return null;
  const lineas = m.lines ?? [];
  const l = lineas.find((x) => x.program_id === r.program_id) ?? lineas.find((x) => x.main);
  const regla = l?.rule_type ?? m.rule_type ?? 'stamps';
  const saldo = l?.balance ?? m.balance ?? 0;
  const meta = l ? l.threshold : (m.threshold ?? null);
  const premio = l ? l.reward : m.reward_description;
  const mes = (l?.period ?? m.period) === 'month';
  const que =
    regla === 'visits' ? (u === 1 ? 'visita' : 'visitas') : regla === 'points' ? (u === 1 ? 'punto' : 'puntos') : u === 1 ? 'sello' : 'sellos';
  const etiqueta = lineas.length > 1 && l ? ` en ${l.label}` : '';
  const titulo = bono ? `${l?.bonus_label ?? m.bonus_label ?? 'Bono'} +${u}${etiqueta}` : `+${u} ${que}${etiqueta}`;
  const esteMes = mes ? ' este mes' : '';
  // «Un kekito o un batido» → «un kekito…» en medio de la frase (sin tocar «BOX» ni «5%»).
  const queGana = premio ? (/^[A-ZÁÉÍÓÚÑ][a-záéíóúñ]/.test(premio) ? premio[0].toLowerCase() + premio.slice(1) : premio) : 'tu premio';
  let cuerpo: string;
  if (meta && saldo < meta) {
    const f = meta - saldo;
    cuerpo = `Llevas ${saldo} de ${meta}${esteMes}. Te ${f === 1 ? 'falta' : 'faltan'} ${f} para ${queGana}.`;
  } else if (meta && mes) {
    cuerpo = `Llevas ${saldo}${esteMes}: ya tienes el nivel más alto. ¡Sigue así!`;
  } else {
    cuerpo = `Llevas ${saldo}${esteMes}.`;
  }
  return { titulo, cuerpo };
}

export async function avisarOperacion(companyId: string, memberId: string, r: ResultadoOperacion, bono = false) {
  // Solo la primera vez: un reintento («replayed») no vuelve a avisar.
  if (r.status !== 'created') return;
  if (r.rewards_issued) return avisarPremio(companyId, memberId, 'ganado', premioGanado(r));
  const t = textoSello(r, bono);
  if (!t) return;
  // 0031 · la RACHA es un aviso (Alvaro, 30-nov-2026): la visita que cumple la semana cambia el
  // aviso entero a «🔥 Racha: 4 semanas · Semana cumplida ✅…»; las demás llevan «Esta semana:
  // 2 de 3». Solo con la racha prendida y en la línea principal.
  const d = bono ? null : await rachaDe(companyId, memberId, r);
  if (d?.meta && d.semana === d.meta) {
    const n = (d.racha ?? 0) + 1;
    return avisarSello(companyId, memberId, `🔥 Racha: ${n} ${n === 1 ? 'semana' : 'semanas'}`, `Semana cumplida ✅ ${t.cuerpo}`);
  }
  const racha = fraseRacha(d);
  await avisarSello(companyId, memberId, t.titulo, racha ? `${t.cuerpo} ${racha}` : t.cuerpo);
}

/**
 * Qué se ganó: los últimos premios emitidos EN LA LÍNEA donde se registró. Con
 * niveles del mes (0015) `reward_description` ya es el SIGUIENTE nivel, no el que
 * acaba de ganar.
 */
export function premioGanado(r: ResultadoOperacion): string | null | undefined {
  const n = r.rewards_issued ?? 0;
  const linea = r.member?.lines?.find((l) => l.program_id === r.program_id && !l.main);
  const lista = linea ? linea.rewards : (r.member?.rewards ?? []);
  if (n > 0 && lista.length >= n) return lista.slice(-n).map((x) => x.description).join(' + ');
  return linea ? linea.reward : r.member?.reward_description;
}

/**
 * 0017: en una línea que no es la principal (la tienda de Kallpa) se opera con el
 * miembro de la persona EN esa línea, que la base crea la primera vez.
 */
async function miembroDeLinea(sb: Parameters<typeof rpc>[0], companyId: string, memberId: string, programId?: string | null) {
  if (!programId) return memberId;
  return rpc<string>(sb, 'loyalty_line_member', { p_company: companyId, p_member: memberId, p_program: programId });
}

/**
 * 25-nov-2026 · «el barbero solo puede escanear el QR», configurable en Mi club
 * (page_style.caja_solo_qr). Solo frena al rol de caja; dueño, encargado y
 * Vendemia buscan como siempre. Ante cualquier duda de lectura, no frena: la
 * caja no se puede quedar sin funcionar por esto.
 */
async function soloQrParaMi(sb: Parameters<typeof rpc>[0], companyId: string): Promise<boolean> {
  try {
    const rol = await rpc<string | null>(sb, 'loyalty_role', { p_company: companyId });
    if (rol !== 'cashier') return false;
    const { data } = await (sb as SupabaseClient).from('loyalty_settings').select('page_style').eq('company_id', companyId).maybeSingle();
    return (data?.page_style as { caja_solo_qr?: unknown } | null)?.caja_solo_qr === true;
  } catch {
    return false;
  }
}

const enlace = z
  .object({
    label: textoCorto(40).min(1),
    kind: z.enum(['url', 'join']),
    url: urlHttps.nullable().optional(),
    is_active: z.boolean().default(true),
    is_primary: z.boolean().default(false),
    icon: z.string().regex(/^[a-z_]{1,20}$/).nullable().optional(),
    subtitle: textoCorto(60).nullable().optional(),
    placement: z.enum(['button', 'social']).default('button'),
    starts_at: z.string().datetime({ offset: true }).nullable().optional(),
    ends_at: z.string().datetime({ offset: true }).nullable().optional(),
  })
  .strict()
  .refine((l) => l.kind !== 'url' || Boolean(l.url), 'url');

const avisoPublico = z.object({
  companyId: compania,
  // Los grupos (servicio … elegidos) son de la 0034; los tres primeros, de la 0014.
  audiencia: z.enum(['todos', 'inactivos', 'cerca', 'servicio', 'sede', 'barbero', 'cumple', 'frecuentes', 'elegidos']),
  valor: z.number().int().min(1).max(1_000_000),
  /** Servicio, sede o trabajador elegido; o los ids de tarjeta separados por coma (hasta 200). */
  extra: z.string().trim().max(7500).default(''),
});
/** p_extra solo si hace falta: sin la 0034, la función de la 0014 no lo conoce y los tres de siempre siguen andando. */
const conExtra = (extra: string) => (extra ? { p_extra: extra } : {});

type Ctx = { sb: SupabaseClient };
interface Accion<S extends z.ZodTypeAny> {
  esquema: S;
  /** Cubo de límite por usuario y máximo por minuto. */
  limite?: [string, number];
  ejecutar: (d: z.infer<S>, c: Ctx) => Promise<unknown>;
}
const accion = <S extends z.ZodTypeAny>(a: Accion<S>) => a;

/**
 * El sello de una cita cobrada en la Caja (components/panel/selloDeCita.ts) lleva la clave
 * `cita-<id>`. Si luego se deshace ese cobro (Caja › Corregir, datos 0037) el sello se devuelve,
 * y cuando la cita se vuelve a cobrar tiene que sumar otra vez: con la misma clave la base diría
 * «ya sumó». Por eso, si TODAS las de esa cita están devueltas, la nueva va con `cita-<id>_r<n>`.
 * Quien no puede leer el libro (el rol de caja) sigue con la clave de siempre.
 */
const CLAVE_CITA = /^cita-[A-Za-z0-9_-]+$/;
async function sellosDeCita(sb: SupabaseClient, companyId: string, base: string) {
  const { data, error } = await sb
    .from('loyalty_transactions')
    .select('id, idempotency_key')
    .eq('company_id', companyId)
    .in('kind', ['purchase', 'visit'])
    .like('idempotency_key', `${base.replace(/[\\%_]/g, (c) => `\\${c}`)}%`);
  if (error) return null;
  const propias = (data ?? []).filter((t) => t.idempotency_key === base || t.idempotency_key.startsWith(`${base}_r`));
  if (propias.length === 0) return { ids: [] as string[], devueltas: new Set<string>() };
  const { data: dev, error: e2 } = await sb
    .from('loyalty_transactions')
    .select('reverses_id')
    .eq('company_id', companyId)
    .eq('kind', 'refund')
    .in('reverses_id', propias.map((t) => t.id));
  if (e2) return null;
  return { ids: propias.map((t) => t.id as string), devueltas: new Set((dev ?? []).map((x) => x.reverses_id as string)) };
}
async function claveDeSello(sb: SupabaseClient, companyId: string, clave: string): Promise<string> {
  if (!CLAVE_CITA.test(clave)) return clave;
  try {
    const s = await sellosDeCita(sb, companyId, clave);
    if (!s || s.ids.length === 0 || s.ids.some((id) => !s.devueltas.has(id))) return clave;
    return `${clave}_r${s.ids.length}`.slice(0, 80);
  } catch {
    return clave;
  }
}

export const ACCIONES = {
  // ── Configuración ──────────────────────────────────────────────────────
  'config.estado': accion({
    esquema: z.object({}).passthrough(),
    ejecutar: async () => estadoConfiguracion(),
  }),
  /**
   * Alta propia del negocio (0009): una cuenta sin negocio crea el suyo y queda
   * de owner. La RPC limita a uno por cuenta; aquí, además, a 5 intentos.
   */
  'negocio.crear': accion({
    esquema: z.object({ nombre: textoCorto(60).min(2), telefono: textoCorto(20).optional() }),
    limite: ['negocio', 5],
    ejecutar: (d, { sb }) => rpc(sb, 'loyalty_business_create', { p_name: d.nombre, p_phone: d.telefono || null }),
  }),
  /**
   * Guarda de duplicados (0010): mientras el dueño escribe el nombre, qué enlace
   * le tocaría y si el natural ya lo tiene otro negocio. Se llama con debounce.
   */
  'negocio.enlace': accion({
    esquema: z.object({ nombre: textoCorto(60).min(2) }),
    limite: ['enlace', 40],
    ejecutar: (d, { sb }) => rpc(sb, 'loyalty_business_slug_check', { p_name: d.nombre }),
  }),
  'logo.comprobar': accion({
    esquema: z.object({ url: urlHttps }),
    limite: ['logo', 10],
    ejecutar: async (d) => comprobarLogo(d.url),
  }),
  'ajustes.guardar': accion({
    esquema: z.object({
      companyId: compania,
      datos: z
        .object({
          slug: z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/).optional(),
          display_name: textoCorto(60).min(1).optional(),
          tagline: textoCorto(120).optional(),
          logo_url: urlHttps.or(z.literal('')).optional(),
          bg_color: z.string().regex(/^#[0-9A-Fa-f]{6}$/).optional(),
          support_url: z
            .preprocess((v) => {
              if (typeof v !== 'string' || !v.trim()) return v;
              return urlAyuda(v) || v.trim();
            }, urlHttps.or(z.literal('')))
            .optional(),
          require_external_ref: z.boolean().optional(),
          wallet_use_demo_class: z.boolean().optional(),
        })
        .strict(),
    }),
    ejecutar: async (d, { sb }) => {
      // Vacío = quitarlo. La base distingue: '' falla la comprobación de URL y null la borra.
      for (const k of ['logo_url', 'support_url'] as const) if (d.datos[k] === '') (d.datos as Record<string, unknown>)[k] = null;
      const guardado = await rpc<{ logo_url: string | null }>(sb, 'loyalty_settings_save', {
        p_company: d.companyId,
        p_data: d.datos,
      });
      let logo = null;
      if (d.datos.logo_url) {
        logo = await comprobarLogo(d.datos.logo_url);
        await rpc(servidor(), 'loyalty_srv_logo_checked', {
          p_company: d.companyId,
          p_url: d.datos.logo_url,
          p_result: logo,
        }).catch(() => undefined);
      }
      return { ajustes: guardado, logo };
    },
  }),
  'registro.leer': accion({
    esquema: z.object({ companyId: compania }),
    ejecutar: async (d, { sb }) => ({
      registro: registroDe(await rpc(sb, 'loyalty_registro_leer', { p_company: d.companyId })),
      google: configGoogleTarjeta().listo,
    }),
  }),
  'registro.guardar': accion({
    esquema: z.object({
      companyId: compania,
      registro: z.object({ modo: z.enum(MODOS_REGISTRO), nombre: z.boolean(), celular: z.boolean(), correo: z.boolean() }).strict(),
    }),
    ejecutar: (d, { sb }) => {
      if (d.registro.modo !== 'nombre-celular' && !configGoogleTarjeta().listo) throw new Error('loyalty:google_off');
      return rpc(sb, 'loyalty_registro_guardar', { p_company: d.companyId, p_registro: d.registro });
    },
  }),
  /** Plantilla, foto de fondo, botones… de la página pública (sql/0008). */
  'estilo.guardar': accion({
    esquema: z.object({
      companyId: compania,
      estilo: z
        .object({
          plantilla: z.enum(['clasica', 'oscura', 'vidrio', 'foto', 'marco', 'color']),
          tarjeta: z.enum(['viva', 'organica', 'nocturna']).optional(),
          fondo: urlHttps.or(z.literal('')).optional(),
          botones: z.enum(['auto', 'relleno', 'contorno', 'vidrio']).optional(),
          forma: z.enum(['auto', 'pildora', 'redondeado', 'recto']).optional(),
          redes: z.enum(['auto', 'arriba', 'abajo']).optional(),
          categoria: textoCorto(60).optional(),
          place_id: z.string().max(200).regex(/^[A-Za-z0-9_-]*$/).optional(),
          place_nombre: textoCorto(120).optional(),
          historia: z.enum(['instagram', 'tiktok', '']).optional(),
          sello: z.enum(IDS_SELLO).optional(),
          // 25-nov-2026 · dominio/tarjetaOpciones.ts: lo que el dueño prende o apaga de la tarjeta.
          visitas: z.enum(IDS_ELECCION_VISITA).optional(),
          visita_una: textoCorto(MAX_VISITA).optional(),
          visita_varias: textoCorto(MAX_VISITA + 4).optional(),
          wallet: z.boolean().optional(),
          wallet_enlace: z.boolean().optional(),
          avisos: z.boolean().optional(),
          caja_solo_qr: z.boolean().optional(),
          // sql/0035: un sello de regalo al guardar la tarjeta (Wallet o app). Apagado de fábrica.
          regalo_guardar: z.boolean().optional(),
          // Trabajos con foto (dominio/portafolio.ts). El tope de tamaño lo pone sql/0020.
          portafolio: z
            .object({
              titulo: textoCorto(40).optional(),
              posicion: z.union([z.enum(['arriba', 'abajo']), z.number().int().min(0).max(MAX_POSICION)]).optional(),
              trabajos: z
                .array(
                  z
                    .object({
                      titulo: textoCorto(40).min(1),
                      etiqueta: textoCorto(40).optional(),
                      url: urlHttps.or(z.literal('')).optional(),
                      imagen: urlHttps.or(z.literal('')).optional(),
                    })
                    .strict(),
                )
                .max(MAX_TRABAJOS),
            })
            .strict()
            .optional(),
        })
        .strict(),
    }),
    ejecutar: (d, { sb }) => rpc(sb, 'loyalty_page_style_save', { p_company: d.companyId, p_style: d.estilo }),
  }),
  /** Buscar el negocio en Google para armar solos los enlaces de reseñas y mapa. */
  'lugar.buscar': accion({
    esquema: z.object({ q: textoCorto(120).min(3) }),
    limite: ['lugar', 20],
    ejecutar: (d) => buscarLugares(d.q),
  }),
  'sucursal.guardar': accion({
    esquema: z.object({ companyId: compania, id: uuid.nullable(), name: textoCorto(60).min(1), active: z.boolean() }),
    ejecutar: (d, { sb }) =>
      rpc(sb, 'loyalty_location_save', { p_company: d.companyId, p_id: d.id, p_name: d.name, p_active: d.active }),
  }),
  'equipo.listar': accion({
    esquema: z.object({ companyId: compania }),
    ejecutar: (d, { sb }) => rpc(sb, 'loyalty_team_list', { p_company: d.companyId }),
  }),
  'equipo.rol': accion({
    esquema: z.object({
      companyId: compania,
      userId: z.string().min(1).max(64),
      role: z.enum(['manager', 'cashier', 'analyst']).nullable(),
      locations: z.array(uuid).max(50).nullable(),
    }),
    ejecutar: (d, { sb }) =>
      rpc(sb, 'loyalty_staff_set', { p_company: d.companyId, p_user: d.userId, p_role: d.role, p_locations: d.locations }),
  }),

  // ── Programa ───────────────────────────────────────────────────────────
  'programa.guardar': accion({
    esquema: z.object({
      companyId: compania,
      programId: uuid.nullable(),
      name: textoCorto(40).min(1),
      description: textoCorto(120),
      objective: z.enum(['repeat', 'frequency', 'ticket', 'winback']).nullable(),
      draft: borrador,
    }),
    ejecutar: (d, { sb }) =>
      rpc(sb, 'loyalty_program_save', {
        p_company: d.companyId,
        p_program: d.programId,
        p_name: d.name,
        p_description: d.description,
        p_objective: d.objective,
        p_draft: d.draft,
      }),
  }),
  'programa.publicar': accion({
    esquema: z.object({ companyId: compania, programId: uuid }),
    ejecutar: (d, { sb }) => rpc(sb, 'loyalty_program_publish', { p_company: d.companyId, p_program: d.programId }),
  }),
  // 0032: la espera y cuántas veces dentro de ella, al instante (sin publicar otra versión).
  'programa.espera': accion({
    esquema: z.object({ companyId: compania, programId: uuid, horas: z.number().int().min(1).max(168).nullable(), veces: z.number().int().min(1).max(20) }),
    ejecutar: (d, { sb }) =>
      rpc(sb, 'loyalty_espera_guardar', { p_company: d.companyId, p_program: d.programId, p_hours: d.horas, p_max: d.veces }),
  }),
  // 0017: convertir un programa en línea de otro (Kallpa: «Compra» cuelga de «Asistencia»).
  'programa.linea': accion({
    esquema: z.object({ companyId: compania, programId: uuid, parentId: uuid.nullable(), label: textoCorto(24).nullable() }),
    ejecutar: (d, { sb }) =>
      rpc(sb, 'loyalty_program_line', { p_company: d.companyId, p_program: d.programId, p_parent: d.parentId, p_label: d.label }),
  }),
  'programa.estado': accion({
    esquema: z.object({ companyId: compania, programId: uuid, status: z.enum(['active', 'paused']) }),
    ejecutar: (d, { sb }) =>
      rpc(sb, 'loyalty_program_set_status', { p_company: d.companyId, p_program: d.programId, p_status: d.status }),
  }),

  // ── Miembros ───────────────────────────────────────────────────────────
  'miembro.crear': accion({
    esquema: z.object({
      companyId: compania,
      alias: textoCorto(40).optional(),
      phone: textoCorto(20).optional(),
      email: textoCorto(120).optional(),
      verified: z.boolean().default(false),
      creationKey: idem,
      via: z.enum(['panel', 'caja']),
      /** 8-dic-2026: la Caja escaneó el vale de un amigo (?de= de su QR). Se anota al crearla. */
      codigoAmigo: z.string().regex(/^[A-HJKMNP-Z2-9]{6}$/).optional(),
    }),
    limite: ['alta', 30],
    ejecutar: async (d, { sb }) => {
      const r = await rpc<{ member_id?: string; public_code: string; card_token: string | null }>(sb, 'loyalty_member_create', {
        p_company: d.companyId,
        p_alias: d.alias ?? null,
        p_phone: d.phone || null,
        p_email: d.email || null,
        p_verified_in_person: d.verified,
        p_creation_key: d.creationKey,
        p_via: d.via,
      });
      // Lo mismo que hace el alta pública con ?de= (rutas/unirse): con el token recién salido, que
      // solo existe en esta respuesta. Si la tarjeta ya existía (reintento), no hay token: no se anota.
      if (!d.codigoAmigo || !r.card_token) return r;
      const amigo = await rpc<{ status: string; regalo_texto?: string | null }>(servidor(), 'loyalty_srv_amigo_anotar', {
        p_card_token: r.card_token,
        p_codigo: d.codigoAmigo,
      }).catch(() => ({ status: 'error' }));
      return { ...r, amigo };
    },
  }),
  'miembro.buscar': accion({
    esquema: z.object({
      companyId: compania,
      q: textoCorto(120).default(''),
      status: z.enum(['active', 'suspended', 'deleted']).nullable().default(null),
      filter: z.enum(['all', 'reward', 'wallet', 'wallet_error', 'inactive30', 'active30', 'never']).default('all'),
      limit: z.number().int().min(1).max(100).default(25),
      offset: z.number().int().min(0).max(1_000_000).default(0),
    }),
    ejecutar: (d, { sb }) =>
      rpc(sb, 'loyalty_member_search', {
        p_company: d.companyId,
        p_q: d.q,
        p_status: d.status,
        p_filter: d.filter,
        p_limit: d.limit,
        p_offset: d.offset,
      }),
  }),
  'miembro.ficha': accion({
    esquema: z.object({ companyId: compania, memberId: uuid }),
    ejecutar: (d, { sb }) => rpc(sb, 'loyalty_member_detail', { p_company: d.companyId, p_member: d.memberId }),
  }),
  'miembro.editar': accion({
    esquema: z.object({
      companyId: compania,
      memberId: uuid,
      alias: textoCorto(40),
      phone: textoCorto(20),
      email: textoCorto(120),
    }),
    ejecutar: (d, { sb }) =>
      rpc(sb, 'loyalty_member_update', {
        p_company: d.companyId,
        p_member: d.memberId,
        p_alias: d.alias,
        p_phone: d.phone || null,
        p_email: d.email || null,
      }),
  }),
  'miembro.verificar': accion({
    esquema: z.object({ companyId: compania, memberId: uuid, kind: z.enum(['phone', 'email']) }),
    ejecutar: (d, { sb }) =>
      rpc(sb, 'loyalty_member_verify', { p_company: d.companyId, p_member: d.memberId, p_kind: d.kind }),
  }),
  'miembro.estado': accion({
    esquema: z.object({
      companyId: compania,
      memberId: uuid,
      status: z.enum(['active', 'suspended']),
      reason: textoCorto(200),
    }),
    ejecutar: (d, { sb }) =>
      rpc(sb, 'loyalty_member_set_status', {
        p_company: d.companyId,
        p_member: d.memberId,
        p_status: d.status,
        p_reason: d.reason,
      }),
  }),
  'miembro.rotar': accion({
    esquema: z.object({ companyId: compania, memberId: uuid }),
    limite: ['rotar', 10],
    /** «Pasar a su celular» (0033): corta enlace, QR, Google, avisos y pase de antes. */
    ejecutar: async (d, { sb }) => {
      const { antes, ...r } = await rpc<{ card_token: string; phone?: string | null; antes?: Parameters<typeof avisarTarjetaMovida>[0] }>(
        sb, 'loyalty_member_rotate_card', { p_company: d.companyId, p_member: d.memberId },
      );
      await avisarTarjetaMovida(antes);
      return r;
    },
  }),
  /** 0033: ese celular era de otra persona. Se quita de esta tarjeta y queda libre. */
  'miembro.liberar': accion({
    esquema: z.object({ companyId: compania, memberId: uuid }),
    limite: ['rotar', 10],
    ejecutar: (d, { sb }) => rpc(sb, 'loyalty_member_liberar_celular', { p_company: d.companyId, p_member: d.memberId }),
  }),
  'miembro.consentimiento': accion({
    esquema: z.object({
      companyId: compania,
      memberId: uuid,
      channel: z.enum(['push', 'whatsapp', 'email', 'sms']),
      granted: z.boolean(),
      source: z.enum(['panel', 'caja']),
    }),
    ejecutar: (d, { sb }) =>
      rpc(sb, 'loyalty_consent_set', {
        p_company: d.companyId,
        p_member: d.memberId,
        p_channel: d.channel,
        p_granted: d.granted,
        p_source: d.source,
      }),
  }),
  'miembro.exportar': accion({
    esquema: z.object({ companyId: compania, memberId: uuid }),
    limite: ['exportar', 10],
    ejecutar: (d, { sb }) => rpc(sb, 'loyalty_member_export', { p_company: d.companyId, p_member: d.memberId }),
  }),
  'miembro.borrar': accion({
    esquema: z.object({ companyId: compania, memberId: uuid, reason: textoCorto(200).min(3) }),
    ejecutar: (d, { sb }) =>
      rpc(sb, 'loyalty_member_erase', { p_company: d.companyId, p_member: d.memberId, p_reason: d.reason }),
  }),
  /** 0029: borra la tarjeta entera (persona, líneas e historial), para volver a probar. */
  'miembro.eliminar': accion({
    esquema: z.object({ companyId: compania, memberId: uuid }),
    ejecutar: (d, { sb }) => rpc(sb, 'loyalty_member_purge', { p_company: d.companyId, p_member: d.memberId }),
  }),

  // ── Caja ───────────────────────────────────────────────────────────────
  'caja.buscar': accion({
    esquema: z.object({ companyId: compania, q: textoCorto(120).min(1) }),
    limite: ['buscar', 120],
    ejecutar: async (d, { sb }) => {
      // «Solo con el QR» (Mi club): quien tiene rol de caja no busca por nombre, celular ni código;
      // solo el token que lleva el QR del cliente. Dueño y encargado buscan como siempre.
      if (!esTokenQr(d.q) && (await soloQrParaMi(sb, d.companyId))) throw new Error('loyalty:solo_qr');
      return rpc(sb, 'loyalty_lookup', { p_company: d.companyId, p_query: d.q });
    },
  }),
  'caja.registrar': accion({
    esquema: z.object({
      companyId: compania,
      memberId: uuid,
      kind: z.enum(['purchase', 'visit']),
      amountCents: z.number().int().min(0).max(10_000_000_000),
      locationId: uuid.nullable(),
      externalRef: textoCorto(64).nullable(),
      idempotencyKey: idem,
      /** 0017: la línea (p. ej. «Compra»). Sin ella, la principal. */
      programId: uuid.nullable().optional(),
    }),
    limite: ['caja', 60],
    ejecutar: async (d, { sb }) => {
      const r = await rpc<ResultadoOperacion>(sb, 'loyalty_record', {
        p_company: d.companyId,
        p_member: await miembroDeLinea(sb, d.companyId, d.memberId, d.programId),
        p_kind: d.kind,
        p_amount_cents: d.amountCents,
        p_location: d.locationId,
        p_external_ref: d.externalRef || null,
        p_idempotency_key: await claveDeSello(sb, d.companyId, d.idempotencyKey),
        p_source: 'caja',
      });
      // 0028: el primer sello de un amigo invitado avisa a quien lo invitó.
      await Promise.all([avisarOperacion(d.companyId, d.memberId, r), avisarAmigos(d.companyId, d.memberId)]);
      return r;
    },
  }),
  // «Reto del BOX +4» (0015): el bono que define la regla vigente. Lo puede dar el cajero.
  'caja.bono': accion({
    esquema: z.object({ companyId: compania, memberId: uuid, idempotencyKey: idem, programId: uuid.nullable().optional() }),
    limite: ['caja', 60],
    ejecutar: async (d, { sb }) => {
      const r = await rpc<ResultadoOperacion>(sb, 'loyalty_bonus', {
        p_company: d.companyId,
        p_member: await miembroDeLinea(sb, d.companyId, d.memberId, d.programId),
        p_idempotency_key: d.idempotencyKey,
      });
      await Promise.all([avisarOperacion(d.companyId, d.memberId, r, true), avisarAmigos(d.companyId, d.memberId)]);
      return r;
    },
  }),
  'caja.canjear': accion({
    esquema: z.object({
      companyId: compania,
      memberId: uuid,
      rewardId: uuid.nullable(),
      locationId: uuid.nullable(),
      idempotencyKey: idem,
    }),
    limite: ['caja', 60],
    ejecutar: async (d, { sb }) => {
      const r = await rpc<{ status: string; description?: string }>(sb, 'loyalty_redeem', {
        p_company: d.companyId,
        p_member: d.memberId,
        p_reward: d.rewardId,
        p_location: d.locationId,
        p_idempotency_key: d.idempotencyKey,
      });
      if (r.status === 'created') await avisarPremio(d.companyId, d.memberId, 'canjeado', r.description);
      return r;
    },
  }),
  'caja.devolver': accion({
    esquema: z.object({
      companyId: compania,
      transactionId: uuid,
      amountCents: z.number().int().min(1).max(10_000_000_000).nullable(),
      reason: textoCorto(200).min(3),
      idempotencyKey: idem,
    }),
    limite: ['caja', 60],
    ejecutar: (d, { sb }) =>
      rpc(sb, 'loyalty_refund', {
        p_company: d.companyId,
        p_transaction: d.transactionId,
        p_amount_cents: d.amountCents,
        p_reason: d.reason,
        p_idempotency_key: d.idempotencyKey,
      }),
  }),
  /**
   * Caja › Corregir cobro (datos 0037): la cita dejó de estar cobrada, así que su sello se devuelve.
   * Devuelve todas las operaciones `cita-<id>` que sigan vivas, cada una con su propia clave
   * (repetir no devuelve dos veces). Si nunca sumó, no hace nada. Exige ops.refund, como «Deshacer».
   */
  'caja.devolverCita': accion({
    esquema: z.object({ companyId: compania, citaId: z.string().regex(/^[A-Za-z0-9_-]{1,74}$/) }),
    limite: ['caja', 60],
    ejecutar: async (d, { sb }) => {
      const s = await sellosDeCita(sb, d.companyId, `cita-${d.citaId}`);
      if (!s) throw new Error('No se pudo leer la tarjeta de esta cita.');
      const vivas = s.ids.filter((id) => !s.devueltas.has(id));
      for (const id of vivas) {
        await rpc(sb, 'loyalty_refund', {
          p_company: d.companyId,
          p_transaction: id,
          p_amount_cents: null,
          p_reason: 'Se deshizo el cobro de la cita en la Caja',
          p_idempotency_key: `deshacer-${id}`,
        });
      }
      return { devueltas: vivas.length };
    },
  }),
  'caja.ajustar': accion({
    esquema: z.object({
      companyId: compania,
      memberId: uuid,
      units: z.number().int().min(-100000).max(100000),
      reason: textoCorto(200).min(3),
      idempotencyKey: idem,
      /** 0017: corregir en una línea que no es la principal. */
      programId: uuid.nullable().optional(),
    }),
    limite: ['caja', 60],
    ejecutar: async (d, { sb }) =>
      rpc(sb, 'loyalty_adjust', {
        p_company: d.companyId,
        p_member: await miembroDeLinea(sb, d.companyId, d.memberId, d.programId),
        p_units: d.units,
        p_reason: d.reason,
        p_idempotency_key: d.idempotencyKey,
      }),
  }),
  conciliar: accion({
    esquema: z.object({ companyId: compania, fix: z.boolean() }),
    ejecutar: (d, { sb }) => rpc(sb, 'loyalty_reconcile', { p_company: d.companyId, p_fix: d.fix }),
  }),

  // ── Enlaces y placas ───────────────────────────────────────────────────
  'perfil.guardar': accion({
    esquema: z.object({
      companyId: compania,
      profileId: uuid.nullable(),
      name: textoCorto(60).min(1),
      title: textoCorto(60),
      tagline: textoCorto(120),
      links: z.array(enlace).max(40),
      makeDefault: z.boolean(),
    }),
    ejecutar: (d, { sb }) =>
      rpc(sb, 'loyalty_profile_save', {
        p_company: d.companyId,
        p_profile: d.profileId,
        p_name: d.name,
        p_title: d.title,
        p_tagline: d.tagline,
        p_links: d.links,
        p_make_default: d.makeDefault,
      }),
  }),
  'perfil.publicar': accion({
    esquema: z.object({ companyId: compania, profileId: uuid, allowEmpty: z.boolean() }),
    ejecutar: (d, { sb }) =>
      rpc(sb, 'loyalty_profile_publish', {
        p_company: d.companyId,
        p_profile: d.profileId,
        p_allow_empty: d.allowEmpty,
      }),
  }),
  'placa.crear': accion({
    esquema: z.object({
      companyId: compania,
      label: textoCorto(60),
      kind: z.enum(['nfc_qr', 'qr']),
      locationId: uuid.nullable(),
      profileId: uuid.nullable(),
    }),
    limite: ['placa', 30],
    ejecutar: (d, { sb }) =>
      rpc(sb, 'loyalty_device_create', {
        p_company: d.companyId,
        p_label: d.label,
        p_kind: d.kind,
        p_location: d.locationId,
        p_profile: d.profileId,
      }),
  }),
  'placa.reclamar': accion({
    esquema: z.object({ companyId: compania, code: textoCorto(20).min(6) }),
    // Bajo a propósito: es un código secreto y esto es lo que frena adivinarlo.
    limite: ['reclamar', 5],
    ejecutar: (d, { sb }) => rpc(sb, 'loyalty_device_claim', { p_company: d.companyId, p_code: d.code }),
  }),
  'placa.editar': accion({
    esquema: z.object({
      companyId: compania,
      deviceId: uuid,
      label: textoCorto(60),
      locationId: uuid.nullable(),
      profileId: uuid.nullable(),
    }),
    ejecutar: (d, { sb }) =>
      rpc(sb, 'loyalty_device_update', {
        p_company: d.companyId,
        p_device: d.deviceId,
        p_label: d.label,
        p_location: d.locationId,
        p_profile: d.profileId,
      }),
  }),
  'placa.estado': accion({
    esquema: z.object({
      companyId: compania,
      deviceId: uuid,
      status: z.enum(['active', 'suspended', 'retired', 'assigned']),
    }),
    ejecutar: (d, { sb }) =>
      rpc(sb, 'loyalty_device_set_status', { p_company: d.companyId, p_device: d.deviceId, p_status: d.status }),
  }),
  'placa.lote': accion({
    esquema: z.object({ count: z.number().int().min(1).max(500), batch: textoCorto(40).min(1), kind: z.enum(['nfc_qr', 'qr']) }),
    limite: ['lote', 5],
    ejecutar: (d, { sb }) =>
      rpc(sb, 'loyalty_admin_device_batch', { p_count: d.count, p_batch: d.batch, p_kind: d.kind }),
  }),
  /** Lote para UN negocio: además del código de cada placa, uno común que las activa todas (0009). */
  'placa.pedido': accion({
    esquema: z.object({ count: z.number().int().min(1).max(200), batch: textoCorto(40).min(1), kind: z.enum(['nfc_qr', 'qr']) }),
    limite: ['lote', 5],
    ejecutar: (d, { sb }) =>
      rpc(sb, 'loyalty_admin_device_order', { p_count: d.count, p_batch: d.batch, p_kind: d.kind }),
  }),

  // ── Campañas ───────────────────────────────────────────────────────────
  'campana.guardar': accion({
    esquema: z.object({
      companyId: compania,
      template: z.enum(['welcome', 'reward_available', 'return_reminder', 'winback']),
      status: z.enum(['draft', 'active', 'paused']),
      title: textoCorto(60).min(1),
      body: textoCorto(160).min(1),
      config: z.object({
        inactive_days: z.number().int().min(14).max(365).optional(),
        cycle_days: z.number().int().min(7).max(180).optional(),
        max_per_30d: z.number().int().min(1).max(4).optional(),
      }),
    }),
    ejecutar: (d, { sb }) =>
      rpc(sb, 'loyalty_campaign_save', {
        p_company: d.companyId,
        p_template: d.template,
        p_status: d.status,
        p_title: d.title,
        p_body: d.body,
        p_config: d.config,
      }),
  }),
  /** Pedir la reseña de Google (sql/0026): la configuración y cuántas se pidieron. */
  'resena.leer': accion({
    esquema: z.object({ companyId: compania }),
    ejecutar: (d, { sb }) => rpc(sb, 'loyalty_resena_leer', { p_company: d.companyId }),
  }),
  'resena.guardar': accion({
    esquema: z.object({
      companyId: compania,
      datos: z.object({
        activo: z.boolean(),
        visita: z.union([z.literal(1), z.literal(2)]),
        titulo: textoCorto(60).min(1),
        texto: textoCorto(160).min(1),
        url: z.string().trim().max(500),
        en_tarjeta: z.boolean(),
      }),
    }),
    ejecutar: (d, { sb }) => rpc(sb, 'loyalty_resena_guardar', { p_company: d.companyId, p_datos: d.datos }),
  }),
  /**
   * El sello NFC (sql/0031): el fotocheck o llavero que lleva el profe o el cajero. El cliente
   * acerca su celular y suma solo. Uno por profe, o uno por línea («Compra»). El enlace que se
   * graba es fideliza.vendemias.com/s/<codigo>; «Cambiar enlace» deja el viejo sin servir.
   */
  'sello.listar': accion({
    esquema: z.object({ companyId: compania }),
    ejecutar: (d, { sb }) => rpc(sb, 'loyalty_nfc_listar', { p_company: d.companyId }),
  }),
  'sello.guardar': accion({
    esquema: z.object({
      companyId: compania,
      id: uuid.nullable(),
      datos: z
        .object({
          nombre: textoCorto(40).min(1).optional(),
          program_id: uuid.nullable().optional(),
          activo: z.boolean().optional(),
          desde: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).optional(),
          hasta: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).optional(),
          dias: z.array(z.number().int().min(1).max(7)).min(1).max(7).optional(),
          /** Minutos entre dos toques de la misma persona (0 = sin espera; hasta 7 días). */
          espera_min: z.number().int().min(0).max(10080).optional(),
          /** Solo suma con el QR que cambia (el enlace fijo deja de sumar). */
          solo_qr: z.boolean().optional(),
        })
        .strict(),
    }),
    limite: ['sello', 30],
    ejecutar: (d, { sb }) => rpc(sb, 'loyalty_nfc_guardar', { p_company: d.companyId, p_id: d.id, p_datos: d.datos }),
  }),
  /** El QR que cambia cada 30 s, para que el profe lo muestre en su celular (Caja). */
  'sello.qr': accion({
    esquema: z.object({ companyId: compania }),
    limite: ['selloqr', 40],
    ejecutar: (d, { sb }) => rpc(sb, 'loyalty_nfc_qr', { p_company: d.companyId }),
  }),
  'sello.codigo': accion({
    esquema: z.object({ companyId: compania, id: uuid }),
    limite: ['sello', 30],
    ejecutar: (d, { sb }) => rpc(sb, 'loyalty_nfc_nuevo_codigo', { p_company: d.companyId, p_id: d.id }),
  }),
  'sello.borrar': accion({
    esquema: z.object({ companyId: compania, id: uuid }),
    limite: ['sello', 30],
    ejecutar: (d, { sb }) => rpc(sb, 'loyalty_nfc_borrar', { p_company: d.companyId, p_id: d.id }),
  }),
  /** Racha semanal y «nivel cerca» (sql/0031), en Promociones. */
  'constancia.guardar': accion({
    esquema: z.object({
      companyId: compania,
      datos: z
        .object({
          racha: z.boolean().optional(),
          nivel: z.boolean().optional(),
          por_semana: z.number().int().min(1).max(6).optional(),
          dias: z.array(z.number().int().min(1).max(7)).min(1).max(7).optional(),
        })
        .strict(),
    }),
    ejecutar: (d, { sb }) => rpc(sb, 'loyalty_constancia_guardar', { p_company: d.companyId, p_cfg: d.datos }),
  }),
  /** «Trae a un amigo» (sql/0028): cada N amigos que vienen, un premio para quien invitó. */
  'amigos.leer': accion({
    esquema: z.object({ companyId: compania }),
    ejecutar: (d, { sb }) => rpc(sb, 'loyalty_amigos_leer', { p_company: d.companyId }),
  }),
  'amigos.guardar': accion({
    esquema: z.object({
      companyId: compania,
      datos: z.object({
        activo: z.boolean(),
        cada: z.number().int().min(1).max(5),
        premio: z.string().trim().max(80),
        catalogo_id: z.string().trim().max(64).nullable(),
        regalo: z.boolean(),
        // 0033: qué recibe el amigo, cuánto vale, el sello para quien invita y el color del vale.
        regalo_tipo: z.enum(['nada', 'sello', 'monto', 'porcentaje', 'item', 'otro']).optional(),
        regalo_valor: z.number().min(1).max(1000).nullable().optional(),
        regalo_texto: z.string().trim().max(60).regex(/^[^<>\u0000-\u001f\u007f]*$/).optional(),
        regalo_catalogo_id: z.string().trim().max(64).nullable().optional(),
        regalo_dias: z.number().int().min(1).max(365).optional(),
        sello_amigo: z.boolean().optional(),
        vale_color: z.string().regex(/^(marca|claro|oscuro|dorado|#[0-9A-Fa-f]{6})$/).optional(),
      }),
    }),
    ejecutar: (d, { sb }) => rpc(sb, 'loyalty_amigos_guardar', { p_company: d.companyId, p_datos: d.datos }),
  }),
  /** 0033: «¿Quién le recomendó?», al crear la tarjeta en el local. */
  'amigos.anotar': accion({
    esquema: z.object({ companyId: compania, memberId: uuid, invitadorId: uuid }),
    limite: ['alta', 30],
    ejecutar: (d, { sb }) =>
      rpc(sb, 'loyalty_amigo_anotar_panel', { p_company: d.companyId, p_member: d.memberId, p_invitador: d.invitadorId }),
  }),
  /**
   * 8-dic-2026 · la Caja escaneó el vale que un cliente le mandó a un amigo: ¿quién lo invita y qué
   * regalo trae? Solo si el vale es de ESTE negocio (el slug de su QR contra el de sus ajustes).
   */
  'amigos.invitacion': accion({
    esquema: z.object({
      companyId: compania,
      slug: z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/),
      codigo: z.string().regex(/^[A-HJKMNP-Z2-9]{6}$/),
    }),
    limite: ['buscar', 120],
    ejecutar: async (d, { sb }) => {
      const { data } = await (sb as SupabaseClient).from('loyalty_settings').select('slug').eq('company_id', d.companyId).maybeSingle();
      if (!data || data.slug !== d.slug) return { status: 'otro_negocio' };
      const r = await rpc<{ status: string; invita?: string; regalo_texto?: string | null }>(servidor(), 'loyalty_srv_amigos_invita', {
        p_slug: d.slug,
        p_codigo: d.codigo,
      });
      return r.status === 'ok' ? { status: 'ok', invita: r.invita ?? 'Un cliente', regalo_texto: r.regalo_texto ?? null } : { status: r.status };
    },
  }),
  'amigos.resumen': accion({
    esquema: z.object({ companyId: compania, desde: z.string().datetime(), hasta: z.string().datetime() }),
    ejecutar: (d, { sb }) => rpc(sb, 'loyalty_amigos_resumen', { p_company: d.companyId, p_from: d.desde, p_to: d.hasta }),
  }),
  /** El regalo de cumpleaños del negocio (sql/0025). '' lo apaga. */
  'cumple.regalo': accion({
    esquema: z.object({ companyId: compania, regalo: z.string().trim().max(120) }),
    ejecutar: (d, { sb }) => rpc(sb, 'loyalty_cumple_regalo_guardar', { p_company: d.companyId, p_regalo: d.regalo }),
  }),
  'campana.audiencia': accion({
    esquema: z.object({
      companyId: compania,
      template: z.enum(['welcome', 'reward_available', 'return_reminder', 'winback']),
      config: z.record(z.number().int()),
    }),
    ejecutar: (d, { sb }) =>
      rpc(sb, 'loyalty_campaign_audience', { p_company: d.companyId, p_template: d.template, p_config: d.config }),
  }),

  'aviso.audiencia': accion({
    esquema: avisoPublico,
    limite: ['aviso-audiencia', 30],
    ejecutar: (d, { sb }) =>
      rpc(sb, 'loyalty_aviso_audiencia', { p_company: d.companyId, p_audience: d.audiencia, p_valor: d.valor, ...conExtra(d.extra) }),
  }),
  /** Servicios, sedes y trabajadores para elegir el grupo (0034). */
  'aviso.opciones': accion({
    esquema: z.object({ companyId: compania }),
    ejecutar: (d, { sb }) => rpc(sb, 'loyalty_aviso_opciones', { p_company: d.companyId }),
  }),
  'aviso.enviar': accion({
    esquema: avisoPublico.extend({ title: textoCorto(60).min(1), body: textoCorto(160).min(1) }),
    limite: ['aviso', 5],
    ejecutar: (d, { sb }) =>
      rpc(sb, 'loyalty_aviso_enviar', {
        p_company: d.companyId,
        p_audience: d.audiencia,
        p_valor: d.valor,
        p_title: d.title,
        p_body: d.body,
        ...conExtra(d.extra),
      }),
  }),

  // ── Wallet, cola y métricas ────────────────────────────────────────────
  'wallet.resincronizar': accion({
    esquema: z.object({ companyId: compania, memberId: uuid.nullable() }),
    ejecutar: (d, { sb }) => rpc(sb, 'loyalty_wallet_resync', { p_company: d.companyId, p_member: d.memberId }),
  }),
  'outbox.reintentar': accion({
    esquema: z.object({ companyId: compania, id: z.number().int().positive() }),
    ejecutar: (d, { sb }) => rpc(sb, 'loyalty_outbox_retry', { p_company: d.companyId, p_id: d.id }),
  }),
  metricas: accion({
    esquema: z.object({
      companyId: compania,
      from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    }),
    ejecutar: (d, { sb }) => rpc(sb, 'loyalty_metrics', { p_company: d.companyId, p_from: d.from, p_to: d.to }),
  }),
  /** sql/0035: de las tarjetas activas, a cuántas puedes avisar (avisos o Wallet) y cuántas están guardadas. */
  alcance: accion({
    esquema: z.object({ companyId: compania }),
    ejecutar: (d, { sb }) => rpc(sb, 'loyalty_alcance', { p_company: d.companyId }),
  }),
  /**
   * Drena la cola de ESTA compañía ahora, sin esperar al cron. Primero se
   * pregunta a Postgres, con la sesión del usuario, si es de su compañía: la
   * clave del servidor no se usa para nada que el usuario no pudiera pedir.
   */
  sincronizar: accion({
    esquema: z.object({ companyId: compania }),
    limite: ['sincronizar', 20],
    ejecutar: async (d, { sb }) => {
      const puede = await rpc<boolean>(sb, 'loyalty_can', { p_company: d.companyId, p_perm: 'members.read' });
      if (!puede) throw new Error('loyalty:forbidden');
      return drenar({ compania: d.companyId, lote: 10, tiempoMaxMs: 8000 });
    },
  }),
} as const;

export type NombreAccion = keyof typeof ACCIONES;
