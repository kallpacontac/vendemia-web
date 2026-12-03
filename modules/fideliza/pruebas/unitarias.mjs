/**
 * ══════════════════════════════════════════════════════════════════════════
 * PRUEBAS DE FIDELIZA QUE NO NECESITAN BASE DE DATOS
 * ══════════════════════════════════════════════════════════════════════════
 *
 *   npm run test:fideliza            (después de `npm run build` para la 7)
 *
 * Lo que toca a Postgres (idempotencia, canjes simultáneos, RLS entre
 * compañías…) está en modules/fideliza/sql/tests/pruebas.sql y se ejecuta contra
 * una base de staging. Ver modules/fideliza/sql/README.md.
 */
import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import createJiti from 'jiti';

const jiti = createJiti(import.meta.url, { interopDefault: true });
const raiz = new URL('../../../', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const cargar = (p) => jiti(join(raiz, p));

const payload = cargar('modules/fideliza/dominio/wallet-payload.ts');
const walletArte = cargar('modules/fideliza/dominio/wallet-arte.ts');
const formato = cargar('modules/fideliza/dominio/formato.ts');
const errores = cargar('modules/fideliza/dominio/errores.ts');
const botones = cargar('modules/fideliza/dominio/botones.ts');
const pagina = cargar('modules/fideliza/dominio/paginaPublica.ts');
const activacion = cargar('modules/fideliza/dominio/activacion.ts');
const config = cargar('modules/fideliza/dominio/config.ts');
const encuadre = cargar('modules/fideliza/dominio/encuadre.ts');
const secciones = cargar('modules/fideliza/ui/secciones.ts');
const avisosBase = cargar('modules/fideliza/dominio/avisos.ts');

const MIEMBRO_ID = '9f1c2d3e-4b5a-4c6d-8e7f-001122334455';
const marca = { slug: 'barberia-centro', display_name: 'Barbería Centro', logo_url: 'https://x.com/l.png', bg_color: '#112233', support_url: null };

test('1 · el objeto de Wallet lleva el token opaco en el QR y nunca el id interno', () => {
  const o = payload.cuerpoObjeto(
    {
      member: { public_code: 'VDM-A7K9P2', alias: 'Ana', status: 'active', balance: 7, rewards_available: 1, qr_token: 'vqABCDEFGHIJKLMNOPQRSTUVWX' },
      program: { name: 'Club', status: 'active', rule_type: 'stamps', threshold: 10, reward: 'Corte gratis' },
      brand: marca,
    },
    '3388000000023213846.vf_x',
    { urlNegocio: 'https://fideliza.vendemias.com/n/barberia-centro' },
  );
  assert.equal(o.barcode.value, 'vqABCDEFGHIJKLMNOPQRSTUVWX');
  assert.equal(o.accountId, 'VDM-A7K9P2');
  assert.equal(o.state, 'ACTIVE');
  assert.deepEqual(o.loyaltyPoints.balance, { int: 7 });
  assert.match(o.textModulesData[0].body, /Tienes 1 premio para canjear/);
  assert.match(o.textModulesData[0].body, /●{7}○{3} · 7\/10/);
  assert.ok(!JSON.stringify(o).includes(MIEMBRO_ID));
  assert.ok(!('rewardsTier' in o), 'no se usa rewards tier para simular saldos');
});

test('2 · suspendido o borrado → INACTIVE y sin QR utilizable', () => {
  for (const status of ['suspended', 'deleted']) {
    const o = payload.cuerpoObjeto(
      { member: { public_code: 'VDM-A7K9P2', alias: null, status, balance: 0, rewards_available: 0, qr_token: 'vq' + 'x'.repeat(24) }, program: null, brand: marca },
      'c',
      { urlNegocio: 'https://a.b' },
    );
    assert.equal(o.state, 'INACTIVE');
    assert.equal(o.barcode, undefined);
  }
});

test('3 · ids de clase y objeto: estables, válidos para Google y sin el id del miembro', () => {
  const re = /^[0-9]+\.[A-Za-z0-9._-]+$/;
  const c = payload.idClase('3388000000023213846', '0b5e2c1a-1111-4222-8333-944455556666');
  const o = payload.idObjeto('3388000000023213846', '7c7c7c7c-1111-4222-8333-944455556666');
  assert.match(c, re);
  assert.match(o, re);
  assert.equal(c, payload.idClase('3388000000023213846', '0b5e2c1a-1111-4222-8333-944455556666'));
});

test('4 · clase: marca del comercio solo con logo válido; la demo siempre con Vendemia', () => {
  const d = { program_id: 'p', program_name: 'Club Centro', reward: 'x', threshold: 10, rule_type: 'stamps', brand: marca };
  const op = { urlNegocio: 'https://a.b', logoVendemia: 'https://vendemias.com/wallet/logo-vendemia-1024.png' };
  assert.equal(payload.cuerpoClase({ ...d, logo_valido: true }, { ...op, demo: false }).programLogo.sourceUri.uri, marca.logo_url);
  assert.equal(payload.cuerpoClase({ ...d, logo_valido: false }, { ...op, demo: false }).programLogo.sourceUri.uri, op.logoVendemia);
  const demo = payload.cuerpoClase({ ...d, logo_valido: true }, { ...op, demo: true });
  assert.equal(demo.issuerName, 'Vendemia');
  assert.equal(demo.hexBackgroundColor, '#FF4900');
  assert.ok(!('reviewStatus' in demo), 'reviewStatus solo al crear');
});

test('4b · cada comercio lleva su paleta, portada y saldos visibles en Google Wallet', () => {
  const clase = payload.cuerpoClase(
    {
      program_id: 'p', program_name: 'Club del Café', reward: 'Café gratis', threshold: 8, rule_type: 'stamps',
      brand: { ...marca, bg_color: '#305A70', style: { plantilla: 'foto', fondo: 'https://ejemplo.com/cafe.jpg' } },
      logo_valido: true,
    },
    { urlNegocio: 'https://fideliza.vendemias.com/n/barberia-centro', logoVendemia: 'https://vendemias.com/logo.png', demo: false, urlArte: 'https://fideliza.vendemias.com/api/fideliza/publico/wallet-arte?d=x' },
  );
  assert.equal(clase.hexBackgroundColor, '#305A70');
  // Con sellos manda la cartilla; la foto de fondo queda para los programas de puntos.
  assert.match(clase.heroImage.sourceUri.uri, /wallet-arte/);
  const conPuntos = payload.cuerpoClase(
    {
      program_id: 'p', program_name: 'Club del Café', reward: 'Café gratis', threshold: 100, rule_type: 'points',
      brand: { ...marca, bg_color: '#305A70', style: { plantilla: 'foto', fondo: 'https://ejemplo.com/cafe.jpg' } },
      logo_valido: true,
    },
    { urlNegocio: 'https://fideliza.vendemias.com/n/barberia-centro', logoVendemia: 'https://vendemias.com/logo.png', demo: false },
  );
  assert.equal(conPuntos.heroImage.sourceUri.uri, 'https://ejemplo.com/cafe.jpg');
  const filas = clase.classTemplateInfo.cardTemplateOverride.cardRowTemplateInfos;
  assert.equal(filas[0].twoItems.startItem.secondValue.fields[0].fieldPath, 'object.loyaltyPoints.balance');
  assert.equal(filas[0].twoItems.endItem.secondValue.fields[0].fieldPath, 'object.secondaryLoyaltyPoints.balance');
  assert.equal(payload.cuerpoClase(
    { program_id: 'p', program_name: 'Club del Café', reward: null, threshold: 8, rule_type: 'stamps', brand: marca, logo_valido: true },
    { urlNegocio: 'https://fideliza.vendemias.com/n/barberia-centro', logoVendemia: 'https://vendemias.com/logo.png', demo: false },
  ).heroImage, null, 'quitar la portada también se envía a Google');
});

test('4c · el pase explica cuánto falta según la regla y el saldo real', () => {
  const o = payload.cuerpoObjeto(
    {
      member: { public_code: 'VDM-A7K9P2', alias: null, status: 'active', balance: 18, rewards_available: 0, qr_token: 'vq' + 'x'.repeat(24) },
      program: { name: 'Club', status: 'active', rule_type: 'points', threshold: 20, reward: 'Un café' },
      brand: marca,
    },
    '3388000000023213846.vf_x',
    { urlNegocio: 'https://fideliza.vendemias.com/n/barberia-centro' },
  );
  assert.equal(o.loyaltyPoints.label, 'Puntos');
  assert.match(o.textModulesData[0].body, /18\/20 puntos/);
  assert.match(o.textModulesData[0].body, /Te faltan 2 puntos para Un café/);
});

test('4c2 · 0017: con dos líneas, el pase enseña también la segunda (Kallpa: Compra)', () => {
  const o = payload.cuerpoObjeto(
    {
      member: { public_code: 'VDM-A7K9P2', alias: 'Rosa', status: 'active', balance: 5, rewards_available: 0, qr_token: 'vq' + 'x'.repeat(24) },
      program: { name: 'Club Kallpa', status: 'active', rule_type: 'visits', threshold: 12, reward: '5% de dscto', period: 'month' },
      brand: marca,
      lines: [
        { label: 'Asistencia', main: true, balance: 5, threshold: 12, reward: '5% de dscto', period: 'month', rewards_available: 0 },
        { label: 'Compra', main: false, balance: 7, threshold: 12, reward: 'Un kekito o un batido', period: 'none', rewards_available: 1 },
      ],
    },
    '3388000000023213846.vf_x',
    { urlNegocio: 'https://fideliza.vendemias.com/n/kallpa' },
  );
  assert.deepEqual(o.secondaryLoyaltyPoints, { label: 'Compra', balance: { int: 7 } });
  assert.equal(o.textModulesData.length, 2);
  assert.equal(o.textModulesData[1].header, 'Compra');
  assert.match(o.textModulesData[1].body, /7\/12 · Tienes 1 premio para canjear/);
  // Con una sola línea, el pase es el de siempre.
  const solo = payload.cuerpoObjeto(
    {
      member: { public_code: 'VDM-A7K9P2', alias: null, status: 'active', balance: 2, rewards_available: 0, qr_token: 'vq' + 'x'.repeat(24) },
      program: { name: 'Club', status: 'active', rule_type: 'stamps', threshold: 10, reward: 'Un café' },
      brand: marca,
      lines: [{ label: 'Club', main: true, balance: 2, threshold: 10, reward: 'Un café', period: 'none', rewards_available: 0 }],
    },
    '3388000000023213846.vf_x',
    { urlNegocio: 'https://fideliza.vendemias.com/n/x' },
  );
  assert.equal(solo.secondaryLoyaltyPoints.label, 'Premios');
  assert.equal(solo.textModulesData.length, 1);
});

test('4d · la cartilla de Wallet lleva el avance, nunca quién es el cliente', () => {
  const estilo = { plantilla: 'color', sello: 'corazon' };
  const d = walletArte.datosArteWallet('#CB5C2F', estilo, 'stamps', 10, 7);
  assert.deepEqual(Object.keys(d).sort(), ['color', 'llenos', 'plantilla', 'sello', 'tarjeta', 'tipo', 'umbral']);
  assert.equal(walletArte.validarArteWallet(d), true);
  assert.equal(walletArte.validarArteWallet({ ...d, balance: 7, alias: 'Ana' }), false);
  assert.equal(walletArte.validarArteWallet({ ...d, llenos: 11 }), false, 'más llenos que la meta');
  assert.equal(walletArte.validarArteWallet({ ...d, sello: '<script>' }), false);
  assert.equal(walletArte.validarArteWallet({ ...d, tarjeta: '<script>' }), false);
  // Los pases emitidos antes siguen teniendo imagen.
  assert.deepEqual(walletArte.leerDatosArte({ color: '#CB5C2F', plantilla: 'color', tipo: 'stamps', umbral: 10 })?.llenos, 0);
  const svg = walletArte.svgArteWallet(d);
  assert.match(svg, /width="1032" height="812"/);
  assert.equal((svg.match(/class="lleno"/g) ?? []).length, 7);
  assert.equal((svg.match(/class="vacio"/g) ?? []).length, 3);
  assert.ok(!svg.includes('Ana'));
  // Acotado: nunca más llenos que la meta.
  assert.equal(walletArte.datosArteWallet('#CB5C2F', estilo, 'stamps', 10, 40).llenos, 10);
  // Puntos: barra, no cartilla.
  assert.equal(walletArte.esCartilla('points', 10), false);
  assert.match(walletArte.svgArteWallet(walletArte.datosArteWallet('#CB5C2F', estilo, 'points', 100, 18)), /class="lleno"/);
  assert.equal(walletArte.leerDatosArte({ ...d, tarjeta: 'organica' })?.tarjeta, 'organica');
  assert.match(walletArte.svgArteWallet({ ...d, tarjeta: 'nocturna' }), /fill="#F7F1E5"/);
  assert.match(walletArte.svgArteWallet({ ...d, tarjeta: 'organica' }), /stroke-dasharray="0"/);
});

test('4e · el objeto de Wallet recibe su arte y los sellos reales solo en el texto privado', () => {
  const o = payload.cuerpoObjeto(
    {
      member: { public_code: 'VDM-A7K9P2', alias: 'Ana', status: 'active', balance: 3, rewards_available: 0, qr_token: 'vq' + 'x'.repeat(24) },
      program: { name: 'Club', status: 'active', rule_type: 'stamps', threshold: 8, reward: 'Un café' },
      brand: marca,
    },
    '3388000000023213846.vf_x',
    { urlNegocio: 'https://fideliza.vendemias.com/n/barberia-centro', urlArte: 'https://fideliza.vendemias.com/api/fideliza/publico/wallet-arte?d=programa' },
  );
  assert.match(o.textModulesData[0].body, /●{3}○{5} · 3\/8/);
  assert.match(o.heroImage.sourceUri.uri, /wallet-arte/);
  assert.ok(!o.heroImage.sourceUri.uri.includes('Ana'));
  assert.equal(o.linksModuleData.uris[0].description, `Ver la página de ${marca.display_name}`);
  // 26-nov-2026: apagado en Mi club, el pase va sin enlace (lista vacía para que el PATCH lo quite).
  const sinEnlace = payload.cuerpoObjeto(
    {
      member: { public_code: 'VDM-A7K9P2', alias: 'Ana', status: 'active', balance: 3, rewards_available: 0, qr_token: 'vq' + 'x'.repeat(24) },
      program: { name: 'Club', status: 'active', rule_type: 'stamps', threshold: 8, reward: 'Un café' },
      brand: { ...marca, style: { ...(marca.style ?? {}), wallet_enlace: false } },
    },
    '3388000000023213846.vf_x',
    { urlNegocio: 'https://fideliza.vendemias.com/n/barberia-centro' },
  );
  assert.deepEqual(sinEnlace.linksModuleData.uris, []);
});

test('5 · importes en céntimos, sin decimales flotantes', () => {
  assert.equal(formato.aCentimos('35'), 3500);
  assert.equal(formato.aCentimos('35,5'), 3550);
  assert.equal(formato.aCentimos('0.07'), 7);
  assert.equal(formato.aCentimos('12.345'), null);
  assert.equal(formato.aCentimos('-3'), null);
  assert.equal(formato.aCentimos('abc'), null);
});

test('6 · los errores de Postgres se traducen y nunca se enseñan crudos', () => {
  assert.equal(errores.codigoDe('loyalty:duplicate_reference'), 'duplicate_reference');
  assert.match(errores.mensajeDe('duplicate_reference'), /comprobante/);
  assert.equal(errores.mensajeDe('permission denied for table loyalty_members'), 'No se pudo completar. Inténtalo otra vez.');
});

const SECRETOS = [
  'FIDELIZA_SERVER_KEY',
  'GOOGLE_WALLET_CREDENTIALS_JSON_BASE64',
  'WEB_PUSH_VAPID_PRIVATE_KEY',
  'CRON_SECRET',
  'x-fideliza-key',
  'BEGIN PRIVATE KEY',
  'private_key_id',
];

function* ficheros(dir, ext = /\.(js|css|html|json)$/) {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) yield* ficheros(p, ext);
    else if (ext.test(n)) yield p;
  }
}

test('7 · ningún secreto ni su nombre llega al JavaScript del navegador', (t) => {
  const estaticos = join(raiz, '.next', 'static');
  if (!existsSync(estaticos)) return t.skip('Falta .next/static: ejecuta `npm run build` antes.');
  for (const f of ficheros(estaticos)) {
    const s = readFileSync(f, 'utf8');
    for (const x of SECRETOS) assert.ok(!s.includes(x), `${x} aparece en ${f}`);
  }
});

test('8 · ninguna variable secreta se declara con NEXT_PUBLIC_', () => {
  const env = readFileSync(join(raiz, '.env.example'), 'utf8');
  for (const x of ['SERVER_KEY', 'CREDENTIALS', 'VAPID_PRIVATE', 'CRON_SECRET']) {
    assert.ok(!new RegExp(`NEXT_PUBLIC_[A-Z_]*${x}`).test(env), x);
  }
});

test('9 · el código del panel nunca usa la service_role', () => {
  const malos = [];
  for (const dir of ['app', 'lib', 'components', 'modules']) {
    for (const f of ficheros(join(raiz, dir), /\.(ts|tsx|js|mjs)$/)) {
      if (f.endsWith('unitarias.mjs')) continue; // este fichero contiene el patrón que busca
      // Las pruebas de la SQL en PGlite (sql/tests) crean los roles de Supabase para simularlo; no son el panel.
      if (f.includes(join('sql', 'tests'))) continue;
      if (/service_role|SUPABASE_SERVICE/i.test(readFileSync(f, 'utf8').replace(/\/\/.*|\/\*[\s\S]*?\*\//g, ''))) malos.push(f);
    }
  }
  assert.deepEqual(malos, []);
});

test('10 · botones: el dato del dueño se convierte en la URL correcta', () => {
  assert.equal(botones.aUrl('whatsapp', '987 654 321'), 'https://wa.me/51987654321');
  assert.equal(botones.aUrl('whatsapp', '+51 987654321'), 'https://wa.me/51987654321');
  assert.equal(botones.aUrl('instagram', '@barberia.centro'), 'https://instagram.com/barberia.centro');
  assert.equal(botones.aUrl('tiktok', 'barberia'), 'https://www.tiktok.com/@barberia');
  assert.equal(botones.aUrl('web', 'barberia.pe'), 'https://barberia.pe');
  assert.equal(botones.aUrl('web', 'http://barberia.pe'), 'https://barberia.pe');
  assert.equal(botones.aUrl('yape', '987 654 321'), 'https://fideliza.vendemias.com/pagar/987654321');
  assert.equal(botones.aUrl('yape', '+51 987 654 321'), 'https://fideliza.vendemias.com/pagar/987654321');
  assert.equal(botones.aUrl('yape', '123'), '');
  assert.equal(botones.aUrl('whatsapp', '123'), '');
  assert.equal(botones.aUrl('instagram', ''), '');
  assert.equal(botones.urlAyuda('987 654 321'), 'https://wa.me/51987654321');
  assert.equal(botones.urlAyuda('+51 987 654 321'), 'https://wa.me/51987654321');
  assert.equal(botones.urlAyuda('barberia.pe'), 'https://barberia.pe');
  assert.equal(botones.urlAyuda('123'), '');
});

test('11 · botones: al volver a editar se reconoce el tipo y el dato', () => {
  assert.deepEqual(botones.deUrl('https://wa.me/51987654321', 'url'), { tipo: 'whatsapp', valor: '987654321' });
  assert.deepEqual(botones.deUrl('https://instagram.com/barberia.centro', 'url'), { tipo: 'instagram', valor: '@barberia.centro' });
  assert.deepEqual(botones.deUrl('https://www.tiktok.com/@barberia', 'url'), { tipo: 'tiktok', valor: '@barberia' });
  assert.equal(botones.deUrl('https://g.page/r/abc123/review', 'url').tipo, 'resenas');
  assert.equal(botones.deUrl('https://maps.app.goo.gl/xyz', 'url').tipo, 'maps');
  assert.deepEqual(botones.deUrl('https://fideliza.vendemias.com/pagar/987654321', 'url'), {
    tipo: 'yape',
    valor: '987654321',
  });
  assert.equal(botones.deUrl(null, 'join').tipo, 'tarjeta');
  // Ida y vuelta: lo que se guarda vuelve a dar la misma URL.
  for (const [t, v] of [['whatsapp', '987654321'], ['yape', '987654321'], ['instagram', '@a.b'], ['tiktok', '@x']]) {
    const url = botones.aUrl(t, v);
    const d = botones.deUrl(url, 'url');
    assert.equal(botones.aUrl(d.tipo, d.valor), url);
  }
});

test('12 · botones: la dirección se sugiere a partir del nombre', () => {
  assert.equal(botones.slugDe('Barbería El Centro'), 'barberia-el-centro');
  assert.equal(botones.slugDe('  Café & Té  '), 'cafe-te');
});

test('13 · página pública: nada de lo que escribe el dueño se ejecuta', () => {
  const html = pagina.htmlPagina({
    nombre: '<script>alert(1)</script>',
    bio: '"><img src=x onerror=alert(1)>',
    logo: 'javascript:alert(1)',
    color: 'red;}body{display:none',
    estilo: { plantilla: 'vidrio', fondo: 'http://inseguro.com/a.jpg', categoria: '<b>x</b>' },
    redes: [{ tipo: 'instagram', url: 'https://instagram.com/a' }],
    botones: [{ tipo: 'web', label: '<i>hola</i>', url: 'https://a.pe' }],
  });
  assert.ok(!html.includes('<script>alert'));
  assert.ok(!html.includes('<img src=x'));
  assert.ok(!html.includes('javascript:'));
  assert.ok(!html.includes('http://inseguro.com'), 'solo imágenes https');
  assert.ok(!html.includes('display:none'), 'el color se valida antes de llegar al CSS');
  assert.ok(html.includes('&lt;i&gt;hola&lt;/i&gt;'));
});

test('14 · página pública: cada plantilla pinta redes con logo y la vista previa no navega', () => {
  for (const plantilla of ['clasica', 'oscura', 'vidrio', 'foto', 'marco', 'color']) {
    const html = pagina.htmlPagina(
      { nombre: 'Negocio', color: '#FF4900', estilo: { plantilla }, redes: [{ tipo: 'instagram', url: 'https://instagram.com/a' }], botones: [] },
      { vista: true },
    );
    assert.match(html, /<nav class="redes"[^>]*>.*<svg viewBox="0 0 24 24" fill="currentColor"/s);
    assert.ok(html.includes('a{pointer-events:none}'));
  }
});

test('15 · botones: redes nuevas y enlaces de Google desde el place_id', () => {
  assert.equal(botones.aUrl('youtube', '@canal'), 'https://www.youtube.com/@canal');
  assert.equal(botones.aUrl('x', '@cuenta'), 'https://x.com/cuenta');
  assert.equal(botones.aUrl('telegram', 'grupo'), 'https://t.me/grupo');
  assert.equal(botones.urlResenas('ChIJ123'), 'https://search.google.com/local/writereview?placeid=ChIJ123');
  assert.equal(botones.deUrl(botones.urlResenas('ChIJ123'), 'url').tipo, 'resenas');
  assert.equal(botones.deUrl(botones.urlMapa('ChIJ123', 'Barbería'), 'url').tipo, 'maps');
});

test('16 · el avatar abre historias sin aceptar destinos falsos', () => {
  const base = {
    nombre: 'Negocio',
    logo: 'https://res.cloudinary.com/demo/image/upload/logo.png',
    color: '#FF4900',
    botones: [],
  };
  const instagram = pagina.htmlPagina({
    ...base,
    estilo: { plantilla: 'clasica', historia: 'instagram' },
    redes: [{ tipo: 'instagram', url: 'https://instagram.com/barberia.centro' }],
  });
  assert.ok(instagram.includes('href="https://www.instagram.com/stories/barberia.centro/"'));
  assert.ok(instagram.includes('av--historia av--instagram'));
  assert.ok(instagram.includes('story-badge'));

  const tiktok = pagina.htmlPagina({
    ...base,
    estilo: { plantilla: 'clasica', historia: 'tiktok' },
    redes: [{ tipo: 'tiktok', url: 'https://www.tiktok.com/@barberia' }],
  });
  assert.ok(tiktok.includes('href="https://www.tiktok.com/@barberia"'));
  assert.ok(tiktok.includes('aria-label="Abrir TikTok"'));

  const falso = pagina.htmlPagina({
    ...base,
    estilo: { plantilla: 'clasica', historia: 'instagram' },
    redes: [{ tipo: 'instagram', url: 'https://example.com/barberia' }],
  });
  assert.ok(!falso.includes('<a class="av av--historia'));
});

test('17 · la firma de Vendemia lleva a la web oficial', () => {
  const html = pagina.htmlPagina({
    nombre: 'Negocio',
    color: '#FF4900',
    redes: [],
    botones: [],
  });
  assert.ok(html.includes('<a class="pie" href="https://vendemias.com"'));
  assert.ok(html.includes('>Creado con Vendemia</a>'));
});

test('18 · guardar el acceso a historias pasa la validación sin enseñar detalles internos', () => {
  const acciones = readFileSync(join(raiz, 'modules/fideliza/servidor/acciones.ts'), 'utf8');
  const editor = readFileSync(join(raiz, 'modules/fideliza/ui/paginas/MiPagina.tsx'), 'utf8');
  assert.match(acciones, /historia:\s*z\.enum\(\['instagram', 'tiktok', ''\]\)\.optional\(\)/);
  assert.ok(!editor.includes('falta aplicar la migración 0008'));
});

test('19 · la ruta pública resuelve el estilo guardado y nunca usa caché de página', () => {
  const servidor = readFileSync(join(raiz, 'modules/fideliza/servidor/html.ts'), 'utf8');
  const ruta = readFileSync(join(raiz, 'app/(fideliza)/n/[slug]/route.ts'), 'utf8');
  assert.match(servidor, /const estilo = \{ \.\.\.resolverEstilo\(estiloEntrada\), portafolio: estiloEntrada\?\.portafolio \}/, 'el portafolio no se pierde al resolver el estilo');
  assert.match(servidor, /'X-Vendemia-Template': estilo\.plantilla/);
  assert.match(ruta, /export const revalidate = 0/);
});

test('20 · las imágenes de plantillas usan variantes pequeñas y precargadas', () => {
  const original = 'https://res.cloudinary.com/demo/image/upload/v123/brand/negocio/logo.png';
  assert.equal(
    pagina.imagenPagina(original, 'avatar'),
    'https://res.cloudinary.com/demo/image/upload/e_trim/c_fill,g_auto,h_384,w_384/f_auto,q_auto:good/v123/brand/negocio/logo.png',
  );
  assert.equal(
    pagina.imagenPagina(original, 'fondo'),
    'https://res.cloudinary.com/demo/image/upload/c_limit,w_1200/f_auto,q_auto:good/v123/brand/negocio/logo.png',
  );
  assert.equal(pagina.imagenPagina('https://imagenes.ejemplo.com/logo.png', 'avatar'), 'https://imagenes.ejemplo.com/logo.png');

  const html = pagina.htmlPagina({ nombre: 'Negocio', logo: original, color: '#FF4900', redes: [], botones: [] });
  assert.ok(html.includes('rel="preconnect" href="https://res.cloudinary.com"'));
  assert.ok(html.includes('rel="preload" as="image"'));
  assert.ok(html.includes('fetchpriority="high"'));
  assert.ok(html.includes('width="104" height="104"'));
  assert.ok(!html.includes(`src="${original}"`), 'no descarga el PNG original de 1000 px en el avatar');
});

test('21 · Yape / Plin se abre y copia dentro de la plantilla', () => {
  const datos = {
    nombre: 'Negocio',
    color: '#FF4900',
    estilo: { plantilla: 'clasica' },
    redes: [],
    botones: [{ tipo: 'yape', label: 'Yape / Plin', url: 'https://fideliza.vendemias.com/pagar/987654321' }],
  };
  const html = pagina.htmlPagina(datos);
  assert.match(html, /class="bt( bt--dest)? bt--tarjeta pago-abrir"/); // el único botón sale destacado por ser el primero
  assert.ok(html.includes('data-numero="987654321"'));
  assert.ok(html.includes('<dialog class="pago-modal"'));
  assert.ok(html.includes('Copiar número'));
  assert.ok(html.includes('modal.showModal()'));
  assert.ok(html.includes('background:#FFFFFF;color:#14110F'), 'el popup siempre conserva fondo blanco y texto negro');
  assert.ok(html.includes('.pago-cerrar{') && html.includes('background:#FFFFFF;color:#14110F'));
  assert.ok(html.includes('color:#14110F;background:#FAF8F4'), 'el número nunca queda blanco sobre blanco');
  assert.ok(!html.includes('href="https://fideliza.vendemias.com/pagar/987654321"'));

  const vista = pagina.htmlPagina(datos, { vista: true });
  assert.ok(vista.includes('.pago-abrir{pointer-events:none}'));
  assert.ok(!vista.includes('<script>'), 'el iframe de vista previa no necesita ejecutar JavaScript');
});

test('22 · una placa libre entra directo al alta de Fideliza conservando QR o NFC', () => {
  assert.equal(
    activacion.rutaActivacionPlaca('nfc'),
    '/panel/fideliza/placas?activar=1&origen=placa&fuente=nfc',
  );
  assert.equal(
    activacion.rutaActivacionPlaca('qr'),
    '/panel/fideliza/placas?activar=1&origen=placa&fuente=qr',
  );
  assert.equal(activacion.fuenteDeRuta('/panel/fideliza/placas?activar=1&origen=placa&fuente=qr'), 'qr');
  assert.equal(activacion.fuenteDeRuta('/panel/fideliza/placas?activar=1&origen=placa'), 'nfc');

  const ruta = readFileSync(join(raiz, 'modules/fideliza/servidor/rutas/placa.ts'), 'utf8');
  assert.match(ruta, /r\.status === 'unclaimed'\) return irAlAlta\(origen\)/);
  assert.match(ruta, /status:\s*302/);
});

test('23 · el chip y el QR declaran su origen con el mismo parámetro', () => {
  assert.equal(config.urlPlaca('TOKEN'), `${config.FIDELIZA_URL}/t/TOKEN?o=nfc`);
  assert.equal(config.urlPlacaQr('TOKEN'), `${config.FIDELIZA_URL}/t/TOKEN?o=qr`);
});

test('16 · el error de enlace dice qué campo falló', () => {
  assert.match(errores.mensajeDe('invalid_url', 'support_url'), /Web o ayuda/);
  assert.match(errores.mensajeDe('invalid_url', 'logo_url'), /logo/);
  // Sin detalle conocido, el mensaje general de siempre.
  assert.equal(errores.mensajeDe('invalid_url', 'otro'), errores.MENSAJES.invalid_url);
  assert.equal(errores.mensajeDe('invalid_url'), errores.MENSAJES.invalid_url);
});

test('17 · las direcciones web se aceptan sin https://', () => {
  const v = botones;
  for (const ok of ['tunegocio.com', 'www.tunegocio.com/carta', 'http://tunegocio.pe', 'https://maps.app.goo.gl/abc', 'tienda.mi-negocio.com.pe/foto.jpg?x=1'])
    assert.equal(v.esWeb(ok), true, ok);
  for (const mal of ['hola', 'tunegocio', 'https://', 'mi negocio.com', 'correo@tunegocio'])
    assert.equal(v.esWeb(mal), false, mal);
  assert.equal(botones.urlSuelta('tunegocio.com'), 'https://tunegocio.com');
  assert.equal(botones.urlSuelta('http://tunegocio.com'), 'https://tunegocio.com');
});

test('18 · catálogo de sellos por rubro', () => {
  const s = cargar('modules/fideliza/dominio/sellos.ts');
  const ids = s.SELLOS.map((x) => x.id);
  assert.equal(new Set(ids).size, ids.length, 'ids únicos');
  // Los 8 de siempre siguen existiendo: hay tarjetas guardadas con ellos.
  for (const id of ['check', 'corazon', 'estrella', 'cafe', 'hamburguesa', 'sillon', 'tijera', 'regalo']) assert.ok(ids.includes(id), id);
  for (const x of s.SELLOS) assert.match(x.trazo, /^(<(path|circle|rect|line|polyline|polygon|ellipse) [^<>]*\/>)+$/, x.id);
  for (const r of s.RUBROS) assert.ok(s.sellosDe(r.id).length >= 5, r.id);
  assert.equal(s.sugerirRubro('Barbería El Centro'), 'belleza');
  assert.equal(s.sugerirRubro('Pollería Doña Rosa'), 'comida');
  assert.equal(s.sugerirRubro('Panadería Sol'), 'cafe');
  assert.equal(s.sugerirRubro('Vet Patitas'), 'salud');
  assert.equal(s.sugerirRubro('Kallpa'), null);
  assert.equal(s.selloValido('<script>'), 'check');
});

test('19 · tus números: segmentos, regreso y horas en Lima', () => {
  const nm = cargar('modules/fideliza/dominio/numeros.ts');
  const D = 86_400_000;
  const ahora = Date.parse('2026-10-30T20:00:00Z');
  const dias = (...d) => d.map((x) => ahora - x * D);
  assert.equal(nm.segmentoDe([], ahora), 'sin_visitas');
  assert.equal(nm.segmentoDe(dias(5), ahora), 'nuevos');
  assert.equal(nm.segmentoDe(dias(45), ahora), 'no_regresaron');
  assert.equal(nm.segmentoDe(dias(2, 9, 16, 23, 30), ahora), 'fieles'); // cada 7 días, al día
  assert.equal(nm.segmentoDe(dias(3, 10, 17), ahora), 'regulares');
  assert.equal(nm.segmentoDe(dias(15, 22, 29), ahora), 'atrasados'); // ritmo 7, sin venir 15
  assert.equal(nm.segmentoDe(dias(40, 47, 54), ahora), 'dormidos');
  // Sábado 31-oct 15:00 UTC = sábado 10:00 en Lima.
  assert.deepEqual(nm.diaYHora('2026-10-31T15:00:00Z'), { dia: 5, hora: 10 });
  const altas = [{ id: 'a', created_at: new Date(ahora - 70 * D).toISOString() }, { id: 'b', created_at: new Date(ahora - 70 * D).toISOString() }];
  const visitas = [
    { member_id: 'a', created_at: new Date(ahora - 50 * D).toISOString() },
    { member_id: 'a', created_at: new Date(ahora - 40 * D).toISOString() },
    { member_id: 'b', created_at: new Date(ahora - 45 * D).toISOString() },
  ];
  const n = nm.calcularNumeros(visitas, altas, 30, ahora);
  assert.equal(n.regresan, 50, 'de los que vinieron por primera vez hace 30–60 días, volvió la mitad');
  assert.equal(n.vinieron, 0);
  assert.equal(n.semanas.length, 12);
});

test('19b · tus números: embudo de leads, leads sin compra y ticket', () => {
  const nm = cargar('modules/fideliza/dominio/numeros.ts');
  const D = 86_400_000;
  const ahora = Date.parse('2026-10-30T20:00:00Z');
  const iso = (d) => new Date(ahora - d * D).toISOString();
  const altas = [
    { id: 'a', alias: 'Ana', created_at: iso(20) }, // compra y vuelve
    { id: 'b', alias: 'Beto', created_at: iso(10) }, // compra una vez
    { id: 'c', alias: 'Cata', created_at: iso(3) }, // lead sin compra
    { id: 'd', alias: 'Dani', created_at: iso(80) }, // viejo, sin compra
  ];
  const visitas = [
    { member_id: 'a', created_at: iso(19), amount_cents: 2000 },
    { member_id: 'a', created_at: iso(5), amount_cents: 3000 },
    { member_id: 'b', created_at: iso(9), amount_cents: 2400 },
  ];
  const n = nm.calcularNumeros(visitas, altas, 30, ahora);
  assert.deepEqual(n.embudo, { registrados: 3, compraron: 2, volvieron: 1 });
  assert.deepEqual(n.leads.map((l) => l.alias), ['Cata', 'Dani'], 'los más recientes primero');
  assert.equal(n.plata.ventas, 7400);
  assert.equal(n.plata.ticketNuevo, 2200, 'primeras visitas: 20 y 24');
  assert.equal(n.plata.ticketVuelve, 3000);
  // Sin importe no se inventa ticket.
  const sin = nm.calcularNumeros(visitas.map((v) => ({ ...v, amount_cents: 0 })), altas, 30, ahora);
  assert.equal(sin.plata.ticketNuevo, null);
  assert.equal(sin.plata.conImporte, 0);
});

test('21 · cualquier foto llena el círculo, como en Instagram', () => {
  const horizontal = { ancho: 1600, alto: 900 };
  const vertical = { ancho: 900, alto: 1600 };

  // Empieza llenando el círculo: es lo que evita las franjas.
  const h = encuadre.encuadreInicial(horizontal);
  assert.deepEqual(h, { lado: 900, cx: 800, cy: 450 });
  const d = encuadre.dibujoEnLienzo(horizontal, h);
  assert.ok(d.y === 0 && Math.round(d.alto) === 1000 && d.x < 0 && d.x + d.ancho > 1000, 'el lienzo queda cubierto');

  // Una vertical empieza por arriba, donde suele estar la cara.
  assert.ok(encuadre.encuadreInicial(vertical).cy < 800);

  // Ni arrastrar más allá del borde ni alejar hasta dejar huecos.
  assert.deepEqual(encuadre.limitar(horizontal, { lado: 900, cx: 0, cy: -50 }), { lado: 900, cx: 450, cy: 450 });
  assert.deepEqual(encuadre.limitar(horizontal, { lado: 9000, cx: 0, cy: 0 }), { lado: 900, cx: 450, cy: 450 });

  // También una imagen diminuta: no se rechaza, y no se puede acercar más.
  const chica = { ancho: 200, alto: 150 };
  assert.deepEqual(encuadre.encuadreInicial(chica), { lado: 150, cx: 100, cy: 75 });
  assert.equal(encuadre.zoomDeLado(chica, 150), 0);
  assert.equal(encuadre.limitar({ ancho: 400, alto: 400 }, { lado: 10, cx: 200, cy: 200 }).lado, 320);

  // La barra de zoom y el lado se corresponden en los dos sentidos.
  assert.ok(Math.abs(encuadre.zoomDeLado(horizontal, encuadre.ladoDeZoom(horizontal, 0.4)) - 0.4) < 1e-9);

  const base = 'https://res.cloudinary.com/demo/image/upload';
  // Las ya subidas con franjas se adaptan sin volver a subirlas.
  assert.equal(
    encuadre.fotoEnCirculo(`${base}/v1793414990/brand/fundexa/foto.png`),
    `${base}/e_trim/c_fill,g_auto,h_384,w_384/f_auto,q_auto:good/v1793414990/brand/fundexa/foto.png`,
  );
  // Las de después no tienen franjas: no se les recorta el margen.
  assert.equal(
    encuadre.fotoEnCirculo(`${base}/v1793700000/brand/fundexa/logo.png`, 660, 'png'),
    `${base}/c_fill,g_auto,h_660,w_660/f_png/v1793700000/brand/fundexa/logo.png`,
  );
  // Otros sitios y direcciones con transformación, tal cual.
  assert.equal(encuadre.fotoEnCirculo('https://x.com/l.png'), 'https://x.com/l.png');
  assert.equal(encuadre.fotoEnCirculo(`${base}/c_crop,w_9/v1/brand/a/b.png`), `${base}/c_crop,w_9/v1/brand/a/b.png`);
  assert.equal(encuadre.fotoEnCirculo(null), '');
});

test('20 · las fechas no llevan espacios raros: servidor y navegador deben coincidir', () => {
  assert.doesNotMatch(formato.fechaHora('2026-11-02T16:30:00Z'), /[^\S ]/);
});

test('secciones: pocas arriba, ninguna página perdida y a cada quien lo suyo', () => {
  const todo = () => true;
  const conPermisos = (...p) => (x) => p.includes(x);
  const nombres = (l) => l.map((s) => s.label);

  // 20-nov-2026 (maqueta aprobada): 5 pestañas y el engranaje.
  const dueno = secciones.seccionesDe('fidelizacion', todo);
  assert.deepEqual(nombres(dueno), ['Inicio', 'Caja', 'Clientes', 'Promociones', 'Mi club', 'Ajustes']);
  // Las direcciones no cambian: hay placas impresas y enlaces que llevan a ellas. El asistente
  // (/programa) ya no tiene pestaña, pero sigue abriendo «Mi club» («Opciones avanzadas»).
  const rutas = dueno.flatMap((s) => [...s.paginas.map((p) => p.href), ...(s.tambien ?? [])].map((h) => h.replace('/panel/fideliza', ''))).sort();
  assert.deepEqual(rutas, ['', '/ajustes', '/caja', '/campanas', '/clientes', '/club', '/enlaces', '/mi-pagina', '/numeros', '/placas', '/programa']);
  assert.deepEqual(dueno[0].paginas.map((p) => p.label), ['Resumen', 'Números']);
  assert.deepEqual(dueno[4].paginas.map((p) => p.label), ['Tu tarjeta', 'Mis enlaces', 'QR y placas', 'Otras páginas']);

  assert.deepEqual(nombres(secciones.seccionesDe('nuevo', todo)), ['Inicio']);
  const soloEnlaces = secciones.seccionesDe('enlaces', todo);
  assert.deepEqual(nombres(soloEnlaces), ['Inicio', 'Mis enlaces']);
  assert.deepEqual(soloEnlaces[1].paginas.map((p) => p.label), ['Mis enlaces', 'QR y placas']);

  // El cajero: solo Caja y Clientes (entra directo a la Caja).
  const cajera = secciones.seccionesDe('fidelizacion', conPermisos('program.read', 'members.read', 'members.create', 'ops.record', 'ops.redeem'));
  assert.deepEqual(nombres(cajera), ['Caja', 'Clientes']);
  assert.deepEqual(nombres(secciones.seccionesDe('fidelizacion', conPermisos('program.read', 'metrics.read'))), ['Inicio']);
  // El gerente no ve el engranaje: lo técnico es del equipo de Vendemia y el equipo, del dueño.
  const gerente = secciones.seccionesDe('fidelizacion', (p) => p !== 'team.manage');
  assert.ok(!nombres(gerente).includes('Ajustes'));

  const abierta = (ruta) => dueno.find((s) => secciones.seccionActiva(s, ruta))?.label;
  assert.equal(abierta('/panel/fideliza'), 'Inicio');
  assert.equal(abierta('/panel/fideliza/numeros'), 'Inicio');
  assert.equal(abierta('/panel/fideliza/clientes/abc'), 'Clientes');
  assert.equal(abierta('/panel/fideliza/campanas'), 'Promociones');
  assert.equal(abierta('/panel/fideliza/club'), 'Mi club');
  assert.equal(abierta('/panel/fideliza/programa'), 'Mi club');
  assert.equal(abierta('/panel/fideliza/placas/abc'), 'Mi club');
  assert.equal(abierta('/panel/fideliza/enlaces'), 'Mi club');
});

test('página pública: agenda y portafolio se abren en su sitio y su script se interpreta', () => {
  const datos = {
    nombre: 'Vendemia',
    color: '#FF4900',
    estilo: {
      plantilla: 'clasica',
      portafolio: {
        titulo: 'Mira lo que hicimos',
        posicion: 'abajo',
        trabajos: [
          { titulo: '<b>Mancha</b>', etiqueta: 'Burgers', url: 'https://mancha.pe', imagen: 'https://res.cloudinary.com/x/image/upload/v1/a.jpg' },
          { titulo: 'Sin enlace', url: 'javascript:alert(1)', imagen: 'http://inseguro.com/a.jpg' },
          { titulo: '' },
        ],
      },
    },
    redes: [],
    botones: [
      { tipo: 'whatsapp', label: 'WhatsApp', url: 'https://wa.me/51947144701', destacado: true },
      { tipo: 'reservar', label: 'Agenda', url: 'https://agenda.vendemias.com/vendemia/reservar' },
      { tipo: 'reservar', label: 'Otra agenda', url: 'https://calendly.com/alguien' },
    ],
  };
  const html = pagina.htmlPagina(datos);
  assert.equal(pagina.slugAgenda('https://agenda.vendemias.com/The-247?x=1'), 'the-247');
  assert.equal(pagina.slugAgenda('https://calendly.com/alguien'), '');
  assert.ok(html.includes('data-agenda="vendemia"'), 'la agenda de Mi página se abre en su sitio');
  assert.equal((html.match(/data-xp="agenda"/g) ?? []).length, 1, 'una agenda ajena sigue siendo un enlace');
  assert.ok(html.includes('2 trabajos'), 'los trabajos sin nombre no cuentan');
  assert.ok(html.includes('&lt;b&gt;Mancha&lt;/b&gt;'));
  assert.ok(!html.includes('javascript:') && !html.includes('http://inseguro.com'));
  assert.ok(html.indexOf('data-xp="portafolio"') > html.indexOf('data-agenda="vendemia"'), '«abajo» va después de los botones');
  for (const js of html.split('<script>').slice(1).map((x) => x.split('</script>')[0])) assert.doesNotThrow(() => new Function(js));
  const vista = pagina.htmlPagina(datos, { vista: true });
  assert.ok(!vista.includes('<script>'), 'la vista previa del panel no lleva el motor');
  assert.ok(vista.includes('<details class="xp"'), 'pero el portafolio se abre igual (sin JavaScript)');
  assert.ok(html.includes('ventanaPf(xp)') && html.includes('.pf-modal'), 'con JavaScript, el portafolio se abre en una ventana');
  assert.ok(!html.includes('Desliza para ver'), 'en rejilla, sin carrusel de lado');
});

test('página pública: el portafolio es un botón más y va donde lo puso el dueño', () => {
  const pf = cargar('modules/fideliza/dominio/portafolio.ts');
  assert.equal(pf.lugarPortafolio('arriba', 4), 0);
  assert.equal(pf.lugarPortafolio('abajo', 4), 4);
  assert.equal(pf.lugarPortafolio(2, 4), 2);
  assert.equal(pf.lugarPortafolio(9, 4), 4, 'si hay menos botones visibles, al final');
  assert.equal(pf.lugarPortafolio(-1, 4), 0);
  assert.equal(pf.resolverPortafolio({ posicion: 1.5, trabajos: [{ titulo: 'x' }] }).posicion, 'arriba');
  const conLugar = (posicion) =>
    pagina.htmlPagina({
      nombre: 'Vendemia',
      color: '#FF4900',
      estilo: { plantilla: 'clasica', portafolio: { titulo: 'Proyectos', posicion, trabajos: [{ titulo: 'Kallpa' }] } },
      redes: [],
      botones: ['Uno', 'Dos', 'Tres'].map((label) => ({ tipo: 'web', label, url: 'https://vendemias.com' })),
    });
  const orden = (h) => [...h.matchAll(/<b>(Uno|Dos|Tres|Proyectos)<\/b>/g)].map((m) => m[1]).join(' ');
  assert.equal(orden(conLugar(1)), 'Uno Proyectos Dos Tres');
  assert.equal(orden(conLugar(0)), 'Proyectos Uno Dos Tres');
  assert.equal(orden(conLugar('abajo')), 'Uno Dos Tres Proyectos', 'lo guardado antes del 20-nov se sigue leyendo');
});

test('avisos de fábrica: caben en lo que acepta campana.guardar, también con nombres largos', () => {
  const largo = { negocio: 'Barbería y Spa Los Hermanos Rodríguez de San Juan de Lurigancho', club: 'Club Barbería y Spa Los Hermanos Rodríguez', premio: 'Un corte clásico con lavado y perfilado de barba gratis' };
  for (const t of Object.keys(avisosBase.AVISOS_AUTO)) {
    for (const d of [largo, { negocio: '', club: '', premio: '' }]) {
      const a = avisosBase.avisoDeFabrica(t, d);
      assert.ok(a.title.length >= 1 && a.title.length <= 60, `${t}: título de ${a.title.length}`);
      assert.ok(a.body.length >= 1 && a.body.length <= 160, `${t}: texto de ${a.body.length}`);
      const c = a.config;
      assert.ok(c.max_per_30d >= 1 && c.max_per_30d <= 4);
      if (c.cycle_days !== undefined) assert.ok(c.cycle_days >= 7 && c.cycle_days <= 180);
      if (c.inactive_days !== undefined) assert.ok(c.inactive_days >= 14 && c.inactive_days <= 365);
    }
  }
  for (const n of avisosBase.DIAS_VOLVER) assert.ok(n >= 7 && n <= 180);
  for (const n of avisosBase.DIAS_EXTRANAMOS) assert.ok(n >= 14 && n <= 365);
  assert.equal(avisosBase.avisoDeFabrica('welcome', { negocio: 'X', club: 'Club X', premio: 'Corte gratis' }).body, 'Cada visita suma para tu corte gratis.');
});

test('página pública: sin ningún botón destacado, el primero sale con el color', () => {
  const base = { nombre: 'Vendemia', color: '#F76D31', estilo: { plantilla: 'clasica' }, redes: [] };
  const clases = (html) => [...html.matchAll(/class="(bt [^"]*)"/g)].map((m) => m[1].includes('bt--dest'));
  const tres = [
    { tipo: 'whatsapp', label: 'Escríbenos', url: 'https://wa.me/51947144701' },
    { tipo: 'web', label: 'Web', url: 'https://a.pe' },
    { tipo: 'reservar', label: 'Agenda', url: 'https://b.pe' },
  ];
  assert.deepEqual(clases(pagina.htmlPagina({ ...base, botones: tres })), [true, false, false]);
  const marcado = tres.map((b, i) => ({ ...b, destacado: i === 2 }));
  assert.deepEqual(clases(pagina.htmlPagina({ ...base, botones: marcado })), [false, false, true], 'si el dueño marca uno, manda su marca');
});

test('cada visita se llama: «Otro…», plural, género y la sugerencia por tipo de negocio', () => {
  const t = jiti('../dominio/tarjetaOpciones.ts');
  assert.equal(t.pluralDe('Lavado'), 'Lavados');
  assert.equal(t.pluralDe('Sesión'), 'Sesiones');
  assert.equal(t.pluralDe('Luz'), 'Luces');
  assert.equal(t.pluralDe('Masaje'), 'Masajes');
  assert.equal(t.articuloDe('Sesión'), 'una');
  assert.equal(t.articuloDe('Lavado'), 'un');
  assert.equal(t.articuloDe('Día'), 'un');
  const propio = t.nombreVisita('otro', 'Spa Luna', null, { visita_una: 'sesión', visita_varias: '' });
  assert.deepEqual(propio, { id: 'otro', art: 'una', una: 'Sesión', titulo: 'Tus últimas sesiones' });
  assert.equal(t.nombreVisita('otro', 'Autos Lima', null, { visita_una: 'Lavado', visita_varias: 'lavados' }).titulo, 'Tus últimos lavados');
  // «Otro…» sin palabra: vuelve a la sugerencia, nunca un título vacío.
  assert.equal(t.nombreVisita('otro', 'Barbería Centro', null, { visita_una: '  ' }).id, 'cortes');
  // Sin pista en el nombre: el tipo de negocio del panel decide.
  assert.equal(t.sugerirNombreVisita('Kallpa', null, 'recurring_appointment'), 'clases');
  assert.equal(t.sugerirNombreVisita('Piel Futbolera', null, 'ecommerce'), 'compras');
  assert.equal(t.sugerirNombreVisita('Barbería Kallpa', null, 'recurring_appointment'), 'cortes', 'el nombre manda');
  assert.equal(t.sugerirNombreVisita('Mara', null, 'appointment'), 'visitas');
});

test('el vale de «Regala una visita» se lee con cualquier color de marca y de cupón', () => {
  const v = jiti('../dominio/valeColores.ts');
  for (const marca of ['#FFFFFF', '#000000', '#FFE600', '#0E7C86', '#E5484D', '#C9F2D0']) {
    for (const color of [...v.COLORES_VALE.map((c) => c.id), '#FFD700', '#101010', '#8899AA']) {
      const p = v.paletaVale(marca, color);
      assert.ok(v.contraste(p.acento, p.papel) >= 4.5, `${marca} con ${color}: el regalo no se lee`);
    }
  }
  assert.equal(v.colorValeValido('url(x)'), v.colorValeValido(undefined), 'un color inventado vuelve al de siempre');
});

test('el premio en el cobro: cuánto baja el ticket, o cuándo hay que preguntar (datos 0039)', () => {
  const { descuentoDe, partesDelPremio, solesJustos } = jiti('../../../lib/panel/premioEnCobro.ts');
  const corte = { id: 'corte', nombre: 'Corte clásico', precio: 20, producto: false };
  const nino = { id: 'nino', nombre: 'Corte niño', precio: 15, producto: false };
  const barba = { id: 'barba', nombre: 'Barba', precio: 10, producto: false };
  const cera = { id: 'cera', nombre: 'Cera', precio: 30, producto: true };
  const con = (descripcion, lineas, extra = {}, falta) => descuentoDe({ premio: { id: 'p', descripcion, vence: null, quien: 'Luis' }, ...extra }, lineas, falta);

  assert.deepEqual(partesDelPremio('S/ 10 de descuento · regalo de Diego'), { que: 'S/ 10 de descuento', de: 'Diego' });
  assert.deepEqual(con('S/ 10 de descuento · regalo de Diego', [corte, cera]), { monto: 10 });
  assert.deepEqual(con('S/ 12.50 de descuento', [barba]), { monto: 10 }, 'nunca más que el ticket');
  assert.deepEqual(con('20 % de descuento', [corte, barba, cera]), { monto: 6 }, 'solo los servicios');
  assert.deepEqual(con('50 % de descuento', [cera]), { monto: 15 }, 'solo productos: sobre ellos');
  assert.deepEqual(con('50 % de descuento', [corte, barba], {}, 8), { monto: 8 }, 'con una seña, lo que falta');
  assert.deepEqual(con('Corte gratis', [corte, barba]), { monto: 20, linea: 'corte' });
  assert.deepEqual(con('Corte clásico', [nino, corte]), { monto: 20, linea: 'corte' }, 'el nombre exacto manda');
  assert.equal(con('Corte gratis', [corte, nino]), null, 'dos cortes distintos: se pregunta');
  assert.deepEqual(con('Corte gratis', [corte, nino], { linea: 'nino' }), { monto: 15, linea: 'nino' });
  assert.equal(con('Corte gratis', [barba]), null, 'lo que no está en el ticket no se inventa');
  assert.equal(con('Corte gratis', [barba], { linea: 'corte' }), null, 'se quitó lo que salía gratis');
  assert.equal(con('Bebida gratis', [corte]), null);
  assert.deepEqual(con('Bebida gratis', [corte], { aparte: true }), { monto: 0 });
  assert.equal(solesJustos(12.5), 'S/ 12.50');
  assert.equal(solesJustos(40), 'S/ 40');
});
