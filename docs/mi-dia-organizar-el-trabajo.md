# Mi día · cómo organizar el trabajo de una persona y de un equipo

Investigación y propuesta del 21-dic-2026. Qué hacen bien las apps que organizan el día, qué copiamos y qué falta.

## 1. Lo que hacen las mejores (y lo que sirve de cada una)

| App | Idea central | Qué tomamos |
|---|---|---|
| **Sunsama** | Un ritual: por la mañana eliges y estimas lo de hoy; al cerrar, revisas lo hecho y lo que quedó pasa a mañana. Sin automatismos, con intención. | «Cerrar el día» con lo que quedó → mañana. |
| **Todoist Ramble** | Se habla y salen tareas con fecha, hora y prioridad mientras hablas, en 40 idiomas. Funciona mejor con una lista de cosas que con «organízame el día». | Dictar todo junto y que salgan post-its con día, hora y descripción, para revisar y guardar. |
| **Structured** | La línea del tiempo del día: citas y tareas en una sola tira, con colores e iconos; bandeja de entrada para lo que no tiene hora; «replanificar» lo que se pasó. | Lo de hoy primero y visible; lo sin día aparte («Cuando puedas»). |
| **Tweek** | La semana como una hoja de papel, sin franjas horarias; las tareas se arrastran de un día a otro. Minimalista a propósito. | «Más adelante» agrupado por día; soltar un post-it entre los del jueves lo pasa al jueves. |
| **Microsoft To Do · Mi día** | Lista que se vacía cada noche y sugiere lo vencido, lo que vence pronto y lo importante. | El resumen de arriba («te quedan 3, 1 atrasada») y las atrasadas dentro de Hoy. |
| **Motion / Akiflow** | Motion arma el horario solo y lo rehace si algo se mueve; Akiflow junta tareas y calendario con control manual. | Nada por ahora: a un dueño de MYPE le sirve más decidir él que un horario automático. |
| **HubSpot · colas de tareas** | «Empezar tareas»: una tras otra, al terminar una llamada se marca y abre la siguiente. Colas compartidas para el equipo. | «Ahora»: el primero de Hoy destacado. Cola compartida → fase 3. |
| **Pipedrive · actividades** | Las actividades de cada vendedor en un calendario, arrastrables; solo se ve un usuario a la vez. | Los post-its ligados a un contacto ya son su «próximo paso» en el CRM. |
| **Geekbot / DailyBot** | Reunión diaria por escrito: qué hice, qué haré, qué me traba; las respuestas se reúnen en un canal. | El cierre del día como base del parte diario del equipo (fase 3). |

Métodos que se repiten en foros y guías (ninguno con evidencia fuerte; son hábitos):

- **Ivy Lee**: la noche anterior, máximo 6 cosas en orden, y no se pasa a la siguiente sin terminar la primera.
- **1-3-5**: una grande, tres medianas, cinco chicas.
- **Eisenhower**: urgente / importante, para elegir una vez por semana, no cada día.

Lo que todas comparten es un ciclo de cuatro tiempos: **capturar → planear → hacer → cerrar**.

## 2. Dónde vive: un módulo propio, «Mi día»

- **No en Mia.** Mia conversa: crea post-its, prepara reuniones, dice qué hacer hoy. Pero mirar y ordenar el día pide una pantalla entera, no una hoja lateral.
- **No dentro del CRM.** El CRM es de contactos; muchas cosas del día no son de un contacto (pagar la luz, imprimir fichas, el dentista). Lo que sí es de un contacto aparece en su ficha como próximo paso (lead_id).
- **Módulo propio en el menú: `/panel/dia`.** Para todo el equipo: cada persona ve solo lo suyo. Mia y el CRM escriben ahí; el tablero es donde se ve.

## 3. El flujo, como quedó (21-dic)

1. **Capturar.** Una caja arriba: 🎤 o escribir todo junto. «El jueves a las 4 reunión con el distribuidor, llevar la lista de precios, y mañana pagar la luz» → dos post-its: la reunión con su hora, aviso y la descripción («Llevar la lista de precios»), y «Pagar la luz» para mañana. No hace falta decir «la descripción es…»: lo que acompaña a una cosa va a su descripción. Se revisan y se guardan con «Guardar los 2».
   La voz la transcribe el navegador o el teclado (sin IA); la IA solo ordena el texto (`/api/dia/ordenar`, Haiku, 1–1,5 s).
2. **Planear.** Tablero por días: Hoy (más ancha) · Mañana · Más adelante (por día) · Cuando puedas · Hecho, más las columnas propias. Arrastrar arriba, abajo y de lado; soltar en un día cambia la fecha y reprograma el aviso.
3. **Hacer.** El primero de Hoy es «Ahora» (el único naranja de la pantalla). Círculo para marcar hecho.
4. **Cerrar el día.** Lo que hiciste, y lo que quedó con casilla para pasarlo a mañana.

## 4. Lo que falta (propuesto, en orden)

1. **Mañana con un plan** (Sunsama + Ivy Lee): al abrir el día, «¿qué 3 a 6 cosas son de hoy?», con lo atrasado y lo que vence sugerido. Sin forzar.
2. **Hora en Hoy como línea del tiempo** (Structured): lo que tiene hora, en una tira por horas; lo demás debajo.
3. **Equipo**:
   - asignar un post-it a otra persona (aparece en su Mi día, con aviso);
   - cola compartida («Leads nuevos por llamar», la toma quien esté libre; HubSpot);
   - parte diario: el cierre del día de cada uno, resumido para el dueño (qué hizo, qué quedó, qué lo traba; Geekbot).
4. **Configurar el día dictando** (idea de Alvaro, 19-dic): «mi día es: llamo a leads en la mañana, visito obras en la tarde» → columnas, recordatorios y botones a la medida. Va después de que el flujo base se use.

## Fuentes

- Sunsama: [sunsama.com/compare](https://sunsama.com/compare), [reseña ClickUp](https://clickup.com/blog/sunsama-review/), [Asian Efficiency](https://www.asianefficiency.com/schedule-management/sunsama-review/)
- Todoist Ramble: [todoist.com/ramble](https://www.todoist.com/ramble), [ayuda: dictar tareas](https://www.todoist.com/help/articles/dictate-to-add-tasks-with-ramble-P1Raq7vVF), [TechCrunch](https://techcrunch.com/2026/01/21/todoists-app-now-lets-you-add-tasks-to-your-to-do-list-by-speaking-to-its-ai/)
- Structured: [structured.app](https://structured.app/), [App Store](https://apps.apple.com/app/structured-daily-planner/id1499198946)
- Tweek: [App Store](https://apps.apple.com/us/app/tweek-minimal-to-do-list/id1535438855), [Product Hunt](https://www.producthunt.com/products/tweek)
- Microsoft To Do: [Mi día y sugerencias](https://support.microsoft.com/en-us/ToDo/my-day-and-suggestions)
- Motion / Akiflow / Sunsama: [comparativa DEV](https://dev.to/pickuma/motion-vs-akiflow-vs-sunsama-ai-calendar-planners-compared-in-2026-525h), [Morgen](https://www.morgen.so/es/blog-posts/sunsama-vs-akiflow)
- HubSpot: [colas de tareas](https://knowledge.hubspot.com/tasks/use-task-queues?tp=1), [Tasks Home](https://blog.hubspot.com/customers/introducing-tasks-home-a-new-command-center-for-sales-reps)
- Pipedrive: [calendario de actividades](https://support.pipedrive.com/en/article/calendar-view.md)
- Geekbot: [check-in diario](https://geekbot.com/blog/daily-team-check-in/), [Zapier](https://zapier.com/blog/asynchronous-standups-geekbot/)
- Métodos: [Ivy Lee](https://resources.rework.com/libraries/productivity/ivy-lee-method), [1-3-5](https://resources.rework.com/libraries/productivity/1-3-5-rule), [Toggl](https://toggl.com/blog/time-management-methods)
