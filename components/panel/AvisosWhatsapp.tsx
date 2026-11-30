'use client';

/**
 * ══════════════════════════════════════════════════════════════════════════
 * AVISOS POR WHATSAPP · el segundo canal de los avisos, en Ajustes
 * ══════════════════════════════════════════════════════════════════════════
 *
 * Va justo debajo de «Avisos en este celular» (AvisosCelular): aquel es el push a ESTE celular;
 * este, el WhatsApp que Vendemia manda desde un número dedicado (repo del bot, src/avisos) al
 * dueño, a la caja, a cada profesional y al cliente de cada reserva.
 *
 * Es del NEGOCIO, no del dispositivo: lo ven el dueño y el administrador, y solo en negocios que
 * agendan. No manda mensajes sueltos ni enciende marketing: eso no es del negocio.
 *
 * Lee y guarda por RPC con la sesión (modules/avisos/sql/0005_whatsapp.sql). Funciona igual en un
 * negocio sin bot (The 24/7 reserva por la página).
 */
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { MessageCircle, Plus, X } from 'lucide-react';
import { useSesion } from './Sesion';
import { useAvisar } from './Avisos';
import { supabase } from '@/lib/supabase/client';
import { esAppointmentFamily } from '@/lib/panel/modo';
import {
  CONFIG_INICIAL, RECORDATORIOS, ROLES, TIPOS,
  celularesRepetidos, estadoDe, estadoServicio, fechaCorta, normalizarTelefono, verTelefono,
  type ConfigAvisos, type PanelAvisos,
} from '@/modules/avisos/dominio/whatsapp';

const TONOS = {
  ok: { color: '#0FA968', background: '#E8FBF2' },
  espera: { color: '#B7791F', background: '#FFF6E5' },
  mal: { color: '#D64545', background: '#FDECEC' },
  gris: { color: '#6B6B66', background: '#F0F0EC' },
} as const;

/** Sin la 0005 (o sin la 0048 del bot) la tarjeta no se enseña: no hay nada que configurar aún. */
const sinBase = (e: { code?: string; message?: string }) =>
  e.code === 'PGRST202' || /wa_avisos_(panel|guardar)|wa_avisos_config/.test(e.message ?? '');

export default function AvisosWhatsapp() {
  const { companyId, compania, rol } = useSesion();
  const avisar = useAvisar();
  const [panel, setPanel] = useState<PanelAvisos | null>(null);
  const [falta, setFalta] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const [abierto, setAbierto] = useState<number | null>(null);

  const leTocaVer = !!companyId && (rol === 'dueno' || rol === 'admin') && esAppointmentFamily(compania?.business_mode);

  const leer = useCallback(async () => {
    if (!companyId) return;
    const { data, error } = await supabase().rpc('wa_avisos_panel', { p_company: companyId });
    if (error) setFalta(sinBase(error));
    else setPanel(data as PanelAvisos);
  }, [companyId]);

  useEffect(() => {
    setPanel(null);
    if (leTocaVer) void leer();
  }, [leTocaVer, leer]);

  if (!leTocaVer || falta || !panel) return null;

  const cfg: ConfigAvisos = panel.config ?? CONFIG_INICIAL;
  const servicio = estadoServicio(panel.servicio);
  const repetidos = celularesRepetidos(panel.equipo);
  const sinCelular = panel.equipo.filter((m) => !m.telefono);
  const duenoPorDefecto = normalizarTelefono(panel.dueno_por_defecto ?? '');
  const semana = panel.semana ?? {};

  /** PATCH: se ve al momento y, si la base dice que no, vuelve atrás y lo explica. */
  async function guardar(cambios: Partial<ConfigAvisos>, ok?: string): Promise<boolean> {
    if (!companyId || !panel) return false;
    const antes = panel;
    setPanel({ ...panel, config: { ...cfg, ...cambios } });
    setOcupado(true);
    const { data, error } = await supabase().rpc('wa_avisos_guardar', { p_company: companyId, p_datos: cambios });
    setOcupado(false);
    if (error) {
      setPanel(antes);
      avisar(error.message || 'No se pudo guardar el cambio.', 'error');
      return false;
    }
    setPanel(data as PanelAvisos);
    if (ok) avisar(ok, 'ok');
    return true;
  }

  return (
    <div className="card avisos-celular" id="avisos-whatsapp" style={{ marginTop: 16 }}>
      <div className="card-mini-head">
        <h3 style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <MessageCircle size={18} /> Avisos por WhatsApp
        </h3>
        <span className="badge-pill" style={TONOS[servicio.tono]}>{servicio.texto}</span>
      </div>
      <p className="muted" style={{ marginTop: 0 }}>
        Además del aviso en el celular, un WhatsApp desde un número de Vendemia que solo avisa: no conversa, y al
        cliente siempre le dice tu nombre y cómo escribirte. {servicio.detalle}
      </p>

      <ul className="avisos-celular__tipos">
        <Interruptor
          titulo="Avisar por WhatsApp en este negocio"
          detalle={cfg.activo ? 'Encendido: se avisa de cada reserva nueva desde ahora.' : 'Apagado: no sale ningún WhatsApp de este negocio.'}
          on={cfg.activo}
          onCambiar={() => !ocupado && void guardar({ activo: !cfg.activo }, cfg.activo ? 'Avisos por WhatsApp apagados.' : 'Avisos por WhatsApp encendidos.')}
        />
      </ul>

      {cfg.activo && (
        <>
          <ul className="avisos-celular__tipos">
            <Interruptor
              titulo="Al dueño"
              detalle={`Reservas, comprobantes por revisar y pagos verificados. ${
                cfg.telefonos_dueno.length ? `Al ${cfg.telefonos_dueno.map(verTelefono).join(', ')}.` : duenoPorDefecto ? `Al ${verTelefono(duenoPorDefecto)}.` : 'Falta un número.'}`}
              on={cfg.al_dueno}
              onCambiar={() => void guardar({ al_dueno: !cfg.al_dueno })}
            />
            <Interruptor
              titulo="A la caja"
              detalle={cfg.telefonos_caja.length
                ? `Reservas y comprobantes por revisar. Al ${cfg.telefonos_caja.map(verTelefono).join(', ')}.`
                : 'Reservas y comprobantes por revisar. Agrega abajo el número de quien lleva la caja.'}
              on={cfg.al_caja}
              onCambiar={() => void guardar({ al_caja: !cfg.al_caja })}
            />
            <Interruptor
              titulo="Al equipo"
              detalle="A cada profesional, solo lo suyo: cita nueva, cambio, cancelación y 15 min antes. Al celular de su ficha."
              on={cfg.al_barbero}
              onCambiar={() => void guardar({ al_barbero: !cfg.al_barbero })}
            />
            <Interruptor
              titulo="Al cliente"
              detalle="La confirmación cuando su cita queda pagada o confirmada, el recordatorio y, si se mueve o se cancela, el aviso. Nada de publicidad."
              on={cfg.al_cliente}
              onCambiar={() => void guardar({ al_cliente: !cfg.al_cliente })}
            />
          </ul>

          {cfg.al_cliente && (
            <label style={{ display: 'flex', alignItems: 'center', gap: 10, margin: '4px 0 14px', flexWrap: 'wrap' }}>
              <b style={{ fontSize: 14 }}>Recordatorio al cliente</b>
              <select
                className="input"
                style={{ width: 'auto' }}
                value={cfg.recordar_cliente_min}
                disabled={ocupado}
                onChange={(e) => void guardar({ recordar_cliente_min: Number(e.target.value) })}
              >
                {RECORDATORIOS.map((r) => <option key={r.min} value={r.min}>{r.texto}</option>)}
              </select>
            </label>
          )}

          {cfg.al_dueno && (
            <ListaTelefonos
              titulo="Números del dueño"
              ayuda={duenoPorDefecto ? `Si no pones ninguno, se usa el del negocio (${verTelefono(duenoPorDefecto)}).` : 'El negocio no tiene número de dueño: agrega uno.'}
              lista={cfg.telefonos_dueno}
              ocupado={ocupado}
              onGuardar={(l) => guardar({ telefonos_dueno: l }, 'Números del dueño guardados.')}
            />
          )}
          {cfg.al_caja && (
            <ListaTelefonos
              titulo="Números de la caja"
              ayuda="Quien recibe las reservas y revisa los comprobantes. Hasta 5."
              lista={cfg.telefonos_caja}
              ocupado={ocupado}
              onGuardar={(l) => guardar({ telefonos_caja: l }, 'Números de caja guardados.')}
            />
          )}

          {/* Del equipo solo lo que impide que le llegue bien. */}
          {cfg.al_barbero && (repetidos.length > 0 || sinCelular.length > 0) && (
            <div style={{ margin: '4px 0 14px', fontSize: 13.5 }}>
              {repetidos.map((ns) => (
                <p key={ns.join()} style={{ ...TONOS.mal, borderRadius: 10, padding: '8px 12px', margin: '0 0 6px' }}>
                  {ns.join(' y ')} tienen el mismo celular en su ficha: los avisos de uno le llegan al otro.
                </p>
              ))}
              {sinCelular.length > 0 && (
                <p style={{ ...TONOS.espera, borderRadius: 10, padding: '8px 12px', margin: '0 0 6px' }}>
                  Sin celular en su ficha, no reciben sus citas: {sinCelular.map((m) => m.nombre).join(', ')}.
                </p>
              )}
              <Link href="/panel/equipo" className="btn btn-ghost btn-sm">Editar fichas del equipo</Link>
            </div>
          )}
        </>
      )}

      {panel.ultimos.length > 0 && (
        <details style={{ marginTop: 8 }} onToggle={(e) => { if ((e.target as HTMLDetailsElement).open) void leer(); }}>
          <summary style={{ cursor: 'pointer', fontWeight: 700, fontSize: 14 }}>
            Últimos avisos · 7 días: {semana.enviado ?? 0} enviados, {semana.pendiente ?? 0} en cola
          </summary>
          <ul style={{ listStyle: 'none', padding: 0, margin: '10px 0 0', display: 'grid', gap: 8 }}>
            {panel.ultimos.map((a) => {
              const e = estadoDe(a);
              const visto = abierto === a.id;
              return (
                <li key={a.id} style={{ background: 'var(--bg-input)', borderRadius: 12, padding: '10px 12px' }}>
                  <button
                    type="button"
                    onClick={() => setAbierto(visto ? null : a.id)}
                    aria-expanded={visto}
                    style={{ all: 'unset', cursor: 'pointer', display: 'flex', gap: 10, alignItems: 'center', width: '100%', flexWrap: 'wrap' }}
                  >
                    <b style={{ fontSize: 14 }}>{TIPOS[a.tipo] ?? a.tipo}</b>
                    <span className="muted" style={{ fontSize: 13 }}>→ {ROLES[a.rol] ?? a.rol} · {verTelefono(a.destino)}</span>
                    <span className="muted" style={{ fontSize: 12.5, marginLeft: 'auto' }}>{fechaCorta(a.enviado_at ?? a.creado)}</span>
                    <span className="badge-pill" style={TONOS[e.tono]}>{e.texto}</span>
                  </button>
                  {visto && (
                    <pre style={{ whiteSpace: 'pre-wrap', fontFamily: 'inherit', fontSize: 13.5, margin: '10px 0 0', padding: 12, background: 'var(--bg-card)', borderRadius: 10 }}>
                      {a.texto}
                    </pre>
                  )}
                </li>
              );
            })}
          </ul>
        </details>
      )}
    </div>
  );
}

function Interruptor({ titulo, detalle, on, onCambiar }: { titulo: string; detalle: string; on: boolean; onCambiar: () => void }) {
  return (
    <li className="toggle-row" style={{ listStyle: 'none' }}>
      <div className="t">
        <b>{titulo}</b>
        <small>{detalle}</small>
      </div>
      <div
        className={`toggle ${on ? 'on' : ''}`}
        role="switch"
        aria-checked={on}
        aria-label={titulo}
        tabIndex={0}
        onClick={onCambiar}
        onKeyDown={(e) => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); onCambiar(); } }}
      />
    </li>
  );
}

function ListaTelefonos({ titulo, ayuda, lista, ocupado, onGuardar }: {
  titulo: string;
  ayuda: string;
  lista: string[];
  ocupado: boolean;
  onGuardar: (l: string[]) => Promise<boolean>;
}) {
  const [nuevo, setNuevo] = useState('');
  const normal = normalizarTelefono(nuevo);

  async function agregar() {
    if (!normal) return;
    if (lista.includes(normal)) { setNuevo(''); return; }
    if (await onGuardar([...lista, normal])) setNuevo('');
  }

  return (
    <div style={{ marginBottom: 14 }}>
      <b style={{ fontSize: 14 }}>{titulo}</b>
      <p className="muted" style={{ margin: '2px 0 8px', fontSize: 13 }}>{ayuda}</p>
      {lista.length > 0 && (
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 8 }}>
          {lista.map((t) => (
            <span key={t} className="badge-pill" style={{ ...TONOS.gris, fontSize: 13 }}>
              {verTelefono(t)}
              <button
                type="button"
                aria-label={`Quitar ${verTelefono(t)}`}
                disabled={ocupado}
                onClick={() => void onGuardar(lista.filter((x) => x !== t))}
                style={{ all: 'unset', cursor: 'pointer', display: 'grid', placeItems: 'center' }}
              >
                <X size={13} />
              </button>
            </span>
          ))}
        </div>
      )}
      {lista.length < 5 && (
        <form onSubmit={(e) => { e.preventDefault(); void agregar(); }} style={{ display: 'flex', gap: 8, alignItems: 'center', maxWidth: 360 }}>
          <input
            className="input"
            inputMode="tel"
            placeholder="Celular, p. ej. 987 654 321"
            value={nuevo}
            onChange={(e) => setNuevo(e.target.value)}
            aria-invalid={nuevo.trim() !== '' && !normal}
          />
          <button type="submit" className="btn btn-ghost btn-sm" disabled={!normal || ocupado}>
            <Plus size={14} /> Agregar
          </button>
        </form>
      )}
    </div>
  );
}
