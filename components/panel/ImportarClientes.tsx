'use client';

/**
 * «Importar» de Clientes: subir el Excel (o CSV) de clientes del negocio (datos 0045).
 *
 * Tres pasos en la misma ventana, cada uno con UNA acción:
 *   1 · Elegir archivo   (con una plantilla para quien no tiene uno ordenado)
 *   2 · Revisar          qué columna es cada dato (adivinado por el título), cuántos entran y
 *                        cuántos no y por qué, y una etiqueta opcional para todos
 *   3 · Resultado        nuevos, completados y las filas con problema
 *
 * Nunca pisa lo que ya tiene un cliente: solo rellena lo vacío y suma etiquetas.
 */
import { useRef, useState } from 'react';
import { FileUp, Upload, X } from 'lucide-react';
import { supabase } from '@/lib/supabase/client';
import { CAMPOS, adivinarColumnas, leerArchivo, prepararFilas, type Campo, type Columnas, type FilaImportar, type Tabla } from '@/lib/panel/importar';
import { telefono as comoTelefono } from '@/lib/panel/format';
import { descargarXlsx } from '@/lib/panel/xlsx';
import './importar-clientes.css';

type Paso = 'elegir' | 'revisar' | 'subiendo' | 'listo';
interface Resultado {
  nuevos: number;
  actualizados: number;
  errores: { fila: number; motivo: string }[];
}

const TANDA = 500;

function plantilla() {
  descargarXlsx('plantilla-clientes', [
    {
      nombre: 'Clientes',
      filas: [
        ['Nombre', 'Apellido', 'Celular', 'Correo', 'Cumpleaños', 'Etiquetas', 'Notas'],
        ['Carla', 'Díaz', '987654321', 'carla@correo.com', '24/12', 'VIP, Extensiones', 'Prefiere los sábados'],
      ],
      anchos: [16, 16, 14, 26, 12, 22, 30],
    },
  ]);
}

export default function ImportarClientes({ companyId, alTerminar }: { companyId: string; alTerminar: () => void }) {
  const [abierto, setAbierto] = useState(false);
  const [paso, setPaso] = useState<Paso>('elegir');
  const [tabla, setTabla] = useState<Tabla | null>(null);
  const [archivo, setArchivo] = useState('');
  const [col, setCol] = useState<Columnas | null>(null);
  const [etiqueta, setEtiqueta] = useState('');
  const [error, setError] = useState('');
  const [avance, setAvance] = useState(0);
  const [res, setRes] = useState<Resultado | null>(null);
  const input = useRef<HTMLInputElement>(null);

  function cerrar() {
    if (paso === 'subiendo') return;
    if (paso === 'listo') alTerminar();
    setAbierto(false);
    setPaso('elegir');
    setTabla(null);
    setCol(null);
    setEtiqueta('');
    setError('');
    setRes(null);
  }

  async function elegir(f: File | undefined) {
    if (!f) return;
    setError('');
    try {
      const t = await leerArchivo(f);
      if (!t.encabezados.length || !t.filas.length) throw new Error('El archivo está vacío.');
      setTabla(t);
      setArchivo(f.name);
      setCol(adivinarColumnas(t.encabezados));
      setPaso('revisar');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No pude leer ese archivo.');
    } finally {
      if (input.current) input.current.value = '';
    }
  }

  const prep = tabla && col ? prepararFilas(tabla, col, etiqueta) : null;
  const faltaNombre = prep ? prep.listas.filter((f) => !f.nombre).length : 0;
  const faltan = col ? CAMPOS.filter((c) => c.obligatorio && col[c.id] < 0) : [];

  async function importar() {
    if (!prep || !prep.listas.length) return;
    setPaso('subiendo');
    setAvance(0);
    const total: Resultado = { nuevos: 0, actualizados: 0, errores: [] };
    const tandas: FilaImportar[][] = [];
    for (let i = 0; i < prep.listas.length; i += TANDA) tandas.push(prep.listas.slice(i, i + TANDA));
    for (const [k, t] of tandas.entries()) {
      const { data, error: e } = await supabase().rpc('clientes_importar', { p_company: companyId, p_filas: t });
      if (e) {
        const falta = /clientes_importar|PGRST202|does not exist/i.test(`${e.code} ${e.message}`);
        setError(falta ? 'Falta instalar la importación (datos 0045). Avísanos y queda lista en minutos.' : e.message);
        setPaso(k === 0 ? 'revisar' : 'listo');
        if (k > 0) setRes(total);
        return;
      }
      const r = data as Resultado;
      total.nuevos += r.nuevos;
      total.actualizados += r.actualizados;
      total.errores.push(...(r.errores ?? []));
      setAvance(Math.round(((k + 1) / tandas.length) * 100));
    }
    total.errores.push(...prep.sinCelular.map((fila) => ({ fila, motivo: 'Celular no válido' })));
    total.errores.push(...prep.repetidas.map((fila) => ({ fila, motivo: 'Celular repetido en el archivo' })));
    total.errores.sort((a, b) => a.fila - b.fila);
    setRes(total);
    setPaso('listo');
  }

  const cambiarCol = (campo: Campo, i: number) => setCol((c) => (c ? { ...c, [campo]: i } : c));

  return (
    <>
      <button type="button" className="btn btn-ghost leads-exportar" onClick={() => setAbierto(true)}>
        <Upload size={16} /> Importar
      </button>
      {abierto && (
        <div className="imc__fondo" onMouseDown={(e) => e.target === e.currentTarget && cerrar()}>
          <div className="imc" role="dialog" aria-modal="true" aria-label="Importar clientes">
            <div className="imc__cabeza">
              <strong>Importar clientes</strong>
              <button type="button" className="imc__cerrar" aria-label="Cerrar" onClick={cerrar} disabled={paso === 'subiendo'}>
                <X size={18} />
              </button>
            </div>

            {paso === 'elegir' && (
              <div className="imc__cuerpo">
                <p className="imc__ayuda">Sube tu lista de clientes en Excel (.xlsx) o CSV. Necesita al menos el <b>nombre</b> y el <b>celular</b>; también puede traer correo, cumpleaños, etiquetas y notas.</p>
                <button type="button" className="imc__zona" onClick={() => input.current?.click()}>
                  <FileUp size={28} />
                  <span>Elegir archivo</span>
                  <small>.xlsx o .csv</small>
                </button>
                <input ref={input} type="file" accept=".xlsx,.csv,.txt" hidden onChange={(e) => void elegir(e.target.files?.[0])} />
                {error && <p className="imc__error" role="alert">{error}</p>}
                <p className="imc__suave">¿No tienes tu lista ordenada? <button type="button" className="imc__link" onClick={plantilla}>Descarga la plantilla</button> y llénala.</p>
              </div>
            )}

            {paso === 'revisar' && tabla && col && prep && (
              <div className="imc__cuerpo">
                <p className="imc__suave">{archivo} · {tabla.filas.length} filas</p>
                {faltan.length > 0 ? (
                  <p className="imc__error" role="alert">No encontré la columna de {faltan.map((c) => c.label.toLowerCase()).join(' ni la de ')}. Elígela abajo.</p>
                ) : (
                  <>
                    <ul className="imc__cuenta">
                      <li className="imc__ok"><b>{prep.listas.length}</b> listos para importar</li>
                      {prep.sinCelular.length > 0 && <li><b>{prep.sinCelular.length}</b> sin celular válido (no entran)</li>}
                      {prep.repetidas.length > 0 && <li><b>{prep.repetidas.length}</b> con el celular repetido (entra el primero)</li>}
                      {faltaNombre > 0 && <li><b>{faltaNombre}</b> sin nombre: entran solo si ya son tus clientes</li>}
                    </ul>
                    {prep.listas.length > 0 && (
                      <div className="imc__tabla">
                        <table>
                          <thead><tr><th>Nombre</th><th>Celular</th><th>Correo</th><th>Etiquetas</th></tr></thead>
                          <tbody>
                            {prep.listas.slice(0, 3).map((f) => (
                              <tr key={f.fila}>
                                <td>{f.nombre || '—'}</td>
                                <td className="imc__num">{comoTelefono(f.telefono)}</td>
                                <td>{f.correo ?? ''}</td>
                                <td>{f.etiquetas?.join(', ') ?? ''}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </>
                )}
                <label className="imc__etq">
                  <span>Etiqueta para todos <small>(opcional)</small></span>
                  <input type="text" maxLength={30} placeholder="Ej.: Clientes antiguos" value={etiqueta} onChange={(e) => setEtiqueta(e.target.value)} />
                </label>
                {/* Las columnas se adivinan por su título: plegadas si salió bien, abiertas si falta una. */}
                <details className="imc__columnas" open={faltan.length > 0}>
                  <summary>
                    Columnas: {CAMPOS.filter((c) => col[c.id] >= 0).map((c) => c.label).join(', ') || 'ninguna'}
                    <span>Cambiar</span>
                  </summary>
                  <div className="imc__mapa">
                    {CAMPOS.map((c) => (
                      <label key={c.id}>
                        <span>{c.label}{c.obligatorio ? ' *' : ''}</span>
                        <select value={col[c.id]} onChange={(e) => cambiarCol(c.id, Number(e.target.value))}>
                          <option value={-1}>{c.obligatorio ? 'Elige una columna' : 'No tiene'}</option>
                          {tabla.encabezados.map((h, i) => (
                            <option key={i} value={i}>{h || `Columna ${i + 1}`}</option>
                          ))}
                        </select>
                      </label>
                    ))}
                  </div>
                </details>
                <p className="imc__suave">Si alguien ya es tu cliente, no se cambia lo que tiene: solo se completa lo que le falta y se suman las etiquetas.</p>
                {error && <p className="imc__error" role="alert">{error}</p>}
                <div className="imc__pie">
                  <button type="button" className="btn btn-ghost" onClick={() => { setPaso('elegir'); setError(''); }}>Otro archivo</button>
                  <button type="button" className="btn btn-primary" disabled={faltan.length > 0 || !prep.listas.length} onClick={() => void importar()}>
                    Importar {prep.listas.length} {prep.listas.length === 1 ? 'cliente' : 'clientes'}
                  </button>
                </div>
              </div>
            )}

            {paso === 'subiendo' && (
              <div className="imc__cuerpo imc__centro" aria-live="polite">
                <p>Importando… {avance}%</p>
                <div className="imc__barra"><span style={{ width: `${avance}%` }} /></div>
                <p className="imc__suave">No cierres esta ventana.</p>
              </div>
            )}

            {paso === 'listo' && res && (
              <div className="imc__cuerpo" aria-live="polite">
                <ul className="imc__cuenta">
                  <li className="imc__ok"><b>{res.nuevos}</b> clientes nuevos</li>
                  <li><b>{res.actualizados}</b> que ya tenías, con datos completados</li>
                  {res.errores.length > 0 && <li><b>{res.errores.length}</b> filas no entraron</li>}
                </ul>
                {res.errores.length > 0 && (
                  <div className="imc__tabla">
                    <table>
                      <thead><tr><th>Fila del Excel</th><th>Por qué</th></tr></thead>
                      <tbody>
                        {res.errores.slice(0, 50).map((e, i) => (
                          <tr key={i}><td className="imc__num">{e.fila}</td><td>{e.motivo}</td></tr>
                        ))}
                      </tbody>
                    </table>
                    {res.errores.length > 50 && <p className="imc__suave">Y {res.errores.length - 50} más.</p>}
                  </div>
                )}
                {error && <p className="imc__error" role="alert">{error}</p>}
                <div className="imc__pie">
                  <button type="button" className="btn btn-primary" onClick={cerrar}>Listo</button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
}
