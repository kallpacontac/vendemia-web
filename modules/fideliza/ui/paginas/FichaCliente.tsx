'use client';

/**
 * FIDELIZA · FICHA DE CLIENTE
 *
 * El historial NO se edita: una devolución o una corrección crean un
 * movimiento nuevo que compensa, y el libro conserva los dos.
 */
import { useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { ArrowLeft, Minus } from 'lucide-react';
import { useFideliza } from '@/modules/fideliza/ui/Contexto';
import DatosCliente from '@/modules/fideliza/ui/DatosCliente';
import { Cargando, Fallo, Qr, SinPermiso } from '@/modules/fideliza/ui/Estados';
import { useAvisar } from '@/components/panel/Avisos';
import { useSesion } from '@/components/panel/Sesion';
import { useCargar } from '@/components/panel/useCargar';
import { accion, mensaje, nuevaClave, sincronizarEnSegundoPlano, type Linea } from '@/modules/fideliza/cliente/api';
import { urlTarjeta } from '@/modules/fideliza/dominio/config';
import { aCentimos, fechaHora, soles, unidades, type TipoRegla } from '@/modules/fideliza/dominio/formato';

/** 0018: de qué línea es cada fila del historial («Asistencia», «Compra»). Sin la 0018, no viene. */
interface DeLinea {
  line_label?: string;
  line_main?: boolean;
}

interface Ficha {
  id: string;
  public_code: string;
  alias: string | null;
  status: 'active' | 'suspended' | 'deleted';
  balance: number;
  rewards_available: number;
  rule_type: TipoRegla | null;
  threshold: number | null;
  reward_description: string | null;
  created_at: string;
  joined_via: string;
  lifetime_units: number;
  can_see_contacts: boolean;
  contacts: { kind: 'phone' | 'email'; value?: string; verified_at: string | null; verified_method?: string }[] | null;
  consents: Record<string, { granted: boolean; at: string }>;
  push_devices: number;
  transactions: ({
    id: string;
    kind: string;
    amount_cents: number;
    units: number;
    external_ref: string | null;
    reverses_id: string | null;
    reason: string | null;
    location_name: string | null;
    created_at: string;
    program_id: string;
  } & DeLinea)[];
  ledger: ({ id: number; kind: string; units: number; balance_after: number; created_at: string } & DeLinea)[];
  all_rewards: ({ id: string; description: string; status: string; issued_at: string; expires_at: string | null; redeemed_at: string | null } & DeLinea)[];
  /** 0017: las líneas de su tarjeta (la principal primero). El historial de abajo es el de la principal. */
  lines?: Linea[];
  wallet: { state: string; desired_rev: number; synced_rev: number; save_links_issued: number; last_error: string | null; last_synced_at: string | null } | null;
}

const TX: Record<string, string> = { purchase: 'Compra', visit: 'Visita', refund: 'Devolución', adjustment: 'Corrección' };
const LIBRO: Record<string, string> = { earn: 'Suma', reverse: 'Devolución', reward_issue: 'Premio emitido', reward_revoke: 'Premio anulado', adjust: 'Corrección' };
const PREMIO: Record<string, string> = { available: 'Disponible', redeemed: 'Canjeado', expired: 'Vencido', revoked: 'Anulado' };
const LIBRO_MES: Record<string, string> = { period_reset: 'Empezó un mes nuevo' };

/** La etiqueta de la línea, solo cuando la tarjeta tiene más de una. */
function Chip({ x, ver }: { x: DeLinea; ver: boolean }) {
  if (!ver || !x.line_label) return null;
  return (
    <span className={`badge-pill ${x.line_main ? 'b-new' : 'b-hot'}`} style={{ marginRight: 6 }}>
      {x.line_label}
    </span>
  );
}

export default function FichaCliente() {
  const { memberId } = useParams<{ memberId: string }>();
  const { companyId, puede } = useFideliza();
  const avisar = useAvisar();
  // 24-nov-2026: lo técnico (sincronización de Wallet, el libro) solo lo ve el equipo de Vendemia.
  const tecnico = useSesion().esAdminPlataforma;
  const [enlace, setEnlace] = useState<string | null>(null);
  const [devolucion, setDevolucion] = useState<null | { tx: Ficha['transactions'][number]; importe: string; motivo: string; clave: string }>(null);
  const [ajuste, setAjuste] = useState<null | { units: string; motivo: string; clave: string; linea: string | null }>(null);
  /** 0018: qué línea se mira en el historial (null = todas). */
  const [verLinea, setVerLinea] = useState<string | null>(null);
  /** 0029: «Borrar tarjeta» pide confirmar aquí mismo (window.prompt no abre en la app del celular). */
  const [confirmarBorrado, setConfirmarBorrado] = useState(false);
  const [borrando, setBorrando] = useState(false);
  /** Suspender/Reactivar: el motivo se escribe aquí (null = cerrado). */
  const [estado, setEstado] = useState<string | null>(null);
  const router = useRouter();

  const { datos: f, cargando, error, releer } = useCargar(
    async () => (companyId ? accion<Ficha>('miembro.ficha', { companyId, memberId }) : null),
    [companyId, memberId],
  );

  if (!puede('members.read')) return <SinPermiso que="las fichas de clientes" />;
  if (cargando && !f) return <Cargando texto="Cargando la ficha…" />;
  if (error) return <Fallo texto={error} reintentar={releer} />;
  if (!f) return null;

  const hacer = async (nombre: string, datos: Record<string, unknown>, ok: string, wallet = true) => {
    try {
      const r = await accion<Record<string, unknown>>(nombre, { companyId, memberId, ...datos });
      avisar(ok);
      if (wallet) sincronizarEnSegundoPlano(companyId!);
      releer();
      return r;
    } catch (e) {
      avisar(mensaje(e), 'error');
      return null;
    }
  };

  async function rotar() {
    if (!window.confirm('Se crea un enlace nuevo y el anterior deja de funcionar. Hazlo solo con la persona delante. ¿Seguir?')) return;
    const r = await hacer('miembro.rotar', {}, 'Enlace nuevo creado', false);
    if (r?.card_token) setEnlace(urlTarjeta(String(r.card_token)));
  }

  async function exportar() {
    try {
      const r = await accion('miembro.exportar', { companyId, memberId });
      const blob = new Blob([JSON.stringify(r, null, 2)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `fideliza-${f!.public_code}.json`;
      a.click();
      URL.revokeObjectURL(a.href);
    } catch (e) {
      avisar(mensaje(e), 'error');
    }
  }

  async function cambiarEstado() {
    const suspender = f!.status === 'active';
    const r = await hacer(
      'miembro.estado',
      { status: suspender ? 'suspended' : 'active', reason: estado?.trim() || (suspender ? 'Suspendida desde el panel' : 'Reactivada desde el panel') },
      suspender ? 'Tarjeta suspendida' : 'Tarjeta reactivada',
    );
    if (r) setEstado(null);
  }

  async function eliminar() {
    setBorrando(true);
    try {
      await accion('miembro.eliminar', { companyId, memberId });
      avisar('Tarjeta borrada');
      router.replace('/panel/fideliza/clientes');
    } catch (e) {
      avisar(mensaje(e), 'error');
      setBorrando(false);
    }
  }

  async function devolver() {
    if (!devolucion) return;
    const centimos = devolucion.importe.trim() ? aCentimos(devolucion.importe) : null;
    if (devolucion.importe.trim() && centimos === null) return avisar('Importe no válido', 'error');
    const r = await hacer(
      'caja.devolver',
      { transactionId: devolucion.tx.id, amountCents: centimos, reason: devolucion.motivo, idempotencyKey: devolucion.clave },
      'Devolución registrada',
    );
    if (r) setDevolucion(null);
  }

  async function ajustar() {
    if (!ajuste) return;
    const n = Number(ajuste.units);
    if (!Number.isInteger(n) || n === 0) return avisar('Cantidad no válida (entero, positivo o negativo).', 'error');
    const r = await hacer(
      'caja.ajustar',
      { units: n, reason: ajuste.motivo, idempotencyKey: ajuste.clave, ...(ajuste.linea ? { programId: ajuste.linea } : {}) },
      'Corrección registrada',
    );
    if (r) setAjuste(null);
  }

  // 0017/0018: con varias líneas, el historial se filtra con un toque y cada fila lleva su línea.
  const varias = (f.lines?.length ?? 0) > 1;

  /**
   * «Restar» de un toque (30-nov-2026, Alvaro: «agrégalo a clientes, solo admin/dueño»). Lo mismo que
   * «Restar sello» de la Caja: −1 en el libro con motivo; la base exige ops.refund (dueño y encargado;
   * el admin del panel es encargado desde fideliza 0027). Uno por línea de la tarjeta (Asistencia,
   * Compra…). Los puntos no: van por «Corregir saldo», con su cantidad. No es «Devolver»: devolver
   * anula UNA operación concreta del historial (y su importe); restar quita uno sin elegir cuál.
   */
  const restables = (varias
    ? f.lines!.filter((l) => l.member_id && l.rule_type !== 'points' && l.balance > 0)
        .map((l) => ({ programId: l.program_id as string | null, linea: l.label, regla: l.rule_type, balance: l.balance }))
    : f.rule_type !== 'points' && f.balance > 0 ? [{ programId: null, linea: '', regla: f.rule_type, balance: f.balance }] : []);
  async function restarUno(r: (typeof restables)[number]) {
    const una = r.regla === 'visits' ? 'una visita' : 'un sello';
    if (!window.confirm(`¿Restar ${una}${r.linea ? ` en ${r.linea}` : ''}? Lleva ${r.balance}; quedará en ${r.balance - 1}.`)) return;
    await hacer('caja.ajustar', { units: -1, reason: 'Restado en la ficha', idempotencyKey: nuevaClave(), ...(r.programId ? { programId: r.programId } : {}) },
      `Se restó ${una}. Lleva ${r.balance - 1}.`);
  }
  const enVista = (x: DeLinea) => !verLinea || x.line_label === verLinea;
  const reglaDe = (programId: string) => f.lines?.find((l) => l.program_id === programId)?.rule_type ?? f.rule_type;
  const premiosPorCanjear = varias ? f.lines!.reduce((s, l) => s + l.rewards_available, 0) : f.rewards_available;

  /** Le queda algo por devolver: unidades o importe que ninguna devolución anterior compensó. */
  const reembolsable = (t: Ficha['transactions'][number]) => {
    if (t.kind !== 'purchase' && t.kind !== 'visit') return false;
    const previas = f.transactions.filter((x) => x.kind === 'refund' && x.reverses_id === t.id);
    const unidadesHechas = previas.reduce((s, x) => s - x.units, 0);
    const importeHecho = previas.reduce((s, x) => s + x.amount_cents, 0);
    return unidadesHechas < t.units || importeHecho < t.amount_cents;
  };

  return (
    <>
      <Link href="/panel/fideliza/clientes" className="btn btn-ghost btn-sm" style={{ marginBottom: 12 }}>
        <ArrowLeft size={14} /> Clientes
      </Link>

      <div className="fz-col2">
        <div className="card">
          <div className="fz-miembro">
            <div>
              <div className="fz-mono" style={{ fontSize: 20, fontWeight: 800 }}>
                {f.public_code}
              </div>
              <div>{f.alias ?? <span className="muted">Sin nombre</span>}</div>
              <span className={`badge-pill ${f.status === 'active' ? 'b-new' : f.status === 'suspended' ? 'b-hot' : 'b-mute'}`}>
                {f.status === 'active' ? 'Activa' : f.status === 'suspended' ? 'Suspendida' : 'Borrada'}
              </span>
            </div>
            <div style={{ textAlign: 'right' }}>
              {!varias && (
                <>
                  <div className="fz-saldo">{f.balance}</div>
                  <div className="muted">{f.rule_type ? unidades(f.balance, f.rule_type).replace(/^[-\d.,\s]+/, '') : ''}</div>
                </>
              )}
              <div className="muted" style={{ fontSize: 12 }}>
                {premiosPorCanjear} premio(s) disponible(s)
              </div>
            </div>
          </div>
          {varias && (
            <ul className="fz-lista" style={{ marginTop: 10 }}>
              {f.lines!.map((l) => (
                <li key={l.program_id}>
                  <span>
                    <b>{l.label}</b>
                    <span className="muted">
                      {' '}
                      · {l.balance} / {l.threshold ?? '—'}
                      {l.period === 'month' ? ' este mes' : ''}
                    </span>
                  </span>
                  <span className="muted">{l.rewards.length ? l.rewards.map((r) => r.description).join(' · ') : 'Sin premios por canjear'}</span>
                </li>
              ))}
            </ul>
          )}
          <p className="fz-def">
            Alta {fechaHora(f.created_at)} · desde {f.joined_via === 'public' ? 'la página pública' : f.joined_via} · acumulado histórico {f.lifetime_units}
          </p>

          {/* 24-nov-2026: los datos del cliente en una lista corta y una sola ventana para editarlos (ui/DatosCliente). */}
          {companyId && f.status !== 'deleted' && (
            <DatosCliente
              companyId={companyId}
              memberId={f.id}
              alias={f.alias}
              contactos={f.contacts}
              verContactos={f.can_see_contacts}
              editable={puede('members.manage')}
              puedeVerificar={puede('members.create')}
              activa={f.status === 'active' || f.status === 'suspended'}
              alGuardar={releer}
            />
          )}

          <p className="fz-def fz-ficha__canales">
            Avisos al celular: <b>{f.consents.push?.granted ? 'sí' : 'no'}</b> · Google Wallet: <b>{f.wallet ? 'la guardó' : 'no'}</b>
            {puede('members.manage') && f.consents.push?.granted && (
              <button className="nc-link" onClick={() => void hacer('miembro.consentimiento', { channel: 'push', granted: false, source: 'panel' }, 'Baja de avisos registrada', false)}>
                Dar de baja de avisos
              </button>
            )}
          </p>
          {tecnico && f.wallet && (
            <p className="fz-def" style={{ marginTop: 0 }}>
              Wallet: {f.wallet.state === 'synced' && f.wallet.synced_rev >= f.wallet.desired_rev ? 'al día' : f.wallet.state === 'error' ? `error: ${f.wallet.last_error}` : 'pendiente'} ·
              enlaces {f.wallet.save_links_issued} · {fechaHora(f.wallet.last_synced_at)}{' '}
              {puede('wallet.manage') && (
                <button className="nc-link" onClick={() => void hacer('wallet.resincronizar', {}, 'Actualización de Wallet en cola')}>Reintentar</button>
              )}
            </p>
          )}
        </div>

        <div className="card">
          <h3 style={{ fontSize: 15, marginBottom: 10 }}>Acciones</h3>
          <div className="fz-fila">
            {puede('members.create') && f.status === 'active' && (
              <button className="btn btn-ghost btn-sm" onClick={() => void rotar()}>
                Nuevo enlace de tarjeta
              </button>
            )}
            {puede('ops.refund') && f.status === 'active' && (
              <button className="btn btn-ghost btn-sm" onClick={() => setAjuste({ units: '', motivo: '', clave: nuevaClave(), linea: null })}>
                Corregir saldo
              </button>
            )}
            {puede('ops.refund') && f.status === 'active' && restables.map((r) => (
              <button key={r.programId ?? 'principal'} className="btn btn-ghost btn-sm" onClick={() => void restarUno(r)}>
                <Minus size={14} /> Restar {r.regla === 'visits' ? 'visita' : 'sello'}{r.linea ? ` · ${r.linea}` : ''}
              </button>
            ))}
          </div>
          <details className="fz-mas">
            <summary>Más opciones</summary>
            <div className="fz-fila">
            {puede('members.manage') && f.status !== 'deleted' && (
              <button className="btn btn-ghost btn-sm" onClick={() => setEstado(estado === null ? '' : null)}>
                {f.status === 'active' ? 'Suspender' : 'Reactivar'}
              </button>
            )}
            {puede('members.export') && (
              <button className="btn btn-ghost btn-sm" onClick={() => void exportar()}>
                Exportar datos (JSON)
              </button>
            )}
            </div>
            {estado !== null && puede('members.manage') && f.status !== 'deleted' && (
              <div style={{ marginTop: 10 }}>
                <p className="fz-def" style={{ marginTop: 0 }}>
                  {f.status === 'active'
                    ? 'Mientras esté suspendida no suma sellos, no canjea premios y no recibe avisos. Se puede reactivar cuando quieras.'
                    : 'Vuelve a sumar sellos y a canjear premios, con todo lo que tenía.'}
                </p>
                <input
                  className="input"
                  placeholder="Motivo (opcional)"
                  value={estado}
                  maxLength={200}
                  onChange={(e) => setEstado(e.target.value)}
                />
                <div className="fz-fila" style={{ marginTop: 8 }}>
                  <button className="btn btn-sm" onClick={() => void cambiarEstado()}>
                    {f.status === 'active' ? 'Sí, suspender' : 'Sí, reactivar'}
                  </button>
                  <button className="btn btn-ghost btn-sm" onClick={() => setEstado(null)}>
                    Cancelar
                  </button>
                </div>
              </div>
            )}
          </details>

          {puede('members.delete') && (
            <div style={{ marginTop: 12 }}>
              {!confirmarBorrado ? (
                <button className="btn btn-ghost btn-sm" style={{ color: '#B4232A' }} onClick={() => setConfirmarBorrado(true)}>
                  Borrar tarjeta
                </button>
              ) : (
                <div style={{ border: '1px solid #F1C0C3', background: '#FDF2F2', borderRadius: 10, padding: 12 }}>
                  <p className="fz-def" style={{ marginTop: 0 }}>
                    Se borra la tarjeta de <b>{f.alias || 'este cliente'}</b> con todo: sellos, visitas, premios y avisos.
                    No se puede deshacer. Podrá volver a unirse con el mismo celular.
                  </p>
                  <div className="fz-fila">
                    <button
                      className="btn btn-sm"
                      style={{ background: '#B4232A', color: '#fff' }}
                      disabled={borrando}
                      onClick={() => void eliminar()}
                    >
                      {borrando ? 'Borrando…' : 'Sí, borrar tarjeta'}
                    </button>
                    <button className="btn btn-ghost btn-sm" disabled={borrando} onClick={() => setConfirmarBorrado(false)}>
                      Cancelar
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {enlace && (
            <div style={{ marginTop: 14 }}>
              <p className="fz-def">Enlace nuevo (solo se enseña ahora). El anterior ya no funciona.</p>
              <Qr valor={enlace} tam={200} />
              <input className="input" readOnly value={enlace} onFocus={(e) => e.target.select()} style={{ marginTop: 8 }} />
            </div>
          )}


          {ajuste && (
            <div style={{ marginTop: 14 }}>
              <p className="fz-def">Suma (positivo) o resta (negativo) unidades. Queda en el libro con tu usuario y el motivo.</p>
              {varias && (
                <div className="fz-fila" role="radiogroup" aria-label="En qué línea" style={{ gap: 6, marginBottom: 8 }}>
                  {f.lines!.map((l) => {
                    const valor = l.main ? null : l.program_id;
                    return (
                      <button
                        key={l.program_id}
                        type="button"
                        role="radio"
                        aria-checked={ajuste.linea === valor}
                        className={`btn btn-sm ${ajuste.linea === valor ? 'btn-primary' : 'btn-ghost'}`}
                        onClick={() => setAjuste({ ...ajuste, linea: valor })}
                      >
                        {l.label}
                      </button>
                    );
                  })}
                </div>
              )}
              <input className="input" inputMode="numeric" placeholder="Ej.: 2 o -1" value={ajuste.units} onChange={(e) => setAjuste({ ...ajuste, units: e.target.value })} style={{ marginBottom: 8 }} />
              <input className="input" placeholder="Motivo" maxLength={200} value={ajuste.motivo} onChange={(e) => setAjuste({ ...ajuste, motivo: e.target.value })} />
              <div className="fz-fila" style={{ marginTop: 8 }}>
                <button className="btn btn-primary btn-sm" onClick={() => void ajustar()}>
                  Registrar corrección
                </button>
                <button className="btn btn-ghost btn-sm" onClick={() => setAjuste(null)}>
                  Cancelar
                </button>
              </div>
            </div>
          )}

          {devolucion && (
            <div style={{ marginTop: 14 }}>
              <p className="fz-def">
                Devolución de la {TX[devolucion.tx.kind]?.toLowerCase()} del {fechaHora(devolucion.tx.created_at)} ({soles(devolucion.tx.amount_cents)}, {devolucion.tx.units} u.). Deja el importe vacío para devolverla entera.
              </p>
              {reglaDe(devolucion.tx.program_id) === 'points' && (
                <input className="input" inputMode="decimal" placeholder="Importe devuelto (S/), vacío = todo" value={devolucion.importe} onChange={(e) => setDevolucion({ ...devolucion, importe: e.target.value })} style={{ marginBottom: 8 }} />
              )}
              <input className="input" placeholder="Motivo" maxLength={200} value={devolucion.motivo} onChange={(e) => setDevolucion({ ...devolucion, motivo: e.target.value })} />
              <div className="fz-fila" style={{ marginTop: 8 }}>
                <button className="btn btn-primary btn-sm" onClick={() => void devolver()}>
                  Registrar devolución
                </button>
                <button className="btn btn-ghost btn-sm" onClick={() => setDevolucion(null)}>
                  Cancelar
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {varias && (
        <div className="fz-fila" role="radiogroup" aria-label="Qué historial ver" style={{ gap: 6, marginTop: 16 }}>
          {[null, ...f.lines!.map((l) => l.label)].map((v) => (
            <button
              key={v ?? 'todo'}
              type="button"
              role="radio"
              aria-checked={verLinea === v}
              className={`btn btn-sm ${verLinea === v ? 'btn-primary' : 'btn-ghost'}`}
              onClick={() => setVerLinea(v)}
            >
              {v ?? 'Todo'}
            </button>
          ))}
        </div>
      )}

      <div className="card" style={{ marginTop: varias ? 10 : 16 }}>
        <h3 style={{ fontSize: 15, marginBottom: 8 }}>Operaciones</h3>
        {!f.transactions.filter(enVista).length ? (
          <p className="muted">Sin operaciones.</p>
        ) : (
          <div className="table-card" style={{ boxShadow: 'none' }}>
            <table className="table">
              <thead>
                <tr>
                  <th>Fecha</th>
                  <th>Tipo</th>
                  <th>Importe</th>
                  <th>Unidades</th>
                  <th>Comprobante</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {f.transactions.filter(enVista).map((t) => (
                  <tr key={t.id}>
                    <td>{fechaHora(t.created_at)}</td>
                    <td>
                      <Chip x={t} ver={varias} />
                      {TX[t.kind] ?? t.kind}
                      {t.reason && <div className="muted" style={{ fontSize: 12 }}>{t.reason}</div>}
                      {t.location_name && <div className="muted" style={{ fontSize: 12 }}>{t.location_name}</div>}
                    </td>
                    <td>{t.amount_cents ? soles(t.amount_cents) : '—'}</td>
                    <td>{t.units > 0 ? `+${t.units}` : t.units}</td>
                    <td className="fz-mono">{t.external_ref ?? '—'}</td>
                    <td>
                      {puede('ops.refund') && reembolsable(t) && (
                        <button className="btn btn-ghost btn-sm" onClick={() => setDevolucion({ tx: t, importe: '', motivo: '', clave: nuevaClave() })}>
                          Devolver
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="fz-col2" style={{ marginTop: 16 }}>
        {tecnico && <div className="card">
          <h3 style={{ fontSize: 15, marginBottom: 8 }}>Libro (últimos movimientos)</h3>
          <ul className="fz-lista">
            {f.ledger.filter(enVista).map((l) => (
              <li key={l.id}>
                <span>
                  <Chip x={l} ver={varias} />
                  {LIBRO[l.kind] ?? LIBRO_MES[l.kind] ?? l.kind} <span className="muted">{fechaHora(l.created_at)}</span>
                </span>
                <span>
                  {l.units > 0 ? `+${l.units}` : l.units} → <b>{l.balance_after}</b>
                </span>
              </li>
            ))}
            {!f.ledger.filter(enVista).length && <li className="muted">Sin movimientos.</li>}
          </ul>
        </div>}
        <div className="card">
          <h3 style={{ fontSize: 15, marginBottom: 8 }}>Premios</h3>
          <ul className="fz-lista">
            {f.all_rewards.filter(enVista).map((r) => (
              <li key={r.id}>
                <span>
                  <Chip x={r} ver={varias} />
                  {r.description} <span className="muted">{fechaHora(r.issued_at)}</span>
                </span>
                <span className={`badge-pill ${r.status === 'available' ? 'b-new' : 'b-mute'}`}>
                  {PREMIO[r.status] ?? r.status}
                  {r.status === 'available' && r.expires_at ? ` · vence ${fechaHora(r.expires_at)}` : ''}
                </span>
              </li>
            ))}
            {!f.all_rewards.filter(enVista).length && <li className="muted">Todavía no ha conseguido premios.</li>}
          </ul>
        </div>
      </div>
    </>
  );
}
