'use client';

/**
 * ══════════════════════════════════════════════════════════════════════════
 * AGENDA
 * ══════════════════════════════════════════════════════════════════════════
 *
 * La rejilla se calcula en el navegador cruzando horario + citas + bloqueos
 * (ver lib/panel/agenda.ts). Es una foto para mirar: aquí no se reserva.
 *
 * El panel de muestra tenía una "vista cliente" con celdas pulsables que
 * enseñaban un toast de reserva. No se puede sostener: las reservas públicas
 * viven en el bot (`POST /public/:companyId/book`), que no es alcanzable desde
 * internet, y no hay ningún comando de Supabase que cree una cita. La vista
 * cliente se queda —enseña lo mismo que ve el cliente cuando le pregunta a
 * Mia— pero sin botón que prometa algo que no ocurre.
 *
 * Los negocios recurrentes no tienen rejilla: sus citas son
 * "sched:<producto>:<grupo>", no una hora concreta, así que se enseñan como
 * grupos con su ocupación del mes.
 */
import { Suspense, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  CalendarOff,
  CalendarPlus,
  Check,
  ChevronRight,
  Clock,
  Pencil,
  Plus,
  ShoppingBag,
  User,
  Wallet,
  X,
} from 'lucide-react';
import Topbar from '@/components/panel/Topbar';
import AgendaControles from '@/components/panel/AgendaControles';
import AvisarCliente from '@/components/panel/AvisarCliente';
import FichaReserva from '@/components/panel/FichaReserva';
import NuevaCita from '@/components/panel/NuevaCita';
import { esDeSede, sedeCorta, useSedeElegida, useSedes } from '@/components/panel/SelectorSede';
import TableroCanchas from '@/components/panel/TableroCanchas';
import ComprobantesPorRevisar from '@/components/panel/ComprobantesPorRevisar';
import PagosWebEnCaja from '@/components/panel/PagosWebEnCaja';
import AdelantosPorReprogramar from '@/components/panel/AdelantosPorReprogramar';
import Consumos from '@/components/panel/Consumos';
import TurnosFijos from '@/components/panel/TurnosFijos';
import FaltanSeguido from '@/components/panel/FaltanSeguido';
import Confirmar from '@/components/panel/Confirmar';
import Paginacion, { usePaginacion } from '@/components/panel/Paginacion';
import { useSesion } from '@/components/panel/Sesion';
import { useAvisar, useComando } from '@/components/panel/Avisos';
import { useCargar } from '@/components/panel/useCargar';
import { useSondeo } from '@/components/panel/useSondeo';
import { useMovil } from '@/components/panel/useMovil';
import { construirSemana, lunesDe } from '@/lib/panel/agenda';
import { cap, vocabulario, type Vocabulario } from '@/lib/panel/vocabulario';
import { cobroPorApuntar, etiquetaMetodo, type MetodoPago } from '@/lib/panel/metodosPago';
import { BotonCobrar } from '@/components/panel/BotonCobrar';
import { fotoParaCobro, type FotoPago } from '@/lib/panel/fotoPago';
import { RegistrarPago } from '@/components/panel/Saldos';
import { diaMes, hora as horaDe, hora12, isoLocal, soles } from '@/lib/panel/format';
import { estadoInscripcion, type EstadoInscripcion, type Saldo, type VentaLead } from '@/lib/panel/saldo';
import { selloCita, type SelloCita } from '@/lib/panel/adelantos';
import { estadoDeCita } from '@/lib/panel/estadoCita';
import { quienDeCita, quienEnUnaLinea } from '@/lib/panel/ficha';
import {
  adelantada,
  claveGrupo,
  hoyLima,
  mesDe,
  ocupa,
  periodoLegible,
  reservando,
} from '@/lib/panel/inscripciones';
import {
  faltaCobrar,
  pideRevision,
  repartoCumplido,
  selloCumplido,
  selloPagado,
  textoReparto,
} from '@/lib/panel/confirmacion';
import {
  getBloqueos,
  getCatalogo,
  getCitas,
  getVentas,
  getPagosDeCitas,
  getCompania,
  getLeads,
  getTrabajadores,
  parseSlot,
  type Cita,
  type ItemCatalogo,
  type Trabajador,
} from '@/lib/supabase/queries';
import { json } from '@/lib/supabase/parse';
import type { ResultadoMarcarPagado, ResultadoModificarCita } from '@/lib/supabase/commands';
import type { FranjaRecurrente } from '@/lib/supabase/types';

/* ── Qué citas van en cada pestaña ──────────────────────────────────────── */

/**
 * Las tres listas salen de aquí y no de dentro de cada componente, porque la
 * cabecera necesita CONTARLAS antes de pintar ninguna.
 */

/** Puntuales por venir y todavía vivas. Ordenadas de la más cercana en adelante. */
function porVenir(citas: Cita[]): Cita[] {
  const ahora = Date.now();
  return citas
    .filter(
      (c) =>
        !c.recurrente &&
        c.inicio &&
        c.inicio.getTime() >= ahora &&
        (c.status === 'confirmed' || c.status === 'pending_payment'),
    )
    .sort((a, b) => (a.inicio?.getTime() ?? 0) - (b.inicio?.getTime() ?? 0));
}

/**
 * Puntuales YA PASADAS, de la más reciente hacia atrás.
 *
 * Las recurrentes se quedan fuera: su `slot_start` es "sched:<producto>:<grupo>"
 * y no tienen una hora que haya pasado, así que preguntar «¿vino?» de un grupo
 * no significa nada.
 */
function yaPasaron(citas: Cita[]): Cita[] {
  const ahora = Date.now();
  return citas
    .filter((c) => !c.recurrente && c.inicio && c.inicio.getTime() < ahora && c.status !== 'cancelled')
    .sort((a, b) => (b.inicio?.getTime() ?? 0) - (a.inicio?.getTime() ?? 0));
}

/**
 * De las pasadas, las que piden algo: sin resolver o presuntas. Lo que falta COBRAR solo cuenta
 * donde se cobra en la Agenda (canchas); en una barbería eso es de la Caja («Listos para cobrar»).
 */
function pidenAlgo(pasadas: Cita[], conCobro = false): Cita[] {
  return pasadas.filter((c) => {
    const cumplido = selloCumplido('appointment', c.status, c.cumplido_por);
    return (
      cumplido.grado === 'pendiente' || pideRevision(cumplido) || (conCobro && faltaCobrar('appointment', c.status))
    );
  });
}

export default function Agenda() {
  const { companyId, canchas } = useSesion();
  const [offset, setOffset] = useState(0);
  const [vista, setVista] = useState<'negocio' | 'cliente'>('negocio');
  /**
   * ⚠️ Las dos listas de citas van en PESTAÑAS, no apiladas encima de la
   * rejilla. «Citas que ya pasaron» crece con cada cita atendida —en un año son
   * miles—, y colgada arriba empujaba hacia abajo justo aquello a lo que se
   * entra a mirar. Ver components/panel/Paginacion.tsx.
   */
  const [tab, setTab] = useState<'semana' | 'proximas' | 'pasadas'>('semana');
  /** Ver la agenda de una sola persona. '' = todo el equipo. */
  const [fEmpleado, setFEmpleado] = useState('');
  /** El formulario de alta: la cita que se pide por teléfono o en el mostrador. */
  const [creando, setCreando] = useState(false);
  /** La casilla libre tocada en el tablero de canchas: abre el alta ya rellena. */
  const [altaInicial, setAltaInicial] = useState<{ fecha: string; hora: string; itemId: string } | undefined>();
  /**
   * En el móvil la rejilla se convierte en UN DÍA por pantalla. Siete columnas
   * en 360 píxeles tocan a cincuenta cada una: se veía media semana y había que
   * arrastrar de lado para llegar al viernes. El índice es 0 = lunes.
   *
   * Arranca en el día de hoy porque es la pantalla a la que se entra a mirar.
   */
  const esMovil = useMovil();
  const [diaSel, setDiaSel] = useState(() => (new Date().getDay() + 6) % 7);

  /** Las flechas ruedan de semana: pasar del domingo es el lunes siguiente. */
  function irDia(paso: number) {
    const n = diaSel + paso;
    if (n < 0) {
      setOffset((o) => o - 1);
      setDiaSel(6);
    } else if (n > 6) {
      setOffset((o) => o + 1);
      setDiaSel(0);
    } else {
      setDiaSel(n);
    }
  }

  const comando = useComando();
  /** La cita que va por el aire ahora mismo, y el hueco sobre el que está. */
  const [arrastrada, setArrastrada] = useState<string | null>(null);
  const [sobre, setSobre] = useState<string | null>(null);
  const [porConfirmar, setPorConfirmar] = useState<Pendiente | null>(null);
  const [aplicando, setAplicando] = useState(false);
  const [aviso, setAviso] = useState<Aviso | null>(null);
  /** La cita recién agendada: sale resaltada en «Próximas». */
  const [recien, setRecien] = useState<string | null>(null);
  const avisarAgenda = useAvisar();
  /**
   * La ficha de una cita (FichaReserva): la abre el aviso «Nueva cita» (?lead=…&slot=…, o
   * ?cita=…) y tocar una cita en la rejilla. El aviso no lleva el id de la cita (avisos 0001):
   * se reconoce por el cliente y la hora.
   */
  const [pedidaFicha, setPedidaFicha] = useState<FichaPedida | null>(null);
  const [fichaDeUrl, setFichaDeUrl] = useState(false);
  const router = useRouter();

  // Las sedes de Mi página (secciones.citas.sedes): con 2 o más, «Nueva cita» pide en cuál y
  // arriba sale «Todas · sede A · sede B» para ver una sola (SelectorSede, la misma elección que en Caja).
  const sedes = useSedes(companyId);
  const [fSede, setFSede] = useSedeElegida(companyId, sedes);

  const { datos, cargando, recargar, releer } = useCargar(async () => {
    if (!companyId) return null;
    const [empresa, citas, leads, trabajadores, bloqueos, catalogo] = await Promise.all([
      getCompania(companyId),
      getCitas(companyId),
      getLeads(companyId),
      getTrabajadores(companyId),
      getBloqueos(companyId).catch(() => []),
      getCatalogo(companyId),
    ]);
    // El saldo de cada venta (la seña reserva el cupo). Solo hay algo que
    // calcular con inscripciones recurrentes; si falla, la agenda sigue sin él.
    const [ventas, pagosCitas] = await Promise.all([
      getVentas(companyId, citas).catch(() => new Map<string, VentaLead>()),
      // Los adelantos de las citas puntuales (lib/panel/adelantos.ts). Igual: si falla, sin ellos.
      getPagosDeCitas(companyId, citas).catch(() => new Map<string, Saldo>()),
    ]);
    return { empresa, citas, leads, trabajadores, bloqueos, catalogo, ventas, pagosCitas };
  }, [companyId]);

  // Sin recargar la página: lo que entra por la página web, lo que marca el barbero y los
  // comprobantes que suben los clientes aparecen solos. Cada 30 s, con la pestaña a la vista, y
  // nunca a mitad de arrastrar una cita.
  useSondeo(releer, 30_000, arrastrada === null);

  const fichaCita = useMemo(() => {
    if (!pedidaFicha || !datos) return null;
    const { cita, lead, slot } = pedidaFicha;
    if (cita) return datos.citas.find((c) => c.id === cita) ?? null;
    if (!lead || !slot) return null;
    const suyas = datos.citas.filter((c) => c.lead_id === lead && c.slot_start.slice(0, 16) === slot.slice(0, 16));
    return suyas.find((c) => c.status !== 'cancelled') ?? suyas[0] ?? null;
  }, [pedidaFicha, datos]);

  // Pedida por el aviso y no está (cancelada y borrada, o más vieja que las 500 de getCitas):
  // se dice, y queda la agenda.
  const fichaPerdida = Boolean(pedidaFicha && datos && !fichaCita);
  useEffect(() => {
    if (!fichaPerdida) return;
    avisarAgenda('No encontré esa cita en la agenda. Puede que la hayan cancelado o movido.', 'espera');
    setPedidaFicha(null);
  }, [fichaPerdida, avisarAgenda]);

  // Al abrirla desde el aviso, la rejilla salta a su semana y su día: al cerrar, se ve dónde quedó.
  useEffect(() => {
    if (!fichaDeUrl || !fichaCita?.inicio) return;
    const lunes = new Date(fichaCita.inicio);
    lunes.setHours(0, 0, 0, 0);
    const dow = (lunes.getDay() + 6) % 7;
    lunes.setDate(lunes.getDate() - dow);
    setOffset(Math.round((lunes.getTime() - lunesDe(0).getTime()) / (7 * 864e5)));
    setDiaSel(dow);
  }, [fichaDeUrl, fichaCita?.id, fichaCita?.inicio]);

  function cerrarFicha() {
    setPedidaFicha(null);
    if (fichaDeUrl) {
      setFichaDeUrl(false);
      router.replace('/panel/agenda', { scroll: false });
    }
  }

  const semana = useMemo(() => {
    if (!datos?.empresa) return null;
    return construirSemana(offset, {
      citas: fSede ? datos.citas.filter((c) => esDeSede(c, fSede)) : datos.citas,
      nombrePorLead: new Map(datos.leads.map((l) => [l.id, l.name || l.phone])),
      nombrePorTrabajador: new Map(datos.trabajadores.map((t) => [t.id, t.name])),
      bloqueos: datos.bloqueos,
      horario: datos.empresa.horario,
      slotMinutos: datos.empresa.slot_minutes ?? 30,
      // Con equipo, el aforo SON ellos (su horario y sus bloqueos), no las
      // sillas. Es la regla del bot: ver construirSemana().
      empleados: datos.trabajadores.map((t) => ({
        id: t.id,
        activo: t.activo,
        horario: t.horario,
      })),
      empleadoId: fEmpleado || undefined,
    });
  }, [datos, offset, fEmpleado, fSede]);

  const esRecurrente = datos?.empresa?.business_mode === 'recurring_appointment';
  /** «cita» en una barbería, «clase» en una academia. Ver lib/panel/vocabulario. */
  const v = vocabulario(datos?.empresa?.business_mode, { canchas });

  /**
   * Las citas que se enseñan, ya filtradas por profesional.
   *
   * ⚠️ Las inscripciones a grupos NO se filtran aquí (no tienen `employee_id`):
   * su pestaña usa la lista completa, o elegir a alguien vaciaría los grupos.
   */
  const citasVista = useMemo(() => {
    const todas = (datos?.citas ?? []).filter((c) => esDeSede(c, fSede));
    return fEmpleado ? todas.filter((c) => c.employee_id === fEmpleado) : todas;
  }, [datos, fEmpleado, fSede]);

  /** Las citas de hoy que siguen en pie, por sede: el número de cada botón de sede. */
  const hoySede = useMemo(() => {
    const hoy = isoLocal(new Date());
    const vivas = (datos?.citas ?? []).filter((c) => c.slot_start?.startsWith(hoy) && c.status !== 'cancelled' && c.status !== 'no_show');
    return (sede: string) => vivas.filter((c) => esDeSede(c, sede)).length;
  }, [datos]);

  /**
   * Soltar una cita en otro hueco.
   *
   * ⚠️ NO se aplica aquí. Se pide confirmación con el antes y el después: un
   * arrastre se hace sin querer con una facilidad que un botón no tiene, y esto
   * le cambia el día a un cliente de verdad.
   */
  function soltar(slotStart: string) {
    const cita = (datos?.citas ?? []).find((c) => c.id === arrastrada);
    setArrastrada(null);
    setSobre(null);
    // Soltarla donde ya estaba no es un cambio.
    if (!cita || cita.slot_start.slice(0, 16) === slotStart) return;

    const lead = (datos?.leads ?? []).find((l) => l.id === cita.lead_id);
    setPorConfirmar({
      titulo: '¿Cambiar la hora de esta cita?',
      textoConfirmar: 'Sí, moverla',
      detalle: (
        <>
          <p>
            <b>{quienEnUnaLinea(quienDeCita(cita, lead?.name || lead?.phone))}</b>
            {cita.service ? ` · ${cita.service}` : ''}{cita.sede ? ` · ${sedeCorta(cita.sede)}` : ''}
          </p>
          <p>
            {textoSlot(cita.slot_start)} → <b>{textoSlot(slotStart)}</b>
          </p>
          <p className="muted">
            Si no cabe, Mia te dirá por qué y la cita se queda como está. Al cliente no le llega
            nada solo: al terminar te doy el mensaje para avisarle.
          </p>
        </>
      ),
      hacer: async () => {
        const a = await mandarCambio(
          comando,
          cita.id,
          { accion: 'mover', slot_start: slotStart },
          'Cita movida',
          recargar,
        );
        if (a) setAviso(a);
      },
    });
  }

  /** Tocar «Libre» en el calendario: «Nueva cita» ya con ese día y esa hora. */
  const abrirEn = (slotStart: string) => {
    setAltaInicial({ fecha: slotStart.slice(0, 10), hora: slotStart.slice(11, 16), itemId: '' });
    setCreando(true);
  };

  const dnd: Arrastre = {
    activo: arrastrada !== null,
    sobre,
    empezar: setArrastrada,
    terminar: () => {
      setArrastrada(null);
      setSobre(null);
    },
    entrar: setSobre,
    soltar,
  };

  /** Solo para los números de las pestañas: cada lista se filtra luego dentro. */
  const nProximas = useMemo(() => porVenir(citasVista).length, [citasVista]);
  const nPendientes = useMemo(() => pidenAlgo(yaPasaron(citasVista), canchas).length, [citasVista, canchas]);

  if (cargando && !datos) {
    return (
      <main className="main">
        <div className="cargando">
          <div className="spin" />
          Cargando la agenda…
        </div>
      </main>
    );
  }

  const ocupacion = semana?.totales.capacidad
    ? Math.round((semana.totales.reservado / semana.totales.capacidad) * 100)
    : 0;

  /** El día de la vista móvil. Se acota por si la semana viniera corta. */
  const diaActual = Math.min(diaSel, Math.max(0, (semana?.dias.length ?? 1) - 1));
  const dia = semana?.dias[diaActual];
  /** Un día entero cerrado no merece doce franjas rayadas, una línea basta. */
  const diaCerrado = Boolean(dia) && dia!.huecos.length > 0 && dia!.huecos.every((h) => h.cerrado);

  return (
    <main className="main main--agenda">
      <div className="wrap">
        <Topbar titulo={v.agenda} sub={esRecurrente ? "Grupos e inscripciones" : "Disponibilidad y reservas"} accionesTitulo={!esRecurrente ? (
          <button type="button" className="btn btn-primary" aria-expanded={creando} aria-controls="agenda-nueva-cita" onClick={() => { setAltaInicial(undefined); setCreando((v) => !v); }}>
            <CalendarPlus size={17} /> {creando ? "Cerrar formulario" : canchas ? "Nueva reserva" : "Nueva cita"}
          </button>
        ) : undefined} />

        <AgendaControles
          recurrente={esRecurrente} movil={esMovil} tab={tab} alTab={setTab} canchas={canchas}
          proximas={nProximas} pendientes={nPendientes}
          profesionales={datos?.trabajadores ?? []} profesional={fEmpleado} alProfesional={setFEmpleado}
          fecha={esMovil
            ? `${dia?.esHoy ? 'Hoy · ' : ''}${dia ? `${dia.weekday.replace('.', '')} ${diaMes(dia.fecha)}` : '—'}`
            : `${offset === 0 ? 'Esta semana · ' : ''}${diaMes(lunesDe(offset))} – ${diaMes(new Date(lunesDe(offset).getTime() + 6 * 864e5))}`}
          enHoy={esMovil ? offset === 0 && diaSel === (new Date().getDay() + 6) % 7 : offset === 0}
          anterior={() => esMovil ? irDia(-1) : setOffset((o) => o - 1)}
          siguiente={() => esMovil ? irDia(1) : setOffset((o) => o + 1)}
          hoy={() => { setOffset(0); setDiaSel((new Date().getDay() + 6) % 7); }}
        />

        {/* La sede se elige arriba, en la cabecera (SedeGlobal): aquí solo se dice cuál se está viendo. */}
        {!esRecurrente && fSede && (
          <p className="agenda-sede-aviso">Viendo solo <b>{sedeCorta(fSede)}</b> · {hoySede(fSede)} hoy. Cámbialo arriba, en la sede.</p>
        )}

        {creando && !esRecurrente && (
          <div id="agenda-nueva-cita"><NuevaCita
            key={altaInicial ? `${altaInicial.itemId}|${altaInicial.fecha}|${altaInicial.hora}` : 'nueva'}
            inicial={altaInicial}
            leads={datos?.leads ?? []}
            catalogo={datos?.catalogo ?? []}
            trabajadores={datos?.trabajadores ?? []}
            canchas={canchas}
            companyId={companyId}
            sedes={sedes}
            citas={datos?.citas ?? []}
            sedeInicial={fSede}
            horario={datos?.empresa?.horario}
            alCreada={({ id, sede: suSede, resumen, pasada, aviso: suAviso }) => {
              // Que se VEA lo agendado: se cierra el formulario, se va a «Próximas» con su sede (o todas)
              // y la cita sale resaltada; el mensaje para el cliente, arriba.
              setCreando(false);
              if (fSede && suSede !== fSede) setFSede(suSede);
              setTab(pasada ? 'pasadas' : 'proximas');
              setRecien(id);
              if (suAviso) setAviso(suAviso);
              avisarAgenda(`Agendada: ${resumen}`, 'ok');
              recargar();
              window.setTimeout(() => document.getElementById(`cita-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 700);
            }}
            alCerrar={() => setCreando(false)}
            alCambiar={recargar}
          /></div>
        )}

        {/* Citas con adelanto (sql/0021): la captura que subió el cliente se valida en la Caja (27-nov-2026,
            «la Agenda no maneja dinero»). Aquí solo el aviso de cuántas hay, con el enlace. */}
        {!canchas && companyId && <PagosWebEnCaja companyId={companyId} recarga={datos?.citas} />}

        {/* Quien no vino o canceló con adelanto pagado (sql/0027): su dinero sigue a su favor. */}
        {!canchas && companyId && <AdelantosPorReprogramar companyId={companyId} sedes={sedes} recarga={datos?.citas} alCambiar={recargar} />}

        {/* El mensaje para el cliente de lo que se acaba de mover arrastrando. */}
        {aviso && <AvisarCliente {...aviso} alCerrar={() => setAviso(null)} />}

        <Suspense fallback={null}>
          <FichaDeLaUrl alPedir={(f) => { setPedidaFicha(f); setFichaDeUrl(true); }} />
        </Suspense>
        {fichaCita && companyId && (() => {
          const lead = (datos?.leads ?? []).find((l) => l.id === fichaCita.lead_id);
          return (
            <FichaReserva
              key={fichaCita.id}
              companyId={companyId}
              cita={fichaCita}
              cliente={lead?.name || lead?.phone || ''}
              telefono={lead?.phone ?? ''}
              negocio={datos?.empresa?.name ?? ''}
              trabajadores={datos?.trabajadores ?? []}
              catalogo={datos?.catalogo ?? []}
              pago={datos?.pagosCitas.get(fichaCita.id)}
              v={v}
              enDonde={canchas ? 'en la cancha' : 'en el local'}
              alCambiar={recargar}
              alCerrar={cerrarFicha}
            />
          );
        })()}

        {porConfirmar && (
          <Confirmar
            titulo={porConfirmar.titulo}
            detalle={porConfirmar.detalle}
            textoConfirmar={porConfirmar.textoConfirmar}
            textoCerrar="Mantener horario"
            peligro={porConfirmar.peligro}
            ocupado={aplicando}
            alCerrar={() => setPorConfirmar(null)}
            alConfirmar={() => {
              void (async () => {
                setAplicando(true);
                await porConfirmar.hacer();
                setAplicando(false);
                setPorConfirmar(null);
              })();
            }}
          />
        )}

        {tab === 'pasadas' && <FaltanSeguido citas={datos?.citas ?? []} leads={datos?.leads ?? []} />}

        {tab === 'pasadas' && (
          <PorConfirmar
            v={v}
            cobraAqui={canchas}
            citas={citasVista}
            nombrePorLead={new Map((datos?.leads ?? []).map((l) => [l.id, l.name || l.phone]))}
            pagosCitas={datos?.pagosCitas ?? new Map()}
            alCambiar={recargar}
          />
        )}

        {tab === 'proximas' && canchas && companyId && <TurnosFijos companyId={companyId} alCambiar={recargar} />}

        {tab === 'proximas' && (
          <Proximas
            v={v}
            cobraAqui={canchas}
            companyId={companyId}
            catalogo={canchas ? datos?.catalogo ?? [] : []}
            citas={citasVista}
            nombrePorLead={new Map((datos?.leads ?? []).map((l) => [l.id, l.name || l.phone]))}
            pagosCitas={datos?.pagosCitas ?? new Map()}
            trabajadores={datos?.trabajadores ?? []}
            resaltar={recien}
            alCambiar={recargar}
          />
        )}

        {canchas && companyId && <ComprobantesPorRevisar companyId={companyId} recarga={datos?.citas} alCambiar={recargar} />}

        {tab === 'semana' && canchas && !esRecurrente && companyId && datos?.empresa && (
          <TableroCanchas
            companyId={companyId}
            catalogo={datos.catalogo}
            leads={datos.leads}
            horario={datos.empresa.horario}
            paso={datos.empresa.slot_minutes || 60}
            recarga={datos.citas}
            alLibre={(item, inicio) => {
              setAltaInicial({ fecha: inicio.slice(0, 10), hora: inicio.slice(11, 16), itemId: item });
              setCreando(true);
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            // Con canchas, las que ya pasaron están en esta misma pantalla, debajo.
            alGestionar={(pasada) => {
              if (pasada) document.getElementById('ya-jugaron')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
              else setTab('proximas');
            }}
          />
        )}

        {/* Canchas, una sola pantalla: lo que ya se jugó y falta cerrar (vino / no vino / cobrada)
            sale aquí abajo, sin pestaña aparte, y solo si hay algo que cerrar. */}
        {tab === 'semana' && canchas && !esRecurrente && nPendientes > 0 && (
          <div id="ya-jugaron" style={{ marginTop: 18, scrollMarginTop: 12 }}>
            <PorConfirmar
              v={v}
              cobraAqui
              citas={citasVista}
              nombrePorLead={new Map((datos?.leads ?? []).map((l) => [l.id, l.name || l.phone]))}
              pagosCitas={datos?.pagosCitas ?? new Map()}
              alCambiar={recargar}
            />
          </div>
        )}

        {tab === 'semana' && (!canchas || esRecurrente) && (esRecurrente ? (
          <Recurrentes
            catalogo={datos?.catalogo ?? []}
            citas={datos?.citas ?? []}
            nombrePorLead={new Map((datos?.leads ?? []).map((l) => [l.id, l.name || l.phone]))}
            ventas={datos?.ventas ?? new Map()}
            alCambiar={recargar}
          />
        ) : (
          <>
            <div className="legend2">
              {vista === 'negocio' ? (
                <>
                  <span>
                    <i style={{ background: 'var(--brand)' }} />
                    Reservado
                  </span>
                  <span>
                    <i style={{ background: 'var(--bg-soft)', border: '1px dashed var(--line-2)' }} />
                    Libre
                  </span>
                  <span>
                    <i style={{ background: '#E7E7E1' }} />
                    Cerrado
                  </span>
                </>
              ) : (
                <>
                  <span>
                    <i style={{ background: 'var(--brand-soft)', border: '1px solid var(--brand)' }} />
                    Disponible
                  </span>
                  <span>
                    <i style={{ background: '#FFECEF', border: '1px solid #FBD0D8' }} />
                    Copado
                  </span>
                  <span>
                    <i style={{ background: '#E7E7E1' }} />
                    Cerrado
                  </span>
                </>
              )}
            </div>

            {/*
              ⚠️ Se pinta UNA de las dos, no las dos con una escondida por CSS.
              Cada hueco es un destino de `drop`: montar la semana entera además
              del día dejaría dos celdas distintas escuchando el mismo soltar, y
              el arrastre acabaría en la que ganara el sorteo del navegador.
            */}
            {esMovil ? (
              <div className="dia-vista">
                {/* La tira de días es para saltar al viernes sin pulsar la
                    flecha cuatro veces. Siete piezas de 42px caben en 330. */}
                <div className="dia-tira">
                  {semana?.dias.map((d, i) => (
                    <button
                      key={d.iso}
                      type="button"
                      className={`dia-pieza${i === diaActual ? ' activa' : ''}${d.esHoy ? ' hoy' : ''}`}
                      onClick={() => setDiaSel(i)}
                    >
                      <span>{d.weekday.replace('.', '')}</span>
                      <b>{d.fecha.getDate()}</b>
                    </button>
                  ))}
                </div>

                {diaCerrado ? (
                  <div className="vacio">
                    <b>Cerrado</b>
                    Este día no se atiende. Cámbialo en Ajustes › Horario.
                  </div>
                ) : dia ? (
                  <div className="cal-scroll">
                    {semana?.horas.map((hora, i) => (
                      <div className="dia-fila" key={hora}>
                        <div className="hourlbl">{hora12(hora)}</div>
                        <Celda hueco={dia.huecos[i]} vista={vista} dnd={dnd} alLibre={abrirEn} alCita={(id) => setPedidaFicha({ cita: id })} />
                      </div>
                    ))}
                  </div>
                ) : null}
              </div>
            ) : (
              <div className="cal-scroll">
                <div className="cal-grid">
                  <div />
                  {semana?.dias.map((d) => (
                    <div className={`gh ${d.esHoy ? 'today' : ''}`} key={d.iso}>
                      <div className="wd">{d.weekday.replace('.', '')}</div>
                      <div className="dt">{d.fecha.getDate()}</div>
                    </div>
                  ))}

                  {semana?.horas.map((hora, i) => (
                    <FilaDeHoras key={hora} hora={hora}>
                      {semana.dias.map((d) => (
                        <Celda key={d.iso + hora} hueco={d.huecos[i]} vista={vista} dnd={dnd} alLibre={abrirEn} alCita={(id) => setPedidaFicha({ cita: id })} />
                      ))}
                    </FilaDeHoras>
                  ))}
                </div>
              </div>
            )}

            {semana && semana.horas.length === 0 && (
              <div className="vacio">
                <b>No hay horario configurado</b>
                Define los días y las horas de atención en Ajustes y la rejilla aparece sola.
              </div>
            )}
          </>
        ))}
      </div>
    </main>
  );
}

/** La rejilla es un grid plano: cada fila es la etiqueta de la hora y sus 7 celdas. */
function FilaDeHoras({ hora, children }: { hora: string; children: React.ReactNode }) {
  return (
    <>
      <div className="hourlbl">{hora12(hora)}</div>
      {children}
    </>
  );
}

/**
 * ⚠️ UNA SOLA CAJA, y no un `return` por cada caso como antes.
 *
 * Los manejadores de arrastre tienen que estar en TODAS las celdas que puedan
 * recibir una cita: con un return distinto por rama, soltar solo habría
 * funcionado en la de «Libre», y arrastrar a una celda que ya tiene una reserva
 * —que es legítimo mientras quede aforo— no habría hecho nada.
 */
function Celda({
  hueco,
  vista,
  dnd,
  alLibre,
  alCita,
}: {
  hueco: ReturnType<typeof construirSemana>['dias'][number]['huecos'][number];
  /** Tocar una cita abre su ficha (FichaReserva). */
  alCita?: (citaId: string) => void;
  vista: 'negocio' | 'cliente';
  dnd?: Arrastre;
  /** Tocar un hueco libre abre «Nueva cita» con ese día y esa hora (17-nov-2026). */
  alLibre?: (slotStart: string) => void;
}) {
  /* En el pasado no se suelta: el bot rechaza mover una cita a una hora que ya
     pasó, y ofrecer el gesto para que falle después es peor que no ofrecerlo. */
  const puedeRecibir = Boolean(dnd?.activo) && !hueco.cerrado && !hueco.pasado;
  const sobre = puedeRecibir && dnd?.sobre === hueco.slotStart;

  let clase = '';
  let titulo: string | undefined;
  let contenido: React.ReactNode = null;

  if (hueco.cerrado) {
    clase = 'closed';
    contenido = '—';
  } else if (vista === 'negocio') {
    if (hueco.reservas.length > 0) {
      contenido = (
        <>
          {hueco.reservas.slice(0, 2).map((r) => (
            <div
              className="bk"
              key={r.id}
              /* Solo las de por venir: las pasadas son historial. */
              draggable={Boolean(dnd) && !hueco.pasado}
              onDragStart={(e) => {
                e.dataTransfer.setData('text/plain', r.id);
                e.dataTransfer.effectAllowed = 'move';
                dnd?.empezar(r.id);
              }}
              onDragEnd={() => dnd?.terminar()}
              role={alCita ? 'button' : undefined}
              tabIndex={alCita ? 0 : undefined}
              onClick={alCita ? () => alCita(r.id) : undefined}
              onKeyDown={alCita ? (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); alCita(r.id); } } : undefined}
              title={dnd && !hueco.pasado ? 'Tócala para ver su ficha, o arrástrala a otro hueco para cambiarle la hora' : alCita ? 'Tócala para ver su ficha' : undefined}
            >
              <b>{r.cliente}</b>
              {r.deQuien && <span className="dq">{r.deQuien}</span>}
              <span className="sv">{r.servicio}</span>
              {r.trabajador && <span className="bb">{r.trabajador}</span>}
            </div>
          ))}
          {hueco.reservas.length > 2 && <div className="more">+{hueco.reservas.length - 2} más</div>}
        </>
      );
    } else if (hueco.cierre) {
      /* Por qué no se puede reservar ahí: «Bloqueado», «Sin nadie» o «No
         trabaja». Antes decía "Libre" en franjas sin nadie en turno. */
      clase = 'closed';
      titulo = hueco.bloqueo ?? '';
      contenido = hueco.cierre;
    } else if (hueco.pasado) {
      clase = 'past';
    } else {
      clase = alLibre ? 'free free--tocable' : 'free';
      contenido = alLibre ? <><Plus size={14} aria-hidden="true" /> Libre</> : 'Libre';
    }
  } else if (hueco.pasado) {
    clase = 'past';
  } else if (hueco.libres > 0 && !hueco.cierre) {
    clase = 'avail';
    contenido = (
      <>
        Disponible
        <span className="sl">
          {hueco.libres} cupo{hueco.libres > 1 ? 's' : ''}
        </span>
      </>
    );
  } else {
    clase = 'full';
    contenido = 'Copado';
  }

  const tocable = Boolean(alLibre) && vista === 'negocio' && clase.startsWith('free') && !dnd?.activo;
  return (
    <div
      className={`cell ${clase} ${sobre ? 'sobre' : ''}`}
      role={tocable ? 'button' : undefined}
      tabIndex={tocable ? 0 : undefined}
      aria-label={tocable ? `Agendar el ${hueco.slotStart.slice(8, 10)} a las ${hora12(hueco.slotStart.slice(11, 16))}` : undefined}
      onClick={tocable ? () => alLibre?.(hueco.slotStart) : undefined}
      onKeyDown={tocable ? (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); alLibre?.(hueco.slotStart); } } : undefined}
      style={hueco.reservas.length > 0 && vista === 'negocio' ? { gap: 4 } : undefined}
      title={titulo}
      // `preventDefault` en dragOver es lo ÚNICO que hace que un sitio acepte
      // lo que se suelta. Sin él, el navegador lo rechaza en silencio.
      onDragOver={
        puedeRecibir
          ? (e) => {
              e.preventDefault();
              e.dataTransfer.dropEffect = 'move';
            }
          : undefined
      }
      onDragEnter={puedeRecibir ? () => dnd?.entrar(hueco.slotStart) : undefined}
      onDrop={
        puedeRecibir
          ? (e) => {
              e.preventDefault();
              dnd?.soltar(hueco.slotStart);
            }
          : undefined
      }
    >
      {contenido}
    </div>
  );
}

/**
 * Negocios recurrentes: las plazas son de un grupo semanal, no de una hora.
 *
 * `slot_start` vale "sched:<id del producto>:<id del grupo>" y el grupo vive en
 * catalog.schedule_slots. Quién ocupa plaza lo decide lib/panel/inscripciones.ts,
 * que es la regla del bot copiada: confirmada y con el periodo cubriendo hoy.
 */
function Recurrentes({
  catalogo,
  citas,
  nombrePorLead,
  ventas,
  alCambiar,
}: {
  catalogo: { id: string; name: string; schedule_slots: string | null }[];
  citas: Cita[];
  nombrePorLead: Map<string, string>;
  ventas: Map<string, VentaLead>;
  alCambiar: () => void;
}) {
  const DIAS = ['D', 'L', 'M', 'M', 'J', 'V', 'S'];
  const [abierto, setAbierto] = useState<string | null>(null);
  const hoy = hoyLima();
  const comando = useComando();
  const [enVuelo, setEnVuelo] = useState<string | null>(null);
  const [aviso, setAviso] = useState<Aviso | null>(null);

  /**
   * Dar de baja a un alumno. Es `cancelar`: lo ÚNICO que se puede hacer con una
   * inscripción desde aquí — moverla o reasignarla no significa nada, porque su
   * hueco es un grupo y no una hora, y cambiar de grupo es otra operación (ocupa
   * una plaza y libera otra) que hace el bot al inscribir.
   */
  async function darDeBaja(c: Cita, quien: string) {
    if (
      !window.confirm(
        `¿Dar de baja a ${quien}? Se libera su plaza del grupo. El cliente no se entera solo: al terminar te doy el mensaje para avisarle.`,
      )
    ) {
      return;
    }
    setEnVuelo(c.id);
    const r = await comando<ResultadoModificarCita>(
      'modificar_cita',
      { id: c.id, accion: 'cancelar' },
      undefined,
      alCambiar,
    );
    setEnVuelo(null);
    if (r) {
      setAviso({
        titulo: `${quien} ya no está en el grupo`,
        mensaje: r.mensaje,
        waLink: r.wa_link,
        nota: r.accion === 'cancelar' ? `Queda libre ${r.libera}.` : undefined,
      });
    }
  }

  /* El id del producto se conserva: sin él no hay clave, y el grupo `manana-lmv`
     de un nivel se confundiría con el del nivel de al lado. */
  const franjas = catalogo.flatMap((c) =>
    json<FranjaRecurrente[]>(c.schedule_slots, []).map((f) => ({
      ...f,
      servicio: c.name,
      clave: claveGrupo(c.id, f.id),
    })),
  );

  if (!franjas.length) {
    return (
      <div className="vacio">
        <b>Este negocio es de grupos recurrentes</b>
        Todavía no hay franjas definidas en el catálogo.
      </div>
    );
  }

  return (
    <div className="card">
      <div className="card-head">
        <h3>Grupos · plazas de {mesDe(hoy)}</h3>
        <small className="muted">Cuentan los inscritos con {mesDe(hoy)} pagado</small>
      </div>

      {aviso && (
        <div style={{ padding: '0 16px' }}>
          <AvisarCliente {...aviso} alCerrar={() => setAviso(null)} />
        </div>
      )}
      {franjas.map((f) => {
        const inscritos = citas.filter((c) => ocupa(c, f.clave, hoy));
        const apartando = citas.filter((c) => reservando(c, f.clave, hoy));
        const siguientes = citas.filter((c) => adelantada(c, f.clave, hoy));
        const n = inscritos.length;
        const sinLimite = f.capacity === -1;
        const pct = sinLimite ? 0 : Math.min(100, Math.round((n / (f.capacity || 1)) * 100));

        /* «para octubre: 3». Casi siempre es un solo mes; si hubiera renovaciones
           a dos meses vista, cada mes va por separado y no sumado. */
        const porMes = new Map<string, number>();
        for (const c of siguientes) {
          const mes = mesDe(c.periodo_desde ?? '');
          porMes.set(mes, (porMes.get(mes) ?? 0) + 1);
        }
        const detalle = [...inscritos, ...siguientes, ...apartando];

        return (
          <div className="slotbar" key={f.clave}>
            <div className="lab">
              <b>
                {f.servicio} · {f.label} · {f.days.map((d) => DIAS[d]).join('-')} {f.time}
              </b>
              <span>{sinLimite ? `${n} inscritos` : `${n}/${f.capacity}`}</span>
            </div>
            <div className="track">
              <div
                className="fill"
                style={{
                  width: `${sinLimite ? 100 : pct}%`,
                  background: pct >= 100 ? 'var(--hot)' : pct >= 70 ? 'var(--warm)' : 'var(--bot-on)',
                }}
              />
            </div>
            {(apartando.length > 0 || porMes.size > 0 || detalle.length > 0) && (
              <div className="grupo-extra">
                {/* Aparte, NUNCA sumado a los inscritos: el bot no les guarda
                    la plaza hasta que pagan. */}
                {apartando.length > 0 && (
                  <span className="badge-pill" style={{ color: '#B26B00', background: '#FEF6E7' }}>
                    {apartando.length} reservando sin pagar
                  </span>
                )}
                {[...porMes].map(([mes, k]) => (
                  <span key={mes} className="badge-pill" style={{ color: '#3D5AF1', background: '#EEF1FE' }}>
                    para {mes}: {k}
                  </span>
                ))}
                {detalle.length > 0 && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => setAbierto((a) => (a === f.clave ? null : f.clave))}
                  >
                    {abierto === f.clave ? 'Ocultar alumnos' : `Ver alumnos (${detalle.length})`}
                  </button>
                )}
              </div>
            )}
            {abierto === f.clave && (
              <ul className="grupo-alumnos">
                {detalle.map((c) => {
                  const { nombre: quien, deQuien } = quienDeCita(c, nombrePorLead.get(c.lead_id), 'Alumno');
                  return (
                    <li key={c.id}>
                      <b>{quien}</b>
                      {deQuien && <small className="muted">{deQuien}</small>}
                      {/* `service` ya dice el pack Y el nivel donde ocupa plaza:
                          «Pack Promo Cyber — 10 Clases (Nivel Básico / Pollito)». */}
                      {c.service && c.service !== f.servicio && <small className="muted">{c.service}</small>}
                      {/* Tres estados, dos en la base: `confirmed` ya no es
                          «cobrada», es «tiene el cupo». Con saldo = tiene el
                          cupo y debe plata — el único caso en que hay que
                          llamar a alguien. El saldo es de la VENTA del lead. */}
                      <EstadoAlumno c={c} ventas={ventas} />
                      <small className="muted">
                        {c.status === 'pending_payment'
                          ? 'sin pagar'
                          : c.periodo_desde
                            ? `cubre ${periodoLegible(c.periodo_desde, c.periodo_hasta)}`
                            : 'sin periodo · anterior a los periodos, cuenta siempre'}
                      </small>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm confirmar-no"
                        style={{ marginLeft: 'auto' }}
                        disabled={enVuelo === c.id}
                        onClick={() => void darDeBaja(c, quien)}
                        title="Cancelar su inscripción y liberar la plaza"
                      >
                        <X size={13} /> Dar de baja
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        );
      })}
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════════════ */

/**
 * Lo que hay que enseñar después de tocar una cita. Ver AvisarCliente.
 *
 * `waLink` en camelCase y no `wa_link`: lo de abajo es una prop de React, no la
 * fila del bot. La traducción se hace al construirlo, en un solo sitio.
 */
interface Aviso {
  titulo: string;
  mensaje: string;
  waLink: string;
  nota?: string;
}

/**
 * Un cambio pedido y todavía sin confirmar.
 *
 * ⚠️ NADA que toque la cita de un cliente se aplica en el clic: primero el
 * cuadro de confirmación, con el antes y el después escritos. Importa el doble
 * desde que se puede arrastrar en la rejilla — soltar es un gesto fácil de
 * hacer sin querer.
 */
interface Pendiente {
  titulo: string;
  detalle: React.ReactNode;
  textoConfirmar: string;
  textoCerrar?: string;
  peligro?: boolean;
  hacer: () => Promise<void>;
}

/** "2026-09-18 16:00" → "18 sep · 16:00". */
/* «Cobrada» solo cuando se pagó todo (Alvaro, 19-oct-2026); con seña, «Por cobrar».
   `pagado_por` no sirve aquí: la seña ya lo pone. Manda el saldo de la venta. */
const ESTADO_ALUMNO: Record<EstadoInscripcion, { label: string; color: string; fondo: string }> = {
  por_pagar: { label: 'Esperando pago', color: '#B26B00', fondo: '#FEF6E7' },
  con_saldo: { label: 'Por cobrar', color: '#C2410C', fondo: '#FFEDD5' },
  confirmada: { label: 'Cobrada', color: '#0FA968', fondo: '#E8FBF2' },
};

/** La píldora de estado de un alumno, con la cifra cuando debe. Ver lib/panel/saldo.ts. */
function EstadoAlumno({ c, ventas }: { c: Cita; ventas: Map<string, VentaLead> }) {
  const estado = estadoInscripcion(c, ventas);
  const venta = ventas.get(c.lead_id);
  const debe = venta?.saldo.saldo ?? 0;
  // Sin precio no hay nada que cobrar: «Confirmada», no «Cobrada».
  const e = estado === 'confirmada' && !venta?.saldo.total ? { ...ESTADO_ALUMNO.confirmada, label: 'Confirmada' } : ESTADO_ALUMNO[estado];
  return (
    <span
      className="badge-pill"
      style={{ color: e.color, background: e.fondo }}
      title={
        estado === 'por_pagar'
          ? 'No tiene cupo todavía: otro se lo puede llevar.'
          : estado === 'con_saldo'
            ? 'Tiene el cupo por la seña, y debe el resto. El saldo es de toda la venta de este cliente.'
            : 'Pagada del todo.'
      }
    >
      {e.label}
      {estado === 'con_saldo' ? ` · faltan ${soles(debe)}` : ''}
    </span>
  );
}

function textoSlot(slot: string): string {
  const d = parseSlot(slot);
  return d ? `${diaMes(d)} · ${horaDe(d)}` : slot;
}

/**
 * Manda el cambio y devuelve lo que hay que enseñar después, o `null` si no se
 * aplicó (ahí useComando ya ha enseñado el motivo del bot).
 *
 * Vive fuera de los componentes porque lo usan los dos caminos —el formulario y
 * el arrastre en la rejilla— y son el mismo comando: duplicarlo sería tener dos
 * sitios donde el mensaje al cliente puede quedarse sin enseñar.
 */
async function mandarCambio(
  comando: ReturnType<typeof useComando>,
  id: string,
  payload: Record<string, unknown>,
  titulo: string,
  alCambiar: () => void,
): Promise<Aviso | null> {
  const r = await comando<ResultadoModificarCita>(
    'modificar_cita',
    { id, ...payload },
    undefined,
    alCambiar,
  );
  if (!r) return null;
  return {
    titulo,
    mensaje: r.mensaje,
    waLink: r.wa_link,
    nota: r.accion === 'cancelar' ? `Queda libre ${r.libera}.` : undefined,
  };
}

/** Lo que la rejilla necesita para poder arrastrar citas de un hueco a otro. */
interface Arrastre {
  /** Hay una cita en el aire ahora mismo. */
  activo: boolean;
  /** El hueco sobre el que está, para pintarlo. */
  sobre: string | null;
  empezar: (citaId: string) => void;
  terminar: () => void;
  entrar: (slotStart: string) => void;
  soltar: (slotStart: string) => void;
}

/** Filas por página en las dos listas de citas. */
const POR_PAGINA = 10;

/**
 * ══════════════════════════════════════════════════════════════════════════
 * LAS CITAS QUE ESTÁN POR VENIR · cancelar, mover, cambiar de profesional
 * ══════════════════════════════════════════════════════════════════════════
 *
 * Hasta ahora el panel no podía tocar una cita. Y el bot, cuando hay un pago de
 * por medio, se niega y lo deriva «a una persona del equipo»… que no tenía con
 * qué: `resolve_escalation` solo marcaba el aviso como resuelto y la cita seguía
 * intacta.
 *
 * ⚠️ AQUÍ NO SE CALCULA QUIÉN ESTÁ LIBRE, Y NO ES PEREZA. El panel no tiene el
 * horario de cada trabajador, ni sus bloqueos, ni quién está de turno. Se ofrece
 * la lista entera de activos, se intenta, y si no cabe se enseña el motivo que
 * devuelve el bot —escrito para el dueño— tal cual. Esa cuenta la hace él con la
 * misma función con la que vende; duplicarla aquí es como se acaba con dos
 * clientes a la misma hora.
 *
 * ⚠️ Y NO SE LE ESCRIBE AL CLIENTE: el comando devuelve el mensaje redactado y
 * el enlace, y lo manda una persona. Ver components/panel/AvisarCliente.tsx.
 */
function Proximas({
  v,
  companyId,
  catalogo,
  citas,
  nombrePorLead,
  pagosCitas,
  trabajadores,
  resaltar,
  cobraAqui = false,
  alCambiar,
}: {
  v: Vocabulario;
  companyId: string | null;
  /** ¿Se cobra desde la Agenda? Solo con canchas. Una barbería o un salón cobran en Caja. */
  cobraAqui?: boolean;
  /** La cita recién agendada: se pinta para que se vea dónde quedó. */
  resaltar?: string | null;
  /** Con canchas: el catálogo, para cargar consumos (gaseosas, pelota) a la reserva. Vacío = sin consumos. */
  catalogo: ItemCatalogo[];
  citas: Cita[];
  nombrePorLead: Map<string, string>;
  /** Lo pagado de cada cita con pagos: el adelanto. Ver lib/panel/adelantos.ts. */
  pagosCitas: Map<string, Saldo>;
  trabajadores: Trabajador[];
  alCambiar: () => void;
}) {
  const comando = useComando();
  const avisar = useAvisar();
  const { rol } = useSesion();
  const puedeCancelar = rol === 'dueno' || rol === 'admin';
  const [enVuelo, setEnVuelo] = useState<string | null>(null);
  const [abierto, setAbierto] = useState<string | null>(null);
  /** La cita con «Registrar pago» abierto: la seña de una cita que aún no llega. */
  const [pagando, setPagando] = useState<string | null>(null);
  /** La reserva con «Consumos» abierto. */
  const [consumos, setConsumos] = useState<string | null>(null);
  const [fecha, setFecha] = useState('');
  const [hora, setHora] = useState('');
  const [destino, setDestino] = useState('');
  const [aviso, setAviso] = useState<Aviso | null>(null);
  /** Nada se aplica en el clic: primero el cuadro con el antes y el después. */
  const [porConfirmar, setPorConfirmar] = useState<Pendiente | null>(null);

  const nombrePorTrabajador = useMemo(
    () => new Map(trabajadores.map((t) => [t.id, t.name])),
    [trabajadores],
  );
  const activos = useMemo(() => trabajadores.filter((t) => t.activo), [trabajadores]);

  const todas = useMemo(() => porVenir(citas), [citas]);
  // Antes de cualquier return: es un hook. Ver usePaginacion().
  const pag = usePaginacion(todas, POR_PAGINA);

  /** Abre el editor con lo que la cita tiene AHORA, no en blanco. */
  function abrir(c: Cita) {
    setFecha(c.slot_start.slice(0, 10));
    setHora(c.slot_start.slice(11, 16));
    setDestino(c.employee_id ?? '');
    setAbierto(c.id);
  }

  /**
   * Hora y profesional se mandan JUNTOS cuando cambian los dos.
   *
   * ⚠️ El bot los acepta en la misma orden (`reasignar` admite `slot_start`), y
   * hacerlo en dos pasos es peor que feo: el primer comando dejaría la cita con
   * el profesional nuevo a la hora vieja —donde puede no caber— y el segundo
   * fallaría por un choque que en realidad no existe.
   *
   * Se manda solo lo que cambió: `accion` la decide el campo que se tocó.
   */
  async function guardar(c: Cita) {
    const slot = `${fecha} ${hora}`;
    const cambiaHora = Boolean(fecha && hora) && slot !== c.slot_start.slice(0, 16);
    /* Vaciar el profesional no es reasignar: el bot exige `employee_id` para
       eso. Quitarle el profesional a una cita no tiene comando, así que no se
       ofrece. */
    const cambiaQuien = Boolean(destino) && destino !== (c.employee_id ?? '');

    if (!cambiaHora && !cambiaQuien) {
      avisar('No has cambiado nada.', 'espera');
      return;
    }

    const payload = cambiaQuien
      ? {
          accion: 'reasignar',
          employee_id: destino,
          ...(cambiaHora ? { slot_start: slot } : {}),
        }
      : { accion: 'mover', slot_start: slot };

    const titulo =
      cambiaHora && cambiaQuien
        ? `${cap(v.sesion)} movid${v.a} y reasignad${v.a}`
        : cambiaQuien
          ? `${cap(v.sesion)} reasignad${v.a}`
          : `${cap(v.sesion)} movid${v.a}`;

    setPorConfirmar({
      titulo: `¿Cambiar ${v.esta} ${v.sesion}?`,
      textoConfirmar: 'Sí, cambiarla',
      detalle: (
        <>
          <p>
            <b>{quienEnUnaLinea(quienDeCita(c, nombrePorLead.get(c.lead_id)))}</b>
            {c.service ? ` · ${c.service}` : ''}{c.sede ? ` · ${sedeCorta(c.sede)}` : ''}
          </p>
          {cambiaHora && (
            <p>
              Hora: {textoSlot(c.slot_start)} → <b>{textoSlot(slot)}</b>
            </p>
          )}
          {cambiaQuien && (
            <p>
              Profesional:{' '}
              {c.employee_id ? (nombrePorTrabajador.get(c.employee_id) ?? '—') : 'sin asignar'} →{' '}
              <b>{nombrePorTrabajador.get(destino) ?? '—'}</b>
            </p>
          )}
          <p className="muted">
            Si no cabe, Mia te dirá por qué y {v.la} {v.sesion} se queda como está. Al cliente no le
            llega nada solo: al terminar te doy el mensaje para avisarle.
          </p>
        </>
      ),
      hacer: () => ejecutar(c, payload, titulo),
    });
  }

  async function ejecutar(c: Cita, payload: Record<string, unknown>, titulo: string) {
    setEnVuelo(c.id);
    // El mismo camino que usa el arrastre en la rejilla. Ver mandarCambio().
    const a = await mandarCambio(comando, c.id, payload, titulo, alCambiar);
    setEnVuelo(null);
    // Si el bot lo rechazó, useComando ya ha enseñado su motivo: no hay nada
    // que avisar porque la cita no se tocó.
    if (!a) return;
    setAbierto(null);
    setAviso(a);
  }

  /* El mismo cuadro que para mover, y no `window.confirm`: ahí no cabe decir de
     quién es la cita ni qué día era, que es justo lo que hay que mirar antes de
     cancelarle el turno a alguien. */
  function cancelar(c: Cita, quien: string) {
    if (!puedeCancelar) return;
    setPorConfirmar({
      titulo: `¿Cancelar ${v.esta} ${v.sesion}?`,
      textoConfirmar: 'Sí, cancelarla',
      textoCerrar: `Mantener ${v.la} ${v.sesion}`,
      peligro: true,
      detalle: (
        <>
          <p>
            <b>{quien}</b>
            {c.service ? ` · ${c.service}` : ''}{c.sede ? ` · ${sedeCorta(c.sede)}` : ''}
          </p>
          <p>{textoSlot(c.slot_start)}</p>
          <p className="muted">
            Queda libre el horario y Mia podrá venderlo. El cliente no se entera solo: al terminar
            te doy el mensaje para avisarle.
          </p>
        </>
      ),
      hacer: () => ejecutar(c, { accion: 'cancelar' }, `${cap(v.sesion)} cancelad${v.a}`),
    });
  }

  return (
    <div className="card" style={{ marginBottom: 18 }}>
      <div className="card-head">
        <h3>Próximas {v.sesiones}</h3>
        <small className="muted">{todas.length} por delante</small>
      </div>

      {todas.length === 0 && (
        <p className="vacio" style={{ padding: '18px 20px' }}>
          <b>Sin {v.sesiones} por delante</b>
          Cuando Mia cierre una, aparecerá aquí para poder moverla o cancelarla.
        </p>
      )}

      {aviso && (
        <div style={{ padding: '0 16px' }}>
          <AvisarCliente {...aviso} alCerrar={() => setAviso(null)} />
        </div>
      )}

      <div className="confirmar-lista">
        {pag.visibles.map((c) => {
          const persona = quienDeCita(c, nombrePorLead.get(c.lead_id));
          const quien = quienEnUnaLinea(persona);
          // La frase única (lib/panel/estadoCita.ts): atendida, por cobrar en caja o cobrado.
          const estado = estadoDeCita(c);
          /* Apartada (esperando pago / caducada), pagó sin hora, o por cobrar (pagos a cuenta).
             En una apartada el sello SUSTITUYE al estado: «Esperando pago»
             dos veces no dice nada, y «Caducada» es lo que hay que ver. */
          const sello = selloCita(c, pagosCitas.get(c.id), soles);
          const ocupado = enVuelo === c.id;
          /* El asignado entra en la lista aunque esté dado de baja: si no,
             el desplegable enseñaría a otra persona como si fuera la suya. */
          const asignado = trabajadores.find((t) => t.id === c.employee_id);
          const opciones = asignado && !asignado.activo ? [asignado, ...activos] : activos;
          return (
            <div key={c.id} id={`cita-${c.id}`}
              style={resaltar === c.id ? { background: '#EAF7EE', borderLeft: '4px solid #1F9D55', paddingLeft: 8, scrollMarginTop: 80 } : undefined}>
              <div className="confirmar-fila">
                <div className="confirmar-quien">
                  {resaltar === c.id && <small style={{ color: '#1F7A45', fontWeight: 700 }}>✓ Recién agendada</small>}
                  <b>{persona.nombre}</b>
                  {persona.deQuien && <small className="muted">{persona.deQuien}</small>}
                  <small className="muted">
                    {c.inicio ? `${diaMes(c.inicio)} · ${horaDe(c.inicio)}` : '—'}
                    {c.service ? ` · ${c.service}` : ''}{c.sede ? ` · ${sedeCorta(c.sede)}` : ''}
                    {c.employee_id ? ` · ${nombrePorTrabajador.get(c.employee_id) ?? 'sin asignar'}` : ''}
                  </small>
                </div>

                <div className="confirmar-sellos">
                  {estado && c.status !== 'pending_payment' && (
                    <span
                      className="badge-pill"
                      style={{ color: estado.color, background: `${estado.color}18` }}
                    >
                      {estado.label}
                    </span>
                  )}
                  {sello ? <SelloDeCita s={sello} /> : estado && c.status === 'pending_payment' && (
                    <span
                      className="badge-pill"
                      style={{ color: estado.color, background: `${estado.color}18` }}
                    >
                      {estado.label}
                    </span>
                  )}
                </div>

                <div className="confirmar-acciones">
                  {cobraAqui && cobroPorApuntar(c.status, c.pagado_por) && sello?.clave !== 'pago_sin_hora' && (
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      aria-expanded={pagando === c.id}
                      disabled={ocupado}
                      onClick={() => setPagando(pagando === c.id ? null : c.id)}
                    >
                      <Wallet size={14} /> Registrar pago
                    </button>
                  )}
                  {catalogo.length > 0 && companyId && (
                    <button type="button" className="btn btn-ghost btn-sm" aria-expanded={consumos === c.id} disabled={ocupado}
                      onClick={() => setConsumos(consumos === c.id ? null : c.id)}>
                      <ShoppingBag size={14} /> Consumos
                    </button>
                  )}
                  <button className="btn btn-ghost btn-sm" disabled={ocupado} onClick={() => abrir(c)}>
                    <Pencil size={14} /> Editar
                  </button>
                  {puedeCancelar && (
                    <button type="button" className="btn btn-ghost btn-sm confirmar-no" disabled={ocupado}
                      onClick={() => cancelar(c, quien)}>
                      <CalendarOff size={14} /> Cancelar
                    </button>
                  )}
                </div>
              </div>

              {pagando === c.id && (
                <div className="form-cita">
                  <RegistrarPago
                    leadId={c.lead_id}
                    appointmentId={c.id}
                    sugerido={pagosCitas.get(c.id)?.saldo ?? 0}
                    alCerrar={() => setPagando(null)}
                    alGuardar={alCambiar}
                  />
                </div>
              )}

              {consumos === c.id && companyId && (
                <Consumos companyId={companyId} citaId={c.id} catalogo={catalogo} alCambiar={alCambiar} />
              )}

              {abierto === c.id && (
                <div className="form-cita">
                  <div>
                    <label className="field-label">Fecha</label>
                    <input
                      className="input"
                      type="date"
                      min={hoyLima()}
                      value={fecha}
                      onChange={(e) => setFecha(e.target.value)}
                    />
                  </div>
                  <div>
                    <label className="field-label">Hora</label>
                    <input
                      className="input"
                      type="time"
                      value={hora}
                      onChange={(e) => setHora(e.target.value)}
                    />
                  </div>

                  {/*
                    El profesional solo si el negocio tiene equipo. Y el asignado
                    aparece AUNQUE esté dado de baja: si no, el desplegable
                    enseñaría a otra persona como si fuera la suya y bastaría
                    tocar cualquier otra cosa para reasignarla sin querer.
                  */}
                  {opciones.length > 0 && (
                    <div>
                      <label className="field-label">Profesional</label>
                      <select
                        className="select"
                        value={destino}
                        onChange={(e) => setDestino(e.target.value)}
                      >
                        {!c.employee_id && <option value="">Sin asignar</option>}
                        {opciones.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.name}
                            {t.activo ? '' : ' · dado de baja'}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  <button
                    className="btn btn-primary btn-sm"
                    disabled={ocupado || !fecha || !hora}
                    onClick={() => void guardar(c)}
                  >
                    <Check size={14} /> {ocupado ? 'Guardando…' : 'Guardar cambios'}
                  </button>
                  <button className="btn btn-ghost btn-sm" onClick={() => setAbierto(null)}>
                    Cerrar sin guardar
                  </button>

                  <small className="muted" style={{ flexBasis: '100%', fontSize: 11.5 }}>
                    {/*
                      Se ofrece a todos: quién puede de verdad lo sabe el bot, que
                      lo calcula con la misma función con la que vende.
                    */}
                    Si no se puede —está ocupado, de vacaciones o fuera de su horario— Mia te dirá
                    exactamente por qué y {v.la} {v.sesion} se queda como está.{' '}
                    {/*
                      Y se dice lo que NO se puede tocar, en vez de callarlo: el
                      bot conserva la duración y el servicio, así que un campo
                      aquí prometería un cambio que nunca ocurre.
                    */}
                    <b>
                      La duración ({c.slot_minutes ?? '—'} min) y el servicio ({c.service || '—'}) todavía
                      no se editan desde el panel.
                    </b>
                  </small>
                </div>
              )}
            </div>
          );
        })}
      </div>

      <Paginacion pagina={pag.pagina} paginas={pag.paginas} irA={pag.irA} />

      {porConfirmar && (
        <Confirmar
          titulo={porConfirmar.titulo}
          detalle={porConfirmar.detalle}
          textoConfirmar={porConfirmar.textoConfirmar}
          textoCerrar={porConfirmar.textoCerrar ?? 'Volver a editar'}
          peligro={porConfirmar.peligro}
          ocupado={enVuelo !== null}
          alCerrar={() => setPorConfirmar(null)}
          alConfirmar={() => {
            void (async () => {
              await porConfirmar.hacer();
              setPorConfirmar(null);
            })();
          }}
        />
      )}
    </div>
  );
}

/**
 * ══════════════════════════════════════════════════════════════════════════
 * LO QUE YA PASÓ Y NADIE HA MIRADO
 * ══════════════════════════════════════════════════════════════════════════
 *
 * Aquí es donde `cumplido_por` deja de ser una columna y se convierte en algo
 * útil. Un cron cierra las citas 2 h después de la hora como `completed`, lo
 * cual significa «pasó la hora y nadie dijo lo contrario» — no «vino».
 *
 * ⚠️ LA REGLA DE DISEÑO: una fila `cron` tiene que INVITAR a corregirse. Es la
 * única razón por la que existe esta sección. Si una presunción se pintara
 * igual que un hecho, nadie corregiría nada y la columna entera no serviría
 * para nada — solo habríamos añadido un campo a la base de datos.
 *
 * Por eso la lista NO son todas las citas pasadas: son solo las que piden algo.
 * Una cita que ya confirmó una persona desaparece de aquí, que es la
 * recompensa de haberla mirado.
 */
function PorConfirmar({
  v,
  cobraAqui = false,
  citas,
  nombrePorLead,
  pagosCitas,
  alCambiar,
}: {
  v: Vocabulario;
  /** ¿Se cobra aquí? Solo con canchas; los demás cobran en Caja. */
  cobraAqui?: boolean;
  citas: Cita[];
  nombrePorLead: Map<string, string>;
  pagosCitas: Map<string, Saldo>;
  alCambiar: () => void;
}) {
  const comando = useComando();
  const avisar = useAvisar();
  const [enVuelo, setEnVuelo] = useState<string | null>(null);

  const pasadas = useMemo(() => yaPasaron(citas), [citas]);

  /** El recuento honesto de la cabecera: nunca «N atendidas» a secas. */
  const reparto = useMemo(() => repartoCumplido(pasadas, 'appointment'), [pasadas]);

  /** Las que piden algo: sin resolver, presuntas, sin dato, o sin cobrar. */
  const pendientes = useMemo(() => pidenAlgo(pasadas, cobraAqui), [pasadas, cobraAqui]);

  /**
   * Paginada, y esto no es opcional: la lista crece con cada cita atendida. Va
   * antes de cualquier return, que para eso es un hook.
   */
  const pag = usePaginacion(pendientes, POR_PAGINA);

  async function resolver(c: Cita, vino: boolean) {
    setEnVuelo(c.id);
    await comando(
      'marcar_cumplido',
      { tipo: 'appointment', id: c.id, vino },
      vino
        ? c.pagado_por ? 'Anotado: atendido.' : 'Atendido: queda en Caja › «Por cobrar en caja».'
        // Con adelanto (sql/0027): la hora ya quedó libre y el dinero, a su favor, arriba de la Agenda.
        : (pagosCitas.get(c.id)?.pagado ?? 0) > 0
          ? 'Anotado: no vino. La hora queda libre y su adelanto, en «Adelantos por reprogramar».'
          : 'Anotado: no vino. La hora queda libre.',
      alCambiar,
    );
    setEnVuelo(null);
  }

  async function cobrar(c: Cita, metodo: MetodoPago, foto?: FotoPago) {
    setEnVuelo(c.id);
    /**
     * ⚠️ El `result` trae `cambio`. Si ya estaba cobrada no se anuncia nada:
     * decirle «cobrado» a alguien por algo que ya estaba cobrado le hace creer
     * que acaba de entrar dinero. Por eso el mensaje de éxito va vacío y se
     * decide aquí, con la respuesta delante.
     */
    const r = await comando<ResultadoMarcarPagado>(
      'marcar_pagado',
      // El método va a la caja del día: sin él, el cobro entra como «sin método».
      // La foto del pago, si el negocio la usa (datos 0010): Postgres la vuelve a revisar.
      { tipo: 'appointment', id: c.id, metodo_pago: metodo, ...(foto ? { foto: fotoParaCobro(foto) } : {}) },
      undefined,
      alCambiar,
    );
    if (r) {
      avisar(
        r.cambio
          ? `Cobrada con ${etiquetaMetodo(metodo).toLowerCase()}. El cupo queda confirmado.`
          : r.antes === 'confirmed' || r.antes === 'completed'
            ? `Cobro apuntado: ${etiquetaMetodo(metodo).toLowerCase()}.`
          : `${cap(v.esta)} ${v.sesion} ya constaba como cobrad${v.a}: no se ha cambiado nada.`,
        r.cambio ? 'ok' : 'espera',
      );
    }
    setEnVuelo(null);
  }

  return (
    <div className="card" style={{ marginBottom: 18 }}>
      <div className="card-head">
        <h3>{cap(v.sesiones)} que ya pasaron</h3>
        {/*
          El desglose NO es un adorno: «12 atendidas» a secas mezcla lo que
          confirmó una persona con lo que supuso un reloj, y quien lea esa cifra
          creerá que las doce las miró alguien.
        */}
        <small className="muted">
          {reparto.total} resueltas{textoReparto(reparto) && ` — ${textoReparto(reparto)}`}
        </small>
      </div>

      {pendientes.length === 0 ? (
        <p className="vacio" style={{ padding: '18px 20px' }}>
          <b>{pasadas.length === 0 ? `Todavía no hay ${v.sesiones} pasadas` : 'Nada que revisar'}</b>
          {pasadas.length === 0
            ? `Cuando pase la hora de ${v.una} ${v.sesion}, aparecerá aquí para confirmar si vino y si se cobró.`
            : 'Todas las que ya pasaron están confirmadas a mano y cobradas.'}
        </p>
      ) : (
        <div className="confirmar-lista">
          {pag.visibles.map((c) => (
            <FilaPorConfirmar
              key={c.id}
              cita={c}
              quien={quienDeCita(c, nombrePorLead.get(c.lead_id))}
              sello={selloCita(c, pagosCitas.get(c.id), soles)}
              ocupado={enVuelo === c.id}
              cobraAqui={cobraAqui}
              alResolver={(vino) => void resolver(c, vino)}
              alCobrar={(metodo, foto) => void cobrar(c, metodo, foto)}
            />
          ))}
          <Paginacion pagina={pag.pagina} paginas={pag.paginas} irA={pag.irA} />
        </div>
      )}
    </div>
  );
}


function FilaPorConfirmar({
  cita,
  quien,
  sello,
  ocupado,
  cobraAqui,
  alResolver,
  alCobrar,
}: {
  cita: Cita;
  cobraAqui: boolean;
  /** Quien recibe y quien reservó. Ver quienDeCita(). */
  quien: { nombre: string; deQuien: string };
  /** Adelanto, apartada o pagó sin hora. Ver lib/panel/adelantos.ts. */
  sello: SelloCita | null;
  ocupado: boolean;
  alResolver: (vino: boolean) => void;
  alCobrar: (metodo: MetodoPago, foto?: FotoPago) => void;
}) {
  const cumplido = selloCumplido('appointment', cita.status, cita.cumplido_por);
  const pagado = selloPagado('appointment', cita.status, cita.pagado_por);
  const revisar = pideRevision(cumplido);

  return (
    <div className={`confirmar-fila ${revisar ? 'revisar' : ''}`}>
      <div className="confirmar-quien">
        <b>{quien.nombre}</b>
        {quien.deQuien && <small className="muted">{quien.deQuien}</small>}
        <small className="muted">
          {cita.inicio ? `${diaMes(cita.inicio)} · ${horaDe(cita.inicio)}` : '—'}
          {cita.service ? ` · ${cita.service}` : ''}{cita.sede ? ` · ${sedeCorta(cita.sede)}` : ''}
        </small>
      </div>

      <div className="confirmar-sellos">
        <span
          className="badge-pill"
          style={{ color: cumplido.color, background: `${cumplido.color}18` }}
          title={cumplido.ayuda}
        >
          {cumplido.label}
        </span>
        {sello ? (
          <SelloDeCita s={sello} />
        ) : (
          <span
            className="badge-pill"
            style={{ color: pagado.color, background: `${pagado.color}18` }}
            title={pagado.ayuda}
          >
            {pagado.label}
          </span>
        )}
      </div>

      <div className="confirmar-acciones">
        {/*
          DOS OPCIONES, no un check.

          Un check sin marcar es ambiguo entre «no vino» y «todavía no lo he
          mirado», y esa ambigüedad es exactamente la que esta pantalla viene a
          quitar. Con dos botones, no marcar nada significa lo que significa: que
          aún no lo has mirado.
        */}
        <button
          className="btn btn-ghost btn-sm"
          disabled={ocupado}
          onClick={() => alResolver(true)}
          title="Confirmar que sí vino y fue atendido"
        >
          <Check size={14} /> Atendido
        </button>
        <button
          className="btn btn-ghost btn-sm confirmar-no"
          disabled={ocupado}
          onClick={() => alResolver(false)}
          title="Marcar que no se presentó"
        >
          <X size={14} /> No vino
        </button>
        {/* Mientras no conste quién la cobró. Antes solo en `pending_payment`, y
            en una barbería que cobra en el local no salía nunca: el efectivo del
            día no se podía apuntar. Ver cobroPorApuntar. En `pending_payment`,
            cobrar además LIBERA EL CUPO al pasar a `confirmed`. */}
        {cobroPorApuntar(cita.status, cita.pagado_por) && (
          cobraAqui ? (
            <BotonCobrar ocupado={ocupado} alCobrar={alCobrar} />
          ) : (
            // Cada pantalla, lo suyo: aquí se dice si vino; el dinero, en Caja (17-nov-2026).
            <Link href="/panel/caja" className="btn btn-ghost btn-sm agenda-a-caja">
              <Wallet size={14} /> Cobrar en Caja
            </Link>
          )
        )}
      </div>
    </div>
  );
}

/** El sello del dinero de una cita puntual: apartada, caducada, por cobrar, pagó sin hora. */
function SelloDeCita({ s }: { s: SelloCita }) {
  return (
    <span className="badge-pill" style={{ color: s.color, background: `${s.color}18` }} title={s.ayuda}>
      {s.label}
    </span>
  );
}

/** Lo que pide abrir la URL: ?cita=<id>, o ?lead=<id>&slot=YYYY-MM-DD HH:MM (el aviso «Nueva cita»). */
interface FichaPedida {
  cita?: string;
  lead?: string;
  slot?: string;
}

/**
 * Lee la URL y pide la ficha. Va aparte y dentro de un <Suspense> porque useSearchParams lo
 * exige al prerenderizar; así la Agenda entera no espera por él. Otro aviso con la Agenda ya
 * abierta cambia la URL y vuelve a pedirla.
 */
function FichaDeLaUrl({ alPedir }: { alPedir: (f: FichaPedida) => void }) {
  const params = useSearchParams();
  const cita = params.get('cita') ?? '';
  const lead = params.get('lead') ?? '';
  const slot = params.get('slot') ?? '';
  useEffect(() => {
    if (cita) alPedir({ cita });
    else if (lead && slot) alPedir({ lead, slot });
    // alPedir cambia en cada render del padre: solo cuenta lo que dice la URL.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cita, lead, slot]);
  return null;
}
