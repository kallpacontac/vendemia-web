/**
 * ══════════════════════════════════════════════════════════════════════════
 * LAS RESPUESTAS GUARDADAS DE MIA · «lo de hoy», sin volver a preguntar
 * ══════════════════════════════════════════════════════════════════════════
 *
 * 19-dic-2026, Alvaro: «que se cachee lo de hoy durante un tiempo… no 24 h,
 * porque puede cambiar durante la jornada, pero por 4 horas».
 *
 * «¿Qué hago hoy?» son dos llamadas a la IA y unos segundos. Si se vuelve a
 * preguntar lo mismo, Mia enseña la respuesta guardada con «de hace 1 h ·
 * Actualizar» en vez de volver a pensarla.
 *
 * Se guarda una respuesta solo si:
 *   · es una CONSULTA: no trajo ninguna tarjeta para confirmar (una acción
 *     nunca se repite desde lo guardado);
 *   · terminó bien.
 *
 * Vale mientras:
 *   · no pasen DURA_CACHE (4 h);
 *   · siga siendo el mismo día en Lima (el plan de ayer no sirve hoy);
 *   · no se haya cambiado nada desde Mia o desde «Mi día»: confirmar una
 *     tarjeta o tocar un post-it borra todas las guardadas del negocio
 *     (olvidarCacheMia), porque la respuesta ya no sería verdad.
 *
 * Dónde: localStorage de ESTE navegador, por negocio y por persona. Lleva lo
 * mismo que se ve en pantalla (nombres de contactos, sus pendientes); por eso
 * dura poco y se borra al cambiar algo. «Actualizar» pregunta de nuevo.
 */

export const DURA_CACHE = 4 * 3600_000;
/** Una respuesta más grande no se guarda: no vale la pena llenar el almacenamiento. */
const MAX_BYTES = 200_000;
const PREFIJO = 'mia:respuesta:';

const hoyLima = () => new Date(Date.now() - 5 * 3600_000).toISOString().slice(0, 10);

/** «¿Qué hago hoy?», «que hago hoy» y «Qué hago hoy.» son la misma pregunta. */
export function normalizar(q: string): string {
  return q
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[¿?¡!.,;:«»"'()]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const clave = (companyId: string, usuario: string, q: string) => `${PREFIJO}${companyId}:${usuario}:${normalizar(q)}`;

export interface Guardada<V> {
  at: number;
  dia: string;
  /** El tramo del historial de esa pregunta (pregunta, herramientas, respuesta), para que las siguientes tengan contexto. */
  segmento: unknown[];
  /** Lo que se vio en pantalla, sin ids. */
  vista: V[];
}

export function leerGuardada<V>(companyId: string, usuario: string, q: string): Guardada<V> | null {
  if (!usuario || typeof localStorage === 'undefined') return null;
  const k = clave(companyId, usuario, q);
  try {
    const g = JSON.parse(localStorage.getItem(k) ?? 'null') as Guardada<V> | null;
    if (!g) return null;
    if (Date.now() - g.at > DURA_CACHE || g.dia !== hoyLima() || !Array.isArray(g.segmento) || !Array.isArray(g.vista)) {
      localStorage.removeItem(k);
      return null;
    }
    return g;
  } catch {
    return null;
  }
}

export function guardarRespuesta<V>(companyId: string, usuario: string, q: string, segmento: unknown[], vista: V[]) {
  if (!usuario || typeof localStorage === 'undefined') return;
  try {
    const texto = JSON.stringify({ at: Date.now(), dia: hoyLima(), segmento, vista } satisfies Guardada<V>);
    if (texto.length <= MAX_BYTES) localStorage.setItem(clave(companyId, usuario, q), texto);
  } catch {
    /* sin espacio o modo privado: se vuelve a preguntar, nada más */
  }
}

/** Algo cambió (se confirmó una tarjeta, se tocó un post-it): las guardadas del negocio ya no valen. Sin negocio, todas. */
export function olvidarCacheMia(companyId?: string) {
  if (typeof localStorage === 'undefined') return;
  try {
    const prefijo = companyId ? `${PREFIJO}${companyId}:` : PREFIJO;
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i);
      if (k?.startsWith(prefijo)) localStorage.removeItem(k);
    }
  } catch {
    /* nada que borrar */
  }
}

/** 3 → «hace un momento»; 80 → «hace 1 h 20 min». */
export function haceMinutos(at: number, ahora = Date.now()): string {
  const m = Math.max(0, Math.round((ahora - at) / 60_000));
  if (m < 2) return 'hace un momento';
  if (m < 60) return `hace ${m} min`;
  const h = Math.floor(m / 60);
  return `hace ${h} h${m % 60 ? ` ${m % 60} min` : ''}`;
}
