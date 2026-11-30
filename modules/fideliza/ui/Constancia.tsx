'use client';

/**
 * Promociones › «Para que vuelvan»: RACHA SEMANAL y CERCA DE SU NIVEL (sql/0031, 30-nov-2026).
 *
 * Alvaro, para Kallpa: «algo realista y alcanzable; una persona vendría 3 veces». El público no
 * son deportistas: gente que quiere desestresarse, exigirse un poco y bajar unos kilos. Por eso la
 * meta de fábrica es 3 por semana, con un comodín al mes, y los textos animan sin regañar.
 *
 *   · Racha: semanas seguidas con N visitas o más (lunes a domingo). Va DENTRO del aviso de cada
 *     sello («Semana cumplida ✅ Racha: 4 semanas») y el cron de las 9:00 avisa si está en riesgo
 *     (le quedan justo los días que necesita) o, los lunes, si se cortó o se usó el comodín.
 *   · Nivel cerca: solo con niveles del mes. Cuando le faltan pocas visitas y aún llega a tiempo.
 *   · Días de atención: para contar «los días que quedan». De fábrica, lunes a sábado.
 * Como mucho 1 de estos avisos al día por persona y 3 por semana (lo impone la base).
 * Sin la 0031, no se enseña.
 */
import { useState } from 'react';
import { useAvisar } from '@/components/panel/Avisos';
import { accion, mensaje } from '@/modules/fideliza/cliente/api';
import { useFideliza } from '@/modules/fideliza/ui/Contexto';

const POR_SEMANA = [2, 3, 4];
const LETRAS = ['', 'L', 'M', 'M', 'J', 'V', 'S', 'D'];
const NOMBRES = ['', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado', 'domingo'];

export default function Constancia({ editable, niveles, siguienteNivel }: { editable: boolean; niveles: boolean; siguienteNivel: string | null }) {
  const { companyId, ajustes, recargar } = useFideliza();
  const avisar = useAvisar();
  const [ocupado, setOcupado] = useState<string | null>(null);
  if (!ajustes || !('constancia' in ajustes) || !companyId) return null;
  const c = ajustes.constancia ?? {};
  const racha = c.racha === true;
  const nivel = c.nivel === true;
  const meta = c.por_semana ?? 3;
  const dias = Array.isArray(c.dias) && c.dias.length ? c.dias : [1, 2, 3, 4, 5, 6];

  async function guardar(cambio: Record<string, unknown>, ok: string, que: string) {
    setOcupado(que);
    try {
      await accion('constancia.guardar', { companyId, datos: cambio });
      avisar(ok, 'ok');
      recargar();
    } catch (e) {
      const m = mensaje(e);
      avisar(/loyalty_constancia_guardar|function|schema cache/i.test(m) ? 'Falta instalar la actualización de la racha (sql 0031). Avisa a Vendemia.' : m, 'error');
    } finally {
      setOcupado(null);
    }
  }
  function alternarDia(d: number) {
    const nuevos = dias.includes(d) ? dias.filter((x) => x !== d) : [...dias, d].sort();
    if (!nuevos.length) return;
    void guardar({ dias: nuevos }, `Listo: ${dias.includes(d) ? 'cierras' : 'abres'} los ${NOMBRES[d]}.`, 'dias');
  }

  return (
    <>
      <li className={`fz-avisos__fila${racha ? '' : ' fz-avisos__fila--off'}`}>
        <div className="fz-avisos__cab">
          <div>
            <b>Racha semanal</b>
            <small>Cuenta las semanas seguidas que vienen {meta} {meta === 1 ? 'vez' : 'veces'} o más. Si una semana fallan, un comodín al mes la cubre.</small>
          </div>
          <button type="button" className={`toggle${racha ? ' on' : ''}`} role="switch" aria-checked={racha} aria-label="Racha semanal"
            disabled={!editable || ocupado === 'racha'}
            onClick={() => void guardar({ racha: !racha }, racha ? 'Apagado: Racha semanal.' : 'Prendido: Racha semanal. Sale sola.', 'racha')} />
        </div>
        <div className="fz-avisos__msg">
          <b>🔥 Racha: 4 semanas</b>
          <span>Semana cumplida ✅ Llevas 7 de 12 este mes. Te faltan 5 para {siguienteNivel || 'tu premio'}.</span>
        </div>
        <div className="fz-avisos__msg">
          <b>Tus 4 semanas siguen en pie</b>
          <span>Te faltan 2 visitas esta semana para no cortarla. ¿Hoy a las 7 p. m., como siempre?</span>
        </div>
        <div className="fz-avisos__pie">
          <div className="chip-tabs fz-avisos__dias" role="group" aria-label="Racha: visitas por semana">
            {POR_SEMANA.map((n) => (
              <button key={n} type="button" className={meta === n ? 'active' : ''} aria-pressed={meta === n}
                disabled={!editable || ocupado === 'meta'} onClick={() => void guardar({ por_semana: n }, `Listo: ${n} por semana.`, 'meta')}>
                {n} por semana
              </button>
            ))}
          </div>
          <small>Le llega al celular la visita que cumple la semana; las otras dicen «Esta semana: 2 de {meta}». Si su racha está por cortarse, se le avisa ese día. Si se corta, el lunes.</small>
        </div>
      </li>

      {niveles && (
        <li className={`fz-avisos__fila${nivel ? '' : ' fz-avisos__fila--off'}`}>
          <div className="fz-avisos__cab">
            <div>
              <b>Cerca de su nivel</b>
              <small>Cuando le faltan pocas visitas y todavía llega antes de fin de mes. Si ya no le da, no se le escribe.</small>
            </div>
            <button type="button" className={`toggle${nivel ? ' on' : ''}`} role="switch" aria-checked={nivel} aria-label="Cerca de su nivel"
              disabled={!editable || ocupado === 'nivel'}
              onClick={() => void guardar({ nivel: !nivel }, nivel ? 'Apagado: Cerca de su nivel.' : 'Prendido: Cerca de su nivel. Sale solo.', 'nivel')} />
          </div>
          <div className="fz-avisos__msg">
            <b>Te faltan 3 para tu siguiente nivel</b>
            <span>Llevas 9 este mes. Con 12 llegas a: {siguienteNivel || 'tu siguiente nivel'}. Quedan 5 días de atención.</span>
          </div>
          <div className="fz-avisos__pie">
            <small>Como mucho 2 veces por nivel al mes: cuando le quedan pocos días de margen y el último día posible.</small>
          </div>
        </li>
      )}

      {(racha || nivel) && (
        <li className="fz-avisos__fila">
          <div className="fz-avisos__cab">
            <div>
              <b>Días que atiendes</b>
              <small>Para contar «los días que quedan». Esos días, a las 9:00, salen estos avisos.</small>
            </div>
          </div>
          <div className="fz-avisos__pie">
            <div className="chip-tabs fz-avisos__dias" role="group" aria-label="Días de atención">
              {[1, 2, 3, 4, 5, 6, 7].map((d) => (
                <button key={d} type="button" className={dias.includes(d) ? 'active' : ''} aria-pressed={dias.includes(d)} aria-label={NOMBRES[d]}
                  title={NOMBRES[d]} disabled={!editable || ocupado === 'dias'} onClick={() => alternarDia(d)}>
                  {LETRAS[d]}
                </button>
              ))}
            </div>
            <small>Como mucho 1 de estos avisos al día por cliente y 3 por semana.</small>
          </div>
        </li>
      )}
    </>
  );
}
