/**
 * Las reuniones, llamadas y eventos de «Mi día» en Google Calendar (navegador).
 *
 * El mismo camino que usa Mia (/api/asistente/evento): invita por correo, crea el
 * Meet si se pide y no duplica (la clave es el id del post-it). El aviso lo da el
 * panel, así que Google no avisa otra vez.
 */
import { supabase } from '@/lib/supabase/client';
import { DURACION_TIPO, cambiarTarea, guardarTarea, type Tarea } from '@/lib/panel/operador/tareas';

export type EstadoGoogle = 'conectado' | 'sin_conectar' | 'no_disponible';

/** Solo el dueño o un administrador conectan el calendario del negocio. */
export async function estadoGoogle(companyId: string): Promise<EstadoGoogle> {
  const { data, error } = await supabase().rpc('gcal_panel', { p_company: companyId });
  if (error) return 'no_disponible';
  return (data as { conectado?: boolean } | null)?.conectado ? 'conectado' : 'sin_conectar';
}

/** 'YYYY-MM-DD HH:MM' + minutos, en hora de Lima. */
export function sumarMinutos(fecha: string, hora: string, min: number): string {
  const [h, m] = hora.split(':').map(Number);
  const total = h * 60 + m + min;
  const dias = Math.floor(total / 1440);
  const dia = dias ? new Date(Date.parse(`${fecha}T12:00:00Z`) + dias * 864e5).toISOString().slice(0, 10) : fecha;
  const r = total % 1440;
  return `${dia} ${String(Math.floor(r / 60)).padStart(2, '0')}:${String(r % 60).padStart(2, '0')}`;
}

/** «4:00–5:30 pm»: el rango corto, con am/pm una sola vez si no cambia. */
export function rangoHoras(hora: string, min: number | null): string {
  const doce = (hhmm: string) => {
    const [h, m] = hhmm.split(':').map(Number);
    return { t: `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')}`, ap: h < 12 ? 'am' : 'pm' };
  };
  const a = doce(hora);
  if (!min) return `${a.t} ${a.ap}`;
  const b = doce(sumarMinutos('2000-01-01', hora, min).slice(11));
  return a.ap === b.ap ? `${a.t}–${b.t} ${b.ap}` : `${a.t} ${a.ap}–${b.t} ${b.ap}`;
}

export interface ResultadoGoogle {
  status: 'ok' | 'sin_google' | 'sin_permiso' | 'error' | string;
  motivo?: string;
  tarea?: Tarea;
}

export async function llevarAGoogle(companyId: string, t: Tarea, meet: boolean): Promise<ResultadoGoogle> {
  if (!t.fecha || !t.hora) return { status: 'error', motivo: 'Ponle día y hora para llevarlo al calendario.' };
  const dura = t.duracionMin ?? DURACION_TIPO[t.tipo] ?? 30;
  const jwt = (await supabase().auth.getSession()).data.session?.access_token ?? '';
  const r = (await fetch('/api/asistente/evento', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${jwt}` },
    body: JSON.stringify({
      company_id: companyId,
      clave: `tarea:${t.id}`,
      titulo: t.titulo,
      descripcion: [t.detalle, 'Desde Mi día, en Vendemia.'].filter(Boolean).join('\n\n').slice(0, 2000),
      inicio: `${t.fecha} ${t.hora}`,
      fin: sumarMinutos(t.fecha, t.hora, dura),
      invitados: t.invitados,
      meet,
      aviso_google: null,
      ...(t.lugar ? { lugar: t.lugar } : {}),
    }),
  })
    .then((x) => x.json())
    .catch(() => ({ status: 'error' }))) as { status: string; meet?: string; enlace?: string; motivo?: string };
  if (r.status !== 'ok') return { status: r.status, motivo: r.motivo };
  // 409 de Google (ya estaba creado): no vuelven los enlaces; queda lo que había.
  if (!r.enlace && !r.meet) return { status: 'ok', tarea: t };
  const g = await cambiarTarea(t, { googleEvento: r.enlace ?? t.googleEvento, ...(r.meet ? { enlace: r.meet } : {}) });
  return { status: 'ok', tarea: typeof g === 'string' ? { ...t, googleEvento: r.enlace ?? t.googleEvento, enlace: r.meet ?? t.enlace } : g };
}

export const correoValido = (x: string) => /^[^\s@]{1,64}@[^\s@]{1,120}\.[a-z]{2,24}$/i.test(x.trim());

/**
 * Cambia los participantes: se guardan en el post-it y, si el evento ya está en
 * Google Calendar, se actualiza allí (los nuevos reciben la invitación con el Meet).
 */
export async function cambiarInvitados(companyId: string, t: Tarea, invitados: string[]): Promise<{ tarea: Tarea; aviso?: string; enGoogle?: boolean }> {
  const lista = [...new Set(invitados.map((e) => e.trim().toLowerCase()).filter(correoValido))].slice(0, 20);
  const g = await guardarTarea(companyId, {
    id: t.id,
    titulo: t.titulo,
    detalle: t.detalle,
    color: t.color,
    fecha: t.fecha,
    hora: t.hora,
    avisoMin: t.avisoMin,
    leadId: t.leadId,
    invitados: lista,
  });
  if (typeof g === 'string') return { tarea: t, aviso: g };
  if (!t.googleEvento) return { tarea: g };
  const jwt = (await supabase().auth.getSession()).data.session?.access_token ?? '';
  const r = (await fetch('/api/asistente/evento/invitados', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${jwt}` },
    body: JSON.stringify({ company_id: companyId, clave: `tarea:${t.id}`, invitados: lista }),
  })
    .then((x) => x.json())
    .catch(() => ({ status: 'error' }))) as ResultadoGoogle;
  if (r.status === 'ok') return { tarea: g, enGoogle: true };
  if (r.status === 'no_existe') return { tarea: g, aviso: 'El evento ya no está en tu Google Calendar (¿lo borraste allí?). Los participantes quedaron guardados aquí.' };
  return { tarea: g, aviso: `${motivoGoogle(r)} Los participantes quedaron guardados aquí.` };
}

export const motivoGoogle = (r: ResultadoGoogle): string =>
  r.status === 'sin_google'
    ? 'Google Calendar no está conectado: conéctalo en Configuración → Google Calendar.'
    : r.status === 'sin_permiso'
      ? 'Solo el dueño o un administrador pueden usar el calendario del negocio.'
      : r.motivo ?? 'Google Calendar no respondió. El post-it quedó igual.';
