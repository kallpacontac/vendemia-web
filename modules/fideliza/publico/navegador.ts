/**
 * 12-dic-2026 · ¿Se abrió la tarjeta en un navegador que no instala ni recibe avisos?
 *
 * En Android, el enlace de WhatsApp se abre en el navegador que el teléfono tenga por defecto. En
 * un Xiaomi es Mi Browser: no ofrece «Instalar» y al activar los avisos falla con «Registration
 * failed - push service error» (Alvaro, con su tarjeta de prueba). Lo mismo pasa en los navegadores
 * dentro de otras apps (Facebook, Instagram…) y en los de otras marcas. Chrome y Samsung Internet sí
 * instalan y reciben avisos.
 *
 * Para esos casos hay un solo botón: «Abrir en Chrome», que abre ESTA misma página en Chrome con un
 * intent de Android. Si Chrome no está, el intent vuelve a la misma dirección.
 */

const RAROS: [RegExp, string][] = [
  [/MiuiBrowser|XiaoMi/i, 'Mi Browser'],
  [/HuaweiBrowser/i, 'el navegador de Huawei'],
  [/HeyTapBrowser|OppoBrowser/i, 'el navegador de Oppo'],
  [/VivoBrowser/i, 'el navegador de Vivo'],
  [/UCBrowser/i, 'UC Browser'],
  [/OPR\/|Opera/i, 'Opera'],
  [/FBAN|FBAV|FB_IAB/i, 'Facebook'],
  [/Instagram/i, 'Instagram'],
  [/TikTok|musical_ly|BytedanceWebview/i, 'TikTok'],
  [/\bLine\//i, 'Line'],
  [/; wv\)/i, 'el navegador de otra app'],
];

/** En Android y fuera de Chrome/Samsung Internet: el nombre del navegador. Si no, null. */
export function navegadorSinApp(ua: string): string | null {
  if (!/Android/i.test(ua)) return null;
  for (const [re, nombre] of RAROS) if (re.test(ua)) return nombre;
  return null;
}

/** La misma página, abierta en Chrome (Android). */
export function enlaceChrome(href: string): string {
  const u = new URL(href);
  return `intent://${u.host}${u.pathname}${u.search}#Intent;scheme=${u.protocol.replace(':', '')};package=com.android.chrome;S.browser_fallback_url=${encodeURIComponent(href)};end`;
}

/** El error del navegador, dicho para el cliente. */
export function errorDeAvisos(e: unknown, sinApp: string | null): string {
  const texto = e instanceof Error ? `${e.name} ${e.message}` : String(e);
  if (/push service|AbortError|not supported|NotSupportedError/i.test(texto)) {
    return sinApp
      ? `${sinApp} no deja recibir avisos. Ábrela en Chrome y actívalos ahí.`
      : 'Tu teléfono no dejó activarlos ahora. Vuelve a intentarlo en un momento.';
  }
  return 'No se pudieron activar los avisos. Vuelve a intentarlo.';
}
