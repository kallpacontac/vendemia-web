'use client';

/**
 * «Mi rutina»: configurar el día dictándolo (la idea del 19-dic, avisos 0009).
 *
 * Se cuenta la semana normal («de lunes a sábado abro a las 9, los viernes pago
 * a los chicos») y queda como rutina: cada noche la base crea los post-its del
 * día siguiente, con su aviso. Aquí se ve, se corrige (días, hora) y se quita.
 */
import { useCallback, useEffect, useState } from 'react';
import { Trash2, X } from 'lucide-react';
import { FALTA_RUTINA, NOMBRE_TIPO, guardarRutina, leerRutina, type ItemRutina } from '@/lib/panel/operador/tareas';
import { rangoHoras, type EstadoGoogle } from '@/lib/panel/dia/evento';
import Captura, { DiasDeSemana, diasTexto } from './Captura';

export default function Rutina({
  companyId,
  usuario,
  google,
  alCambiar,
  alCerrar,
}: {
  companyId: string;
  usuario: string;
  google: EstadoGoogle | null;
  /** Cambió la rutina: Mi día vuelve a leer los post-its. */
  alCambiar: () => void;
  alCerrar: () => void;
}) {
  const [items, setItems] = useState<ItemRutina[] | null>(null);
  const [editados, setEditados] = useState<ItemRutina[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);

  const leer = useCallback(async () => {
    const r = await leerRutina(companyId);
    if (typeof r === 'string') setError(r);
    else {
      setError(null);
      setItems(r);
      setEditados(null);
    }
  }, [companyId]);
  useEffect(() => {
    void leer();
  }, [leer]);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && alCerrar();
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [alCerrar]);

  const lista = editados ?? items ?? [];
  const ordenada = [...lista].sort((a, b) => (a.hora ?? '99').localeCompare(b.hora ?? '99') || a.titulo.localeCompare(b.titulo));
  const cambiar = (id: string, c: Partial<ItemRutina>) => setEditados(lista.map((x) => (x.id === id ? { ...x, ...c } : x)));

  const guardar = async () => {
    if (!editados) return;
    setOcupado(true);
    const e = await guardarRutina(companyId, usuario, editados);
    setOcupado(false);
    if (e) setError(e);
    else {
      alCambiar();
      void leer();
    }
  };

  return (
    <div className="dia-velo" onClick={alCerrar}>
      <section className="dia-cierre dia-rutina" role="dialog" aria-label="Mi rutina" onClick={(e) => e.stopPropagation()}>
        <button className="dia-cierre__x" onClick={alCerrar} aria-label="Cerrar">
          <X size={16} />
        </button>
        <p className="dia-eyebrow">Mi rutina</p>
        <h2>Lo que haces cada semana, dicho una vez.</h2>
        <p className="dia-cierre__texto">
          Cada noche aparecen los post-its del día siguiente, con su aviso. Si un día no toca, bórralo del tablero: no vuelve a salir.
        </p>

        {error === FALTA_RUTINA ? (
          <p className="dia-captura__nota dia-captura__nota--mal">{error}</p>
        ) : (
          <>
            <Captura
              companyId={companyId}
              usuario={usuario}
              google={google}
              modo="rutina"
              alGuardar={() => alCambiar()}
              alRutina={() => {
                alCambiar();
                void leer();
              }}
            />
            {error && <p className="dia-captura__nota dia-captura__nota--mal">{error}</p>}

            {items === null ? (
              <p className="dia-cierre__texto">Leyendo tu rutina…</p>
            ) : ordenada.length === 0 ? (
              <p className="dia-rutina__vacia">Todavía no hay nada. Dicta arriba cómo es tu semana y lo ordeno.</p>
            ) : (
              <ul className="dia-rutina__lista">
                {ordenada.map((i) => (
                  <li key={i.id} className={`op-postit--${i.color}`}>
                    <div className="dia-rutina__cab">
                      <b>{i.titulo}</b>
                      <button
                        onClick={() => setEditados(lista.filter((x) => x.id !== i.id))}
                        aria-label={`Quitar «${i.titulo}» de la rutina`}
                        title="Quitar de la rutina"
                      >
                        <Trash2 size={14} strokeWidth={1.6} />
                      </button>
                    </div>
                    <p className="dia-rutina__cuando">
                      {diasTexto(i.dias)}
                      {i.hora ? ` · ${rangoHoras(i.hora, i.tipo !== 'tarea' ? i.duracionMin : null)}` : ''}
                      {i.tipo !== 'tarea' ? ` · ${NOMBRE_TIPO[i.tipo]}` : ''}
                    </p>
                    <div className="dia-rutina__editar">
                      <DiasDeSemana dias={i.dias} cambiar={(dias) => cambiar(i.id, { dias })} />
                      <input
                        type="time"
                        step={300}
                        value={i.hora ?? ''}
                        onChange={(e) => cambiar(i.id, { hora: e.target.value || null, avisoMin: e.target.value ? i.avisoMin ?? 10 : null })}
                        aria-label="Hora"
                      />
                    </div>
                  </li>
                ))}
              </ul>
            )}
            {editados && (
              <div className="dia-cierre__btns">
                <button className="dia-btn dia-btn--tinta" onClick={() => void guardar()} disabled={ocupado}>
                  {ocupado ? 'Guardando…' : 'Guardar cambios'}
                </button>
                <button className="dia-btn" onClick={() => setEditados(null)} disabled={ocupado}>
                  Deshacer
                </button>
              </div>
            )}
          </>
        )}
      </section>
    </div>
  );
}
