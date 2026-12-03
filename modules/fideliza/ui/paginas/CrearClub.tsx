'use client';

/**
 * ══════════════════════════════════════════════════════════════════════════
 * FIDELIZA · TU CLUB EN UNA PANTALLA
 * ══════════════════════════════════════════════════════════════════════════
 *
 * Lo que de verdad hace falta para tener tarjeta de sellos, de una vez y con
 * la tarjeta del cliente cambiando al lado: nombre, logo, color, diseño,
 * icono del sello, cuántos sellos y el premio → «Guardar y publicar».
 *
 * Lo demás (puntos por gasto, compra mínima, sucursales, vencimiento,
 * boleta…) sigue en el asistente completo: «Opciones avanzadas».
 *
 * Por dentro usa las mismas acciones que el asistente (ajustes.guardar,
 * estilo.guardar, programa.guardar, programa.publicar): no hay otra lógica.
 *
 * 20-nov-2026 (maqueta aprobada): es el ÚNICO camino para crear el club (Inicio, «Mi club» y
 * Primeros pasos traen aquí). Al publicar, en vez de «Ir a la caja», el dueño lo prueba con su
 * celular: saca su tarjeta y se da un sello, y le llega el aviso como a sus clientes. La primera
 * vez deja prendidos los avisos automáticos (dominio/avisos.ts). /club?probar=1 abre esa prueba.
 */
import { fotoEnCirculo } from '@/modules/fideliza/dominio/encuadre';
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ImagePlus, Minus, Plus, Settings2, Trash2 } from 'lucide-react';
import { useFideliza } from '@/modules/fideliza/ui/Contexto';
import { Cargando, Fallo, Qr, SinPermiso } from '@/modules/fideliza/ui/Estados';
import VistaTarjeta from '@/modules/fideliza/ui/VistaTarjeta';
import { useValidacion, type Errores } from '@/modules/fideliza/ui/Validacion';
import { useAvisar } from '@/components/panel/Avisos';
import { useCargar } from '@/components/panel/useCargar';
import { accion, ErrorFideliza, lecturas, mensaje, sincronizarEnSegundoPlano, type Version } from '@/modules/fideliza/cliente/api';
import { subirImagenMarca } from '@/modules/fideliza/cliente/imagenMarca';
import EncuadrarFoto from '@/modules/fideliza/ui/EncuadrarFoto';
import EsperaRegistros from '@/modules/fideliza/ui/EsperaRegistros';
import { slugDe } from '@/modules/fideliza/dominio/botones';
import { urlUnirse } from '@/modules/fideliza/dominio/config';
import { AVISOS_AUTO, avisoDeFabrica, type PlantillaAuto } from '@/modules/fideliza/dominio/avisos';
import { COLORES, PLANTILLAS_TARJETA, colorValido, tarjetaValida, tintaSobre, type Estilo, type PlantillaTarjeta } from '@/modules/fideliza/dominio/estilo';
import { RUBROS, SELLOS, sellosDe, selloValido, sugerirRubro, type Rubro, type Sello } from '@/modules/fideliza/dominio/sellos';
import { datosArteWallet, svgArteWallet } from '@/modules/fideliza/dominio/wallet-arte';
import { MAX_VISITA, NOMBRES_VISITA, nombreVisita, pluralDe, type EleccionVisita } from '@/modules/fideliza/dominio/tarjetaOpciones';
import { useSesion } from '@/components/panel/Sesion';
import { REGISTRO_ACTUAL, type ModoRegistro, type Registro } from '@/modules/fideliza/dominio/registro';

// 30-nov-2026 (Alvaro: «simplifícalo, aterrízalo para un dueño de negocio»): qué se le pide al
// cliente y qué gana el negocio con cada opción, en palabras de mostrador.
const METODOS_REGISTRO: { id: ModoRegistro; titulo: string; ayuda: string }[] = [
  { id: 'nombre-celular', titulo: 'Con su nombre y celular', ayuda: 'Lo más rápido. En caja lo encuentras escribiendo su celular.' },
  { id: 'google-perfil', titulo: 'Con su cuenta de Google', ayuda: 'Más seguro: nadie saca tarjeta con un número ajeno. Después puede dejarte su nombre y celular.' },
  { id: 'solo-google', titulo: 'Solo con Google, sin pedir datos', ayuda: 'Un toque y listo. En caja te muestra su QR; no tendrás su celular.' },
];

interface Club {
  negocio: string;
  nombre: string;
  logo: string;
  color: string;
  tarjeta: PlantillaTarjeta;
  sello: Sello;
  sellos: number;
  premio: string;
  /** Horas de espera entre un registro y otro de la misma persona (null = sin espera). */
  espera: number | null;
  /** 0032: cuántas veces se admite dentro de esa espera. */
  veces: number;
  visitas: EleccionVisita;
  /** Con «Otro…»: la palabra propia en singular y plural (26-nov-2026). */
  visitaUna: string;
  visitaVarias: string;
  wallet: boolean;
  /** 26-nov-2026: el enlace a la página del negocio dentro del pase de Google Wallet. */
  walletEnlace: boolean;
  avisos: boolean;
  registro: Registro;
}

export default function CrearClub() {
  const contexto = useFideliza();
  return <EditorClub key={contexto.companyId} contexto={contexto} />;
}

function EditorClub({ contexto }: { contexto: ReturnType<typeof useFideliza> }) {
  const { companyId, ajustes, puede, recargar: recargarCtx, cargando: cargandoContexto } = contexto;
  const avisar = useAvisar();
  const [c, setC] = useState<Club>({ negocio: '', nombre: '', logo: '', color: '#FF4900', tarjeta: 'viva', sello: 'check', sellos: 8, premio: '', espera: null, veces: 1, visitas: 'visitas', visitaUna: '', visitaVarias: '', wallet: true, walletEnlace: true, avisos: true, registro: REGISTRO_ACTUAL });
  const modo = useSesion().compania?.business_mode ?? null;
  /** Lo último que se tocó de «Lo que ve tu cliente»: se resalta en la vista previa. */
  const [foco, setFoco] = useState<string | null>(null);
  const [rubroVisto, setRubroVisto] = useState<Rubro | null>(null);
  const [porEncuadrar, setPorEncuadrar] = useState<File | null>(null);
  const [vista, setVista] = useState<'web' | 'wallet' | 'registro'>('web');
  const [ocupado, setOcupado] = useState(false);
  const [subiendo, setSubiendo] = useState(false);
  const [publicado, setPublicado] = useState(false);
  /** Lo último publicado (o lo que había al abrir): contra esto se miden los cambios sin publicar. */
  const [base, setBase] = useState<Club | null>(null);
  /** Los avisos que se prendieron solos al publicar el club por primera vez. */
  const [prendidos, setPrendidos] = useState<string[]>([]);
  const [slugOcupado, setSlugOcupado] = useState<string | null>(null);
  const archivo = useRef<HTMLInputElement>(null);
  const listo = useRef(false);

  const { datos, cargando, error, recargar } = useCargar(async () => {
    if (!companyId) return null;
    const [programas, alta] = await Promise.all([
      lecturas.programas(companyId),
      accion<{ registro: Registro; google: boolean }>('registro.leer', { companyId }).catch(() => null),
    ]);
    const programa = programas.find((p) => p.status !== 'draft') ?? programas[0] ?? null;
    const versiones = programa ? await lecturas.versiones(companyId, programa.id) : [];
    return { programa, version: (versiones[0] ?? null) as Version | null, alta };
  }, [companyId]);

  // Se rellena una vez con lo que ya haya (negocio, marca, programa).
  useEffect(() => {
    if (listo.current || cargando || cargandoContexto || !datos) return;
    listo.current = true;
    const estilo = (ajustes?.page_style ?? null) as Partial<Estilo> | null;
    const p = datos.programa;
    const regla = { ...(datos.version ?? {}), ...(p?.draft ?? {}) } as Partial<Version>;
    const negocio = ajustes?.display_name ?? '';
    const inicial: Club = {
      negocio,
      nombre: p?.name ?? (negocio ? `Club ${negocio}`.slice(0, 40) : ''),
      logo: ajustes?.logo_url ?? '',
      color: colorValido(ajustes?.bg_color),
      tarjeta: tarjetaValida(estilo?.tarjeta),
      sello: selloValido(estilo?.sello),
      sellos: regla.reward_threshold && regla.reward_threshold > 0 ? Math.min(20, regla.reward_threshold) : 8,
      premio: regla.reward_description ?? '',
      // En visitas y puntos se cambia al instante (sin publicar): vale lo vigente, no el borrador.
      espera: (regla.rule_type !== 'stamps' && datos.version ? datos.version.cooldown_hours : regla.cooldown_hours) ?? null,
      veces: (regla.rule_type === 'stamps' ? p?.draft?.cooldown_max : undefined) ?? p?.cooldown_max ?? 1,
      visitas: nombreVisita(estilo?.visitas, negocio, SELLOS.find((x) => x.id === estilo?.sello)?.rubro, estilo, modo).id,
      visitaUna: estilo?.visita_una ?? '',
      visitaVarias: estilo?.visita_varias ?? '',
      wallet: estilo?.wallet !== false,
      walletEnlace: estilo?.wallet_enlace !== false,
      avisos: estilo?.avisos !== false,
      registro: datos.alta?.registro ?? REGISTRO_ACTUAL,
    };
    setC(inicial);
    setBase(inicial);
    // «Pruébalo con tu celular» desde Primeros pasos: solo si el club ya está publicado.
    if (p && p.status !== 'draft' && new URLSearchParams(window.location.search).get('probar')) setPublicado(true);
  }, [datos, cargando, cargandoContexto, ajustes]);

  const programa = datos?.programa ?? null;
  const reglaActual = programa?.draft?.rule_type ?? datos?.version?.rule_type ?? null;
  const otroTipo = Boolean(reglaActual && reglaActual !== 'stamps');
  /** La base ya tiene la 0032. */
  const conVeces = programa?.cooldown_max !== undefined;

  const errores: Errores = {};
  if (!ajustes && c.negocio.trim().length < 2) errores.negocio = 'Escribe el nombre de tu negocio.';
  if (!c.nombre.trim()) errores.nombre = 'Ponle nombre a tu club (ej. «Club Panadería Sol»).';
  if (!c.premio.trim()) errores.premio = 'Escribe la recompensa (ej. «Una concha gratis»).';
  if (slugOcupado && slugDe(c.negocio) === slugOcupado) errores.negocio = 'Ya hay un negocio con ese nombre. Añade tu distrito (ej. «Panadería Sol Miraflores»).';
  const v = useValidacion(errores);

  // 27-nov-2026 (Alvaro): el botón quedaba al final de todo. Barra fija abajo, como en Configuración,
  // solo cuando hay algo sin publicar (o el club aún no existe). Nada de guardar solo: publicar lo ve
  // el cliente al momento y actualiza los pases de Wallet; a medio escribir no se publica.
  const yaPublicado = Boolean(datos?.programa?.current_version_id);
  const sinPublicar = Boolean(base) && JSON.stringify(c) !== JSON.stringify(base);
  const conBarra = puede('program.edit') && (!yaPublicado || sinPublicar);
  useEffect(() => {
    if (!sinPublicar) return;
    const avisarSalida = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', avisarSalida);
    return () => window.removeEventListener('beforeunload', avisarSalida);
  }, [sinPublicar]);
  function descartar() {
    if (!base) return;
    setC(base);
    setFoco(null);
  }

  if (!puede('program.read')) return <SinPermiso que="el programa" />;
  if ((cargando && !datos) || cargandoContexto) return <Cargando texto="Preparando tu club…" />;
  if (error) return <Fallo texto={error} />;
  const editable = puede('program.edit');
  const registroCambio = JSON.stringify(c.registro) !== JSON.stringify(base?.registro ?? REGISTRO_ACTUAL);
  const esperaCambio = Boolean(base) && (c.espera !== base!.espera || c.veces !== base!.veces);
  const opcionesEspera = (
    <section className="card fz-club__sec">
      <small className="fz-club__paso">Club · Cada cuánto suma la misma persona</small>
      <EsperaRegistros horas={c.espera} veces={conVeces ? c.veces : undefined} cosa={reglaActual === 'visits' ? 'visita' : reglaActual === 'points' ? 'compra' : 'sello'}
        editable={editable && !ocupado} alCambiar={(espera, veces) => setC((actual) => ({ ...actual, espera, veces }))} />
    </section>
  );
  const opcionesRegistro = datos?.alta && (
    <OpcionesRegistro registro={c.registro} google={datos.alta.google} editable={editable && !ocupado}
      alCambiar={(registro) => { setC((actual) => ({ ...actual, registro })); setVista('registro'); }} />
  );

  if (otroTipo) {
    return (
      <div className={conBarra ? 'cfg-wrap--barra' : undefined} style={{ maxWidth: 760 }}>
        {/* 30-nov-2026: la misma barra que el programa (Programa.tsx), no una tarjeta suelta. */}
        <div className="fz-panel-aviso fz-panel-aviso--info" style={{ marginBottom: 16 }}>
          <span style={{ flex: 1 }}>
            <b>{c.nombre || 'Tu club'}</b> · programa de {reglaActual === 'points' ? 'puntos por gasto' : 'visitas'}
            <small className="muted" style={{ display: 'block' }}>Cuántas {reglaActual === 'points' ? 'compras' : 'visitas'} y qué premio, en sus reglas.</small>
          </span>
          <Link className="btn btn-ghost btn-sm" href="/panel/fideliza/programa">Cambiar reglas</Link>
        </div>
        {conVeces && programa?.current_version_id && opcionesEspera}
        {opcionesRegistro}
        {datos?.alta && <VistaRegistro registro={c.registro} negocio={c.negocio} logo={c.logo} color={c.color} club={c.nombre} />}
        {editable && (registroCambio || esperaCambio) && (
          <div className="guardar-barra">
            <div className="guardar-barra__in">
              <span className="guardar-barra__txt">Tienes cambios sin publicar</span>
              <button type="button" className="btn btn-ghost btn-sm" disabled={ocupado} onClick={descartar}>Descartar</button>
              <button type="button" className="btn btn-primary" disabled={ocupado} onClick={() => void publicarSinReglas()}>
                {ocupado ? 'Publicando…' : 'Guardar y publicar'}
              </button>
            </div>
          </div>
        )}
      </div>
    );
  }

  const estilo = { ...((ajustes?.page_style ?? {}) as Partial<Estilo>), sello: c.sello, tarjeta: c.tarjeta };
  // Cómo se llamará cada visita con lo elegido ahora (incluido «Otro…» a medio escribir).
  const visitaDe = nombreVisita(c.visitas, c.negocio, SELLOS.find((x) => x.id === c.sello)?.rubro, { visita_una: c.visitaUna, visita_varias: c.visitaVarias }, modo);
  /** Al tocar una opción de la tarjeta, la vista previa salta a donde se nota (y lo resalta). */
  const tocar = (zona: string) => {
    setFoco(zona);
    setVista(zona === 'wallet-enlace' ? 'wallet' : 'web');
  };
  const rubroSugerido = sugerirRubro(c.negocio || ajustes?.display_name, ajustes?.tagline, (ajustes?.page_style as Partial<Estilo> | null)?.categoria);
  const rubroActivo: Rubro = rubroVisto ?? (c.sello !== 'check' ? SELLOS.find((x) => x.id === c.sello)!.rubro : rubroSugerido ?? 'general');
  const arte = (t: PlantillaTarjeta, llenos = Math.min(3, c.sellos - 1)) =>
    `data:image/svg+xml,${encodeURIComponent(svgArteWallet(datosArteWallet(c.color, { ...estilo, tarjeta: t }, 'stamps', c.sellos, llenos)))}`;

  async function subirLogo(file: File) {
    if (!companyId) return;
    setSubiendo(true);
    try {
      const url = await subirImagenMarca(file, companyId);
      setC((x) => ({ ...x, logo: url }));
    } catch (e) {
      avisar(mensaje(e), 'error');
    } finally {
      setSubiendo(false);
      if (archivo.current) archivo.current.value = '';
    }
  }

  /** Prende las campañas que el negocio no tenga todavía. Si falla, el club ya está publicado: no se dice nada. */
  async function prenderAvisos(): Promise<string[]> {
    try {
      const ya = new Set((await lecturas.campanas(companyId!)).map((x) => x.template));
      const nuevas = (Object.keys(AVISOS_AUTO) as PlantillaAuto[]).filter((t) => !ya.has(t));
      const d = { negocio: (ajustes?.display_name ?? c.negocio).trim(), club: c.nombre.trim(), premio: c.premio.trim() };
      for (const t of nuevas) await accion('campana.guardar', { companyId, template: t, status: 'active', ...avisoDeFabrica(t, d) });
      return nuevas.map((t) => AVISOS_AUTO[t].nombre);
    } catch {
      return [];
    }
  }

  function guardarRegistro() {
    return accion('registro.guardar', { companyId, registro: c.registro });
  }

  /** Clubes de visitas o puntos: la espera y el registro se guardan al instante, sin otra versión de la regla. */
  async function publicarSinReglas() {
    setOcupado(true);
    try {
      if (esperaCambio && programa) {
        await accion('programa.espera', { companyId, programId: programa.id, horas: c.espera, veces: c.espera ? c.veces : 1 });
      }
      if (registroCambio) await guardarRegistro();
      setBase(c);
      recargarCtx();
      recargar();
      avisar(esperaCambio ? 'Guardado. La Caja ya lo usa.' : 'Registro actualizado.', 'ok');
    } catch (e) {
      avisar(mensaje(e), 'error');
    } finally {
      setOcupado(false);
    }
  }

  async function publicar() {
    if (yaPublicado && base && registroCambio &&
        JSON.stringify({ ...c, registro: base.registro }) === JSON.stringify(base)) {
      return publicarSinReglas();
    }
    if (!v.comprobar()) return avisar('Faltan datos: revisa lo marcado en rojo.', 'error');
    // 26-nov-2026 (Alvaro: «al guardar mi club parece como que se borró todo»): la pantalla
    // «¡Tu club está publicado! Pruébalo con tu celular» tapaba el formulario en CADA guardado.
    // Solo sale la primera vez; después, un aviso y el formulario sigue ahí.
    const primeraVez = !programa?.current_version_id;
    setOcupado(true);
    try {
      // 1 · El negocio y su marca.
      const r = await accion<{ logo: { ok: boolean; errores: string[] } | null }>('ajustes.guardar', {
        companyId,
        datos: { ...(ajustes ? {} : { display_name: c.negocio.trim(), slug: slugDe(c.negocio) }), bg_color: c.color, logo_url: c.logo },
      });
      // 2 · Diseño de la tarjeta e icono (page_style se guarda entero: se conserva lo de «Mi página»).
      // Releído justo antes: «solo QR» se cambia ahora en Ajustes › Orden del menú y no hay que pisarlo.
      const fresco = ((await lecturas.ajustes(companyId!))?.page_style ?? ajustes?.page_style ?? {}) as Partial<Estilo>;
      await accion('estilo.guardar', {
        companyId,
        estilo: {
          plantilla: 'clasica',
          ...fresco,
          sello: c.sello,
          tarjeta: c.tarjeta,
          // «Otro…» sin palabra escrita: se guarda la sugerida, no un nombre vacío.
          ...(c.visitas === 'otro' && c.visitaUna.trim()
            ? { visitas: 'otro' as const, visita_una: c.visitaUna.trim(), visita_varias: (c.visitaVarias.trim() || pluralDe(c.visitaUna)).toLowerCase() }
            : { visitas: c.visitas === 'otro' ? visitaDe.id : c.visitas }),
          wallet: c.wallet,
          wallet_enlace: c.walletEnlace,
          avisos: c.avisos,
        },
      });
      // 3 · La regla: lo que ya hubiera (compra mínima, sucursales…) se conserva; cambian sellos y premio.
      const base = { ...(datos?.version ?? {}), ...(programa?.draft ?? {}) } as Record<string, unknown>;
      // 25-nov-2026: también lo de 0015 (antes se perdía al publicar aquí la espera puesta en el asistente).
      const claves = ['rule_type', 'stamps_per_purchase', 'points_per_unit', 'unit_cents', 'rounding', 'min_purchase_cents', 'reward_threshold', 'reward_description', 'reward_valid_days', 'valid_to', 'location_ids', 'period', 'tiers', 'cooldown_hours', 'bonus_label', 'bonus_units'];
      const draft = {
        ...Object.fromEntries(Object.entries(base).filter(([k]) => claves.includes(k))),
        rule_type: 'stamps',
        stamps_per_purchase: (base.stamps_per_purchase as number) || 1,
        min_purchase_cents: (base.min_purchase_cents as number) ?? 0,
        reward_threshold: c.sellos,
        reward_description: c.premio.trim(),
        cooldown_hours: c.espera,
        ...(conVeces ? { cooldown_max: c.espera ? c.veces : 1 } : {}),
      };
      const id = await accion<string>('programa.guardar', {
        companyId,
        programId: programa?.id ?? null,
        name: c.nombre.trim(),
        description: programa?.short_description ?? '',
        objective: programa?.objective ?? 'repeat',
        draft,
      });
      // 4 · Publicar: desde ahora la gente puede crear su tarjeta.
      await accion('programa.publicar', { companyId, programId: id ?? programa?.id });
      if (registroCambio) await guardarRegistro();
      sincronizarEnSegundoPlano(companyId!);
      // 5 · La primera vez, los avisos automáticos quedan prendidos con su texto de fábrica.
      if (!programa) setPrendidos(await prenderAvisos());
      recargarCtx();
      // Relee el programa: sin esto, guardar otra vez tras crearlo usaba programId null y creaba otro.
      recargar();
      setBase(c);
      if (primeraVez) setPublicado(true);
      const hecho = primeraVez ? '¡Tu club está publicado!' : 'Cambios guardados. Tus clientes ya los ven.';
      avisar(r.logo && !r.logo.ok ? `${hecho} El logo no sirve para Google Wallet: ${r.logo.errores.join(' ')}` : hecho, r.logo && !r.logo.ok ? 'espera' : 'ok');
    } catch (e) {
      if (e instanceof ErrorFideliza && e.codigo === 'slug_taken') {
        setSlugOcupado(slugDe(c.negocio));
        v.comprobar();
      }
      avisar(mensaje(e), 'error');
    } finally {
      setOcupado(false);
    }
  }

  if (publicado) {
    const slug = ajustes?.slug ?? slugDe(c.negocio);
    return (
      <div className="card fz-club-listo">
        <h2>¡Tu club está publicado!</h2>
        <p>Ahora pruébalo con tu celular, como lo hará tu cliente.</p>
        <ol className="fz-probar">
          <li>Escanea este QR y saca <b>tu</b> tarjeta.</li>
          <li>En la Caja, búscate por tu nombre y toca <b>«Dar sello»</b>.</li>
          <li>Te llega el aviso <b>«+1 sello»</b>: así lo vive cada cliente.</li>
        </ol>
        {slug && <div className="fz-probar__qr"><Qr valor={urlUnirse(slug)} tam={180} /></div>}
        {prendidos.length > 0 && (
          <p className="fz-def">Tus avisos ya están prendidos: {prendidos.join(', ')}. Los cambias en Promociones.</p>
        )}
        <div className="fz-fila" style={{ justifyContent: 'center', flexWrap: 'wrap' }}>
          <Link className="btn btn-primary" href="/panel/fideliza/caja">Ir a la Caja a darme el sello</Link>
          <Link className="btn btn-ghost" href="/panel/fideliza#invitar">Ver mi QR y mi cartel</Link>
          <button className="btn btn-ghost" onClick={() => setPublicado(false)}>Seguir editando</button>
        </div>
      </div>
    );
  }

  return (
    <div className={`fz-editor fz-club${conBarra ? ' cfg-wrap--barra' : ''}`}>
      <div className="fz-club__form">
        <div className="fz-club__cab">
          <div>
            <h2>{programa ? 'Tu club' : 'Crea tu club'}</h2>
            <p className="fz-def">Así lo verán tus clientes. Todo cambia aquí al momento, antes de guardar.</p>
          </div>
          <Link className="btn btn-ghost btn-sm" href="/panel/fideliza/programa"><Settings2 size={15} /> Opciones avanzadas</Link>
        </div>

        {!ajustes && (
          <section className="card fz-club__sec">
            <label className="field-label" htmlFor="fz-c-negocio">Tu negocio</label>
            <input {...v.campo('negocio')} className="input" maxLength={60} value={c.negocio} disabled={!editable} placeholder="Panadería Sol"
              onChange={(e) => setC({ ...c, negocio: e.target.value, nombre: c.nombre && c.nombre !== `Club ${c.negocio}`.slice(0, 40) ? c.nombre : `Club ${e.target.value}`.slice(0, 40) })} />
            {v.error('negocio')}
          </section>
        )}

        <section className="card fz-club__sec">
          <small className="fz-club__paso">Club · Nombre</small>
          <input {...v.campo('nombre')} className="input fz-input-gran" maxLength={40} value={c.nombre} disabled={!editable} placeholder="Club Panadería Sol" onChange={(e) => setC({ ...c, nombre: e.target.value })} aria-label="Nombre del club" />
          {v.error('nombre')}
        </section>

        <section className="card fz-club__sec">
          <small className="fz-club__paso">Tarjeta · Logotipo</small>
          <div className="fz-club__logo">
            <span className="fz-club__logo-vista" style={{ background: c.logo ? '#fff' : c.color }}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              {c.logo ? <img src={fotoEnCirculo(c.logo)} alt="" /> : (c.negocio || ajustes?.display_name || '?').slice(0, 1).toUpperCase()}
            </span>
            <div>
              <button type="button" className="btn btn-ghost btn-sm" disabled={!editable || subiendo} onClick={() => archivo.current?.click()}>
                <ImagePlus size={15} /> {subiendo ? 'Subiendo…' : c.logo ? 'Cambiar logo' : 'Subir tu logo'}
              </button>
              {c.logo && editable && <button type="button" className="btn btn-ghost btn-sm" onClick={() => setC({ ...c, logo: '' })}><Trash2 size={14} /> Quitar</button>}
              <small className="fz-def" style={{ display: 'block' }}>Cualquier foto o logo. Lo adaptamos al círculo y puedes moverlo.</small>
            </div>
            <input ref={archivo} type="file" accept="image/*" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) setPorEncuadrar(f); }} />
            {porEncuadrar && <EncuadrarFoto file={porEncuadrar} alCerrar={() => setPorEncuadrar(null)} alListo={(f) => { setPorEncuadrar(null); void subirLogo(f); }} />}
          </div>
        </section>

        <section className="card fz-club__sec">
          <small className="fz-club__paso">Tarjeta · Color principal</small>
          <div className="fz-paletas">
            {COLORES.map((col) => (
              <button key={col} type="button" className={c.color.toUpperCase() === col ? 'activa' : ''} style={{ background: col }} aria-label={`Color ${col}`} aria-pressed={c.color.toUpperCase() === col} disabled={!editable} onClick={() => setC({ ...c, color: col })} />
            ))}
            <label className="fz-paletas__otro" title="Elegir otro color">
              <input type="color" value={c.color} disabled={!editable} onChange={(e) => setC({ ...c, color: e.target.value.toUpperCase() })} aria-label="Otro color" /> Otro
            </label>
            <span className="fz-mono" style={{ alignSelf: 'center', fontSize: 12 }}>{c.color.toUpperCase()}</span>
          </div>
        </section>

        <section className="card fz-club__sec">
          <small className="fz-club__paso">Tarjeta · Diseño</small>
          <div className="fz-club__disenos">
            {PLANTILLAS_TARJETA.map((t) => (
              <button key={t.id} type="button" className="fz-club__diseno" aria-pressed={c.tarjeta === t.id} disabled={!editable} onClick={() => setC({ ...c, tarjeta: t.id })}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img alt="" src={arte(t.id)} />
                <b>{t.nombre}</b>
                <small>{t.describe}</small>
              </button>
            ))}
          </div>
        </section>

        <section className="card fz-club__sec">
          <small className="fz-club__paso">Tarjeta · El sello</small>
          <div className="fz-rubros" role="tablist" aria-label="Tipo de negocio">
            {RUBROS.map((r) => (
              <button key={r.id} type="button" role="tab" className="fz-rubro" aria-selected={rubroActivo === r.id} onClick={() => setRubroVisto(r.id)}>
                {r.nombre}{r.id === rubroSugerido && <small> · sugerido</small>}
              </button>
            ))}
          </div>
          <div className="fz-sellos" role="group" aria-label="Icono del sello">
            {sellosDe(rubroActivo).map((s) => (
              <button key={s.id} type="button" className="fz-sello" aria-pressed={c.sello === s.id} disabled={!editable} onClick={() => setC({ ...c, sello: s.id })}>
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" dangerouslySetInnerHTML={{ __html: s.trazo }} />
                {s.nombre}
              </button>
            ))}
          </div>
        </section>

        <section className="card fz-club__sec">
          <small className="fz-club__paso">Club · Metas y recompensas</small>
          <div className="fz-club__meta">
            <div>
              <label className="field-label">Sellos</label>
              <div className="fz-club__stepper">
                <button type="button" aria-label="Menos sellos" disabled={!editable || c.sellos <= 2} onClick={() => setC({ ...c, sellos: c.sellos - 1 })}><Minus size={16} /></button>
                <b aria-live="polite">{c.sellos}</b>
                <button type="button" aria-label="Más sellos" disabled={!editable || c.sellos >= 20} onClick={() => setC({ ...c, sellos: c.sellos + 1 })}><Plus size={16} /></button>
              </div>
            </div>
            <div style={{ flex: 1 }}>
              <label className="field-label" htmlFor="fz-c-premio">Recompensa</label>
              <input {...v.campo('premio')} className="input" maxLength={80} value={c.premio} disabled={!editable} placeholder="Una concha gratis" onChange={(e) => setC({ ...c, premio: e.target.value })} />
              {v.error('premio')}
            </div>
          </div>
          <small className="fz-def">Un sello por compra. Con {c.sellos} sellos, {c.premio.trim() || 'el premio'}. {c.sellos > 12 ? 'Con más de 12, la tarjeta muestra una barra en vez de casillas.' : ''}</small>
        </section>

        {opcionesEspera}

        {opcionesRegistro}

        <section className="card fz-club__sec">
          <small className="fz-club__paso">Tarjeta · Lo que ve tu cliente</small>
          <label className="field-label">Cada visita se llama</label>
          <div className="fz-fila" role="radiogroup" aria-label="Cómo se llama cada visita" style={{ gap: 6, flexWrap: 'wrap' }}>
            {NOMBRES_VISITA.map((n) => (
              <button key={n.id} type="button" role="radio" aria-checked={c.visitas === n.id} disabled={!editable}
                className={`btn btn-sm ${c.visitas === n.id ? 'btn-primary' : 'btn-ghost'}`} onClick={() => { setC({ ...c, visitas: n.id }); tocar('visitas'); }}>
                {n.una}
              </button>
            ))}
            <button type="button" role="radio" aria-checked={c.visitas === 'otro'} disabled={!editable}
              className={`btn btn-sm ${c.visitas === 'otro' ? 'btn-primary' : 'btn-ghost'}`} onClick={() => { setC({ ...c, visitas: 'otro' }); tocar('visitas'); }}>
              Otro…
            </button>
          </div>
          {c.visitas === 'otro' && (
            <div className="fz-fila fz-club__visita-propia" style={{ gap: 8, marginTop: 8 }}>
              <label className="field-label" style={{ flex: 1 }}>Una
                <input className="input" value={c.visitaUna} maxLength={MAX_VISITA} placeholder="Lavado, Sesión, Uñas…" disabled={!editable}
                  onChange={(e) => { setC({ ...c, visitaUna: e.target.value }); tocar('visitas'); }} />
              </label>
              <label className="field-label" style={{ flex: 1 }}>Varias
                <input className="input" value={c.visitaVarias} maxLength={MAX_VISITA + 4} placeholder={pluralDe(c.visitaUna).toLowerCase() || 'lavados, sesiones…'} disabled={!editable}
                  onChange={(e) => { setC({ ...c, visitaVarias: e.target.value }); tocar('visitas'); }} />
              </label>
            </div>
          )}
          <small className="fz-def">En su tarjeta sale «{visitaDe.titulo}».</small>
          <ul className="fz-club__opciones">
            <Opcion nombre="Botón «Agregar a Google Wallet»" ayuda="Apagado, la tarjeta no lo ofrece. Quien ya la guardó la sigue teniendo." on={c.wallet} editable={editable} alternar={() => { setC({ ...c, wallet: !c.wallet }); tocar('wallet'); }} />
            <Opcion nombre="Enlace a tu página dentro de Google Wallet" ayuda={`En el pase sale «Ver la página de ${c.negocio || 'tu negocio'}». Apagado, el pase no lleva ningún enlace; los ya guardados lo pierden en su siguiente sello.`} on={c.walletEnlace} editable={editable} alternar={() => { setC({ ...c, walletEnlace: !c.walletEnlace }); tocar('wallet-enlace'); }} />
            <Opcion nombre="Casilla «Quiero que me avise»" ayuda="La de la tarjeta para prender o quitar los avisos. El aviso flotante de instalar y activar sigue igual." on={c.avisos} editable={editable} alternar={() => { setC({ ...c, avisos: !c.avisos }); tocar('avisos'); }} />
          </ul>
        </section>

        {editable && (
          <div className="fz-club__acciones">
            {v.resumen('Antes de publicar, revisa:')}
            <small className="fz-def">Al publicar, tus clientes ya pueden unirse. Cambiar la meta después solo afecta a lo que se sume desde entonces.</small>
          </div>
        )}
        {conBarra && (
          <div className="guardar-barra" role="status">
            <div className="guardar-barra__in">
              <span className="guardar-barra__txt">{yaPublicado ? 'Tienes cambios sin publicar' : 'Tu club aún no está publicado'}</span>
              {yaPublicado && (
                <button className="btn btn-ghost btn-sm" onClick={descartar} disabled={ocupado}>Descartar</button>
              )}
              <button className="btn btn-primary" disabled={ocupado} onClick={() => void publicar()}>
                {ocupado ? 'Publicando…' : 'Guardar y publicar'}
              </button>
            </div>
          </div>
        )}
      </div>

      <aside className="fz-editor__vista" aria-label="Vista previa">
        <div className="chip-tabs" style={{ marginBottom: 10 }}>
          <button className={vista === 'web' ? 'active' : ''} onClick={() => setVista('web')}>Tarjeta y app</button>
          <button className={vista === 'wallet' ? 'active' : ''} onClick={() => setVista('wallet')}>Google Wallet</button>
          {datos?.alta && <button className={vista === 'registro' ? 'active' : ''} onClick={() => setVista('registro')}>Registro</button>}
        </div>
        {vista === 'registro' ? (
          <VistaRegistro registro={c.registro} negocio={c.negocio} logo={c.logo} color={c.color} club={c.nombre} />
        ) : vista === 'web' ? (
          <VistaTarjeta
            foco={foco}
            d={{
              negocio: ajustes?.display_name || c.negocio,
              frase: ajustes?.tagline ?? '',
              color: c.color,
              estilo,
              logo: c.logo,
              programa: c.nombre,
              descripcion: programa?.short_description ?? '',
              tipo: 'stamps',
              umbral: c.sellos,
              premio: c.premio,
              sellosPorCompra: 1,
              ayuda: ajustes?.support_url ?? '',
              wallet: c.wallet,
              avisos: c.avisos,
              visita: visitaDe,
            }}
          />
        ) : (
          <div className="fz-club__wallet" style={{ background: c.color, color: '#fff' }}>
            <div className="fz-club__wallet-cab">
              <span className="fz-club__wallet-logo">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                {c.logo ? <img src={fotoEnCirculo(c.logo)} alt="" /> : (c.negocio || ajustes?.display_name || '?').slice(0, 1).toUpperCase()}
              </span>
              <b>{ajustes?.display_name || c.negocio || 'Tu negocio'}</b>
            </div>
            <h3>{c.nombre || 'Tu club'}</h3>
            <div className="fz-club__wallet-datos"><span><small>SELLOS</small><b>3</b></span><span><small>PREMIOS</small><b>0</b></span></div>
            <div className="fz-club__wallet-qr" aria-hidden="true" />
            {c.walletEnlace
              ? <div className={`fz-club__wallet-enlace${foco === 'wallet-enlace' ? ' fz-zona--foco' : ''}`}><small>ENLACES</small><span>Ver la página de {ajustes?.display_name || c.negocio || 'tu negocio'}</span></div>
              : foco === 'wallet-enlace' && <div className="fz-club__wallet-enlace fz-club__wallet-enlace--sin fz-zona--foco">Sin enlace a tu página</div>}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img className="fz-club__wallet-arte" alt="" src={arte(c.tarjeta)} />
          </div>
        )}
        {vista !== 'registro' && <small className="fz-def" style={{ display: 'block', textAlign: 'center', marginTop: 8 }}>Vista con 3 sellos de ejemplo.</small>}
      </aside>
    </div>
  );
}

function OpcionesRegistro({ registro, google, editable, alCambiar }: {
  registro: Registro; google: boolean; editable: boolean; alCambiar: (r: Registro) => void;
}) {
  /** Lo que se puede afinar dentro de la opción elegida: casillas chicas, sin otra tarjeta. */
  const casilla = (texto: string, on: boolean, cambiar: () => void) => (
    <label className="fz-registro__extra">
      <input type="checkbox" checked={on} disabled={!editable} onChange={cambiar} />
      <span>{texto}</span>
    </label>
  );
  return (
    <div className="card" style={{ marginBottom: 16 }}>
      <b>¿Cómo sacan su tarjeta tus clientes?</b>
      <p className="fz-def" style={{ marginTop: 4 }}>Elige qué les pides. Solo cambia para las tarjetas nuevas: las que ya existen siguen igual.</p>
      <ul className="fz-lista fz-registro" style={{ marginTop: 8 }} role="radiogroup" aria-label="Cómo sacan su tarjeta">
        {METODOS_REGISTRO.map((metodo) => {
          const sinGoogle = !google && metodo.id !== 'nombre-celular';
          const elegido = registro.modo === metodo.id;
          return (
            <li key={metodo.id} className={elegido ? 'fz-registro--on' : undefined}>
              <label className="fz-registro__op">
                <input type="radio" name="fz-modo-registro" checked={elegido} disabled={!editable || sinGoogle}
                  onChange={() => alCambiar({ ...registro, modo: metodo.id, correo: metodo.id === 'nombre-celular' ? false : registro.correo })} />
                <span>
                  <b>{metodo.titulo}</b>
                  <span className="muted">{sinGoogle ? 'Disponible cuando Vendemia active el acceso con Google.' : metodo.ayuda}</span>
                </span>
              </label>
              {elegido && metodo.id === 'nombre-celular' && casilla('Pedir también su correo (el cliente puede dejarlo vacío)', registro.correo,
                () => alCambiar({ ...registro, correo: !registro.correo }))}
              {elegido && metodo.id === 'google-perfil' && (
                <div className="fz-registro__extras">
                  {casilla('Ofrecerle dejar su nombre', registro.nombre, () => alCambiar({ ...registro, nombre: !registro.nombre }))}
                  {casilla('Ofrecerle dejar su celular', registro.celular, () => alCambiar({ ...registro, celular: !registro.celular }))}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function VistaRegistro({ registro, negocio, logo, color, club }: { registro: Registro; negocio: string; logo: string; color: string; club: string }) {
  return (
    <div className="fz-movil">
      <div className="fz-movil__cab" style={{ background: color, color: tintaSobre(color) }}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {logo && <img src={fotoEnCirculo(logo)} alt="" />}
        <b>{negocio || 'Tu negocio'}</b>
      </div>
      <div className="fz-movil__cuerpo">
        <b>{club || 'Tu club'}</b>
        {registro.modo === 'nombre-celular' ? (
          <div className="fz-club__registro">
            <label>Tu nombre <input className="input" disabled /></label>
            <label>Tu celular <input className="input" disabled /></label>
            {registro.correo && <label>Tu correo (opcional) <input className="input" disabled /></label>}
            <button className="btn" style={{ background: color, color: tintaSobre(color) }} type="button" disabled>Crear mi tarjeta</button>
          </div>
        ) : (
          <div className="fz-club__registro">
            <button className="btn" style={{ background: color, color: tintaSobre(color) }} type="button" disabled>Continuar con Google</button>
            {registro.modo === 'google-perfil' && (registro.nombre || registro.celular) &&
              <small className="fz-def">Después puede agregar {registro.nombre && registro.celular ? 'su nombre y celular' : registro.nombre ? 'su nombre' : 'su celular'}.</small>}
          </div>
        )}
      </div>
    </div>
  );
}

function Opcion({ nombre, ayuda, on, editable, alternar }: { nombre: string; ayuda: string; on: boolean; editable: boolean; alternar: () => void }) {
  return (
    <li className="fz-club__opcion">
      <span>
        <b>{nombre}</b>
        <small>{ayuda}</small>
      </span>
      <button type="button" className={`toggle${on ? ' on' : ''}`} role="switch" aria-checked={on} aria-label={nombre} disabled={!editable} onClick={alternar} />
    </li>
  );
}
