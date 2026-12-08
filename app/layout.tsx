import type { Metadata } from 'next';

/**
 * TIPOGRAFÍA · Plus Jakarta Sans, desde Google Fonts
 *
 * ⚠️ NO uses `next/font` aquí, aunque sea lo idiomático en Next. Dos motivos,
 * y el primero es que directamente NO COMPILA:
 *
 * 1 · next/font exige que `assetPrefix` empiece por "/" o sea una URL absoluta,
 *     y esta landing se exporta con prefijo relativo "./" para poder vivir
 *     dentro del backoffice en cualquier ruta (ver next.config.mjs). El build
 *     falla con "assetPrefix must start with a leading slash".
 *
 * 2 · Aunque compilara, sería incoherente. login.html, dashboard.html y el
 *     resto del backoffice ya cargan ESTA MISMA URL de Google Fonts. Usando la
 *     misma, el navegador se la encuentra ya cacheada al pasar de la landing al
 *     panel; con next/font tendríamos la fuente dos veces, servida de dos
 *     sitios, y la segunda página volvería a descargarla.
 *
 * Los pesos (400–800) son los de login.html, carácter por carácter: si cambias
 * la URL, cámbiala también allí o se rompe el cacheo compartido.
 *
 * La familia se aplica desde globals.css a través de --font-sans.
 */
/**
 * El favicon, el icono de iOS y la imagen de Open Graph NO se declaran aquí:
 * Next los descubre por convención en app/icon.png, app/apple-icon.png y
 * app/opengraph-image.png. Los tres los genera `node scripts/logo.mjs`.
 */
export const metadata: Metadata = {
  // Sin esto Next resuelve la imagen de Open Graph contra localhost:3000 y la
  // previsualización sale rota en WhatsApp y en LinkedIn. Pon el dominio real
  // en NEXT_PUBLIC_SITE_URL al desplegar.
  metadataBase: new URL(process.env.NEXT_PUBLIC_SITE_URL ?? 'http://localhost:3000'),
  // Ni "bot" ni "chatbot", tampoco aquí: el título de Google es lo primero que
  // lee el cliente y es donde se decide en qué categoría te mete.
  //
  // ⚠️ LA MARCA VA AL FINAL, NO AL PRINCIPIO.
  // Decía 'Vendemia · Tu vendedor digital en WhatsApp'. Nadie busca "Vendemia"
  // todavía —no hay marca que buscar—, así que la primera palabra del título,
  // que es la que más pesa para Google y la única que se lee entera en un
  // móvil, se estaba gastando en el único término por el que NO va a llegar
  // nadie. Delante va lo que sí se busca, y "en Perú" es la señal geográfica
  // que separa este resultado de las webs de bots de WhatsApp de España y
  // México, que es contra quien compite este dominio.
  title: 'Sistema para Salones, Barberías y Academias en Perú · Vendemia',
  // La anterior contaba lo que hace Mia pero no decía PARA QUIÉN, y las
  // búsquedas de este mercado son de cola larga y por rubro: "responder
  // whatsapp automático barbería", "agendar citas clínica whatsapp". Nombrar
  // los cuatro rubros mete esas expresiones en el fragmento y además hace que
  // el lector se reconozca antes de entrar. Se recortó a ~157 caracteres para
  // que Google no la corte a mitad.
  description:
    'Mia atiende tu WhatsApp en 30 segundos, resuelve objeciones, agenda citas y cobra por Yape. Para barberías, clínicas, tiendas y gimnasios. Desde S/89 + IGV al mes.',
  /**
   * El canonical deja por escrito cuál de los dos nombres de host es el bueno.
   *
   * Hay dos: `www.vendemias.com` redirige al apex con un 308, y esa redirección
   * ya basta para que Google elija bien casi siempre. Pero "casi siempre" lo
   * decide él, y basta con que alguien comparta un enlace con `www`, con
   * `?utm_source=…` o con la URL de Vercel para que aparezca una segunda
   * dirección con el mismo contenido. Con el canonical no hay nada que decidir.
   *
   * Va como '/' y no como URL completa a propósito: se resuelve contra
   * metadataBase, así que en local apunta a localhost y en producción al
   * dominio, sin una variable más que mantener.
   */
  alternates: { canonical: '/' },
  /**
   * og:url es el mismo trabajo para lo que se comparte en WhatsApp y LinkedIn.
   * Las demás etiquetas Open Graph no se repiten aquí: Next las hereda de
   * `title` y `description`, y duplicarlas solo crea dos sitios donde
   * corregirlas.
   */
  openGraph: { url: '/' },
};

/**
 * Script bloqueante: decide ANTES del primer paint si la intro corre.
 * Sin esto habría un flash de la página en su sitio antes de que React
 * la desplace hacia abajo.
 *
 * ⚠️ NI UN SOLO BACKTICK AQUÍ DENTRO, NI SIQUIERA EN LOS COMENTARIOS.
 * Esto es un template literal, así que un backtick lo CIERRA y a partir de ahí
 * TypeScript intenta leer el resto del script como código. El error que sale no
 * se parece en nada a la causa —"TS1005: ',' expected", "Module declaration
 * names may only use ' or \" quoted strings"— y apunta a la línea del comentario,
 * no a la del backtick. Ya pasó una vez por citar `replaceState` así.
 * Para nombrar código en estos comentarios, escríbelo a pelo: replaceState.
 * Es la misma trampa que el "--" dentro de app/icon.svg.
 */
const INTRO_GATE = `
(function(){
  document.documentElement.classList.remove('no-js');

  /* INSTALAR COMO APP (tarjeta de MiaTap y panel). Chrome avisa UNA sola vez de
     que se puede instalar, y a veces antes de que React monte la pagina: ese
     aviso se perdia y salia el «hazlo a mano» en vez del boton Instalar.
     Se guarda aqui, desde el primer instante, y se reemite como vm:instalar.
     Lo leen modules/fideliza/publico/Tarjeta.tsx y components/panel/Instalable.tsx. */
  try {
    window.addEventListener('beforeinstallprompt', function (e) {
      e.preventDefault();
      window.__vmInstalar = e;
      window.dispatchEvent(new Event('vm:instalar'));
    });
    window.addEventListener('appinstalled', function () {
      window.__vmInstalar = null;
      window.dispatchEvent(new Event('vm:instalar'));
    });
  } catch (e) {}

  // La portada se puede leer enseguida. La animación completa queda disponible
  // para pruebas en /?intro=1. Las otras rutas conservan su hash y scroll.
  var run = location.pathname === '/' &&
    new URLSearchParams(location.search).get('intro') === '1' &&
    !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  document.documentElement.dataset.intro = run ? 'run' : 'skip';
  if (!run) return;

  try {
    if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
    if (location.hash) history.replaceState(null, '', location.pathname + location.search);
  } catch (e) {}
})();
`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="es" className="no-js">
      <head>
        {/* Mismo trío que login.html: los dos preconnect ahorran la negociación
            TLS con los dos dominios (el CSS viene de googleapis y los .woff2 de
            gstatic), y sin ellos la fuente llega ~100 ms más tarde. */}
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
        <link
          href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600;700;800&display=swap"
          rel="stylesheet"
        />
        <script dangerouslySetInnerHTML={{ __html: INTRO_GATE }} />
      </head>
      {/*
        Ni telón, ni Lenis, ni intro aquí: eso es de la landing y vive en
        app/(landing)/layout.tsx. Este layout solo pone el <html>, la fuente y
        los metadatos, que sí son de todo el sitio.
      */}
      <body>{children}</body>
    </html>
  );
}
