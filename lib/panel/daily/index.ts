/**
 * LA DAILY DE MIA · lo que lee y guarda la pantalla (datos 0054)
 *
 * Dos momentos por jornada: el inicio (armar el día) y el cierre (lo que salió,
 * lo que quedó, lo que trabó). El aviso lo manda la base (mia_daily_tic, cada
 * 5 min); aquí solo se abre, se termina y se configura la jornada de cada uno.
 * Ver docs/mia-proactiva-daily-y-disparadores.md.
 */
import { supabase } from '@/lib/supabase/client';
import { marcaDe } from '@/lib/panel/prospectos';

export type Momento = 'inicio' | 'cierre';
export type Momentos = 'dos' | 'inicio' | 'cierre';

export interface Jornada {
  activa: boolean;
  /** Datos 0061: la apagó el dueño o un admin; solo ellos la vuelven a encender. */
  bloqueada: boolean;
  momentos: Momentos;
  /** HH:MM, hora de Lima. */
  horaInicio: string;
  horaCierre: string;
  /** 1 = lunes … 7 = domingo. */
  dias: number[];
  push: boolean;
  /** Con código de país, solo cifras. null = sin WhatsApp. */
  whatsapp: string | null;
  /** Un recordatorio a los X min. null = no recordar. */
  recordarMin: number | null;
  /** El deadline: pasado esto, se deja pasar. */
  esperaMin: number;
  /** auto = solo lo crítico pide permiso. */
  modoAprobacion: 'auto' | 'pedir';
  pausadas: Momento[];
}

/** Lo que sugiere Mia la primera vez: los dos momentos, de lunes a sábado. */
export const JORNADA_INICIAL: Jornada = {
  activa: true,
  bloqueada: false,
  momentos: 'dos',
  horaInicio: '09:00',
  horaCierre: '18:30',
  dias: [1, 2, 3, 4, 5, 6],
  push: true,
  whatsapp: null,
  recordarMin: 30,
  esperaMin: 120,
  modoAprobacion: 'auto',
  pausadas: [],
};

export interface Parte {
  /** Inicio: lo que eligió para hoy. */
  plan?: string[];
  /** Cierre: lo hecho y lo que pasó a mañana. */
  hecho?: string[];
  quedo?: string[];
  /** Cierre: lo que trabó, en sus palabras. */
  trabas?: string;
  /** Inicio: si lo que trabó ayer se resolvió. */
  resuelto?: boolean | null;
  cifras?: Cifras;
}

export interface Cita {
  hora: string;
  cliente: string;
  leadId: string;
  servicio: string;
  estado: string;
}
export interface PorContestar {
  leadId: string;
  nombre: string;
  quedo: string;
}
export interface SinAgendar {
  leadId: string;
  nombre: string;
  que: string;
  fecha: string;
  hora: string;
}
export interface Cifras {
  enviados?: number;
  nuevos?: number;
  atendidas?: number;
}

export interface Abierta {
  hoy: string;
  estado: 'avisada' | 'recordada' | 'abierta' | 'hecha' | 'saltada';
  parte: Parte;
  jornada: Jornada | null;
  nombre: string | null;
  ayer: { fecha: string; parte: Parte } | null;
  plan: Parte | null;
  citas: Cita[];
  contestar: PorContestar[];
  sinAgendar: SinAgendar[];
  cifras: Cifras;
  /** Solo para el dueño y el admin (datos 0057): cómo le fue a cada uno. */
  equipo: Miembro[];
}

export type EstadoDaily = 'avisada' | 'recordada' | 'abierta' | 'hecha' | 'saltada';
export interface MomentoDe {
  estado: EstadoDaily;
  parte: Parte;
}
export interface Asignada {
  id: string;
  titulo: string;
  cuando: string | null;
  hecho: boolean;
}
export interface Miembro {
  id: string;
  nombre: string;
  /** Tiene la daily y a Mia encendidas (desde la 0060, todos por defecto). */
  conDaily: boolean;
  inicio: MomentoDe | null;
  cierre: MomentoDe | null;
  /** Su último cierre antes de hoy (hecho o no). */
  ayer: (MomentoDe & { fecha: string }) | null;
  asignadas: Asignada[];
}

export const FALTA_SQL = 'Falta un paso en la base para la daily: correr modules/datos/sql/0054_mia_daily.sql.';
const faltaSql = (e: { code?: string; message?: string }) =>
  e.code === '42883' || e.code === 'PGRST202' || e.code === '42P01' || e.code === 'PGRST205' || /mia_daily|mia_jornada/.test(e.message ?? '');

const hhmm = (v: unknown, def: string) => (typeof v === 'string' && /^\d{2}:\d{2}/.test(v) ? v.slice(0, 5) : def);
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const lista = (v: unknown) => (Array.isArray(v) ? (v as Record<string, unknown>[]) : []);
const txt = (v: unknown) => (typeof v === 'string' ? v : '');

function deJornada(j: Record<string, unknown> | null): Jornada | null {
  if (!j) return null;
  return {
    activa: j.activa !== false,
    bloqueada: j.bloqueada === true,
    momentos: j.momentos === 'inicio' || j.momentos === 'cierre' ? j.momentos : 'dos',
    horaInicio: hhmm(j.hora_inicio, JORNADA_INICIAL.horaInicio),
    horaCierre: hhmm(j.hora_cierre, JORNADA_INICIAL.horaCierre),
    dias: Array.isArray(j.dias) ? (j.dias as unknown[]).map(Number).filter((d) => d >= 1 && d <= 7) : JORNADA_INICIAL.dias,
    push: j.push !== false,
    whatsapp: typeof j.whatsapp === 'string' && j.whatsapp ? j.whatsapp : null,
    recordarMin: num(j.recordar_min),
    esperaMin: num(j.espera_min) ?? JORNADA_INICIAL.esperaMin,
    modoAprobacion: j.modo_aprobacion === 'pedir' ? 'pedir' : 'auto',
    pausadas: Array.isArray(j.pausadas) ? (j.pausadas as Momento[]).filter((m) => m === 'inicio' || m === 'cierre') : [],
  };
}

/** Abre (o retoma) la de hoy y trae lo que la pantalla necesita. Devuelve el error en palabras. */
export async function abrirDaily(companyId: string, momento: Momento): Promise<Abierta | string> {
  const { data, error } = await supabase().rpc('mia_daily_abrir', { p_company: companyId, p_momento: momento });
  if (error) return faltaSql(error) ? FALTA_SQL : error.message;
  const d = (data ?? {}) as Record<string, unknown>;
  const s = (d.sesion ?? {}) as Record<string, unknown>;
  const ayer = d.ayer as { fecha?: string; parte?: Parte } | null;
  return {
    hoy: txt(d.hoy),
    estado: (txt(s.estado) || 'abierta') as Abierta['estado'],
    parte: (s.parte ?? {}) as Parte,
    jornada: deJornada((d.jornada ?? null) as Record<string, unknown> | null),
    nombre: txt(d.nombre) || null,
    ayer: ayer?.fecha ? { fecha: ayer.fecha, parte: ayer.parte ?? {} } : null,
    plan: (d.plan ?? null) as Parte | null,
    citas: lista(d.citas).map((c) => ({ hora: txt(c.hora), cliente: txt(c.cliente), leadId: txt(c.lead_id), servicio: txt(c.servicio), estado: txt(c.estado) })),
    contestar: lista(d.contestar).map((c) => ({ leadId: txt(c.lead_id), nombre: txt(c.nombre), quedo: txt(c.quedo) })),
    sinAgendar: lista(d.sin_agendar).map((c) => ({ leadId: txt(c.lead_id), nombre: txt(c.nombre), que: txt(c.que), fecha: txt(c.fecha), hora: txt(c.hora) })),
    cifras: (d.cifras ?? {}) as Cifras,
    equipo: lista(d.equipo).map(deMiembro),
  };
}

function deMomento(v: unknown): MomentoDe | null {
  const m = v as Record<string, unknown> | null;
  if (!m || typeof m.estado !== 'string') return null;
  return { estado: m.estado as EstadoDaily, parte: (m.parte ?? {}) as Parte };
}

function deMiembro(m: Record<string, unknown>): Miembro {
  const ayer = m.ayer as Record<string, unknown> | null;
  const a = deMomento(ayer);
  return {
    id: txt(m.id),
    nombre: txt(m.nombre) || 'Alguien del equipo',
    conDaily: m.con_daily === true,
    inicio: deMomento(m.inicio),
    cierre: deMomento(m.cierre),
    ayer: a && ayer ? { ...a, fecha: txt(ayer.fecha) } : null,
    asignadas: lista(m.asignadas).map((t) => ({ id: txt(t.id), titulo: txt(t.titulo), cuando: txt(t.cuando) || null, hecho: t.hecho === true })),
  };
}

const FALTA_0057 = 'Falta un paso en la base para el equipo: correr modules/datos/sql/0057_mia_equipo.sql.';

/** Le deja un post-it en el día a alguien del equipo (solo dueño o admin). Devuelve el error en palabras. */
export async function asignarTarea(companyId: string, para: string, titulo: string, cuando: Date | null): Promise<string | null> {
  const { error } = await supabase().rpc('mia_tarea_asignar', {
    p_company: companyId,
    p_para: para,
    p_titulo: titulo,
    p_cuando: cuando ? cuando.toISOString() : null,
  });
  if (!error) return null;
  return error.code === 'PGRST202' || error.code === '42883' ? FALTA_0057 : error.message;
}

/**
 * Encender o apagar la daily y a Mia para alguien del equipo (datos 0060). El dueño y el admin,
 * a cualquiera; cada persona, la suya. Apagada = no le llega nada (ni avisos ni lo que propone Mia),
 * y lo de sus contactos va al dueño y al admin. Devuelve el error en palabras, o null.
 */
export async function ponerActiva(companyId: string, persona: string, activa: boolean): Promise<string | null> {
  const { error } = await supabase().rpc('mia_jornada_poner_activa', { p_company: companyId, p_user: persona, p_activa: activa });
  if (!error) return null;
  if (error.code === 'PGRST202' || error.code === '42883') return 'Falta un paso en la base: correr modules/datos/sql/0060_mia_equipo_por_defecto.sql.';
  if (/sin_permiso/.test(error.message)) return 'Solo el dueño o un administrador cambia la daily de otra persona.';
  if (/bloqueada/.test(error.message)) return 'Tu daily la apagó el dueño o un administrador: solo ellos la vuelven a encender.';
  return error.message;
}

/** Datos 0061: si el WhatsApp de Mia está encendido para el negocio. null = no se sabe (falta la 0061). */
export async function whatsappActivo(companyId: string): Promise<boolean | null> {
  const { data, error } = await supabase().rpc('mia_whatsapp_activo', { p_company: companyId });
  return error ? null : data === true;
}

export async function quitarAsignada(id: string): Promise<string | null> {
  const { data, error } = await supabase().rpc('mia_tarea_asignada_quitar', { p_id: id });
  if (error) return error.code === 'PGRST202' || error.code === '42883' ? FALTA_0057 : error.message;
  return data === true ? null : 'Ya la hizo o ya no está.';
}

export async function terminarDaily(companyId: string, momento: Momento, parte: Parte): Promise<string | null> {
  const { error } = await supabase().rpc('mia_daily_terminar', { p_company: companyId, p_momento: momento, p_parte: parte });
  return error ? (faltaSql(error) ? FALTA_SQL : error.message) : null;
}

export async function guardarJornada(companyId: string, usuario: string, j: Jornada): Promise<string | null> {
  const { error } = await supabase()
    .from('mia_jornada')
    .upsert(
      {
        company_id: companyId,
        auth_user_id: usuario,
        activa: j.activa,
        momentos: j.momentos,
        hora_inicio: j.horaInicio,
        hora_cierre: j.horaCierre,
        dias: [...new Set(j.dias)].sort(),
        push: j.push,
        whatsapp: j.whatsapp,
        recordar_min: j.recordarMin,
        espera_min: j.esperaMin,
        modo_aprobacion: j.modoAprobacion,
        pausadas: j.pausadas,
      },
      { onConflict: 'company_id,auth_user_id' },
    );
  if (!error) return null;
  if (faltaSql(error)) return FALTA_SQL;
  if (/hora_inicio < hora_cierre|mia_jornada_check\b/.test(error.message)) return 'El cierre tiene que ser después del inicio.';
  if (/recordar_min < espera_min|mia_jornada_check1/.test(error.message)) return 'El recordatorio tiene que llegar antes de que la deje pasar.';
  if (/whatsapp/.test(error.message)) return 'Revisa el número de WhatsApp: con código de país, por ejemplo 51 987 654 321.';
  return error.message;
}

/** Un celular escrito como sea → cifras con código de país (Perú por defecto), o null. */
export function telefonoWhatsapp(v: string): string | null {
  const d = v.replace(/\D/g, '');
  if (/^9\d{8}$/.test(d)) return `51${d}`;
  return /^\d{8,15}$/.test(d) ? d : null;
}

/** Antes de las 2 de la tarde es el inicio; después, el cierre. */
export function momentoAhora(): Momento {
  const h = new Date(Date.now() - 5 * 3600_000).getUTCHours();
  return h < 14 ? 'inicio' : 'cierre';
}

/* ── Lo que Mia hizo o propone (datos 0055) ─────────────────────────────── */

export type Regla = 'R1' | 'R2' | 'R3' | 'R4' | 'R5' | 'R6';
export interface Propuesta {
  id: string;
  regla: Regla;
  tipo: 'postit' | 'mover' | 'etapa' | 'mensaje';
  leadId: string | null;
  /** R4: el seguimiento que redactó Mia (0056). */
  texto: string;
  /** Qué, sin verbo: «Demo con Nancy · mié 23 dic, 6 p. m.». */
  titulo: string;
  motivo: string;
  critica: boolean;
  estado: 'pendiente' | 'hecha' | 'aceptada' | 'descartada' | 'deshecha' | 'vencida';
  /** Va primero (datos 0058): de provincia, negocio nuevo, o la subió alguien a mano. */
  prioridad: boolean;
  /** Por qué, en palabras («Provincia (Piura) · negocio nuevo, abrió nov 2025»); '' si la subieron a mano o no va primero. */
  marca: string;
  /** Dónde está el contacto, «departamento / provincia / distrito», o ''. */
  lugar: string;
  apertura: string;
}

/** Sin la 0055 devuelve [] (la daily sigue sirviendo sin las reglas). */
export async function leerPropuestas(companyId: string): Promise<Propuesta[]> {
  const { data, error } = await supabase().rpc('mia_propuestas_leer', { p_company: companyId });
  if (error || !Array.isArray(data)) return [];
  return (data as Record<string, unknown>[]).map((p) => ({
    id: txt(p.id),
    regla: txt(p.regla) as Regla,
    tipo: txt(p.tipo) as Propuesta['tipo'],
    leadId: txt(p.lead_id) || null,
    texto: txt(p.texto),
    titulo: txt(p.titulo),
    motivo: txt(p.motivo),
    critica: p.critica === true,
    estado: txt(p.estado) as Propuesta['estado'],
    // Sin la 0058 no vienen: nada va primero y la daily sigue igual.
    prioridad: p.prioridad === true,
    marca: marcaDe({ lugar: txt(p.lugar), apertura: txt(p.apertura) }),
    lugar: txt(p.lugar),
    apertura: txt(p.apertura),
  }));
}

/** Subir o bajar una de la cola (datos 0058). null si salió bien; si no, el motivo en palabras. */
export async function priorizarPropuesta(id: string, si: boolean): Promise<string | null> {
  const { data, error } = await supabase().rpc('mia_propuesta_priorizar', { p_id: id, p_si: si });
  if (error) return faltaLa0058(error) ? 'Falta preparar la base para esto (datos 0058).' : error.message;
  return data === true ? null : 'Esa ya no está pendiente.';
}

/** Agregar un seguimiento a la cola (datos 0058): queda en la daily y sale con «Enviar por WhatsApp». */
export async function agregarSeguimiento(companyId: string, leadId: string, texto: string, prioridad: boolean): Promise<'agregado' | 'actualizado' | string> {
  const { data, error } = await supabase().rpc('mia_seguimiento_agregar', { p_company: companyId, p_lead: leadId, p_texto: texto, p_motivo: '', p_prioridad: prioridad });
  if (error) {
    if (faltaLa0058(error)) return 'Falta preparar la base para esto (datos 0058).';
    if (/sin_permiso/.test(error.message)) return 'Ese contacto no es tuyo: lo agrega su responsable, el dueño o el administrador.';
    if (/texto_vacio/.test(error.message)) return 'El mensaje está vacío.';
    return error.message;
  }
  const r = txt(data);
  if (r === 'descartado') return 'Ese contacto está en «No le interesa» (o es un bot): no entra a la cola.';
  if (r === 'sin_contacto') return 'Ese contacto no está en este negocio.';
  return r;
}

const faltaLa0058 = (e: { code?: string; message?: string }) =>
  e.code === 'PGRST202' || /mia_propuesta_priorizar|mia_seguimiento_agregar/.test(e.message ?? '');

export async function decidirPropuesta(id: string, accion: 'aceptar' | 'descartar' | 'deshacer'): Promise<Propuesta['estado'] | string> {
  const { data, error } = await supabase().rpc('mia_propuesta_decidir', { p_id: id, p_accion: accion });
  if (error) return error.message;
  return txt(data) as Propuesta['estado'];
}

/** La frase de cada una, según lo que pasó: «Te agendé …» o «¿Te agendo …?». */
export function frasePropuesta(p: Propuesta): string {
  const hecha = p.estado === 'hecha' || p.estado === 'aceptada';
  switch (p.regla) {
    case 'R1':
      return hecha ? `Te agendé: ${p.titulo}` : `¿Te agendo «${p.titulo}»?`;
    case 'R2':
      return hecha ? `Te dejé para ahora: ${p.titulo}` : `¿Te dejo «${p.titulo}» para ahora?`;
    case 'R3':
      return hecha ? `Te dejé para hoy: ${p.titulo}` : `¿Te dejo «${p.titulo}» para hoy?`;
    case 'R4':
      return hecha ? `Enviaste el seguimiento a ${p.titulo}` : `Seguimiento para ${p.titulo}`;
    case 'R5':
      return hecha ? `Descartaste a ${p.titulo}` : `¿Descarto a ${p.titulo}?`;
    case 'R6':
      return hecha ? `Pasé a hoy: ${p.titulo}` : `¿Paso «${p.titulo}» a hoy?`;
    default:
      return p.titulo;
  }
}
