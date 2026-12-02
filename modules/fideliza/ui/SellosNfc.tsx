'use client';

/**
 * Mi club › QR y placas › SELLO NFC (sql/0031, 30-nov-2026).
 *
 * Alvaro (Kallpa): «un fotocheck o algo que el mismo profe o cajero porte, facilitando la
 * operación». El cliente acerca SU celular al fotocheck y se le suma la visita solo; si no tiene
 * tarjeta, la crea ahí y queda sellado. La Caja y el QR del cliente siguen igual.
 *
 * Cada sello: nombre, a qué línea suma (si la tarjeta tiene varias), horario y días, prendido o
 * apagado. Su enlace (lo que se graba en el chip) y el mismo enlace en QR, para quien no tiene
 * NFC. «Cambiar enlace» si se pierde el fotocheck: el viejo deja de servir al instante.
 * Confirmaciones en la página (window.confirm/prompt no abren bien en el celular).
 * Sin la 0031, no se enseña.
 */
import { useState } from 'react';
import { Check, ChevronDown, Copy, Nfc, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { useAvisar } from '@/components/panel/Avisos';
import { useCargar } from '@/components/panel/useCargar';
import { accion, lecturas, mensaje } from '@/modules/fideliza/cliente/api';
import { urlSello } from '@/modules/fideliza/dominio/config';
import { Qr } from '@/modules/fideliza/ui/Estados';

interface Sello {
  id: string;
  codigo: string;
  nombre: string;
  program_id: string | null;
  activo: boolean;
  desde: string;
  hasta: string;
  dias: number[];
  usos: number;
  hoy: number;
  ultimo_uso: string | null;
  linea: string | null;
  /** Minutos entre dos toques de la misma persona (0 = sin espera). */
  espera_min: number;
  /** Solo suma con el QR que cambia de la Caja (el enlace fijo deja de sumar). */
  solo_qr: boolean;
}
type Cambios = Partial<Pick<Sello, 'nombre' | 'program_id' | 'activo' | 'desde' | 'hasta' | 'dias' | 'espera_min' | 'solo_qr'>>;

/** Las esperas que se eligen tocando; «Otro…» deja escribirla en minutos u horas. */
const ESPERAS = [
  { min: 0, label: 'Sin espera' },
  { min: 30, label: '30 min' },
  { min: 60, label: '1 h' },
  { min: 720, label: '12 h' },
];
/** «sin espera» / «45 min» / «2 h» / «1 h 30 min» / «1 día». */
function textoEspera(min: number): string {
  if (!min) return 'sin espera';
  if (min % 1440 === 0) return `${min / 1440} ${min === 1440 ? 'día' : 'días'}`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return h ? `${h} h${m ? ` ${m} min` : ''}` : `${m} min`;
}

const LETRAS = ['', 'L', 'M', 'M', 'J', 'V', 'S', 'D'];
const NOMBRES = ['', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado', 'domingo'];

export default function SellosNfc({ companyId, editable }: { companyId: string; editable: boolean }) {
  const avisar = useAvisar();
  const [abierto, setAbierto] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const { datos, error, releer } = useCargar(async () => {
    const [r, principales, lineas] = await Promise.all([
      accion<{ sellos: Sello[] }>('sello.listar', { companyId }),
      lecturas.programas(companyId).catch(() => []),
      lecturas.lineas(companyId).catch(() => []),
    ]);
    const vivo = principales.find((p) => p.status === 'active' || p.status === 'paused') ?? null;
    const opciones = vivo
      ? [{ id: null as string | null, label: vivo.line_label || 'Principal' }, ...lineas.filter((l) => l.parent_program_id === vivo.id && l.status === 'active').map((l) => ({ id: l.id as string | null, label: l.line_label || l.name }))]
      : [];
    return { sellos: r.sellos, opciones, hayClub: Boolean(vivo) };
  }, [companyId]);

  // Sin la 0031 (o sin permiso), la sección no sale.
  if (error || !datos) return null;

  async function crear() {
    setOcupado(true);
    try {
      const nombre = datos!.sellos.length ? `Sello ${datos!.sellos.length + 1}` : 'Fotocheck del profe';
      const s = await accion<Sello>('sello.guardar', { companyId, id: null, datos: { nombre } });
      avisar('Sello creado. Ahora graba su enlace en el chip.', 'ok');
      setAbierto(s.id);
      releer();
    } catch (e) {
      avisar(mensaje(e), 'error');
    } finally {
      setOcupado(false);
    }
  }

  return (
    <section className="card fz-sellosnfc" aria-labelledby="fz-sellos-titulo">
      <div className="fz-sellos__cab">
        <span className="fz-activar-placa__ico" aria-hidden="true"><Nfc /></span>
        <div>
          <h2 id="fz-sellos-titulo">Sello NFC</h2>
          <p>
            Un fotocheck, llavero o sello que lleva tu profe o cajero. El cliente acerca su celular y se le suma la visita solo, sin
            cámara ni buscarlo. Si aún no tiene tarjeta, la crea ahí mismo y queda sellado.
          </p>
        </div>
      </div>

      {datos.sellos.length > 0 && (
        <ul className="fz-sellos__lista">
          {datos.sellos.map((s) => (
            <FilaSello
              key={s.id}
              s={s}
              companyId={companyId}
              editable={editable}
              opciones={datos.opciones}
              abierto={abierto === s.id}
              alternar={() => setAbierto(abierto === s.id ? null : s.id)}
              releer={releer}
            />
          ))}
        </ul>
      )}

      {editable && datos.hayClub && (
        <button type="button" className={`btn ${datos.sellos.length ? 'btn-ghost' : 'btn-primary'} fz-sellos__nuevo`} disabled={ocupado} onClick={() => void crear()}>
          <Plus size={16} /> {datos.sellos.length ? 'Otro sello' : 'Crear mi sello NFC'}
        </button>
      )}
      {!datos.hayClub && <p className="fz-def">Primero publica tu tarjeta en Mi club › Tu tarjeta.</p>}
    </section>
  );
}

function FilaSello({
  s, companyId, editable, opciones, abierto, alternar, releer,
}: {
  s: Sello;
  companyId: string;
  editable: boolean;
  opciones: { id: string | null; label: string }[];
  abierto: boolean;
  alternar: () => void;
  releer: () => void;
}) {
  const avisar = useAvisar();
  const [b, setB] = useState<Cambios>({});
  const [ocupado, setOcupado] = useState(false);
  const [confirmar, setConfirmar] = useState<'codigo' | 'borrar' | null>(null);
  // «Otro…»: se escribe un número y se elige minutos u horas.
  const [otra, setOtra] = useState<{ n: string; unidad: 'min' | 'h' } | null>(null);
  const v = { ...s, ...b };
  const sucio = Object.keys(b).length > 0;
  const url = urlSello(s.codigo);

  async function guardar(datos: Cambios, ok: string) {
    setOcupado(true);
    try {
      await accion('sello.guardar', { companyId, id: s.id, datos });
      avisar(ok, 'ok');
      setB({});
      releer();
    } catch (e) {
      avisar(mensaje(e), 'error');
    } finally {
      setOcupado(false);
    }
  }
  async function operar(nombre: 'sello.codigo' | 'sello.borrar', ok: string) {
    setOcupado(true);
    try {
      await accion(nombre, { companyId, id: s.id });
      avisar(ok, 'ok');
      setConfirmar(null);
      releer();
    } catch (e) {
      avisar(mensaje(e), 'error');
    } finally {
      setOcupado(false);
    }
  }
  async function copiar() {
    try {
      await navigator.clipboard.writeText(url);
      avisar('Enlace copiado. Pégalo en la app para grabar el chip.', 'ok');
    } catch {
      avisar('No se pudo copiar: mantén presionado el enlace y cópialo.', 'error');
    }
  }
  const dia = (d: number) => {
    const actuales = v.dias ?? [];
    const nuevos = actuales.includes(d) ? actuales.filter((x) => x !== d) : [...actuales, d].sort();
    if (nuevos.length) setB({ ...b, dias: nuevos });
  };
  const resumen = `${s.linea ? `Suma en ${s.linea} · ` : ''}${s.desde}–${s.hasta} · espera: ${textoEspera(s.espera_min ?? 60)} · ${s.hoy} hoy · ${s.usos} en total`;
  const espera = v.espera_min ?? 60;
  const esOtra = otra !== null || !ESPERAS.some((e) => e.min === espera);
  const otraInicial = (): { n: string; unidad: 'min' | 'h' } =>
    espera >= 60 && espera % 60 === 0 ? { n: String(espera / 60), unidad: 'h' } : { n: espera ? String(espera) : '', unidad: 'min' };
  function escribirOtra(n: string, unidad: 'min' | 'h') {
    setOtra({ n, unidad });
    const x = Number(n.replace(',', '.'));
    if (!Number.isFinite(x) || x <= 0) return;
    const min = Math.round(unidad === 'h' ? x * 60 : x);
    if (min >= 1 && min <= 10080) setB((prev) => ({ ...prev, espera_min: min }));
  }

  return (
    <li className={`fz-sellos__fila${abierto ? ' fz-sellos__fila--abierta' : ''}${s.activo ? '' : ' fz-sellos__fila--off'}`}>
      <div className="fz-sellos__fila-cab">
        <button type="button" className="fz-sellos__abrir" aria-expanded={abierto} onClick={alternar}>
          <b>{s.nombre}</b>
          <small>{s.activo ? resumen : 'Apagado: acercar el celular no suma.'}</small>
          <ChevronDown size={18} aria-hidden="true" />
        </button>
        <button type="button" className={`toggle${s.activo ? ' on' : ''}`} role="switch" aria-checked={s.activo} aria-label={`${s.nombre}: prendido`}
          disabled={!editable || ocupado} onClick={() => void guardar({ activo: !s.activo }, s.activo ? `Apagado: ${s.nombre}.` : `Prendido: ${s.nombre}.`)} />
      </div>

      {abierto && (
        <div className="fz-sellos__cuerpo">
          <div className="fz-sellos__enlace">
            <span className="field-label">Lo que se graba en el chip</span>
            <div className="fz-sellos__url">
              <code>{url}</code>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => void copiar()}><Copy size={14} /> Copiar</button>
            </div>
            <details className="fz-mas">
              <summary>Cómo grabarlo en el fotocheck (2 minutos)</summary>
              <ol className="fz-sellos__pasos">
                <li>Instala <b>NFC Tools</b> (gratis, Android o iPhone) en tu celular.</li>
                <li>Toca <b>Copiar</b> aquí arriba.</li>
                <li>En NFC Tools: <b>Escribir › Añadir un registro › URL / URI</b>, pega el enlace y acepta.</li>
                <li>Toca <b>Escribir</b> y acerca el chip a la parte de atrás del celular hasta que vibre.</li>
                <li>Pruébalo: acerca otro celular (con la pantalla prendida) al fotocheck. Debe abrir «¡Sellado!» o el registro.</li>
              </ol>
              <p className="fz-def">Sirve cualquier chip NTAG213, NTAG215 o NTAG216 (stickers, tarjetas PVC o llaveros). No lo bloquees: así, si cambias el enlace, lo vuelves a grabar.</p>
            </details>
          </div>

          <div className="fz-sellos__qr">
            <Qr valor={url} tam={148} descargar={`sello-${s.nombre.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`} />
            <small>El mismo enlace en QR, para imprimirlo en el fotocheck: quien no tiene NFC lo escanea con la cámara.</small>
          </div>

          {editable && (
            <div className="fz-sellos__campos">
              <div className="fz-campo">
                <label className="field-label" htmlFor={`fz-sello-nombre-${s.id}`}>Nombre</label>
                <input id={`fz-sello-nombre-${s.id}`} className="input" maxLength={40} value={v.nombre} placeholder="Fotocheck de Carlos"
                  onChange={(e) => setB({ ...b, nombre: e.target.value })} />
              </div>
              {opciones.length > 1 && (
                <div className="fz-campo">
                  <label className="field-label" htmlFor={`fz-sello-linea-${s.id}`}>Suma en</label>
                  <select id={`fz-sello-linea-${s.id}`} className="select" value={v.program_id ?? ''}
                    onChange={(e) => setB({ ...b, program_id: e.target.value || null })}>
                    {opciones.map((o) => <option key={o.id ?? 'principal'} value={o.id ?? ''}>{o.label}</option>)}
                  </select>
                </div>
              )}
              <div className="fz-sellos__horas">
                <div className="fz-campo">
                  <label className="field-label" htmlFor={`fz-sello-desde-${s.id}`}>Desde</label>
                  <input id={`fz-sello-desde-${s.id}`} type="time" className="input" value={v.desde} onChange={(e) => setB({ ...b, desde: e.target.value })} />
                </div>
                <div className="fz-campo">
                  <label className="field-label" htmlFor={`fz-sello-hasta-${s.id}`}>Hasta</label>
                  <input id={`fz-sello-hasta-${s.id}`} type="time" className="input" value={v.hasta} onChange={(e) => setB({ ...b, hasta: e.target.value })} />
                </div>
              </div>
              <div className="fz-campo">
                <span className="field-label">Días que funciona</span>
                <div className="chip-tabs" role="group" aria-label="Días que funciona">
                  {[1, 2, 3, 4, 5, 6, 7].map((d) => (
                    <button key={d} type="button" className={v.dias.includes(d) ? 'active' : ''} aria-pressed={v.dias.includes(d)}
                      aria-label={NOMBRES[d]} title={NOMBRES[d]} onClick={() => dia(d)}>
                      {LETRAS[d]}
                    </button>
                  ))}
                </div>
              </div>
              <div className="fz-campo">
                <span className="field-label">Espera entre un toque y otro (por cliente)</span>
                <div className="chip-tabs" role="group" aria-label="Espera entre toques">
                  {ESPERAS.map((e) => (
                    <button key={e.min} type="button" className={!esOtra && espera === e.min ? 'active' : ''} aria-pressed={!esOtra && espera === e.min}
                      onClick={() => { setOtra(null); setB({ ...b, espera_min: e.min }); }}>
                      {e.label}
                    </button>
                  ))}
                  <button type="button" className={esOtra ? 'active' : ''} aria-pressed={esOtra} onClick={() => setOtra(otra ?? otraInicial())}>
                    Otro…
                  </button>
                </div>
                {esOtra && (
                  <div className="fz-sellos__otra">
                    <input className="input" inputMode="decimal" aria-label="Cuánto esperar" placeholder="45" autoFocus={otra !== null}
                      value={(otra ?? otraInicial()).n} onChange={(e) => escribirOtra(e.target.value, (otra ?? otraInicial()).unidad)} />
                    <select className="select" aria-label="Unidad" value={(otra ?? otraInicial()).unidad}
                      onChange={(e) => escribirOtra((otra ?? otraInicial()).n, e.target.value as 'min' | 'h')}>
                      <option value="min">minutos</option>
                      <option value="h">horas</option>
                    </select>
                    <small>= {textoEspera(espera)} (máximo 7 días)</small>
                  </div>
                )}
                <small>
                  {espera === 0
                    ? 'Sin espera: cada vez que acerca el celular, suma. Útil para probar; para el día a día, mejor una espera.'
                    : `Si vuelve a acercarlo antes de ${textoEspera(espera)}, sale «Ya quedó registrado» y no suma.`}{' '}
                  Si tu tarjeta ya pide una espera entre visitas (por ejemplo 12 h), esa manda igual.
                </small>
              </div>
              <label className="fz-sellos__soloqr">
                <input type="checkbox" checked={Boolean(v.solo_qr)} onChange={(e) => setB({ ...b, solo_qr: e.target.checked })} />
                <span>
                  <b>Solo con el QR que cambia</b>
                  <small>
                    El profe lo muestra desde la Caja («QR de asistencia») y cambia cada 30 s: una foto o un reenvío no sirve. Con esto
                    prendido, el enlace fijo (chip o QR impreso) ya no suma.
                  </small>
                </span>
              </label>
              <p className="fz-def">Fuera del horario, el celular dice «Fuera de horario» y no suma.</p>
              {sucio && (
                <button type="button" className="btn btn-primary" disabled={ocupado || !(v.nombre ?? '').trim() || v.desde >= v.hasta}
                  onClick={() => void guardar(b, 'Sello guardado.')}>
                  <Check size={16} /> {ocupado ? 'Guardando…' : 'Guardar'}
                </button>
              )}
              {sucio && v.desde >= v.hasta && <p className="fz-def">«Hasta» tiene que ser después de «Desde».</p>}

              <div className="fz-sellos__peligro">
                {confirmar === 'codigo' ? (
                  <span className="fz-sellos__confirmar">
                    El enlace grabado dejará de servir y tendrás que grabar el nuevo.
                    <button type="button" className="btn btn-sm btn-primary" disabled={ocupado} onClick={() => void operar('sello.codigo', 'Enlace nuevo. Grábalo en el chip.')}>Sí, cambiarlo</button>
                    <button type="button" className="nc-link" onClick={() => setConfirmar(null)}>No</button>
                  </span>
                ) : confirmar === 'borrar' ? (
                  <span className="fz-sellos__confirmar">
                    Se borra el sello. Las visitas que ya sumó se quedan.
                    <button type="button" className="btn btn-sm fz-sellos__borrar" disabled={ocupado} onClick={() => void operar('sello.borrar', 'Sello borrado.')}>Sí, borrar</button>
                    <button type="button" className="nc-link" onClick={() => setConfirmar(null)}>No</button>
                  </span>
                ) : (
                  <>
                    <button type="button" className="nc-link" onClick={() => setConfirmar('codigo')}><RefreshCw size={13} /> Se perdió: cambiar enlace</button>
                    <button type="button" className="nc-link" onClick={() => setConfirmar('borrar')}><Trash2 size={13} /> Borrar</button>
                  </>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </li>
  );
}
