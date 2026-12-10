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
2. **Páginas e Instagram**: tipo de token **User access token**, permisos `pages_show_list`,
   `pages_manage_metadata`, `pages_messaging`, `instagram_basic`, `instagram_manage_messages`,
   `business_management`. Su ID va a `NEXT_PUBLIC_META_CONFIG_PAGINAS`.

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
`instagram_manage_messages`, `business_management`.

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

Correr `modules/canales-meta/sql/0001_canales_meta.sql` en el SQL Editor de Supabase. Probada en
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
