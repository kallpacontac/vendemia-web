# Mia proactiva · la daily y los disparadores

Propuesta del 21-dic-2026, a pedido de Alvaro:

> «Mia debería ser proactiva con las sesiones: una al inicio y otra al término de la jornada, donde se trate lo que se hizo en el día, lo pendiente y los inconvenientes bloqueantes… una daily, o un resumen diario que también puede ser con voz, agendado. Lo otro: que Mia me agende actividades de forma proactiva (OJO, no siempre ni para todos los pasos necesitaríamos IA): triggers que generen post-its, agenda y tareas, conversadas en la daily o comentadas en el chat.»

Se apoya en lo que ya existe: «Mi día» (`/panel/dia`, con «Cerrar el día»; ver `docs/mi-dia-organizar-el-trabajo.md`), los post-its (`asistente_tareas`, avisos 0007), la cola de avisos al celular (`panel_push_events`, despachada cada minuto), el aviso de las 8:00 (`asistente_generar_dia`), los borradores con aprobación (datos 0008), «Lo que quedó» (datos 0053) y el reloj de la base (`pg_cron` + `pg_net` para llamar a rutas con `vendemia_cron_secret`).

## 1. La idea en una línea

**Hechos → reglas → propuestas → apruebas → se hace.** La IA solo entra donde hay texto libre: entender lo que se dicta y redactar un mensaje. Lo demás son reglas sobre datos que ya están en la base.

```
 FUENTES                    MOTOR                         SALIDA                   TÚ
 ───────                    ─────                         ──────                   ──
 mensaje nuevo ──┐
 cita creada/movida ──┤     reglas SQL (sin IA)           propuestas               «Mia sugiere»
 «quedó» cambió ─────┼──►   + IA solo para texto  ──►     (una tabla, sin    ──►   en Mi día, en la
 post-it vencido ────┤      libre (daily, chat)           repetir)                 daily y por push
 la hora (reloj) ────┤                                                              │
 lo que dictas ──────┘                                                              ▼
                                                                                   Aceptar → post-it,
                                                                                   cita, mensaje,
                                                                                   descarte…
```

## 2. Las piezas

### 2.1 Fuentes (los disparadores)

| Fuente | Cómo llega | ¿IA? |
|---|---|---|
| Mensaje nuevo de un cliente | `insert` en `messages` → trigger de Postgres que apunta el evento | No |
| Cita creada, movida o cancelada | trigger en `appointments` | No |
| «Lo que quedó» cambió (`crm_quedo`) | trigger en `crm_quedo`: trae `pendiente_de` y `acordado` ya masticados | La IA ya trabajó al resumir |
| Post-it vencido o sin hacer | el reloj | No |
| La hora: inicio y cierre de la jornada | el reloj (`pg_cron`, cada 15 min mira a quién le toca) | No |
| Lo que dictas en la daily o le dices a Mia | `/api/dia/ordenar` (ya existe) | Sí: separar el texto en cosas por hacer |

### 2.2 El motor: reglas primero

Cada regla es una función SQL pequeña: mira un hecho y, si se cumple, deja una propuesta. Sin IA, sin costo, instantánea y fácil de probar en PGlite. Las primeras:

| # | Cuando… | Mia propone | IA |
|---|---|---|---|
| R1 | «quedó» tiene un **acordado** con fecha y no hay cita en la agenda | Agendar esa demo o cita (fecha y hora ya vienen) | No |
| R2 | «quedó» = **nos toca** y pasaron 2 h hábiles | Post-it «Contestar a X» para hoy | No |
| R3 | Cita o demo mañana | Post-it «Preparar la demo con X» con «Prepárame» | No |
| R4 | «Esperamos al cliente» hace 48 h, sin respuesta | Mensaje de seguimiento para aprobar | Solo para redactarlo (o una plantilla) |
| R5 | 3 seguimientos sin respuesta | Descartarlo (`no_interesa`) | No |
| R6 | Post-it de ayer sin hacer | «¿Pasar a hoy?», dentro de la daily | No |
| R7 | Cliente con próxima visita o mantenimiento vencido (recordatorios 0046–0050) | Aviso o mensaje para aprobar | No |

Lo que se dice en la daily o en el chat («el jueves visito la obra de Ibáñez») no pasa por reglas: lo ordena `/api/dia/ordenar` y sale como post-its para revisar, como ya funciona hoy en «Mi día».

### 2.3 Las propuestas: una sola tabla

`mia_propuestas` (datos 0054, nueva):

- `company_id`, `para` (persona), `tipo` (`postit`, `cita`, `mensaje`, `etapa`, `nota`), `payload` jsonb (lo que se crearía), `motivo` (en una frase: «Aceptó la demo del 22-dic 6 pm y no está agendada»), `origen` (`regla:R1`, `daily`, `chat`), `lead_id`.
- `clave` única (p. ej. `R1:lead123:2026-12-22`): **la misma propuesta no sale dos veces**.
- `estado`: pendiente · aceptada · descartada · vencida. **Si la descartas, no vuelve**: la clave queda marcada.
- `vence_at`: una propuesta de hoy que nadie miró se apaga sola.

Aceptar llama a lo que ya existe: guardar post-it, `crm_etapa_poner`, `useEnviarMensaje`, crear la cita. Los mensajes pueden seguir usando los `borradores` de la 0008 (ya tienen su aprobación y su reloj) y aparecer en la misma lista.

### 2.4 Dónde lo ves

- **«Mia sugiere»** arriba de «Mi día»: tarjetas con el motivo, «Aceptar» y ✕. Con «Aceptar todo» para los post-its; los mensajes, uno por uno.
- **Push** al celular solo para lo urgente (R1, R2), por la cola de avisos que ya existe.
- **Dentro de la daily** (abajo).

## 3. La daily: dos momentos agendados

Cada persona tiene su **jornada** (`mia_jornada`: hora de inicio, hora de cierre, días laborables; por defecto 8:30 y 19:00, lunes a sábado). El reloj, cada 15 min, mira a quién le toca y le manda el push. Al tocarlo se abre «Mi día» en el modo que corresponde.

### Inicio del día (3 minutos)

1. **Lo que trae el día**, ya armado sin IA: citas y demos de hoy, lo atrasado, a quién le toca contestar (de «quedó») y las propuestas de la noche.
2. **«¿Qué 3 a 6 cosas son de hoy?»**: tocas las que van; lo demás se queda en «Más adelante».
3. **«¿Algo más?»** con 🎤: dictas («hoy llamo a Nancy y paso por el banco») y salen post-its (`/api/dia/ordenar`, ya hecho).
4. **Escucharlo**: un botón ▶ que lee el plan en voz alta con la voz del celular (`speechSynthesis`, sin IA y sin costo). Sirve para oírlo manejando.

### Cierre del día (3 minutos)

1. **Lo que hiciste**, armado solo con hechos: post-its hechos, mensajes enviados, citas atendidas, cobros y contactos nuevos. Sin escribir nada.
2. **Lo que quedó**, con casilla «pasar a mañana» (ya está en «Cerrar el día»).
3. **«¿Qué te trabó hoy?»** con 🎤 o por escrito. La IA saca de ahí los **bloqueos** y, si hay algo por hacer, propone post-its («falta que el proveedor mande el precio» → post-it «Llamar al proveedor por el precio» para mañana).
4. Se guarda el **parte del día** (`mia_parte`: fecha, hecho[], pendiente[], bloqueos[], resumen de una línea). Es lo que la daily de mañana trae arriba: «Ayer te trabó X: ¿se resolvió?».

### Con equipo (después)

El cierre de cada persona llega resumido al dueño: quién hizo qué, qué quedó y qué los traba (como Geekbot). Se asigna un post-it a otra persona y le aparece en su «Mi día».

### Si prefieres «una vez al día»

Basta con un solo momento: el cierre lleva también el plan de mañana. La jornada lo permite: `inicio = null`.

## 4. Dónde corre cada cosa

| Qué | Dónde | Por qué |
|---|---|---|
| Reglas R1–R7 | Funciones SQL; triggers (eventos) y `pg_cron` (tiempo) | Sin servidor que mantener, transaccional, se prueba en PGlite |
| Push de la daily | `pg_cron` cada 15 min → `panel_push_events` → `/api/avisos/despachar` (ya existe) | Misma vía que todos los avisos |
| «Quedó» al llegar mensajes, sin nadie mirando | `pg_cron` → `pg_net` → `/api/crm/quedo/lote` con `vendemia_cron_secret` | Hoy «quedó» se genera al abrir el chat; para que R1/R2 salten solos tiene que generarse en el servidor. Hace falta una RPC `*_srv_*` para leer mensajes con la clave del servidor |
| Ordenar lo dictado, redactar mensajes, sacar bloqueos | Rutas de Vercel con Haiku | Lo único que necesita IA |
| Voz | Dictado del navegador o del teclado y `speechSynthesis` | Sin IA (decisión del 19-dic) |
| Enviar mensajes | Cola del bot (`send_message`) | Igual que el chat; sin bot, quedan en cola |

## 5. Fases

1. **La daily sin IA nueva**: `mia_jornada` + push de inicio y cierre + «Lo que trae el día» + «Lo que hiciste» con hechos + `mia_parte` + ▶ escuchar. Apoyado en «Mi día».
2. **Propuestas y reglas**: `mia_propuestas` + R1, R2, R3, R5 y R6 + «Mia sugiere» + push de lo urgente.
3. **IA donde aporta**: bloqueos dictados → post-its; «quedó» generado en el servidor para que R1/R2 salten solos; R4 con mensaje redactado.
4. **Equipo**: parte de cada uno al dueño, asignar post-its.

## 6. Decidido (21-dic, Alvaro) y construido (fase 1)

- **Momentos, configurable.** Por defecto los dos: 9:00 y 18:30, de lunes a sábado. También «Solo al cierre», «Solo al inicio» o «Apagada». Horas con botones comunes y «Otro».
- **Aviso por celular y por WhatsApp**, si la persona pone su número. Sale por el **número de avisos de Vendemia** (la cola `wa_avisos` del bot, tipo `recordatorio`, rol `dueno`), sin tocar el bot. Qué número es exactamente lo confirma Alvaro después.
- **Textos de compañero de equipo, no genéricos**, y que varían cada día: «¿Tienes unos minutos? Hay que revisar cómo quedaron las tareas», «Juntémonos un toque para ordenar el día», «¿Cerramos el día, Alvaro?». Se escriben en la base (`mia_daily_texto`), así el push y el WhatsApp dicen lo mismo.
- **Deadline configurable para no preguntar a cada rato.** Un solo recordatorio (a los 30 min por defecto; por el celular, no por los dos canales). Si en 2 h no entra, se deja pasar ese día. Tras 3 saltadas seguidas, ese momento se pausa; abrir la daily lo retoma. Con daily de inicio, el resumen de las 8:00 no sale (sería lo mismo dos veces).
- **Cómo actúa Mia, configurable: «Automático» (por defecto) o «Pedirme permiso siempre».** En automático, lo de rutina lo hace sola y avisa (post-its, pasar a mañana, agendar lo que quedó acordado en un chat). Lo crítico pregunta siempre: mensajes a clientes, descartar contactos, mover o cancelar citas. Se guarda en `mia_jornada.modo_aprobacion`; lo usan las reglas de la fase 2.
- **Dónde vive:** `/panel/dia/daily` (`components/panel/daily/Daily.tsx`), aparte de las pantallas de «Mi día», que hace otra sesión. La base: `modules/datos/sql/0054_mia_daily.sql`.

### Por qué un acuerdo puede no estar en la agenda (R1)

La agenda se llena sola solo cuando el bot reserva con su herramienta o alguien crea la cita en el panel. Si el acuerdo se cerró escribiendo a mano en el chat («dale, el martes a las 6»), con el bot en pausa o en modo híbrido, no hay cita. La daily ya lo muestra («Quedaron en algo y no está en la agenda»). En la fase 2, en modo automático, Mia la agenda sola y avisa con «Deshacer».

## 7. Fase 2 construida (21-dic): las reglas

`modules/datos/sql/0055_mia_propuestas.sql`, cada 10 min (`mia_reglas_tic`). Corre para cada persona que activó su jornada (0054) y recibe avisos.

| Regla | Cuándo | Qué hace | ¿Crítica? |
|---|---|---|---|
| R1 | «Quedó» tiene un acordado con fecha y ese día no hay cita ni post-it de ese contacto | Post-it a esa hora, con aviso 1 h antes, y push «Te agendé: …» | No |
| R2 | Te toca contestar hace más de 2 h (y menos de 3 días) y nadie respondió | Post-it rojo «Contestar a X» para ahora (avisa al momento; de noche, a las 9) | No |
| R3 | Mañana hay demo, reunión, visita, llamada, cotización o asesoría | Post-it «Preparar: …» para hoy | No |
| R5 | Le escribimos 3 días distintos desde su último mensaje y no contesta (máx. 3 al día, desde las 6:00) | Propone descartarlo (`no_interesa`), con confirmación | **Sí** |
| R6 | Post-it de ayer sin hacer y no cerraste el día (desde las 6:00) | Lo pasa a hoy, a la misma hora | No |

- Modo **automático**: lo no crítico se hace solo y queda en «Mia» de la daily con **Deshacer** (36 h). Modo **pedir**: todo espera Sí/No; R1 y R2 avisan al celular.
- Nunca dos veces (clave única por persona); lo descartado o deshecho no vuelve; lo pendiente vence solo.
- R1 y R2 dependen de «Lo que quedó», que hoy se genera **al abrir el chat**. Hasta la fase 3 (generarlo en el servidor), saltan solo en chats que alguien abrió.
- R4 (seguimiento redactado) y R7 (mantenimiento) quedan para la fase 3.
- Con dos administradores con jornada, cada uno recibe sus propios post-its: falta decidir quién es el responsable de cada contacto (fase 4).

## 8. Fase 3 construida (22-dic): Mia trabaja sin que nadie mire

`modules/datos/sql/0056_mia_servidor.sql` + `app/api/mia/servidor` + `lib/panel/quedo/lote.ts`.

- **«Lo que quedó» en el servidor.** Cada 15 min la base llama a `/api/mia/servidor` (pg_net con el secreto `vendemia_cron_secret`, igual que los avisos). La web resume hasta 15 chats con mensajes nuevos de los últimos 3 días, solo de negocios con alguien que activó su jornada. Lee y guarda con funciones `mia_srv_*` (clave del servidor). Con eso R1 y R2 saltan solas.
- **R4 · seguimiento redactado.** Esperamos al cliente hace 48 h y lo último lo dijimos nosotros → Haiku redacta 1 a 3 frases que retoman lo pendiente, y lo deja en la daily para **editar y enviar con un toque** (siempre con tu OK: es un mensaje a un cliente). Si el cliente pidió tiempo («te aviso en enero»), dijo que no o pidió que no le escriban, Mia **no insiste** y lo anota para no volver a probar. Como mucho 2 seguimientos por contacto en 14 días; después R5 propone descartarlo. Si una persona del equipo lo envía, a los demás ya no les sale.
- **Topes de costo:** 15 resúmenes y 5 borradores por pasada (≈ 60 y 20 por hora como mucho), con Haiku y esfuerzo bajo.
- «¿Qué hago hoy?» del CRM ahora abre la daily (sin IA) en vez de preguntarle a Mia.
- Bloqueos dictados en el cierre → post-its: ya estaba desde la fase 1 («Sacar post-its para mañana»).

## 9. Fase 4 construida (22-dic): con equipo

`modules/datos/sql/0057_mia_equipo.sql` + «Tu equipo» en la daily.

- **La daily para todo el equipo**, no solo dueño y admin: cada uno la activa desde su cuenta. Su aviso, sus post-its y su WhatsApp le llegan a él (el despachador de avisos deja pasar `dia` y `tarea` con destinatario a cualquier miembro). En su daily ve **sus** citas (las de su ficha de empleado) y **sus** contactos.
- **Responsable del contacto** (el que ya se pone en el CRM, datos 0044):

  | Responsable del contacto | R1 agendar · R2 contestar · R3 preparar · R4 seguimiento |
  |---|---|
  | Tiene la daily | Solo a él |
  | No usa la daily | Al dueño y al admin |
  | Sin responsable | Al dueño y al admin |

  R5 (descartar) lo decide siempre el dueño o el admin.
- **Tu equipo** (solo dueño y admin): en el inicio, cómo cerró cada uno su último día; en el cierre, cómo les fue hoy: lo que hizo, lo que le quedó, lo que lo trabó, o «No se conectó». Si alguien cuenta que algo lo trabó, llega un aviso: «Saray necesita una mano».
- **Dejarle una tarea**: desde «Tu equipo», con En 1 hora / Mañana 9 a. m. / Sin hora / Otro. Aparece en el día de esa persona (morado, «Te la dejó Alvaro.») y le avisa al celular. Cuando la marca hecha, te avisa a ti. Puedes quitarla mientras no esté hecha.
- WhatsApp de la daily: dueño y admin van a la cola como `dueno`; el resto, como `barbero` (el rol de equipo de la cola del bot).

## 10. El WhatsApp de la daily (23-dic)

- **Vence con la daily** (datos 0058): si vence sin abrirse, o se abre antes, su WhatsApp pendiente ya no sale.
- **En puntos, con el estado del día** (datos 0059, `mia_daily_puntos`): hasta 4 puntos, solo los que tienen algo. El push sigue corto; el recordatorio, una frase.
  - Inicio: la agenda (la primera, hora y con quién) · pendientes y atrasados · lo que te dejó alguien del equipo · a quién te toca contestar · lo que Mia te agendó o lo que espera tu OK.
  - Cierre: cuántas hiciste de las que tenías · las que quedan, por nombre · mensajes y atendidos (dueño y admin) · tu equipo: quién ya cerró y quién no (dueño y admin).
- Número de avisos: `AVISOS_NUMERO` en el `.env` del bot (`npm run avisos`). El 51907863118 que propuso Alvaro es también la sesión de Kallpa: si se usa para los dos, al responder un recordatorio contestan los dos.

