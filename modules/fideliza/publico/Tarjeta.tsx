'use client';

import { fotoEnCirculo } from '@/modules/fideliza/dominio/encuadre';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, CalendarPlus, Check, ChevronDown, Gift, Sparkles, Star } from 'lucide-react';
import { UNIDAD, diaLargo, fechaHora, horaSola, type TipoRegla } from '@/modules/fideliza/dominio/formato';
import { AGENDA_URL } from '@/modules/tu-pagina/dominio/config';
import { colorValido, mezcla, resolverEstilo, tintaSobre, type Estilo } from '@/modules/fideliza/dominio/estilo';
import { urlNegocio } from '@/modules/fideliza/dominio/config';
import { SELLOS, selloValido, trazoSello } from '@/modules/fideliza/dominio/sellos';
import { conAvisosEnTarjeta, conWalletEnTarjeta, nombreVisita } from '@/modules/fideliza/dominio/tarjetaOpciones';
import { celularRegistroValido, type PerfilRegistro } from '@/modules/fideliza/dominio/registro';
import AvisoActivar from './AvisoActivar';
import PasoGuardar from './PasoGuardar';
import ExtrasTarjeta from './ExtrasTarjeta';
import { compartirVale, useFotoVale } from './RegalaVisita';
import AvisoInstalar, { EVENTO as PEDIR_INSTALAR, type EventoInstalar } from './AvisoInstalar';
import { enlaceChrome, errorDeAvisos, navegadorSinApp } from './navegador';
import type { Extras } from './ExtrasTarjeta';
import { instalarGuardado, soltarInstalarGuardado } from '@/components/panel/Instalable';

export interface DatosTarjeta {
  status: 'ok' | 'not_found';
  member: { public_code: string; alias: string | null; status: string; balance: number; rewards_available: number; qr_token: string };
  brand: { slug: string; display_name: string; tagline: string; logo_url: string | null; bg_color: string; support_url: string | null; style?: Partial<Estilo> | null; registro?: unknown };
  /** Con period 'month' (0015) el saldo es el del mes y threshold/reward son el SIGUIENTE nivel. */
  program: { name: string; description: string; status: string; rule_type: TipoRegla | null; threshold: number | null; reward: string | null; period?: 'none' | 'month' } | null;
  rewards: { description: string; expires_at: string | null }[];
  /** 0024: `visit` cuando el sello vino de cobrar una cita en la Caja (qué, con quién, dónde). */
  movements: { kind: string; units: number; at: string; visit?: Visita | null }[];
  /** 0024: la agenda de Mi página (agenda.vendemias.com/<slug>), si reserva. Para «Reservar otra vez». */
  reservar_slug?: string | null;
  wallet: { state: string; pending: boolean; links_issued: number } | null;
  push: { consent: boolean; devices: number };
  contacts: { kind: 'phone' | 'email'; verified: boolean }[];
  /**
   * 0017: las líneas de la tarjeta, la principal primero (Kallpa: «Asistencia» y
   * «Compra»). Con una sola, la tarjeta es la de siempre.
   */
  lines?: {
    label: string;
    main: boolean;
    rule_type: TipoRegla | null;
    balance: number;
    threshold: number | null;
    reward: string | null;
    period: 'none' | 'month';
    rewards: { description: string; expires_at: string | null }[];
  }[];
}

export interface Visita {
  servicio: string | null;
  barbero: string | null;
  barbero_id: string | null;
  sede: string | null;
}

/** La reserva con el mismo barbero (y la misma sede): Escaparate lee ?barbero= y ?sede=. */
const reservarCon = (slug: string, v: Visita) => {
  const q = new URLSearchParams();
  if (v.sede) q.set('sede', v.sede);
  if (v.barbero_id) q.set('barbero', v.barbero_id);
  return `${AGENDA_URL}/${slug}/reservar?${q}`;
};

const MOV: Record<string, string> = {
  earn: 'Acumulaste',
  reverse: 'Devolución',
  reward_issue: 'Premio conseguido',
  reward_revoke: 'Premio anulado',
  adjust: 'Ajuste del local',
  period_reset: 'Empezó un mes nuevo',
};

async function pedir<T>(cuerpo: Record<string, unknown>): Promise<T> {
  const r = await fetch('/api/fideliza/publico/tarjeta', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(cuerpo),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((j as { error?: string }).error ?? 'No se pudo completar.');
  return j as T;
}

function CompletarPerfil({ inicial, token, nueva, alGuardar }: {
  inicial: PerfilRegistro; token: string; nueva: boolean; alGuardar: () => Promise<void>;
}) {
  const [campos, setCampos] = useState(inicial);
  const [abierto, setAbierto] = useState(false);
  const [guardando, setGuardando] = useState(false);
  const [mensaje, setMensaje] = useState('');
  useEffect(() => { if (nueva) setAbierto(true); }, [nueva]);

  async function guardar(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const datos = new FormData(e.currentTarget);
    const nombre = String(datos.get('nombre') ?? '').trim();
    const celular = String(datos.get('celular') ?? '').trim();
    if (!nombre && !celular) { setMensaje('Agrega un dato o toca «Ahora no».'); return; }
    if (nombre && nombre.length < 2) { setMensaje('Escribe tu nombre con al menos dos caracteres.'); return; }
    if (celular && !celularRegistroValido(celular)) { setMensaje('Revisa tu número de celular.'); return; }
    setGuardando(true);
    setMensaje('');
    try {
      const r = await pedir<PerfilRegistro>({
        accion: 'registro_perfil', token, ...(nombre ? { nombre } : {}), ...(celular ? { celular } : {}),
      });
      setCampos(r);
      setAbierto(false);
      setMensaje('Datos guardados.');
      await alGuardar();
    } catch (e) {
      setMensaje(e instanceof Error ? e.message : 'No se pudieron guardar tus datos.');
    } finally {
      setGuardando(false);
    }
  }

  const quedanCampos = campos.nombre || campos.celular;
  if (!quedanCampos && !mensaje) return null;
  return (
    <section className="fz-caja fz-caja--flujo" aria-label="Completar perfil">
      {quedanCampos && (
        <h2>Completa tu perfil</h2>
      )}
      {quedanCampos && (abierto ? (
        <form onSubmit={(e) => void guardar(e)}>
          {campos.nombre && <label className="fz-label">Nombre (opcional)
            <input className="fz-input" name="nombre" maxLength={40} autoComplete="name" />
          </label>}
          {campos.celular && <label className="fz-label">Celular (opcional)
            <input className="fz-input" name="celular" type="tel" maxLength={20} autoComplete="tel" />
          </label>}
          <button className="fz-btn" type="submit" disabled={guardando}>{guardando ? 'Guardando…' : 'Guardar datos'}</button>
          <button className="fz-link" type="button" disabled={guardando} onClick={() => { setAbierto(false); setMensaje(''); }}>Ahora no</button>
        </form>
      ) : (
        <button className="fz-btn" type="button" onClick={() => { setAbierto(true); setMensaje(''); }}>Agregar mis datos</button>
      ))}
      {mensaje && <p className="fz-nota" role="status">{mensaje}</p>}
    </section>
  );
}

const b64 = (s: string) => {
  const p = (s + '='.repeat((4 - (s.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/');
  return Uint8Array.from(atob(p), (c) => c.charCodeAt(0));
};

export default function Tarjeta(props: {
  token: string;
  inicial: DatosTarjeta;
  leidoEn: string;
  qrSvg: string;
  vapid: string | null;
  walletDisponible: boolean;
  walletDemo: boolean;
  /** 0026: el enlace para reseñar en Google, si el dueño puso el botón en la tarjeta. */
  resena?: string | null;
  perfilRegistro?: PerfilRegistro | null;
  /**
   * 7-dic-2026: la vista previa de Mi club (ui/VistaTarjeta → /vista/tarjeta) pinta ESTA
   * tarjeta con datos de ejemplo, para que nunca se quede atrás de la real. En muestra no
   * llama al servidor, no registra el service worker, no guarda nada en el teléfono ni
   * saca los avisos de abajo; y sigue a `inicial` cada vez que el dueño cambia algo.
   */
  muestra?: { extras: Extras | null };
}) {
  const { token, muestra } = props;
  const [dLeido, setD] = useState(props.inicial);
  const d = muestra ? props.inicial : dLeido;
  const [leido, setLeido] = useState(props.leidoEn);
  /** La pantalla de celebración: el premio cambió mientras la tarjeta estaba abierta. */
  const [fiesta, setFiesta] = useState<null | { tipo: 'ganado' | 'canjeado'; premio: string }>(null);
  /** Qué visita de «Últimos movimientos» está desplegada (una a la vez). Cerrada al cargar. */
  const [visitaAbierta, setVisitaAbierta] = useState<number | null>(null);
  /** 0033: el mensaje listo para regalar un vale, si el negocio lo tiene prendido. */
  const [regalar, setRegalar] = useState<{ mensaje: string; regalo: string | null; foto: string | null } | null>(null);
  // 17-dic-2026: con la celebración abierta se baja la foto del vale; al tocar «Regálale…» va como
  // foto + texto (como el bloque de abajo). Sin ella, WhatsApp con el texto, como antes.
  const fotoFiesta = useFotoVale(regalar?.foto ?? null, fiesta !== null);
  const ultimo = useRef(props.inicial);
  const [enLinea, setEnLinea] = useState(true);
  const [aviso, setAviso] = useState<string | null>(null);
  const [nueva, setNueva] = useState(false);
  const [walletGuardada, setWalletGuardada] = useState(false);
  const [walletVerificada, setWalletVerificada] = useState(false);
  /** Cuántas respuestas de Google van (el paso «Guarda tu tarjeta» espera una nueva al volver). */
  const [walletVez, setWalletVez] = useState(0);
  /**
   * sql/0035: el sello de regalo por guardarla. `activo` = el negocio lo da; `dado` = esta tarjeta
   * (o este celular) ya lo recibió. null = aún no se sabe (o sin la 0035): no se promete nada.
   */
  const [regaloCfg, setRegaloCfg] = useState<{ activo: boolean; dado: boolean } | null>(null);
  const [regaloGanado, setRegaloGanado] = useState(false);
  /** El paso «Guarda tu tarjeta» está abierto / ya salió en esta visita (entonces no salen los avisos de abajo). */
  const [pasoAbierto, setPasoAbierto] = useState(false);
  const [pasoVisto, setPasoVisto] = useState(false);
  const alCambiarPaso = useCallback((abierto: boolean) => {
    setPasoAbierto(abierto);
    if (abierto) setPasoVisto(true);
  }, []);
  const appAnotada = useRef(false);
  const comprobandoWallet = useRef(false);
  const volviendoDeWallet = useRef(false);
  const [ocupado, setOcupado] = useState<string | null>(null);
  const [plataforma, setPlataforma] = useState<'ios' | 'android' | 'otra'>('otra');
  const [pushPosible, setPushPosible] = useState(false);
  /** Android fuera de Chrome (Mi Browser, el de Facebook…): ni instala ni recibe avisos. */
  const [sinApp, setSinApp] = useState<string | null>(null);
  const [quiereAvisos, setQuiereAvisos] = useState(false);
  const [permisoAvisos, setPermisoAvisos] = useState<NotificationPermission>('default');
  // Los avisos son por teléfono: que la base cuente un equipo (quizá otro celular) no dice que
  // ESTE reciba. null = aún no se sabe y vale lo que dice la base.
  const [suscritoAqui, setSuscritoAqui] = useState<boolean | null>(null);
  // Mientras se ofrece activar los avisos no sale el de instalar: uno por visita.
  const [cederInstalar, setCederInstalar] = useState(false);
  // El «Instalar» de Android llega una sola vez al cargar: se guarda para el aviso y el botón.
  const [instalar, setInstalar] = useState<EventoInstalar | null>(null);
  const [avisoVisible, setAvisoVisible] = useState(false);
  const soltarInstalar = useCallback(() => {
    soltarInstalarGuardado(); // El aviso de Chrome sirve una sola vez.
    setInstalar(null);
  }, []);
  // Abierta desde el icono (ya instalada): no se vuelve a explicar cómo instalarla.
  const [enApp, setEnApp] = useState(false);

  const tipo = d.program?.rule_type ?? 'stamps';
  const umbral = d.program?.threshold ?? 0;
  const progreso = umbral ? Math.max(0, Math.min(d.member.balance, umbral)) : 0;
  const sellos = tipo === 'stamps' && umbral > 0 && umbral <= 12;
  // 0017: las demás líneas (la principal es la tarjeta de arriba) y todos los premios por canjear.
  const otras = d.lines && d.lines.length > 1 ? d.lines.filter((l) => !l.main) : [];
  const premios = [...d.rewards, ...otras.flatMap((l) => l.rewards)];
  // 7-dic-2026: los avisos de abajo hablan de SU premio y de cuánto le falta, no en general.
  const faltan = umbral > 0 && d.program?.period !== 'month' ? umbral - progreso : 0;
  const gancho = {
    premio: d.program?.reward?.trim() || null,
    tienePremio: premios.length > 0,
    faltan: faltan > 0 ? `${faltan.toLocaleString('es-PE')} ${faltan === 1 ? UNIDAD[tipo].una : UNIDAD[tipo].varias}` : null,
    unoSolo: faltan === 1,
    regalo: null as string | null,
  };

  useEffect(() => {
    if (!props.walletDisponible || muestra) return;
    const comprobar = async () => {
      if (comprobandoWallet.current) return;
      comprobandoWallet.current = true;
      try {
        const r = await pedir<{ guardada: boolean; regalo?: boolean }>({ accion: 'wallet_estado', token });
        setWalletGuardada(r.guardada);
        if (r.guardada) volviendoDeWallet.current = false;
        if (r.regalo) ganoRegalo();
      } catch {
        // Si Google no responde, conservamos el botón y no afirmamos que se guardó.
      } finally {
        setWalletVerificada(true);
        setWalletVez((n) => n + 1);
        setOcupado((actual) => actual === 'wallet' ? null : actual);
        comprobandoWallet.current = false;
      }
    };
    let segundoIntento: number | undefined;
    const alVolver = () => {
      void comprobar();
      if (volviendoDeWallet.current) {
        window.clearTimeout(segundoIntento);
        segundoIntento = window.setTimeout(() => { if (volviendoDeWallet.current) void comprobar(); }, 2800);
      }
    };
    const alVisibilizar = () => { if (document.visibilityState === 'visible') alVolver(); };
    void comprobar();
    window.addEventListener('pageshow', alVolver);
    document.addEventListener('visibilitychange', alVisibilizar);
    return () => {
      window.removeEventListener('pageshow', alVolver);
      document.removeEventListener('visibilitychange', alVisibilizar);
      window.clearTimeout(segundoIntento);
    };
  }, [token, props.walletDisponible]);

  // sql/0035: ¿regala un sello por guardarla? Sin la 0035 responde que no.
  useEffect(() => {
    if (muestra) return;
    pedir<{ regalo?: boolean; regalo_dado?: boolean }>({ accion: 'guardar_estado', token })
      .then((r) => setRegaloCfg({ activo: r.regalo === true, dado: r.regalo_dado === true }))
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  /**
   * Con la tarjeta abierta en el mostrador, lo que hace el empleado se ve solo:
   * se relee cada 12 s (y al volver a la pestaña). Si baja el número de premios
   * y no fue por vencimiento ni por una devolución (que devuelve las unidades),
   * es que se canjeó; si sube, lo acaba de ganar.
   */
  useEffect(() => {
    if (muestra) return;
    const leer = async () => {
      if (document.visibilityState !== 'visible' || !navigator.onLine) return;
      try {
        const r = await pedir<DatosTarjeta>({ accion: 'ver', token });
        if (r.status !== 'ok') return;
        const antes = ultimo.current;
        ultimo.current = r;
        setD(r);
        setLeido(new Date().toISOString());
        if (r.rewards.length > antes.rewards.length) {
          // El más nuevo va al final (orden de emisión).
          setFiesta({ tipo: 'ganado', premio: r.rewards[r.rewards.length - 1]?.description ?? r.program?.reward ?? 'Tu premio' });
        } else if (r.rewards.length < antes.rewards.length && r.member.balance <= antes.member.balance) {
          const ido = antes.rewards.find((x) => !r.rewards.some((y) => y.description === x.description && y.expires_at === x.expires_at)) ?? antes.rewards[0];
          const vencio = ido?.expires_at && new Date(ido.expires_at).getTime() <= Date.now();
          if (!vencio) setFiesta({ tipo: 'canjeado', premio: ido?.description ?? 'Tu premio' });
        } else return;
        navigator.vibrate?.(200);
      } catch {
        /* sin respuesta: se reintenta en la siguiente vuelta */
      }
    };
    const reloj = window.setInterval(() => void leer(), 12_000);
    const alVisibilizar = () => {
      if (document.visibilityState !== 'visible') return;
      void leer();
      // Puede volver de los ajustes del teléfono con el permiso cambiado.
      if ('Notification' in window) setPermisoAvisos(Notification.permission);
    };
    document.addEventListener('visibilitychange', alVisibilizar);
    return () => {
      window.clearInterval(reloj);
      document.removeEventListener('visibilitychange', alVisibilizar);
    };
  }, [token]);

  useEffect(() => {
    // Muestra: como un Android cualquiera, con avisos si el dueño los dejó prendidos.
    if (muestra) {
      setPlataforma('android');
      setPushPosible(Boolean(props.vapid));
      return;
    }
    const ua = navigator.userAgent;
    setPlataforma(/iPhone|iPad|iPod/i.test(ua) ? 'ios' : /Android/i.test(ua) ? 'android' : 'otra');
    const raro = navegadorSinApp(ua);
    setSinApp(raro);
    // En esos navegadores el permiso se da pero la suscripción falla: no se ofrece. Se ofrece Chrome.
    setPushPosible(!raro && Boolean(props.vapid) && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window);
    if ('Notification' in window) setPermisoAvisos(Notification.permission);
    try {
      localStorage.setItem(`fz:card:${props.inicial.brand.slug}`, token);
    } catch {
      /* sin almacenamiento: la tarjeta sigue funcionando por su enlace */
    }
    const url = new URL(location.href);
    if (url.searchParams.get('nueva')) setNueva(true);
    const campana = url.searchParams.get('c');
    if (campana && /^[0-9a-f-]{36}$/.test(campana)) void pedir({ accion: 'clic', token, campaignId: campana }).catch(() => {});
    if (url.search) history.replaceState(null, '', url.pathname);

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker
        .register('/m/sw.js', { scope: '/m/' })
        .then((reg) => (reg.active ?? reg.waiting ?? reg.installing)?.postMessage({ tipo: 'tarjeta', url: url.pathname }))
        .catch(() => {});
    }
    setEnApp(
      window.matchMedia?.('(display-mode: standalone)').matches ||
        (navigator as unknown as { standalone?: boolean }).standalone === true,
    );
    // El aviso de Chrome lo guarda el script del <head> (app/layout.tsx) aunque
    // llegue antes de montar; aquí se recoge, ahora y cuando cambie.
    const alPoder = () => setInstalar(instalarGuardado<EventoInstalar>());
    alPoder();
    window.addEventListener('vm:instalar', alPoder);
    // Chrome confirma que se instaló (desde el paso, el aviso o su menú): queda anotada.
    const alInstalarse = () => anotarApp();
    window.addEventListener('appinstalled', alInstalarse);
    const on = () => setEnLinea(true);
    const off = () => setEnLinea(false);
    setEnLinea(navigator.onLine);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
      window.removeEventListener('vm:instalar', alPoder);
      window.removeEventListener('appinstalled', alInstalarse);
    };
  }, [token, props.vapid, props.inicial.brand.slug]);

  useEffect(() => {
    if (!pushPosible || muestra) return;
    let vivo = true;
    navigator.serviceWorker
      .getRegistration('/m/')
      .then((reg) => reg?.pushManager.getSubscription())
      .then((sub) => { if (vivo) setSuscritoAqui(Boolean(sub)); })
      .catch(() => {});
    return () => { vivo = false; };
  }, [pushPosible, permisoAvisos, d.push.consent, d.push.devices]);

  // Abierta desde el icono: está instalada. Se anota (Números) y, si toca, su sello de regalo.
  useEffect(() => {
    if (enApp && !muestra) anotarApp();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enApp]);

  // Recién creada y el permiso ya lo dio al tocar «Crear mi tarjeta» (/n/<slug>/unirse):
  // los avisos quedan activados solos, sin otro toque. Una vez por visita.
  const autoAvisos = useRef(false);
  useEffect(() => {
    if (autoAvisos.current || !nueva || !pushPosible || permisoAvisos !== 'granted') return;
    if (d.member.status !== 'active' || (d.push.consent && d.push.devices > 0)) return;
    autoAvisos.current = true;
    void activarAvisos('push-alta-v1');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nueva, pushPosible, permisoAvisos, d.member.status, d.push.consent, d.push.devices]);

  /** sql/0035: la base sumó el sello de regalo por guardarla. */
  function ganoRegalo() {
    setRegaloGanado(true);
    setRegaloCfg((c) => (c ? { ...c, dado: true } : { activo: true, dado: true }));
    navigator.vibrate?.(200);
    void actualizar();
  }

  /** Instalada (abierta desde el icono o Chrome lo confirmó): una vez por carga de la página. */
  function anotarApp() {
    if (appAnotada.current || muestra) return;
    appAnotada.current = true;
    void pedir<{ regalo?: boolean }>({ accion: 'guardada_app', token })
      .then((r) => { if (r.regalo) ganoRegalo(); })
      .catch(() => { appAnotada.current = false; });
  }

  async function actualizar() {
    setOcupado('ver');
    try {
      const r = await pedir<DatosTarjeta>({ accion: 'ver', token });
      if (r.status === 'ok') {
        ultimo.current = r;
        setD(r);
        setLeido(new Date().toISOString());
        setAviso(null);
      }
    } catch (e) {
      setAviso(e instanceof Error ? e.message : 'No se pudo actualizar.');
    } finally {
      setOcupado(null);
    }
  }

  async function wallet() {
    setOcupado('wallet');
    setAviso(null);
    try {
      const r = await pedir<{ url: string }>({ accion: 'wallet', token });
      volviendoDeWallet.current = true;
      location.href = r.url;
    } catch (e) {
      setAviso(e instanceof Error ? e.message : 'No se pudo preparar la tarjeta de Google Wallet.');
      setOcupado(null);
    }
  }

  /** `textVersion`: qué texto aceptó, el de la casilla o el del aviso de abajo. */
  async function activarAvisos(textVersion = 'push-v1') {
    if (!props.vapid) return;
    setOcupado('push');
    setAviso(null);
    try {
      const permiso = await Notification.requestPermission();
      setPermisoAvisos(permiso);
      if (permiso !== 'granted') {
        // Bloqueado: el aviso de abajo ya dice dónde permitirlo; aquí no se repite.
        if (permiso === 'default') setAviso('No diste permiso de notificaciones. Tu tarjeta funciona igual.');
        return;
      }
      await pedir({ accion: 'consentimiento', token, granted: true, textVersion });
      const reg = await navigator.serviceWorker.ready;
      const opciones = { userVisibleOnly: true, applicationServerKey: b64(props.vapid) };
      // «push service error» a veces es una suscripción vieja atascada: se suelta y se prueba otra vez.
      const sub = await reg.pushManager.subscribe(opciones).catch(async (e) => {
        if (!(e instanceof DOMException) || e.name !== 'AbortError') throw e;
        await (await reg.pushManager.getSubscription())?.unsubscribe().catch(() => false);
        return reg.pushManager.subscribe(opciones);
      });
      const j = sub.toJSON() as { endpoint: string; keys: { p256dh: string; auth: string } };
      await pedir({ accion: 'push', token, endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth });
      await actualizar();
      // Como el aviso de prueba del panel: lo ve al momento y sabe que funciona. Solo en este teléfono.
      await reg
        .showNotification('¡Avisos activados!', {
          body: `Te avisaremos cuando ganes o canjees un premio de ${d.brand.display_name}.`,
          icon: d.brand.logo_url ?? '/wallet/logo-vendemia-1024.png',
        })
        .catch(() => {});
    } catch (e) {
      setAviso(errorDeAvisos(e, sinApp));
    } finally {
      setOcupado(null);
    }
  }

  async function quitarAvisos() {
    setOcupado('push');
    try {
      await pedir({ accion: 'consentimiento', token, granted: false, textVersion: 'push-v1' });
      const reg = await navigator.serviceWorker?.getRegistration('/m/');
      const sub = await reg?.pushManager.getSubscription();
      await sub?.unsubscribe();
      await actualizar();
    } catch (e) {
      setAviso(e instanceof Error ? e.message : 'No se pudo completar.');
    } finally {
      setOcupado(null);
    }
  }

  // Lo de instalar va en el aviso de abajo; la caja lo repite solo si el aviso no está a la vista.
  // 25-nov-2026: el dueño puede apagar Wallet en Mi club; entonces es como si no hubiera.
  const walletOn = props.walletDisponible && conWalletEnTarjeta(d.brand.style);
  const conWallet = plataforma !== 'ios' && walletOn && (walletVerificada || !d.wallet?.links_issued);
  // Sin el permiso del teléfono no llega nada, aunque la base diga que sí los quiere.
  const avisosActivos = d.push.consent && d.push.devices > 0 && permisoAvisos === 'granted' && suscritoAqui !== false;
  const respaldoIos = plataforma === 'ios' && !enApp && !avisoVisible;
  // Android: siempre hay un botón para instalar en la tarjeta (el aviso de abajo puede estar descansando).
  const respaldoInstalar = plataforma !== 'ios' && !enApp && !avisoVisible && (instalar !== null || plataforma === 'android');
  const notaFavoritos = plataforma === 'otra' && !walletOn && !enApp;
  // «1 sello» de regalo por guardarla, si el negocio lo da y esta tarjeta aún no lo recibió.
  const regaloPendiente = regaloCfg?.activo && !regaloCfg.dado && tipo !== 'points' ? `1 ${UNIDAD[tipo].una}` : null;
  gancho.regalo = regaloPendiente;
  // «Tus últimos cortes / cafés / visitas»: lo elige el dueño en Mi club o se sugiere por el rubro.
  const visitaDe = nombreVisita(d.brand.style?.visitas, d.brand.display_name, SELLOS.find((x) => x.id === d.brand.style?.sello)?.rubro, d.brand.style);

  const marca = colorValido(d.brand.bg_color);
  const plantilla = resolverEstilo(d.brand.style);
  const sello = selloValido(d.brand.style?.sello);
  const fondoOscuro = plantilla.plantilla === 'oscura' || plantilla.plantilla === 'vidrio' || plantilla.plantilla === 'foto';
  const fondo = fondoOscuro ? mezcla(marca, '#101014', .87) : plantilla.plantilla === 'color' ? mezcla(marca, '#FFFFFF', .86) : '#F9F9F6';
  const estilo = {
    '--marca': marca,
    '--sobre-marca': tintaSobre(marca),
    '--fondo': fondo,
    '--superficie': fondoOscuro ? '#252428' : '#FFFFFF',
    '--tinta': fondoOscuro ? '#FFFFFF' : '#171716',
    '--suave': fondoOscuro ? '#C7C5C6' : '#666661',
    '--borde': fondoOscuro ? '#48464B' : '#E9E8E4',
  } as React.CSSProperties;

  return (
    <main className="fz" style={estilo} data-plantilla={plantilla.plantilla} data-tarjeta={plantilla.tarjeta}>
      {/* 12-dic-2026 (Alvaro): sin cabecera. El nombre y el logo ya van en la tarjeta (.fz-carnet__marca);
          la frase del negocio sale en la página para unirse. El título queda para lectores de pantalla. */}
      <h1 className="fz-oculto">{d.brand.display_name} · Mi tarjeta</h1>

      {nueva && (
        <div className="fz-caja fz-ok" role="status">
          <span className="fz-ok__icono"><Check aria-hidden="true" /></span>
          <div><b>¡Ya eres parte de {d.brand.display_name}!</b><p>Tu tarjeta está lista. Muéstrala en caja para empezar a sumar {UNIDAD[tipo].varias}.</p>
            {/* 0033: el amigo invitado pasa de la tarjeta a su primera visita sin buscar nada. */}
            {d.reservar_slug && <a className="fz-ok__reservar" href={`${AGENDA_URL}/${d.reservar_slug}/reservar`}><CalendarPlus size={17} aria-hidden="true" /> Reservar mi visita</a>}
          </div>
          <Sparkles className="fz-ok__brillo" aria-hidden="true" />
        </div>
      )}
      {regaloGanado && !pasoAbierto && (
        <div className="fz-caja fz-regalo-guardar" role="status">
          <Gift aria-hidden="true" />
          <p><b>¡Sumaste 1 {UNIDAD[tipo].una} de regalo!</b> Gracias por guardar tu tarjeta de {d.brand.display_name}.</p>
        </div>
      )}
      {!enLinea && (
        <div className="fz-caja fz-alerta" role="alert">
          Sin conexión. Lo que ves se leyó el {fechaHora(leido)} y puede no estar al día.
        </div>
      )}
      {d.member.status !== 'active' && (
        <div className="fz-caja fz-alerta" role="alert">
          Esta tarjeta está suspendida. Pregunta en el local.
        </div>
      )}
      {aviso && (
        <div className="fz-caja fz-alerta" role="alert">
          {aviso}
          {sinApp && <a className="fz-btn" style={{ marginTop: 10 }} href={enlaceChrome(location.href)}>Abrir en Chrome</a>}
        </div>
      )}

      {d.member.status === 'active' && !walletGuardada && (conWallet || respaldoIos || respaldoInstalar || notaFavoritos) && (
        <section className="fz-caja fz-caja--flujo fz-wallet-caja" aria-label="Guardar la tarjeta">
          {(conWallet || respaldoInstalar) && (
            <div>
              <p className="fz-grande">{regaloPendiente ? `Guárdala y llévate ${regaloPendiente} de regalo` : 'Lleva tu tarjeta siempre contigo'}</p>
              <p className="fz-nota">{plataforma === 'android' ? 'Instálala como app y ábrela con un toque cuando visites el local.' : 'Agrégala a tu teléfono para encontrarla rápido cuando visites el local.'}</p>
            </div>
          )}
          {/* 16-dic-2026: en Android primero instalarla (los avisos de la app los maneja el negocio), luego Wallet. */}
          {respaldoInstalar && (sinApp ? (
            <a className="fz-btn" href={enlaceChrome(location.href)}>Abrir en Chrome para instalarla</a>
          ) : (
            <button
              type="button"
              className="fz-btn fz-btn--prim"
              onClick={() => (instalar ? void instalar.prompt().finally(soltarInstalar) : window.dispatchEvent(new CustomEvent(PEDIR_INSTALAR, { detail: 'android' })))}
            >
              Instalar mi tarjeta como app
            </button>
          ))}
          {conWallet && (
            <>
              <button
                type="button"
                className="fz-wallet"
                onClick={() => void wallet()}
                disabled={ocupado === 'wallet'}
                aria-label="Agregar a Google Wallet"
              >
                {ocupado === 'wallet' ? 'Preparando…' : (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src="/wallet/es419_add_to_google_wallet_wallet-button.svg" alt="" width={378} height={50} />
                )}
              </button>
              {d.wallet?.state === 'error' && <p className="fz-nota">Estamos actualizando tu tarjeta de Google Wallet. Tu saldo de aquí es el bueno.</p>}
              {props.walletDemo && (
                <p className="fz-mini">Google Wallet está en pruebas: por ahora solo funciona con cuentas de prueba autorizadas.</p>
              )}
            </>
          )}
          {respaldoIos && (
            <p className="fz-nota">
              {regaloPendiente && !conWallet && <><b>Llévate {regaloPendiente} de regalo.</b>{' '}</>}
              <b>Guárdala en tu iPhone:</b> pulsa <b>Compartir</b> y luego <b>Añadir a pantalla de inicio</b>. Tu tarjeta quedará como una app
              {props.vapid ? ' y, desde ahí, podrás recibir avisos de tus premios' : ''}.
            </p>
          )}
          {notaFavoritos && (
            <p className="fz-nota">Guarda esta página en tus favoritos o en la pantalla de inicio.</p>
          )}
        </section>
      )}
      {walletGuardada && <div className="fz-caja fz-wallet-lista" role="status"><Check aria-hidden="true" /><span>Tu tarjeta ya está en Google Wallet.</span></div>}

      <section className="fz-caja fz-centro" aria-label="Tu tarjeta">
        <div className={premios.length > 0 ? 'fz-aura' : undefined}>
        {premios.length > 0 && (
          <div className="fz-gano" role="status">
            <span className="fz-gano__icono"><Gift aria-hidden="true" /></span>
            <small>{premios.length > 1 ? `¡Tienes ${premios.length} premios!` : '¡Ganaste un premio!'}</small>
            {premios.map((r, i) => (
              <b key={i}>
                {r.description}
                {r.expires_at && <em>Vence el {fechaHora(r.expires_at)}</em>}
              </b>
            ))}
            <p>Muestra tu código al personal para canjearlo.</p>
          </div>
        )}
        <div className="fz-carnet">
          {plantilla.fondo && <>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img className="fz-carnet__foto" src={plantilla.fondo} alt="" />
          </>}
          <div className="fz-carnet__contenido">
            <div className="fz-carnet__arriba">
              <span className="fz-carnet__marca">
                {d.brand.logo_url ? <img src={fotoEnCirculo(d.brand.logo_url)} alt="" /> : <i aria-hidden="true">{d.brand.display_name.slice(0, 1).toUpperCase()}</i>}
                <b>{d.brand.display_name}</b>
              </span>
              <span>FIDELIDAD</span>
            </div>
            <div className="fz-carnet__programa">
              {d.program?.name || 'Tu programa'}
              {otras.length > 0 && d.lines?.[0] && <> · {d.lines[0].label}</>}
            </div>
            <div className="fz-carnet__saludo">{d.member.alias ? `Hola, ${d.member.alias}` : 'Tu tarjeta'}</div>
            <div className="fz-carnet__saldo"><b>{d.member.balance.toLocaleString('es-PE')}</b><span>{d.member.balance === 1 ? UNIDAD[tipo].una : UNIDAD[tipo].varias}</span></div>
            {sellos ? (
              <div className="fz-sellos" role="img" aria-label={`${progreso} de ${umbral} sellos`}>
                {Array.from({ length: umbral }, (_, i) => <span key={i} className={i < progreso ? 'fz-sello fz-sello--lleno' : 'fz-sello'}><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" dangerouslySetInnerHTML={{ __html: trazoSello(i === umbral - 1 ? 'regalo' : sello) }} /></span>)}
              </div>
            ) : umbral > 0 ? (
              <div className="fz-barra" role="progressbar" aria-label={`Progreso de ${UNIDAD[tipo].varias}`} aria-valuemin={0} aria-valuemax={umbral} aria-valuenow={progreso}>
                <i style={{ width: `${(progreso / umbral) * 100}%` }} />
              </div>
            ) : null}
            {umbral > 0 && (
              <p className="fz-carnet__meta">
                {d.program?.period === 'month'
                  ? `${progreso} de ${umbral} ${UNIDAD[tipo].varias} este mes para tu siguiente nivel`
                  // 7-dic-2026: a uno del premio se dice así; empuja a volver.
                  : umbral - progreso === 1 && tipo !== 'points'
                    ? `¡Solo te falta 1 ${UNIDAD[tipo].una} para tu ${d.rewards.length > 0 ? 'siguiente ' : ''}premio!`
                    : `${progreso} de ${umbral} ${UNIDAD[tipo].varias} para tu ${d.rewards.length > 0 ? 'siguiente' : 'próximo'} premio`}
              </p>
            )}
            <div className="fz-carnet__qr">
              <div className="fz-qr" aria-label="Código QR para mostrar en caja" dangerouslySetInnerHTML={{ __html: props.qrSvg }} />
              <span>{d.member.public_code}</span>
            </div>
          </div>
        </div>
        </div>
        {d.program?.reward && (d.rewards.length === 0 || d.program.period === 'month') && (
          <div className="fz-meta-premio">
            <Gift aria-hidden="true" />
            <span>
              {d.program.period === 'month'
                ? d.member.balance >= umbral && umbral > 0 ? 'Llegaste al nivel más alto del mes' : 'Tu siguiente nivel este mes'
                : d.member.balance >= umbral && umbral > 0 ? 'Premio alcanzado' : 'Tu próximo premio'}
              <b>{d.program.reward}</b>
            </span>
          </div>
        )}
        {otras.map((l, i) => {
          const meta = l.threshold ?? 0;
          const va = meta ? Math.max(0, Math.min(l.balance, meta)) : l.balance;
          return (
            <div key={i} className="fz-linea-tarjeta" aria-label={`${l.label}: ${va} de ${meta}`}>
              <div className="fz-linea-tarjeta__cab">
                <b>{l.label}</b>
                <span>
                  {va} de {meta || '—'}
                  {l.period === 'month' ? ' este mes' : ''}
                </span>
              </div>
              {meta > 0 && (
                <div className="fz-barra" role="progressbar" aria-valuemin={0} aria-valuemax={meta} aria-valuenow={va}>
                  <i style={{ width: `${(va / meta) * 100}%` }} />
                </div>
              )}
              {l.reward && (
                <small>
                  {l.period === 'month' ? 'Siguiente nivel: ' : `Con ${meta}: `}
                  <b>{l.reward}</b>
                </small>
              )}
            </div>
          );
        })}
        <p className="fz-nota">{premios.length > 0 ? 'Enséñalo en caja para canjear tu premio o seguir sumando.' : 'Enséñalo en caja para acumular o canjear.'}</p>
        <p className="fz-mini">
          Leído el {fechaHora(leido)} ·{' '}
          <button type="button" className="fz-link" onClick={() => void actualizar()} disabled={ocupado === 'ver'}>
            {ocupado === 'ver' ? 'Actualizando…' : 'Actualizar'}
          </button>
        </p>
      </section>
      <a className="fz-volver" href={urlNegocio(d.brand.slug)}><ArrowLeft size={18} aria-hidden="true" /> Ver la página de {d.brand.display_name}</a>

      {d.member.status === 'active' && props.perfilRegistro && (props.perfilRegistro.nombre || props.perfilRegistro.celular) && (
        <CompletarPerfil inicial={props.perfilRegistro} token={token} nueva={nueva} alGuardar={actualizar} />
      )}

      {/* 0026 (24-nov-2026): el botón de reseña, solo si el dueño lo quiere en la tarjeta. Sin premio por reseñar. */}
      {props.resena && d.member.status === 'active' && (
        <section className="fz-caja fz-caja--flujo" aria-label="Tu opinión">
          <p className="fz-nota"><b>¿Te gustó?</b> Cuéntalo en Google: a {d.brand.display_name} le ayuda mucho y toma un minuto.</p>
          <a className="fz-btn fz-resena-btn" href={props.resena} target="_blank" rel="noopener noreferrer">
            <Star size={18} aria-hidden="true" /> Dejar mi reseña en Google
          </a>
        </section>
      )}

      {/* 0028 y 0033: «Regálale a un amigo» y «Guardar con Google». */}
      <ExtrasTarjeta muestra={muestra?.extras} token={token} negocio={d.brand.display_name} activa={d.member.status === 'active'} logo={d.brand.logo_url} marca={marca} quien={d.member.alias?.trim().split(' ')[0] || 'Un cliente'} alListo={setRegalar} />

      {pushPosible && d.member.status === 'active' && conAvisosEnTarjeta(d.brand.style) && (
        <section className="fz-caja fz-caja--flujo fz-avisos-caja" aria-label="Avisos">
          {avisosActivos ? (
            <>
              <p className="fz-nota">Recibes avisos de {d.brand.display_name} en este teléfono.</p>
              <button type="button" className="fz-btn" onClick={() => void quitarAvisos()} disabled={ocupado === 'push'}>
                Dejar de recibir avisos
              </button>
            </>
          ) : (
            <>
              <label className="fz-check">
                <input type="checkbox" checked={quiereAvisos} onChange={(e) => setQuiereAvisos(e.target.checked)} />
                Quiero que {d.brand.display_name} me avise de mis premios y promociones. Puedo darme de baja cuando quiera.
              </label>
              <button
                type="button"
                className="fz-btn"
                onClick={() => void activarAvisos()}
                disabled={!quiereAvisos || ocupado === 'push'}
              >
                Activar avisos
              </button>
              <p className="fz-mini">Opcional. Sin avisos sigues acumulando y canjeando igual.</p>
            </>
          )}
        </section>
      )}

      {d.movements.length > 0 && (
        // 26-nov-2026 (Alvaro: «¿dónde está el listado de cortes?»). 7-dic: al final, es consulta (estilos/tarjeta.css).
        <section className="fz-caja fz-movs-caja" aria-label={visitaDe.titulo}>
          <h2>{visitaDe.titulo}</h2>
          {d.movements.some((m) => m.visit) && <p className="fz-mini fz-movs__ayuda">Toca {visitaDe.art} {visitaDe.una.toLowerCase()} para ver la fecha, la hora y quién te atendió.</p>}
          <ul className="fz-movs">
            {d.movements.map((m, i) => {
              const sumo = <b>{m.units > 0 ? `+${m.units}` : m.units}</b>;
              const v = m.visit;
              if (!v) {
                return (
                  <li key={i}>
                    <span>{MOV[m.kind] ?? m.kind}</span>
                    <span className="fz-nota">{fechaHora(m.at)}</span>
                    {sumo}
                  </li>
                );
              }
              const abierta = visitaAbierta === i;
              return (
                <li key={i} className={`fz-mov-visita${abierta ? ' fz-mov-visita--abierta' : ''}`}>
                  <button type="button" className="fz-mov-visita__fila" aria-expanded={abierta} aria-controls={`fz-visita-${i}`}
                    onClick={() => setVisitaAbierta(abierta ? null : i)}>
                    <span className="fz-mov-visita__que">
                      <span>{v.servicio ?? visitaDe.una}</span>
                      <span className="fz-nota">{fechaHora(m.at)}{v.barbero ? ` · ${v.barbero}` : ''}</span>
                    </span>
                    {sumo}
                    <ChevronDown className="fz-mov-visita__flecha" aria-hidden="true" />
                  </button>
                  {abierta && (
                    <div id={`fz-visita-${i}`} className="fz-mov-visita__detalle">
                      <dl>
                        <div><dt>Fecha</dt><dd>{diaLargo(m.at)}</dd></div>
                        <div><dt>Hora</dt><dd>{horaSola(m.at)}</dd></div>
                        {v.barbero && <div><dt>Te atendió</dt><dd>{v.barbero}</dd></div>}
                        {v.servicio && <div><dt>Servicio</dt><dd>{v.servicio}</dd></div>}
                        {v.sede && <div><dt>Sede</dt><dd>{v.sede}</dd></div>}
                      </dl>
                      {d.reservar_slug && v.barbero && v.barbero_id && (
                        <a className="fz-btn fz-mov-visita__reservar" href={reservarCon(d.reservar_slug, v)}>
                          <CalendarPlus aria-hidden="true" /> Reservar otra vez con {v.barbero}
                        </a>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {/* 25-nov-2026: sin «Guardar nombre» ni «Borrar mis datos» (pedido de The 24/7: un toque y se
          perdían sellos y premios). La ley pide una vía para borrar, no un botón: el local lo hace
          desde la ficha del cliente (Más opciones › Borrar datos personales). */}
      <details className="fz-caja fz-misdatos">
        <summary>Mis datos</summary>
        <p className="fz-nota">
          ¿Cambias de teléfono? Pide en el local que te den un enlace nuevo: comprobarán que eres tú en persona.
          {d.contacts.some((c) => c.verified) ? ' Tu contacto ya está verificado.' : ''}
        </p>
        <p className="fz-nota">¿Quieres cambiar tu nombre o borrar tus datos? Pídelo en {d.brand.display_name}.</p>
      </details>

      {fiesta && (
        <div className={`fz-fiesta fz-fiesta--${fiesta.tipo}`} role="alertdialog" aria-modal="true" aria-labelledby="fz-fiesta-t">
          <div className="fz-fiesta__caja">
            <span className="fz-fiesta__icono">{fiesta.tipo === 'canjeado' ? <Check aria-hidden="true" /> : <Gift aria-hidden="true" />}</span>
            <h2 id="fz-fiesta-t">{fiesta.tipo === 'canjeado' ? '¡Premio canjeado!' : '¡Ganaste un premio!'}</h2>
            <b>{fiesta.premio}</b>
            <p>{fiesta.tipo === 'canjeado' ? `Gracias por venir a ${d.brand.display_name}. ¡Disfrútalo!` : 'Muestra tu código al personal para canjearlo, ahora o en tu próxima visita.'}</p>
            {regalar && (
              <a className="fz-fiesta__regalar" href={`https://wa.me/?text=${encodeURIComponent(regalar.mensaje)}`} target="_blank" rel="noopener noreferrer" onClick={(e) => { compartirVale(e, fotoFiesta, regalar.mensaje); setFiesta(null); }}>
                <Gift size={18} aria-hidden="true" /> {regalar.regalo ? 'Regálale algo a un amigo' : 'Invita a un amigo'}
              </a>
            )}
            <button type="button" className="fz-fiesta__ok" onClick={() => setFiesta(null)}>{fiesta.tipo === 'canjeado' ? 'Genial' : 'Ver mi tarjeta'}</button>
          </div>
        </div>
      )}

      {/* 15-dic-2026: recién creada, el paso «Guarda tu tarjeta» hace de los dos avisos de abajo. */}
      {!muestra && d.member.status === 'active' && (
        <PasoGuardar
          slug={d.brand.slug}
          negocio={d.brand.display_name}
          logo={d.brand.logo_url ? fotoEnCirculo(d.brand.logo_url) : null}
          nueva={nueva}
          plataforma={plataforma}
          enApp={enApp}
          sinApp={sinApp}
          instalar={instalar}
          alUsarInstalar={soltarInstalar}
          alInstalar={anotarApp}
          wallet={{ disponible: walletOn && plataforma !== 'ios', ocupado: ocupado === 'wallet', vez: walletVez, guardada: walletGuardada, abrir: () => void wallet() }}
          avisos={{ posibles: pushPosible, activos: avisosActivos, ocupado: ocupado === 'push', activar: () => activarAvisos('push-paso-v1') }}
          regalo={regaloPendiente}
          regaloGanado={regaloGanado ? `1 ${UNIDAD[tipo].una}` : null}
          premio={d.program?.reward?.trim() || null}
          conAvisos={Boolean(props.vapid)}
          error={aviso}
          alCambiar={alCambiarPaso}
        />
      )}

      {!muestra && !pasoVisto && pushPosible && d.member.status === 'active' && !avisosActivos && (
        <AvisoActivar
          slug={d.brand.slug}
          negocio={d.brand.display_name}
          enApp={enApp}
          permiso={permisoAvisos}
          ocupado={ocupado === 'push'}
          activar={() => activarAvisos('push-aviso-v2')}
          gancho={gancho}
          alOcupar={setCederInstalar}
          instalarVisible={avisoVisible}
        />
      )}

      {!muestra && !pasoVisto && d.member.status === 'active' && !cederInstalar && (
        <AvisoInstalar
          slug={d.brand.slug}
          plataforma={plataforma}
          enApp={enApp}
          instalar={instalar}
          sinApp={sinApp}
          ahora={nueva}
          conAvisos={Boolean(props.vapid)}
          gancho={gancho}
          alCambiar={setAvisoVisible}
          alUsarInstalar={soltarInstalar}
        />
      )}
    </main>
  );
}
