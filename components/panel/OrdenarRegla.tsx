'use client';

/**
 * ══════════════════════════════════════════════════════════════════════════
 * ORDENAR PARA MIA · una indicación escrita como sale → una regla clara
 * ══════════════════════════════════════════════════════════════════════════
 *
 * Va dentro de «Reglas y política» (Configuración), debajo de las reglas. Idea
 * de Alvaro (5-dic-2026): «si el usuario digita algo no muy preciso para la IA,
 * un conversor con un botón para aplicarlo al formato de la IA».
 *
 * El dueño escribe la indicación, la IA del bot la devuelve como regla (comando
 * `ordenar_reglas`, bot services/ordenar-reglas) y aquí se ve antes de tocar
 * nada. «Aplicar» solo cambia el texto de las reglas en el formulario: se guarda
 * con el Guardar de siempre, así que nada llega a Mia sin que el dueño lo vea.
 *
 * Si la indicación trata de lo mismo que una regla que ya está, la IA dice cuál
 * y «Aplicar» la sustituye en vez de duplicarla con otra que la contradiga.
 *
 * La IA vive en el bot: con el bot apagado no hay conversor (se dice).
 */
import { useState } from 'react';
import { Sparkles } from 'lucide-react';
import { useSesion } from './Sesion';
import { BotNoResponde, encolar, type ReglaOrdenada } from '@/lib/supabase/commands';

/** Dónde empieza y acaba la regla N (de su línea «N. …» a la siguiente «M. …»), o null. */
function tramoDeRegla(lineas: string[], n: number): [number, number] | null {
  const ini = lineas.findIndex((l) => new RegExp(`^\\s*${n}[.)]\\s`).test(l));
  if (ini < 0) return null;
  let fin = ini + 1;
  while (fin < lineas.length && !/^\s*\d+[.)]\s/.test(lineas[fin])) fin++;
  return [ini, fin];
}

/** Las reglas con la nueva puesta: en el sitio de la que sustituye, o al final con el número siguiente. */
export function aplicarRegla(reglas: string, r: ReglaOrdenada): string {
  const lineas = reglas.replace(/\s+$/, '').split('\n');
  const tramo = r.reemplaza ? tramoDeRegla(lineas, r.reemplaza) : null;
  if (tramo) {
    lineas.splice(tramo[0], tramo[1] - tramo[0], `${r.reemplaza}. ${r.regla}`);
    return lineas.join('\n');
  }
  const numeros = lineas.map((l) => /^\s*(\d+)[.)]\s/.exec(l)?.[1]).filter(Boolean).map(Number);
  const nueva = numeros.length ? `${Math.max(...numeros) + 1}. ${r.regla}` : r.regla;
  return reglas.trim() ? `${reglas.replace(/\s+$/, '')}\n${nueva}` : nueva;
}

export default function OrdenarRegla({
  reglas,
  alAplicar,
  asistente = 'Mia',
}: {
  reglas: string;
  alAplicar: (nuevas: string) => void;
  asistente?: string;
}) {
  const { companyId } = useSesion();
  const [indicacion, setIndicacion] = useState('');
  const [pensando, setPensando] = useState(false);
  const [propuesta, setPropuesta] = useState<ReglaOrdenada | null>(null);
  const [error, setError] = useState('');

  async function ordenar() {
    if (!companyId || indicacion.trim().length < 3 || pensando) return;
    setPensando(true);
    setError('');
    setPropuesta(null);
    try {
      const r = await encolar<ReglaOrdenada>(companyId, 'ordenar_reglas', { indicacion: indicacion.trim(), reglas }, 45_000);
      if (r?.regla) setPropuesta({ regla: r.regla, reemplaza: r.reemplaza ?? null, avisos: r.avisos ?? [] });
      else setError('No llegó la propuesta. Vuelve a intentarlo.');
    } catch (e) {
      setError(
        e instanceof BotNoResponde
          ? `${asistente} no responde: para ordenar una regla tiene que estar encendida. Vuelve a intentarlo cuando lo esté.`
          : e instanceof Error ? e.message : 'No se pudo ordenar.',
      );
    } finally {
      setPensando(false);
    }
  }

  function aplicar() {
    if (!propuesta) return;
    alAplicar(aplicarRegla(reglas, propuesta));
    setPropuesta(null);
    setIndicacion('');
  }

  return (
    <div className="full" style={{ border: '1px dashed var(--line, #e5e5e5)', borderRadius: 10, padding: 12 }}>
      <label className="field-label" htmlFor="ordenar-indicacion">
        <Sparkles size={13} style={{ verticalAlign: -2 }} /> Nueva indicación para {asistente}
      </label>
      <textarea
        id="ordenar-indicacion"
        className="textarea"
        style={{ minHeight: 56 }}
        placeholder="Escríbela como te salga. Ej.: «no digas q despues sube el precio, mejor q lo vea en la demo»"
        value={indicacion}
        onChange={(e) => setIndicacion(e.target.value)}
      />
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 8 }}>
        <button type="button" className="btn btn-ghost" disabled={pensando || indicacion.trim().length < 3} onClick={() => void ordenar()}>
          {pensando ? 'Ordenando…' : `Ordenar para ${asistente}`}
        </button>
        <small className="muted" style={{ fontSize: 11.5 }}>No cambia nada hasta que lo apliques y guardes.</small>
      </div>
      {error && <p className="muted" style={{ color: 'var(--danger, #c0392b)', marginTop: 8 }}>{error}</p>}
      {propuesta && (
        <div style={{ marginTop: 10, background: 'var(--brand-soft, #fff4ee)', borderRadius: 8, padding: 10 }}>
          <b style={{ fontSize: 12.5 }}>
            {propuesta.reemplaza ? `Así quedaría la regla ${propuesta.reemplaza} (sustituye a la actual):` : 'Así quedaría, como regla nueva al final:'}
          </b>
          <p style={{ whiteSpace: 'pre-wrap', margin: '6px 0', fontSize: 13 }}>{propuesta.regla}</p>
          {propuesta.avisos.length > 0 && (
            <ul className="muted" style={{ fontSize: 12, margin: '6px 0 0 16px' }}>
              {propuesta.avisos.map((a) => <li key={a}>{a}</li>)}
            </ul>
          )}
          <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
            <button type="button" className="btn btn-primary" onClick={aplicar}>Aplicar a las reglas</button>
            <button type="button" className="btn btn-ghost" onClick={() => setPropuesta(null)}>Descartar</button>
          </div>
        </div>
      )}
    </div>
  );
}
