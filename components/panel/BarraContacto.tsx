'use client';

/**
 * ══════════════════════════════════════════════════════════════════════════
 * LA BARRA DEL CONTACTO · encima de cada conversación, WhatsApp o correo (datos 0043 + 0044)
 * ══════════════════════════════════════════════════════════════════════════
 *
 * 7-dic-2026, Alvaro: «dale con todas» (lo de HighLevel y Kommo). En una línea, lo que el
 * equipo decide de este contacto, el mismo en todos los canales (lib/panel/bandeja.ts):
 *
 *   Etiquetas · → Próximo paso (qué y cuándo, como Kommo) · Responsable · Notas internas
 *
 * Va en el chat y no en la columna de la derecha: en el celular esa columna no se ve.
 * Cada parte abre su menú con lo más común y «Otro…» (regla 3-dic). Se guarda al tocar.
 */
import { useEffect, useRef, useState } from 'react';
import { Check, NotebookPen, Plus, Trash2, UserRound, X } from 'lucide-react';
import { useAvisar } from '@/components/panel/Avisos';
import EtiquetasContacto from '@/components/panel/EtiquetasContacto';
import { cuando, isoLocal } from '@/lib/panel/format';
import {
  PASOS_COMUNES,
  borrarNota,
  cuandoPaso,
  equipoBandeja,
  finDelDia,
  leerContacto,
  leerNotas,
  marcarContacto,
  ponerNota,
  type DelContacto,
  type DelEquipo,
  type Nota,
  type Paso,
} from '@/lib/panel/bandeja';
import './barra-contacto.css';

/** Abierto/cerrado, y se cierra al tocar fuera o con Escape. */
function useMenu() {
  const [abierto, setAbierto] = useState(false);
  const caja = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!abierto) return;
    const fuera = (e: PointerEvent) => {
      if (!caja.current?.contains(e.target as Node)) setAbierto(false);
    };
    const tecla = (e: KeyboardEvent) => e.key === 'Escape' && setAbierto(false);
    document.addEventListener('pointerdown', fuera);
    document.addEventListener('keydown', tecla);
    return () => {
      document.removeEventListener('pointerdown', fuera);
      document.removeEventListener('keydown', tecla);
    };
  }, [abierto]);
  return { abierto, setAbierto, caja };
}

export interface CambioContacto {
  etiquetas?: string[];
  paso?: Paso | null;
}

export default function BarraContacto({
  companyId,
  clave,
  inicialEtiquetas,
  alCambiar,
  alTocarEtiqueta,
  children,
}: {
  companyId: string;
  clave: string;
  inicialEtiquetas?: string[];
  /** Tocar una etiqueta: ver los contactos que la llevan. */
  alTocarEtiqueta?: (etiqueta: string) => void;
  /** Para que la lista de fuera se entere sin releer. Vacío = otra cosa (responsable, nota). */
  alCambiar?: (c: CambioContacto) => void;
  /** Botones propios del canal («Es promoción»), al final. */
  children?: React.ReactNode;
}) {
  const [datos, setDatos] = useState<DelContacto | null>(null);
  const [equipo, setEquipo] = useState<DelEquipo[]>([]);

  useEffect(() => {
    let vivo = true;
    setDatos(null);
    void leerContacto(companyId, clave).then((d) => vivo && setDatos(d));
    void equipoBandeja(companyId).then((e) => vivo && setEquipo(e));
    return () => {
      vivo = false;
    };
  }, [companyId, clave]);

  const tocar = (c: Partial<DelContacto>) => setDatos((d) => (d ? { ...d, ...c } : d));

  return (
    <div className="bct">
      <ProximoPaso
        companyId={companyId}
        clave={clave}
        paso={datos?.paso ?? null}
        alCambiar={(paso) => {
          tocar({ paso });
          alCambiar?.({ paso });
        }}
      />
      <EtiquetasContacto
        companyId={companyId}
        clave={clave}
        inicial={inicialEtiquetas}
        cargado={datos}
        alCambiar={(etiquetas) => alCambiar?.({ etiquetas })}
        alTocar={alTocarEtiqueta}
      />
      {(equipo.length > 1 || datos?.responsable) && (
        <Responsable
          companyId={companyId}
          clave={clave}
          equipo={equipo}
          actual={datos?.responsable ?? null}
          alCambiar={(responsable) => {
            tocar({ responsable });
            alCambiar?.({});
          }}
        />
      )}
      <Notas companyId={companyId} clave={clave} cuantas={datos?.notas ?? 0} alCambiar={(notas) => {
        tocar({ notas });
        alCambiar?.({});
      }} />
      {children}
    </div>
  );
}

/* ── Próximo paso ─────────────────────────────────────────────────────── */

const CUANDO: { id: string; texto: string; dias: number }[] = [
  { id: 'hoy', texto: 'Hoy', dias: 0 },
  { id: 'man', texto: 'Mañana', dias: 1 },
  { id: '3d', texto: 'En 3 días', dias: 3 },
  { id: '7d', texto: 'En una semana', dias: 7 },
];
const diaEn = (dias: number) => {
  const d = new Date();
  d.setDate(d.getDate() + dias);
  return isoLocal(d);
};

function ProximoPaso({
  companyId,
  clave,
  paso,
  alCambiar,
}: {
  companyId: string;
  clave: string;
  paso: Paso | null;
  alCambiar: (p: Paso | null) => void;
}) {
  const avisar = useAvisar();
  const { abierto, setAbierto, caja } = useMenu();
  const [texto, setTexto] = useState('');
  const [otro, setOtro] = useState(false);
  const [dia, setDia] = useState('');
  const [guardando, setGuardando] = useState(false);

  function abrir(editar: boolean) {
    const actual = editar && paso ? paso.texto : '';
    setTexto(actual);
    setOtro(!!actual && !PASOS_COMUNES.includes(actual));
    setDia(editar && paso ? isoLocal(new Date(paso.vence)) : '');
    setAbierto(true);
  }

  async function guardar(nuevo: Paso | null, aviso: string) {
    const antes = paso;
    setGuardando(true);
    alCambiar(nuevo);
    const error = await marcarContacto(companyId, clave, { paso: nuevo });
    setGuardando(false);
    if (error) {
      alCambiar(antes);
      avisar(error, 'error');
      return false;
    }
    avisar(aviso, 'ok');
    return true;
  }

  const listo = texto.trim().length > 0 && !!dia;
  const c = paso ? cuandoPaso(paso.vence) : null;

  return (
    <div className="bct__parte" ref={caja}>
      {paso && c ? (
        <button type="button" className={`bct__chip bct__paso bct__paso--${c.tono}`} aria-expanded={abierto} onClick={() => (abierto ? setAbierto(false) : abrir(true))}
          title="El próximo paso con este contacto">
          → {paso.texto} · {c.tono === 'vencido' ? `vencido ${c.texto}` : c.texto}
        </button>
      ) : (
        <button type="button" className="bct__mas" aria-expanded={abierto} onClick={() => (abierto ? setAbierto(false) : abrir(false))}
          title="Qué toca hacer con este contacto y para cuándo">
          <Plus size={13} /> Próximo paso
        </button>
      )}
      {abierto && (
        <div className="bct__menu bct__menu--ancho" role="dialog" aria-label="Próximo paso">
          {paso && (
            <div className="bct__hecho">
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={guardando}
                onClick={async () => {
                  if (await guardar(null, `Hecho: ${paso.texto}. ¿Qué sigue?`)) abrir(false);
                }}
              >
                <Check size={14} /> Hecho
              </button>
              <span>Al marcarlo, eliges el siguiente.</span>
            </div>
          )}
          <p className="bct__titulo">¿Qué toca?</p>
          <div className="bct__opciones">
            {PASOS_COMUNES.map((p) => (
              <button key={p} type="button" className={`fpill ${!otro && texto === p ? 'active' : ''}`} onClick={() => { setOtro(false); setTexto(p); }}>{p}</button>
            ))}
            <button type="button" className={`fpill ${otro ? 'active' : ''}`} onClick={() => { setOtro(true); setTexto(''); }}>Otro…</button>
          </div>
          {otro && (
            <input className="input bct__input" autoFocus maxLength={60} placeholder="Ej.: Mandarle el contrato" value={texto} onChange={(e) => setTexto(e.target.value)} />
          )}
          <p className="bct__titulo">¿Para cuándo?</p>
          <div className="bct__opciones">
            {CUANDO.map((x) => (
              <button key={x.id} type="button" className={`fpill ${dia === diaEn(x.dias) ? 'active' : ''}`} onClick={() => setDia(diaEn(x.dias))}>{x.texto}</button>
            ))}
            <input className="input bct__fecha" type="date" aria-label="Otro día" min={diaEn(0)} value={dia} onChange={(e) => setDia(e.target.value)} />
          </div>
          <div className="bct__pie">
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={!listo || guardando}
              onClick={async () => {
                const t = texto.replace(/\s+/g, ' ').trim();
                if (await guardar({ texto: t, vence: finDelDia(dia) }, `Próximo paso: ${t}`)) setAbierto(false);
              }}
            >
              Guardar
            </button>
            {paso && (
              <button type="button" className="btn btn-ghost btn-sm" disabled={guardando}
                onClick={async () => { if (await guardar(null, 'Próximo paso quitado')) setAbierto(false); }}>
                Quitar
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/* ── Responsable ──────────────────────────────────────────────────────── */

function Responsable({
  companyId,
  clave,
  equipo,
  actual,
  alCambiar,
}: {
  companyId: string;
  clave: string;
  equipo: DelEquipo[];
  actual: string | null;
  alCambiar: (id: string | null) => void;
}) {
  const avisar = useAvisar();
  const { abierto, setAbierto, caja } = useMenu();
  const quien = equipo.find((e) => e.id === actual);

  async function poner(id: string | null) {
    setAbierto(false);
    if (id === actual) return;
    const antes = actual;
    alCambiar(id);
    const error = await marcarContacto(companyId, clave, { responsable: id });
    if (error) {
      alCambiar(antes);
      avisar(error, 'error');
    }
  }

  return (
    <div className="bct__parte" ref={caja}>
      <button type="button" className={actual ? 'bct__chip bct__resp' : 'bct__mas'} aria-expanded={abierto} onClick={() => setAbierto((v) => !v)}
        title="Quién del equipo atiende a este contacto" aria-label="Responsable">
        <UserRound size={13} /> <span className={actual ? '' : 'bct__txt'}>{quien ? (quien.yo ? 'Tú' : quien.nombre) : actual ? 'Alguien del equipo' : 'Responsable'}</span>
      </button>
      {abierto && (
        <div className="bct__menu" role="menu" aria-label="Responsable">
          {equipo.map((e) => (
            <button key={e.id} type="button" role="menuitem" aria-current={e.id === actual} onClick={() => void poner(e.id)}>
              {e.nombre}{e.yo ? ' (tú)' : ''}
            </button>
          ))}
          <button type="button" role="menuitem" className="bct__suave" onClick={() => void poner(null)}>Nadie</button>
        </div>
      )}
    </div>
  );
}

/* ── Notas internas ───────────────────────────────────────────────────── */

function Notas({
  companyId,
  clave,
  cuantas,
  alCambiar,
}: {
  companyId: string;
  clave: string;
  cuantas: number;
  alCambiar: (n: number) => void;
}) {
  const avisar = useAvisar();
  const { abierto, setAbierto, caja } = useMenu();
  const [notas, setNotas] = useState<Nota[] | null>(null);
  const [texto, setTexto] = useState('');
  const [guardando, setGuardando] = useState(false);

  useEffect(() => {
    setNotas(null);
    setTexto('');
  }, [clave]);
  useEffect(() => {
    if (!abierto || notas) return;
    let vivo = true;
    void leerNotas(companyId, clave).then((n) => vivo && setNotas(n));
    return () => {
      vivo = false;
    };
  }, [abierto, notas, companyId, clave]);

  async function guardar() {
    const t = texto.trim();
    if (!t || guardando) return;
    setGuardando(true);
    const r = await ponerNota(companyId, clave, t);
    setGuardando(false);
    if (typeof r === 'string') return avisar(r, 'error');
    setTexto('');
    const n = [r, ...(notas ?? [])];
    setNotas(n);
    alCambiar(n.length);
  }

  async function borrar(nota: Nota) {
    if (!window.confirm('¿Borrar esta nota?')) return;
    const error = await borrarNota(companyId, nota.id);
    if (error) return avisar(error, 'error');
    const n = (notas ?? []).filter((x) => x.id !== nota.id);
    setNotas(n);
    alCambiar(n.length);
  }

  return (
    <div className="bct__parte" ref={caja}>
      <button type="button" className={cuantas ? 'bct__chip bct__notas' : 'bct__mas'} aria-expanded={abierto} onClick={() => setAbierto((v) => !v)}
        title="Notas del equipo: el cliente no las ve" aria-label={cuantas ? `${cuantas} notas internas` : 'Escribir una nota interna'}>
        <NotebookPen size={13} /> {cuantas ? `${cuantas}` : <span className="bct__txt">Nota</span>}
      </button>
      {abierto && (
        <div className="bct__menu bct__menu--ancho bct__menu--derecha" role="dialog" aria-label="Notas internas">
          <p className="bct__titulo">Notas internas · el cliente no las ve</p>
          <textarea className="textarea bct__nota-campo" rows={3} maxLength={2000} placeholder="Ej.: Prefiere que lo llamen en la tarde" autoFocus
            value={texto} onChange={(e) => setTexto(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) void guardar(); }} />
          <div className="bct__pie">
            <button type="button" className="btn btn-primary btn-sm" disabled={!texto.trim() || guardando} onClick={() => void guardar()}>
              {guardando ? 'Guardando…' : 'Guardar nota'}
            </button>
          </div>
          {notas === null ? (
            <p className="bct__suave">Cargando…</p>
          ) : (
            notas.length > 0 && (
              <ul className="bct__lista-notas">
                {notas.map((n) => (
                  <li key={n.id}>
                    <p>{n.texto}</p>
                    <small>
                      {n.mia ? 'Tú' : n.autor} · {cuando(new Date(n.creado_at))}
                      <button type="button" aria-label="Borrar nota" onClick={() => void borrar(n)}><Trash2 size={12} /></button>
                    </small>
                  </li>
                ))}
              </ul>
            )
          )}
          <button type="button" className="bct__cerrar" aria-label="Cerrar" onClick={() => setAbierto(false)}><X size={14} /></button>
        </div>
      )}
    </div>
  );
}
