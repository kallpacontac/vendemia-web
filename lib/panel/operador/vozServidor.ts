/**
 * La voz de Mia cuando el navegador no sabe dictar (Firefox, el iPhone con el
 * panel instalado): el audio llega aquí y vuelve como texto. Ver useDictado.ts.
 *
 * Con Gemini, como «Sugerir respuesta» y el lector de comprobantes: Claude no
 * escucha audio. Sin GEMINI_API_KEY no hay voz por este camino (el dictado del
 * navegador sigue funcionando donde existe).
 *
 * ⚠️ Ni el audio ni el texto van al log: es lo que el dueño dice de su negocio.
 */
import 'server-only';
import { GoogleGenAI } from '@google/genai';
import { log } from '@/modules/fideliza/servidor/http';

export const puedeTranscribir = (): boolean => Boolean(process.env.GEMINI_API_KEY);

/** ~2 minutos a la calidad de la grabadora del panel caben con holgura. */
export const MAX_AUDIO_BYTES = 4_000_000;

/** Lo que manda MediaRecorder: Chrome webm/ogg, Safari mp4. Sin «;codecs=…». */
export function tipoDeAudio(contentType: string | null): string | null {
  const base = String(contentType ?? '').split(';')[0].trim().toLowerCase();
  return /^audio\/(webm|ogg|mp4|mpeg|aac|wav|x-m4a|m4a)$/.test(base) ? base : null;
}

const PIDE =
  'Transcribe este audio palabra por palabra, en español (Perú). Es el dueño de un negocio dictando pendientes o preguntas. ' +
  'Devuelve SOLO el texto dicho, con puntuación normal. No añadas nada, no resumas, no contestes lo que pide. Si no se entiende nada, devuelve vacío.';

export async function transcribir(audio: ArrayBuffer, tipo: string): Promise<string | null> {
  try {
    const ia = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY, httpOptions: { timeout: 30_000 } });
    const r = await ia.models.generateContent({
      // Como el resto del proyecto: 'gemini-flash-latest' sigue al modelo vigente.
      model: process.env.GEMINI_MODELO_VOZ || 'gemini-flash-latest',
      contents: [{ role: 'user', parts: [{ inlineData: { mimeType: tipo, data: Buffer.from(audio).toString('base64') } }, { text: PIDE }] }],
      config: { temperature: 0 },
    });
    return (r.text ?? '').trim();
  } catch (e) {
    const estado = (e as { status?: number })?.status;
    log('mia_voz_error', { tipo: typeof estado === 'number' ? `gemini_${estado}` : 'gemini_otro' });
    return null;
  }
}
