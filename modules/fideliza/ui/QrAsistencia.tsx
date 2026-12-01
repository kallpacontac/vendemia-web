'use client';

/**
 * Caja › «QR de asistencia» (sql/0031, 30-nov-2026).
 *
 * Alvaro (Kallpa): «debe existir un QR para que el profe, con su cuenta, lo muestre y lo
 * escaneen; que cambie». El profe abre esto en su celular y lo enseña; el alumno lo escanea con la
 * cámara y suma su asistencia (o saca su tarjeta y queda sellado). El QR cambia cada 30 s: una foto
 * o un reenvío por WhatsApp deja de servir en ~1 minuto. Cada lectura nueva no hace falta: con la
 * espera de la tarjeta (12 h en Kallpa) dos lecturas seguidas no suman dos.
 *
 * Mientras está abierto, la pantalla no se apaga (Wake Lock, si el navegador lo tiene).
 * 01-dic-2026: sale siempre que la 0031 esté instalada, sea cual sea la tarjeta (visitas o sellos;
 * con puntos no aplica). Si el negocio aún no tiene sello, quien puede configurarlo lo crea aquí
 * con un toque («QR de asistencia», solo con el QR que cambia); al cajero se le dice a quién pedirlo.
 */
import { useEffect, useRef, useState } from 'react';
import { QrCode, WifiOff, X } from 'lucide-react';
import { accion, mensaje } from '@/modules/fideliza/cliente/api';
import { useFideliza } from '@/modules/fideliza/ui/Contexto';
import { useAvisar } from '@/components/panel/Avisos';
import { urlSello } from '@/modules/fideliza/dominio/config';
import { Qr } from '@/modules/fideliza/ui/Estados';

interface SelloQr {
  id: string;
  nombre: string;
  codigo: string;
  q: string;
  solo_qr: boolean;
  linea: string | null;
}
interface DatosQr {
  cada: number;
  vence_en: number;
  sellos: SelloQr[];
}

export default function QrAsistencia({ companyId }: { companyId: string }) {
  const { puede } = useFideliza();
  const avisar = useAvisar();
  const [hay, setHay] = useState(false);
  const [creando, setCreando] = useState(false);
  const [vuelta, setVuelta] = useState(0);
  const [abierto, setAbierto] = useState(false);
  const [datos, setDatos] = useState<DatosQr | null>(null);
  const [elegido, setElegido] = useState<string | null>(null);
  const [quedan, setQuedan] = useState(0);
  const [sinRed, setSinRed] = useState(false);
  const [tam, setTam] = useState(300);
  const vence = useRef(0);

  // Sin la 0031 (la acción falla), el botón no sale. Con ella, sale aunque aún no haya sello.
  useEffect(() => {
    accion<DatosQr>('sello.qr', { companyId })
      .then(() => setHay(true))
      .catch(() => setHay(false));
  }, [companyId]);

  async function crear() {
    setCreando(true);
    try {
      await accion('sello.guardar', { companyId, id: null, datos: { nombre: 'QR de asistencia', solo_qr: true } });
      avisar('Listo: tu QR de asistencia ya funciona. Horario y espera se cambian en Mi club › QR y placas.', 'ok');
      setVuelta((n) => n + 1);
    } catch (e) {
      avisar(mensaje(e), 'error');
    } finally {
      setCreando(false);
    }
  }

  // Abierto: pide el QR vigente y vuelve a pedirlo justo cuando cambia.
  useEffect(() => {
    if (!abierto) return;
    let vivo = true;
    let t: ReturnType<typeof setTimeout>;
    const pedir = async () => {
      try {
        const d = await accion<DatosQr>('sello.qr', { companyId });
        if (!vivo) return;
        setDatos(d);
        setSinRed(false);
        vence.current = Date.now() + d.vence_en * 1000;
        t = setTimeout(pedir, d.vence_en * 1000 + 400);
      } catch {
        if (!vivo) return;
        setSinRed(true);
        t = setTimeout(pedir, 5000);
      }
    };
    void pedir();
    const reloj = setInterval(() => setQuedan(Math.max(0, Math.ceil((vence.current - Date.now()) / 1000))), 500);
    const medir = () => setTam(Math.min(340, window.innerWidth - 56, window.innerHeight - 300));
    medir();
    window.addEventListener('resize', medir);
    // Que la pantalla no se apague mientras lo muestra.
    let candado: { release: () => Promise<void> } | null = null;
    const nav = navigator as Navigator & { wakeLock?: { request: (t: 'screen') => Promise<{ release: () => Promise<void> }> } };
    nav.wakeLock?.request('screen').then((c) => { candado = c; }).catch(() => {});
    const tecla = (e: KeyboardEvent) => e.key === 'Escape' && setAbierto(false);
    document.addEventListener('keydown', tecla);
    return () => {
      vivo = false;
      clearTimeout(t);
      clearInterval(reloj);
      window.removeEventListener('resize', medir);
      document.removeEventListener('keydown', tecla);
      void candado?.release().catch(() => {});
    };
  }, [abierto, companyId, vuelta]);

  if (!hay) return null;
  const sellos = datos?.sellos ?? [];
  const s = sellos.find((x) => x.id === elegido) ?? sellos[0];
  const cada = datos?.cada ?? 30;

  return (
    <>
      <button type="button" className="btn btn-ghost btn-sm fz-qrasis__abrir" onClick={() => setAbierto(true)}>
        <QrCode size={16} /> QR de asistencia
      </button>
      {abierto && (
        <div className="fz-qrasis" role="dialog" aria-modal="true" aria-label="QR de asistencia">
          <button type="button" className="q-icon fz-qrasis__cerrar" aria-label="Cerrar" onClick={() => setAbierto(false)}>
            <X size={22} />
          </button>
          {sellos.length > 1 && (
            <div className="chip-tabs fz-qrasis__sellos" role="group" aria-label="Sello">
              {sellos.map((x) => (
                <button key={x.id} type="button" className={x.id === s?.id ? 'active' : ''} aria-pressed={x.id === s?.id} onClick={() => setElegido(x.id)}>
                  {x.nombre}
                </button>
              ))}
            </div>
          )}
          {s ? (
            <>
              <p className="fz-qrasis__titulo">Escanea para marcar tu asistencia</p>
              <p className="fz-qrasis__sub">{s.linea ? `Suma en ${s.linea} · ` : ''}{s.nombre}</p>
              <div className={`fz-qrasis__qr${sinRed ? ' fz-qrasis__qr--viejo' : ''}`}>
                <Qr valor={`${urlSello(s.codigo)}?q=${s.q}`} tam={tam} />
              </div>
              <div className="fz-qrasis__barra" aria-hidden="true"><i style={{ width: `${(quedan / cada) * 100}%` }} /></div>
              <p className="fz-qrasis__nota">
                {sinRed ? (
                  <><WifiOff size={14} /> Sin conexión: este QR ya no se renueva. Revisa los datos o el wifi.</>
                ) : (
                  <>Cambia en {quedan} s. Con la cámara de su celular; si no tiene tarjeta, la saca ahí mismo y queda marcado.</>
                )}
              </p>
            </>
          ) : !datos ? (
            <p className="fz-qrasis__titulo">Cargando…</p>
          ) : (
            <>
              <p className="fz-qrasis__titulo">Aún no tienes tu QR de asistencia</p>
              {puede('devices.manage') ? (
                <>
                  <p className="fz-qrasis__nota">Se crea con un toque: de 5:00 a 22:00, de lunes a sábado. Luego lo cambias en Mi club › QR y placas.</p>
                  <button type="button" className="btn btn-primary" disabled={creando} onClick={() => void crear()}>
                    {creando ? 'Creando…' : 'Crear mi QR de asistencia'}
                  </button>
                </>
              ) : (
                <p className="fz-qrasis__nota">Pídele al dueño que lo active en Mi club › QR y placas (o que toque aquí «Crear mi QR de asistencia» desde su cuenta).</p>
              )}
            </>
          )}
        </div>
      )}
    </>
  );
}
