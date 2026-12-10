# Prompt para la sesión del bot: WhatsApp oficial (coexistencia), Instagram y Messenger

Pégalo tal cual. Viene del contrato con BC Group (10-dic-2026): el asesor atiende por la **API oficial
de WhatsApp** sin que el negocio deje la app WhatsApp Business (**coexistencia**), y también por
**Instagram y Messenger**, todo en la misma bandeja. Plazo: 7 días hábiles desde el pago, sujeto a
la aprobación de Meta. **Es lo más urgente que hay.**

**La parte web ya está hecha** (commit de `vendemia-web` con `modules/canales-meta`). Este encargo es
solo el bot: **leer lo que llega, contestar por la API y no romper lo de Baileys.**

---

## 0. Cómo está armado (no cambiarlo)

El bot vive en una máquina sin IP pública: Meta **no le puede llamar**. Por eso:

```
Meta ──webhook──▶ Vercel /api/meta/webhook ──▶ Supabase meta_eventos ──▶ BOT (realtime + barrido)
BOT ─────────────────────────────────────────────▶ graph.facebook.com (envía, marca leído, baja media)
```

- La web comprueba la firma de Meta y guarda cada trozo del webhook en `meta_eventos`. **No contesta
  nada.** Contestar es del bot.
- El dueño conecta sus canales en el panel (Configuración › «WhatsApp oficial, Instagram y Messenger»).
  La web guarda el token cifrado en `canales_meta`. El bot **solo lee** esa tabla.
- Baileys **sigue** para los negocios que no conectaron la API. Un negocio con fila `whatsapp`
  en `canales_meta` (estado ≠ `desconectado`) **no debe** atenderse también por Baileys: dos
  respuestas al mismo cliente. Al arrancar y cada minuto, si una empresa tiene la API conectada,
  su instancia de Baileys no contesta (puede seguir abierta para importar, pero muda).

## 1. Las tablas (Supabase, ya creadas por `modules/canales-meta/sql/0001_canales_meta.sql`)

### `canales_meta` — una fila por canal conectado

| Columna | Qué es |
|---|---|
| `company_id` | la empresa |
| `canal` | `whatsapp` · `instagram` · `messenger` |
| `cuenta_id` | WhatsApp → **phone_number_id** · Messenger → **page_id** · Instagram → **id de la cuenta de IG** |
| `waba_id` | solo WhatsApp |
| `page_id` | Messenger e Instagram (el token es el de esa página) |
| `nombre` | número visible, nombre de la página o `@usuario` |
| `coexistencia` | `true` = el dueño sigue usando la app WhatsApp Business con ese número |
| `token_cifrado` | ver §2. `'borrado'` si se desconectó |
| `estado` | `conectado` · `error` · `desconectado` (ignorar las desconectadas) |
| `detalle` | jsonb: plantillas aprobadas, sincronización pedida, calidad… |
| `error`, `error_at` | el último fallo, lo enseña el panel |

El bot puede **escribir** `estado='error'` + `error` (≤ 300 caracteres) cuando Meta rechaza el token
(código 190) o el número (131031 cuenta bloqueada, etc.), para que el dueño lo vea en el panel. Y
volver a `conectado` con `error=null` cuando un envío salga bien.

### `meta_eventos` — lo que manda Meta, una fila por trozo

| Columna | Qué es |
|---|---|
| `id` | orden de llegada |
| `objeto` | `whatsapp_business_account` · `page` · `instagram` |
| `canal`, `cuenta_id` | como arriba (en el estado de plantillas, `cuenta_id` es el **waba_id**) |
| `company_id` | ya resuelto. **`null` = cuenta de nadie: no tocar** (se borra sola a los 30 días) |
| `campo` | WhatsApp: el `field` (`messages`, `smb_message_echoes`, `history`, `smb_app_state_sync`, `message_template_status_update`, `account_update`…). Messenger/IG: `message`, `echo`, `postback`, `read`, `delivery`, `reaction`, `referral` |
| `payload` | `{ entry_id, time, field, value }`. WhatsApp: `value` es el `value` del change. Messenger/IG: `value` es el evento de `messaging` |
| `procesado_at` | **lo pone el bot** al terminar. Lo procesado se borra a los 7 días |
| `error`, `intentos` | **los pone el bot** si falla (reintentar hasta 5, luego `procesado_at` con el error) |

**Cómo leerla:**
1. Suscripción realtime a `INSERT` en `meta_eventos` (está en la publicación `supabase_realtime`).
2. Barrido de respaldo cada 15 s y al arrancar: `procesado_at is null and company_id is not null
   order by id limit 100`. El realtime se cae; el barrido es la garantía.
3. **Un solo procesador** (el proceso que es dueño de la cola, como el espejo). Procesar en orden de
   `id` por conversación.
4. **Idempotencia:** Meta reintenta y la web ya descarta el trozo idéntico, pero el mismo mensaje
   puede llegar en dos trozos distintos. Deduplicar por id de mensaje (`wamid…` en WhatsApp, `mid`
   en Messenger/IG) antes de pasarlo a Mia.

## 2. El token

Cifrado con AES-256-GCM. Nueva variable en el `.env` del bot: **`META_CLAVE_TOKENS`**, la MISMA que
en Vercel (Alvaro la copia).

```ts
import { createDecipheriv, createHash } from 'node:crypto'
const clave = createHash('sha256').update(process.env.META_CLAVE_TOKENS!, 'utf8').digest()
export function descifrar(guardado: string): string {
  const [v, iv, tag, datos] = guardado.split('.')
  if (v !== 'v1') throw new Error('meta:token_invalido')
  const d = createDecipheriv('aes-256-gcm', clave, Buffer.from(iv, 'base64url'))
  d.setAuthTag(Buffer.from(tag, 'base64url'))
  return Buffer.concat([d.update(Buffer.from(datos, 'base64url')), d.final()]).toString('utf8')
}
```

- WhatsApp: token de usuario de sistema de integración del negocio. **No caduca.**
- Messenger e Instagram: token de **página**. No caduca mientras el dueño no quite el permiso.
- Nunca loguear el token, ni al cifrarlo ni al fallar.
- Versión de la Graph API: `META_GRAPH_VERSION` (por defecto `v27.0`), igual que la web.

## 3. WhatsApp: recibir

`campo = 'messages'`, `payload.value`:
- `value.messages[]` → mensajes del cliente. `from` es el teléfono (`51…`, sin +). Tipos: `text`,
  `image`, `audio` (las notas de voz: `audio.voice = true`), `document`, `video`, `sticker`,
  `location`, `contacts`, `interactive` (respuesta a botón/lista), `button` (botón de plantilla),
  `reaction`, `order`, `unsupported`.
  - **Media:** `GET /{media_id}` con el token → `url` (dura 5 min) → `GET url` con el mismo
    `Authorization: Bearer` → bytes. Mismo destino que hoy (Cloudinary, `chat-media.service`).
  - `context.id` = responde a un mensaje nuestro (sirve para el portero y para «responde BAJA»).
  - `value.contacts[0].profile.name` = nombre de perfil (como el pushName de Baileys).
- `value.statuses[]` → `sent` / `delivered` / `read` / `failed` de lo que mandamos. Si `failed`,
  guardar `errors[0].code` y `title` en el mensaje. Códigos que importan:
  - `131047` → pasaron 24 h: había que mandar plantilla (§5).
  - `131026` → el número no puede recibir.
  - `131049` → Meta no lo entregó para cuidar la experiencia del usuario (límite de marketing).
  - `130472` → el usuario está en un experimento de Meta y no recibe marketing.
  - `131056` → demasiados mensajes seguidos al mismo usuario: esperar.
- Al recibir: **marcar como leído** y mostrar «escribiendo…» mientras Mia piensa, en una sola llamada:
  `POST /{phone_number_id}/messages` `{ messaging_product:'whatsapp', status:'read', message_id, typing_indicator:{ type:'text' } }`.

### Coexistencia (lo nuevo de verdad)

Con coexistencia, el dueño **sigue escribiendo desde la app WhatsApp Business** de su celular. Meta
nos manda eso como:

- `campo = 'smb_message_echoes'` → `value.message_echoes[]`: lo que el dueño o su equipo mandó desde
  la app. **Es exactamente el «escrito a mano» de hoy** (`escrito-a-mano.service`): guardarlo en la
  conversación como mensaje del negocio y **pausar a Mia** con esa conversación como ya se hace en
  Baileys cuando el dueño escribe. Nunca contestarlo.
- `campo = 'history'` → el historial de los últimos 6 meses de la app, en lotes, **solo una vez**
  tras conectar (lo pide la web al conectar). Importarlo como `historial-al-vincular.service`
  (mensajes viejos, sin despertar a Mia ni contar consumo). Puede tardar horas y llegar en muchos lotes;
  `value.history[].metadata.phase` y `progress` dicen por dónde va. Si el dueño no aceptó compartir
  el historial llega un error 2593109: solo apuntarlo.
- `campo = 'smb_app_state_sync'` → los contactos de la app (nombre ↔ teléfono). Rellenar el nombre de
  los leads que no lo tengan; no crear leads nuevos por esto.
- Los mensajes que Mia manda por la API **también aparecen en la app** del dueño. No hace falta nada.
- Límite de la coexistencia: **20 mensajes por segundo** por número. Con el ritmo de hoy no se llega.

## 4. WhatsApp: enviar

`POST https://graph.facebook.com/{v}/{phone_number_id}/messages`, `Authorization: Bearer <token>`:

```json
{ "messaging_product": "whatsapp", "recipient_type": "individual", "to": "51987654321",
  "type": "text", "text": { "body": "…", "preview_url": true } }
```

- Imagen/documento/audio: `type:'image'` con `image:{ link }` (URL pública de Cloudinary) o subir
  primero a `/{phone_number_id}/media`. Nota de voz de Mia (`voice/send.ts`): `type:'audio'`,
  **OGG/Opus**, mono, para que salga como nota de voz.
- Responder citando: `context:{ message_id }`.
- Guardar el `messages[0].id` (`wamid…`) que devuelve: con él llegan los `statuses`.
- **Ventana de 24 h:** solo se puede mandar texto libre si el cliente escribió en las últimas 24 h
  (desde SU último mensaje, no desde el nuestro). Fuera de la ventana, **solo plantilla** (§5). Llevar
  `ultimo_entrante_at` por conversación y decidir antes de mandar, no esperar al error 131047.
- Mandar al dueño (avisos de reserva, resumen, Mia Gerente): es otra conversación con la misma
  regla. Si el dueño no escribió al número en 24 h, el aviso va por push/correo como hoy, no por aquí.

## 5. Plantillas (lo proactivo)

La web pide a Meta estas cuatro al conectar (`modules/canales-meta/dominio/plantillas.ts`). Idioma
`es`. Usarlas **por nombre** y con los parámetros **en este orden**:

| Nombre | Para | Parámetros del cuerpo |
|---|---|---|
| `vendemia_recordatorio_cita` | recordatorio antes de la cita | 1 nombre · 2 servicio · 3 negocio · 4 día y hora |
| `vendemia_confirmacion_cita` | cita confirmada/pagada | 1 nombre · 2 servicio · 3 negocio · 4 día y hora |
| `vendemia_te_toca_volver` | recordatorio de mantenimiento (fideliza 0046–0050) | 1 nombre · 2 tiempo («6 semanas») · 3 servicio · 4 negocio |
| `vendemia_retomar_consulta` | retomar una conversación pasadas 24 h | 1 nombre · 2 negocio · 3 tema |

```json
{ "messaging_product":"whatsapp", "to":"51…", "type":"template",
  "template": { "name":"vendemia_recordatorio_cita", "language":{ "code":"es" },
    "components":[{ "type":"body", "parameters":[
      {"type":"text","text":"María"},{"type":"text","text":"corte y color"},
      {"type":"text","text":"Saray"},{"type":"text","text":"sábado 13 a las 4:00 p. m."}]}]}}
```

- Antes de usar una, mirar `canales_meta.detalle.plantillas[nombre] === 'APPROVED'`. Si no está
  aprobada, el envío por WhatsApp se salta y el recordatorio va por los otros canales (tarjeta,
  correo) como hoy. Nunca caer a Baileys para un negocio con la API conectada.
- `campo = 'message_template_status_update'` → actualizar `detalle.plantillas[nombre]` con el
  `event` (`APPROVED`, `REJECTED`, `PAUSED`, `DISABLED`). Y `template_category_update` → si Meta la
  pasa a `MARKETING`, apuntarlo (cuesta más, ver §8).
- **Una plantilla abre la ventana:** si el cliente contesta, vuelven a valer 24 h de texto libre.
- Ningún parámetro puede llevar saltos de línea, tabuladores ni más de 4 espacios seguidos.
- Lo que hoy hace el número **dedicado de avisos** (`src/avisos/`) para un negocio con la API conectada
  se manda por SU número con estas plantillas, no por el dedicado.

## 6. Instagram y Messenger

Mismo token (el de la página) para los dos. `payload.value` es el evento de `messaging`:

```json
{ "sender":{"id":"<PSID o IGSID>"}, "recipient":{"id":"<page o ig id>"}, "timestamp":…,
  "message":{ "mid":"…", "text":"hola", "attachments":[{ "type":"image", "payload":{"url":"…"} }] } }
```

- **El cliente no tiene teléfono**, tiene un id por página (PSID) o por cuenta (IGSID). El lead se
  identifica por `canal + sender.id`. El nombre: Messenger `GET /{psid}?fields=first_name,last_name`;
  Instagram `GET /{igsid}?fields=name,username`. Si da el teléfono en la conversación, unirlo al lead
  de WhatsApp como se unen hoy los datos dichos.
- `campo = 'echo'` (`message.is_echo`): lo mandó la página, desde Meta Business Suite o la app de
  Instagram → mismo trato que `smb_message_echoes` (escrito a mano, pausar a Mia). Ojo: **nuestros
  propios envíos también vuelven como echo**: ignorar los que tengan un `mid` que mandamos nosotros
  (o `app_id` = el de nuestra app).
- `postback` = botón pulsado; `referral` = viene de un anuncio o enlace (`ref`, `ad_id`): guardarlo en
  el lead como origen; `read`/`delivery` = estados.
- **Enviar:**
  - Messenger: `POST /{page_id}/messages` `{ recipient:{id}, messaging_type:'RESPONSE', message:{ text } }`
  - Instagram: `POST /{page_id}/messages` con el **mismo** formato (el `recipient.id` es el IGSID).
  - Adjuntos: `message:{ attachment:{ type:'image'|'audio'|'file'|'video', payload:{ url, is_reusable:true } } }`.
  - Marcar leído / escribiendo: `{ recipient:{id}, sender_action:'mark_seen' }` y `'typing_on'`.
- **Ventana:** 24 h desde el último mensaje del cliente, igual que WhatsApp. Fuera de ella, solo
  `messaging_type:'MESSAGE_TAG'` + `tag:'HUMAN_AGENT'` (7 días, **solo si contesta una persona**, no
  Mia). Mia no escribe primero por Instagram ni Messenger: ni recordatorios ni campañas.
- Instagram: texto hasta 1.000 caracteres; Messenger hasta 2.000. Partir si hace falta.
- Notas de voz de Mia: en Instagram/Messenger mandar como `audio` (mp4/aac); si falla, texto.

## 7. La bandeja y el CRM

- Cada conversación lleva su **canal** (`whatsapp_api`, `instagram`, `messenger`; y `whatsapp` para
  Baileys). El panel ya pinta los iconos por canal en el CRM omnicanal (0043/0044): usar los mismos
  valores que ya lee el panel; si no hay columna de canal en la tabla espejada, añadirla y avisar a la
  web con el nombre exacto.
- El dueño contesta desde el panel → el comando que hoy sale por Baileys sale por el canal de esa
  conversación, con las mismas reglas de ventana.
- Mia en `automatico` / `hibrido` / `sin_bot` (modo-atencion): igual en los tres canales.

## 8. Consumo y tope (ya hecho en el bot, solo confirmar)

- Una **conversación** = cliente × día, **en todos los canales juntos** (el tope de BC es 1.000 en
  todos los canales + la extensión). Un cliente que escribe por Instagram y por WhatsApp el mismo día
  son 2 (son ids distintos y no sabemos que es la misma persona), salvo que ya estén unidos en un lead.
- Lo que cobra Meta (plantillas de marketing y utility fuera de ventana) **lo paga el negocio** a Meta
  con su tarjeta en su WhatsApp Manager. No lo descontamos ni lo contamos como consumo nuestro, pero
  sí llevar el número de plantillas enviadas por mes y tipo para enseñarlo en el panel.

## 9. Qué tiene que poder hacer Alvaro para probarlo (criterios de aceptación)

1. Conectar desde el panel un número de prueba con coexistencia → en Supabase aparece la fila en
   `canales_meta` y empiezan a entrar `history` y `smb_app_state_sync` en `meta_eventos`.
2. Escribir al número desde otro celular → Mia contesta por la API (doble check azul en el que
   escribe) y la conversación aparece en el CRM con icono de WhatsApp oficial.
3. Contestar desde la app WhatsApp Business del celular del negocio → Mia se calla en esa
   conversación y el mensaje del dueño aparece en el CRM.
4. Pasadas 24 h sin que el cliente escriba, un recordatorio sale con la plantilla aprobada; si no está
   aprobada, no sale por WhatsApp y queda apuntado por qué.
5. Escribir a la página por Messenger y al Instagram → Mia contesta en los dos y aparecen en el CRM.
6. Desconectar desde el panel → dejan de entrar eventos con `company_id` (llegan `null`) y el bot deja
   de mandar por ese canal.
7. Nada de lo anterior cambia a un negocio que sigue en Baileys.

## 10. Lo que NO hay que hacer

- No exponer ningún puerto del bot ni montar un túnel para el webhook: entra por Vercel.
- No guardar tokens en claro en el SQLite ni en logs.
- No mandar texto libre fuera de la ventana «a ver si pasa»: Meta baja la calidad del número y
  termina limitándolo.
- No escribir primero por Instagram ni Messenger.
- No tocar `canales_meta` más allá de `estado`, `error`, `error_at` y `detalle`.
