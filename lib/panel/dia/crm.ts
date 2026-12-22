/**
 * «Mi día» ↔ el CRM (navegador).
 *
 * El CRM es DÓNDE está cada cliente (su conversación, su etapa, su próximo paso);
 * «Mi día» es QUÉ haces tú y CUÁNDO. Para que no se dupliquen ni se pierdan:
 *
 *   · El próximo paso que pones a mano en un contacto (datos 0044) sale en «Mi día»
 *     el día que vence, como una tarjeta más. No se copia: sigue viviendo en el CRM
 *     (moverla cambia su vencimiento, «Hecho» la quita; ver cambiarTarea).
 *   · Su descripción es «Lo que quedó» en esa conversación (datos 0053), que ya
 *     escribe la IA: no se genera nada nuevo.
 *   · Si ya hay un post-it sin hacer de ese contacto (lo creó Mia, la daily o una
 *     regla de la 0055), el paso no se repite.
 *   · De cualquier post-it con contacto se abre su conversación.
 */
import { supabase } from '@/lib/supabase/client';
import { contactosDeTodos, marcarContacto } from '@/lib/panel/bandeja';
import type { Tarea, TipoTarea } from '@/lib/panel/operador/tareas';

export const alChat = (leadId: string) => `/panel/mensajes?lead=${encodeURIComponent(leadId)}`;

const fechaLima = (iso: string) => new Date(Date.parse(iso) - 5 * 3600_000).toISOString().slice(0, 10);

/** «Llamar» → llamada, «Reunión»/«visita»/«demo» → reunión. Lo demás, tarea. */
function tipoDelPaso(texto: string): TipoTarea {
  if (/^\s*(llamar|llamada|marcar)/i.test(texto)) return 'llamada';
  if (/reuni[oó]n|visita|demo\b|juntarnos/i.test(texto)) return 'reunion';
  return 'tarea';
}

const lineaQuedo = (q: { quedo: string; pendiente_de?: string }) =>
  `Lo que quedó: ${q.quedo}${q.pendiente_de === 'nosotros' ? '\nTe toca a ti.' : q.pendiente_de === 'cliente' ? '\nEsperas su respuesta.' : ''}`;

interface Quedo {
  lead_id: string;
  quedo: string;
  pendiente_de?: string;
}

async function nombresYQuedo(companyId: string, ids: string[]): Promise<{ nombres: Map<string, string>; quedo: Map<string, Quedo> }> {
  if (!ids.length) return { nombres: new Map(), quedo: new Map() };
  const sb = supabase();
  const [l, q] = await Promise.all([
    sb.from('leads').select('id, name, phone').eq('company_id', companyId).in('id', ids),
    sb.rpc('crm_quedo_leer', { p_company: companyId, p_leads: ids }),
  ]);
  const nombres = new Map(((l.data ?? []) as { id: string; name: string | null; phone: string | null }[]).map((x) => [x.id, (x.name || x.phone || '').trim()]));
  const quedo = new Map(((q.error ? [] : q.data ?? []) as Quedo[]).map((x) => [x.lead_id, x]));
  return { nombres, quedo };
}

/**
 * Los próximos pasos del CRM que te tocan: los tuyos y, si eres el dueño, los que
 * no tienen responsable. Sin la 0044 o sin permiso, ninguno (no falla).
 */
export async function pasosDelCrm(companyId: string, usuario: string, esDueno: boolean, tareas: Tarea[]): Promise<Tarea[]> {
  const todos = await contactosDeTodos(companyId).catch(() => new Map());
  const conPost = new Set(tareas.filter((t) => !t.hecha && t.leadId).map((t) => t.leadId as string));
  // Mia, al crear un post-it de un contacto, le pone ese mismo paso en el CRM. Si
  // el post-it ya está hecho, el paso también: se quita allá y no vuelve a salir.
  const hechos = tareas.filter((t) => t.hecha && t.leadId);
  const mismo = (titulo: string, paso: string) => {
    const p = paso.replace(/…$/, '').trim().toLowerCase();
    return p.length > 3 && titulo.toLowerCase().startsWith(p);
  };
  const mios = [...todos.entries()].filter(([clave, c]) => {
    if (!c.paso || !(c.responsable === usuario || (!c.responsable && esDueno))) return false;
    const lead = clave.replace(/^lead:/, '');
    if (conPost.has(lead)) return false;
    if (hechos.some((t) => t.leadId === lead && mismo(t.titulo, c.paso!.texto))) {
      void marcarContacto(companyId, clave, { paso: null });
      return false;
    }
    return true;
  });
  if (!mios.length) return [];
  const ids = mios.map(([clave]) => clave).filter((c) => c.startsWith('lead:')).map((c) => c.slice(5));
  const { nombres, quedo } = await nombresYQuedo(companyId, ids).catch(() => ({ nombres: new Map<string, string>(), quedo: new Map<string, Quedo>() }));

  return mios.map(([clave, c]) => {
    const leadId = clave.startsWith('lead:') ? clave.slice(5) : null;
    const nombre = (leadId ? nombres.get(leadId) : clave.replace(/^correo:/, '')) || 'un contacto';
    const q = leadId ? quedo.get(leadId) : undefined;
    const paso = c.paso!;
    return {
      id: `crm:${clave}`,
      titulo: `${paso.texto} · ${nombre}`.slice(0, 120),
      detalle: q ? lineaQuedo(q) : '',
      color: 'azul',
      fecha: fechaLima(paso.vence),
      hora: null,
      avisoMin: null,
      leadId,
      invitados: [],
      googleEvento: null,
      hecha: false,
      hechaEl: null,
      orden: null,
      columna: null,
      adjuntos: [],
      tipo: tipoDelPaso(paso.texto),
      duracionMin: null,
      lugar: null,
      enlace: null,
      deRutina: false,
      crm: { companyId, clave, leadId, nombre, paso: paso.texto, vence: paso.vence, quedo: q?.quedo ?? null },
    } satisfies Tarea;
  });
}

/** Para la ficha de un post-it con contacto: su nombre y lo que quedó en el chat. */
export async function contactoDe(companyId: string, leadId: string): Promise<{ nombre: string; quedo: string | null }> {
  const { nombres, quedo } = await nombresYQuedo(companyId, [leadId]).catch(() => ({ nombres: new Map<string, string>(), quedo: new Map<string, Quedo>() }));
  const q = quedo.get(leadId);
  return { nombre: nombres.get(leadId) || 'Contacto', quedo: q ? lineaQuedo(q) : null };
}
