# Configurar la app de Meta para WhatsApp oficial, Instagram y Messenger

Lo que hay que hacer en Meta y en Vercel para que funcione `modules/canales-meta` (10-dic-2026).
El código ya está; **sin estos pasos el botón del panel dice «Todavía no está disponible».**

## El camino crítico: la revisión de Meta

Para conectar el WhatsApp de **otro negocio** (Saray), la app necesita **acceso avanzado** a
`whatsapp_business_management` y `whatsapp_business_messaging`, que solo da la **revisión de la app
(App Review)**, y después la **verificación de acceso como Tech Provider**. Sin eso, las llamadas a
la cuenta del cliente fallan con el error 200 y los permisos no aparecen en la ventana de alta. La
coexistencia, además, **solo** la pueden ofrecer los Tech Providers.

La revisión tarda de días a semanas y no depende de nosotros. **Mandarla hoy.** El contrato ya dice
que la puesta en marcha de los canales queda sujeta a la aprobación de Meta.

**Plan B mientras tanto:** Saray arranca con el WhatsApp por Baileys (QR, como hoy) y pasa a la API
en cuanto Meta apruebe. Instagram y Messenger esperan a la revisión.

## 1. La app

En developers.facebook.com, una app de tipo **Business** del portafolio de Vendemia (Kallpa), con
el **negocio verificado**. Añadir los productos:

- **WhatsApp**
- **Facebook Login for Business**
- **Messenger**
- **Instagram** (la API de Instagram con inicio de sesión de Facebook)
- **Webhooks**

En **Facebook Login for Business › Settings**:
- «Login with the JavaScript SDK»: **Sí**.
- «Allowed Domains for the JavaScript SDK»: el dominio del panel (`vendemias.com` y `www.vendemias.com`).

## 2. Las dos configuraciones (Facebook Login for Business › Configurations)

1. **WhatsApp Embedded Signup**: plantilla «WhatsApp Embedded Signup», permisos
   `whatsapp_business_management`, `whatsapp_business_messaging`. Su **Configuration ID** va a
   `NEXT_PUBLIC_META_CONFIG_WHATSAPP`.
2. **Páginas e Instagram**: variación «General», tipo de token **User access token**, activos
   **Páginas** y **Cuentas de Instagram**, permisos `pages_show_list`, `pages_manage_metadata`,
   `pages_messaging`, `instagram_basic`, `instagram_manage_messages`. Su ID va a
   `NEXT_PUBLIC_META_CONFIG_PAGINAS`. Sin `business_management`: no se usa y pedir de más es
   motivo de rechazo (28-dic).

## 3. Webhooks

URL: `https://vendemias.com/api/meta/webhook` (sin `www`: el `www` redirige al dominio sin `www`
y Meta no sigue redirecciones).
Verify token: el valor de `META_WEBHOOK_VERIFY_TOKEN`.

Suscribir estos campos:

| Objeto | Campos |
|---|---|
| WhatsApp Business Account | `messages`, `smb_message_echoes`, `history`, `smb_app_state_sync`, `account_update`, `message_template_status_update`, `template_category_update` (y `edit`/`revoke` si aparecen) |
| Page | `messages`, `messaging_postbacks`, `message_echoes`, `messaging_referrals`, `message_reads` |
| Instagram | `messages`, `messaging_postbacks`, `message_reactions`, `messaging_seen`, `messaging_referral` |

## 4. App Review (acceso avanzado)

Pedir acceso avanzado para: `whatsapp_business_management`, `whatsapp_business_messaging`,
`pages_show_list`, `pages_manage_metadata`, `pages_messaging`, `instagram_basic`,
`instagram_manage_messages` (la primera solicitud llevó solo los de WhatsApp: §4.2; la segunda, §4.3).

Cada permiso pide un **video** corto. Se graba con el panel en producción y un número propio
conectado (Configuración › WhatsApp oficial). Los dos de WhatsApp, como los pide Meta:

1. **`whatsapp_business_messaging`**: «un mensaje enviándose desde tu app a un número de WhatsApp,
   con la app enviando y WhatsApp (web o celular) recibiéndolo». En pantalla dividida: el panel a un
   lado, WhatsApp Web del celular que recibe al otro. Configuración › «Enviar un mensaje de prueba»
   → número → Enviar → el mensaje aparece en WhatsApp. (Para «Mi texto», escribir antes «hola»
   desde ese celular al número conectado; si no, usar «hello_world».)
2. **`whatsapp_business_management`**: «la creación de una plantilla de mensaje». Configuración ›
   las plantillas en «Sin pedir» → «Pedir aprobación» → pasan a «En revisión». (Al conectar ya no
   se piden solas, justamente para que se vea este paso.) Opcional: abrir WhatsApp Manager ›
   Plantillas y mostrar que aparecen ahí.

Los de Instagram y Messenger: «Conectar Instagram y Messenger» → elegir página → un mensaje que
entra y su respuesta.

Aprobada la revisión: **Access Verification** como Tech Provider (en el panel de la app).

### 4.1 Por qué no se puede conectar un WhatsApp Business antes de la revisión (17-dic)

Al poner un número que ya está en la app WhatsApp Business, Meta corta con **#3441107** («La app de
este socio aún no se configuró para conectar números de la app de WhatsApp Business»). Su solución
oficial: acceso avanzado a los dos permisos de WhatsApp **por App Review**. Ni ser Evaluador ni el
modo desarrollo lo saltan. El número de prueba de Meta tampoco sirve (no se verifica en Embedded
Signup, #3441083).

Por eso **los videos se graban con un número que no esté en ningún WhatsApp** (un chip nuevo, o el
«número virtual» de Meta, que tarda hasta 5 días): en el panel, marcar «Es un número nuevo que no
usaré en la app WhatsApp Business» y verificar por SMS. Aprobada la revisión, el 947144701 y los
clientes (Saray) entran por coexistencia.

### 4.2 La primera solicitud: solo los dos permisos de WhatsApp

El alta de WhatsApp solo llama a `oauth/access_token`, `{waba}/phone_numbers`,
`{waba}/subscribed_apps`, `{numero}/register`, `{waba}/message_templates` y `{numero}/messages`:
basta con `whatsapp_business_management` y `whatsapp_business_messaging`. Los de páginas e
Instagram van en otra solicitud cuando exista su configuración: pedirlos sin poder mostrarlos
arriesga rechazos y demora.

Antes de enviar, en la app:
- **Settings › Basic**: ícono 1024×1024, categoría (Business and pages / Messaging), correo de
  contacto, y las tres URLs: `https://vendemias.com/privacidad`, `https://vendemias.com/terminos`,
  `https://vendemias.com/eliminacion-de-datos` (las tres responden 200, comprobado el 17-dic).
- **Verificación del negocio** de Kallpa en el portafolio: completada (sin eso no deja enviar).
- **Webhooks** (WhatsApp › Configuration): los campos de §3, en especial `account_update`,
  `history`, `smb_app_state_sync` y `smb_message_echoes` (los exige la coexistencia). El
  receptor guarda cualquier campo (`meta_srv_eventos`), así que no hace falta código nuevo.

**Textos para pegar** (en inglés; los revisores leen inglés):

*whatsapp_business_messaging — How will your app use this permission?*

> Vendemia is a SaaS for small businesses in Peru (barbershops, salons, sports venues). Each
> business connects its own WhatsApp Business number to Vendemia through Embedded Signup. We use
> whatsapp_business_messaging to send and receive messages on that number on the business's behalf:
> replies to customers who wrote first (appointment confirmations, prices, booking links) and,
> outside the 24-hour window, only approved templates such as appointment reminders. Messages are
> shown in the business's inbox inside the Vendemia panel, where the owner or their staff answer.
> We do not send unsolicited marketing on our own behalf, and each business only sees the
> conversations of its own number.

*whatsapp_business_management — How will your app use this permission?*

> After a business finishes Embedded Signup, we use whatsapp_business_management to read the phone
> number it shared (status and quality), subscribe our app to its WhatsApp Business Account
> webhooks, register the number on the Cloud API, and manage its message templates: the business
> creates templates from the Vendemia panel (for example, appointment reminders), submits them for
> approval and sees their status (pending, approved, rejected). We never create or modify assets the
> business did not share with us, and the business can disconnect at any time from the panel.

*Instrucciones para el revisor (Step-by-step instructions)*

> 1. Go to https://vendemias.com/panel and log in (test account below).
> 2. Open Configuración → "WhatsApp oficial, Instagram y Messenger" → "Conectar WhatsApp" and complete Embedded Signup with a
>    business portfolio and phone number.
> 3. Once connected, the card shows the number. Use "Enviar un mensaje de prueba" to send a message
>    to any WhatsApp number (whatsapp_business_messaging).
> 4. In the same card, the templates list shows "Pedir aprobación"; pressing it submits the templates
>    to Meta and they move to "En revisión" (whatsapp_business_management).
> The screencasts show the full flow with a real number.

Si se da una cuenta de prueba, crear un usuario del panel solo para Meta (no el del dueño) y
ponerlo en el campo de credenciales; si no, dejar claro que los videos muestran el flujo completo.

*Data handling (preguntas de tratamiento de datos)*: encargados = Meta (API), el proveedor de IA de
la asistente, Supabase (base de datos y archivos) y Vercel (alojamiento); responsable = Kallpa
Triatlón S.A.C. (Perú); no se venden datos ni se usan para publicidad; el negocio pide la
eliminación en `/eliminacion-de-datos`. Debe coincidir con `/privacidad` (lib/legal.ts).

### 4.3 La segunda solicitud: Instagram y Messenger (28-dic)

La primera (WhatsApp) se aprobó el 23-dic. Esta pide 5 permisos y nada más:

| Permiso | Para qué lo usa el código (modules/canales-meta/servidor/rutas.ts) |
|---|---|
| `pages_show_list` | `me/accounts`: la lista de páginas para que el dueño elija la de su negocio |
| `pages_manage_metadata` | `{page}/subscribed_apps` (POST al conectar, DELETE al desconectar): que los mensajes lleguen al webhook |
| `pages_messaging` | recibir los mensajes de la página y contestar con `{page}/messages` |
| `instagram_basic` | leer el Instagram profesional vinculado a la página (`instagram_business_account{id,username}`) |
| `instagram_manage_messages` | recibir los mensajes directos de ese Instagram y contestar con `{page}/messages` |

No se leen nombres ni fotos de perfil (en Messenger eso exige «Business Asset User Profile
Access», otra revisión): en la bandeja sale «Cliente ···1234».

**Antes de mandarla:**
1. Una **página de Facebook** de Vendemia y un **Instagram profesional** vinculado a ella. En la app de
   Instagram: Configuración › Mensajes y respuestas a historias › Controles de mensajes ›
   Herramientas conectadas › **Permitir acceso a los mensajes**.
2. En la app de Meta, los productos **Messenger** e **Instagram** (API con inicio de sesión de Facebook).
3. La configuración 2.2 creada, su ID en Vercel (`NEXT_PUBLIC_META_CONFIG_PAGINAS`) y desplegado.
4. Webhooks de **Page** e **Instagram** con la misma URL y los campos de §3.
5. `modules/canales-meta/sql/0002_bandeja_paginas.sql` corrida (la bandeja).
6. La página conectada en el negocio de la cuenta del revisor (`unicos`), para que el revisor la vea.

**El video** (uno solo, se sube en los 5 permisos; sin audio está bien):
1. Panel › Configuración › «WhatsApp oficial, Instagram y Messenger» › **Conectar Instagram y
   Messenger** → la ventana de Meta con los permisos → elegir la página y el Instagram → en el
   panel, «¿Cuál es la página del negocio?» → Conectar → queda «Messenger · página» e «Instagram · @usuario».
2. Desde otro celular, un mensaje a la página por **Messenger** → abrir «Mensajes de Instagram y
   Messenger» en el panel → aparece → escribir la respuesta → Responder → se ve llegar en Messenger.
3. Lo mismo por **Instagram Direct**.

**Textos** (en inglés, uno por permiso):

> **pages_show_list** — Vendemia is a customer-service and sales assistant for small businesses in Peru. When a business owner connects Messenger and Instagram from Settings → "WhatsApp oficial, Instagram y Messenger" → "Conectar Instagram y Messenger", we call GET /me/accounts to list the Facebook Pages they manage, so they can choose the Page of their business. We only read the Page id, name, the Page access token and the linked Instagram account. The list is shown once and is not stored; only the chosen Page is saved.

> **pages_manage_metadata** — After the business owner chooses their Page, we call POST /{page-id}/subscribed_apps so that messages sent to that Page (and to its linked Instagram account) are delivered to our webhook. When the owner presses "Desconectar", we call DELETE /{page-id}/subscribed_apps. We do not change any other Page setting.

> **pages_messaging** — Customers of the business write to its Facebook Page on Messenger. Vendemia receives those messages through the webhook and shows them in the business panel (Settings → "Mensajes de Instagram y Messenger"), where the business replies with POST /{page-id}/messages (messaging_type RESPONSE, within the 24-hour window). The same channel is used by the business's assistant to answer questions about its services, prices and appointments. We never send promotional or unsolicited messages.

> **instagram_basic** — When the business connects its Page, we read the Instagram professional account linked to it (instagram_business_account id and username) to show the owner which Instagram account is connected and to route its Direct messages to the right business. We do not read media, followers or any other profile data.

> **instagram_manage_messages** — Customers of the business send Direct messages to its Instagram professional account. Vendemia receives them through the webhook and shows them in the business panel (Settings → "Mensajes de Instagram y Messenger"), where the business replies with POST /{page-id}/messages using the customer's Instagram-scoped id, within the 24-hour window. We never send unsolicited messages.

**Instrucciones para el revisor:**

> 1. Go to https://vendemias.com/login and sign in with the test account provided (email and password below).
> 2. Open Configuración → "WhatsApp oficial, Instagram y Messenger". The Facebook Page and Instagram account of our test business are already connected (Messenger · page name, Instagram · @username).
> 3. To test messaging: send a message to that Page on Messenger, or a Direct message to that Instagram account, from any account. Open "Mensajes de Instagram y Messenger" in the same card: the message appears within 25 seconds (or press the refresh icon). Type a reply and press "Responder"; it arrives in Messenger / Instagram.
> 4. To see the connection flow, press "Cambiar o añadir": the Facebook Login for Business dialog opens, the user grants the permissions and chooses a Page; the panel then asks which Page belongs to the business.

## 5. Variables

**Vercel** (Production):

| Variable | Valor |
|---|---|
| `META_APP_ID` y `NEXT_PUBLIC_META_APP_ID` | el ID de la app (el mismo en las dos) |
| `META_APP_SECRET` | App Secret (Settings › Basic) |
| `META_WEBHOOK_VERIFY_TOKEN` | una cadena larga al azar |
| `META_CLAVE_TOKENS` | otra cadena al azar de **32 caracteres o más** |
| `NEXT_PUBLIC_META_CONFIG_WHATSAPP` | Configuration ID del paso 2.1 |
| `NEXT_PUBLIC_META_CONFIG_PAGINAS` | Configuration ID del paso 2.2 |

**Bot** (`.env`): `META_CLAVE_TOKENS` con **el mismo valor** que en Vercel. Si se cambia, todos los
negocios tienen que volver a conectar.

Las `NEXT_PUBLIC_` se leen al compilar: después de ponerlas, **volver a desplegar**.

## 6. La base

Correr `modules/canales-meta/sql/0001_canales_meta.sql` en el SQL Editor de Supabase (ya está, 17-dic)
y `0002_bandeja_paginas.sql` (la bandeja de Instagram y Messenger, 28-dic). Probada en
PGlite (`sql/tests/pruebas_0001_pglite.mjs`, 24 comprobaciones).

## 7. Lo que tiene que tener el negocio (Saray)

- Una cuenta de Facebook que administre su portafolio de negocio (o que lo cree en la ventana).
- El celular con **WhatsApp Business 2.24.17 o más nuevo**, con el número que usan hoy. **No**
  desinstalarlo ni darlo de baja: la coexistencia necesita que siga registrado en la app.
- Un **método de pago** en su WhatsApp Manager para las plantillas (lo paga BC, como dice el contrato).
- Para Instagram: cuenta **profesional** vinculada a la página de Facebook del negocio.
- Antes de conectar, confirmar en la ventana de Meta que Perú admite la coexistencia (Meta no
  publica una lista completa de países; los excluidos conocidos son UE/EEE, Reino Unido, Australia,
  Japón, Filipinas, Rusia, Corea del Sur y Turquía).

Avisarle a Saray antes de conectar lo que cambia con la coexistencia (según Meta): las listas de
difusión quedan de solo lectura y se desactivan los mensajes temporales y los de «ver una vez».
Grupos, llamadas, estados y catálogo no pasan por la API: siguen solo en el celular.
