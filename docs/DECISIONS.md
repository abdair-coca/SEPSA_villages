# Decisiones vigentes

Solo contiene decisiones que un agente no debe reinterpretar sin una instrucción explícita del equipo.

## D001 — Código actual y reglas confirmadas son fuentes distintas

**Estado:** vigente
**Decisión:** El código describe la implementación actual; `docs/RULES.md` y este archivo describen restricciones y decisiones vigentes.
**Consecuencia:** Si divergen, identificar si se trata de un defecto, una decisión pendiente o documentación obsoleta antes de cambiar comportamiento.

## D002 — Primera entrega vertical individual

**Estado:** vigente
**Decisión:** Validar primero una orden individual de extremo a extremo. La operación masiva puede existir en el piloto, pero no desplaza esa prioridad.
**Consecuencia:** No ampliar el alcance con lotes o reconexiones nuevas mientras el flujo individual no esté verificable.

## D003 — Persistencia local antes de confirmar

**Estado:** vigente
**Decisión:** El técnico trabaja offline con IndexedDB; una operación se confirma al usuario solo después de quedar guardada localmente y en la cola cuando corresponda.
**Consecuencia:** La red puede retrasar sincronización, pero no puede borrar una operación aceptada.

## D004 — Corte físico con autorización online

**Estado:** vigente
**Decisión:** Solo una autorización concluyente, vigente, ligada a orden/técnico/dispositivo/operación/versión y de un solo uso permite el corte.
**Consecuencia:** Offline, timeout o estado incierto bloquean; un resultado físico incierto requiere conciliación humana.

## D005 — Permiso por identidad asignada

**Estado:** vigente
**Decisión:** El backend limita al técnico a sus órdenes asignadas y vuelve a validar acciones administrativas.
**Consecuencia:** La UI puede orientar, pero nunca sustituye autorización del backend.

## D006 — Adaptadores provisionales

**Estado:** vigente
**Decisión:** Dominio y casos de uso dependen de puertos/adaptadores; local, simulado y HTTP pueden cambiar sin acoplar el dominio a una API futura.
**Consecuencia:** Endpoints y payloads del piloto no se documentan como contrato oficial.

## D007 — Historial e idempotencia

**Estado:** vigente
**Decisión:** Operaciones físicas y administrativas usan identificadores únicos, versionado e idempotencia.
**Consecuencia:** Asignaciones, anulaciones, conflictos y auditoría conservan historia; no se resuelven con última escritura gana.

## D008 — Datos de campo y evidencia

**Estado:** vigente con pendientes
**Decisión:** La lectura final es obligatoria para confirmar un corte; GPS y foto requieren captura o excepción justificada. La evidencia se conserva localmente y el sync actual envía referencias/metadatos.
**Consecuencia:** El contrato oficial de subida, verificación, retención y umbrales debe validarse con SEPSA antes de fijarlo.

## D009 — Fuente de datos provisional

**Estado:** vigente
**Decisión:** Excel, semillas y mocks sirven para carga o demostración, no son el modelo definitivo ni autorizan inferir semántica.
**Consecuencia:** Campos, estados, relaciones y fechas no confirmados se mantienen explícitamente pendientes.

## D010 — Ciclo de corte y reposición sin identidad duplicada

**Estado:** vigente
**Decisión:** Una orden identifica un ciclo: un CUT confirmado y su RECONNECTION cuando ocurra. Se reutiliza el `orderId` existente para agruparlos y el `operationId` existente para la identidad/idempotencia de cada acción. Los hechos SC08 viven en el `OperationRecord` actual; no se agrega `cycleId` ni tabla de eventos.
**Consecuencia:** Los campos físicos (`effectiveAt`, técnico y snapshot del nombre, `demora`) permanecen inmutables mientras avanza el estado de sync. Si el vínculo de una orden no identifica exactamente un CUT confirmado, el backend conserva el conflicto para revisión en vez de inferirlo. La corrección auditable de un dato físico erróneo queda pendiente de definir.

## D011 — Versión local y versión autoritativa del backend

**Estado:** vigente
**Decisión:** `WorkOrder.version` sigue siendo la revisión CAS local usada por IndexedDB; `WorkOrder.authoritativeVersion` conserva la última versión conocida del servidor. Solicitudes de CUT/RECONNECTION usan la versión autoritativa recibida al habilitar; las transiciones locales no la sustituyen.
**Consecuencia:** Un ACK físico válido avanza `authoritativeVersion` una vez (`order_version + 1`) sin repetir la transición ni aumentar de nuevo la revisión local. Así la orden sigue operable antes del siguiente paquete remoto, y los dos contadores no se comparan ni intercambian.

## D012 — Rutas desconocidas sin sesión responden 401

**Estado:** vigente
**Decisión:** La tabla de rutas resuelve primero las rutas públicas y exige sesión antes de buscar en las protegidas. Una ruta desconocida sin sesión responde 401, no 404.
**Consecuencia:** Responder 404 sin sesión, o cambiar ese orden, altera el contrato HTTP; requiere decisión explícita del equipo.

## D013 — Forma de la respuesta de consulta de operación

**Estado:** vigente
**Decisión:** `lookupOperation` (sincronización) decide en el servicio si la respuesta es `confirmed`, `unknown` o `not_found`, porque el contrato HTTP la expone tal cual.
**Consecuencia:** Separar esa forma en un presentador no aporta nada mientras la regla del recibo completo siga en el mismo punto. Un cambio de contrato se hace en el servicio y en `openapi/pilot-provisional.openapi.json` a la vez.

## D014 — Repositorios locales de una clase por puerto

**Estado:** vigente
**Decisión:** `LocalRepository` (`adapters/indexeddb/repository.ts`) y `authority-repository.ts` se mantienen como una clase por puerto: sus métodos comparten transacciones atómicas y helpers privados.
**Consecuencia:** Dividirlos por agregado exige rediseñar esas transacciones antes. No se dividen solo por tamaño.

## D015 — Resultados no concluyentes de autorización se guardan para revisión

**Estado:** vigente
**Decisión:** Al pedir autorización de corte o de reconexión, un 401 y un rechazo definitivo del backend se guardan como negativa. Un 5xx, un replay de operación (`AUTHORIZATION_OPERATION_REPLAY`, `ENABLEMENT_OPERATION_REPLAY`) o un conflicto de identificador (`IDEMPOTENCY_CONFLICT`) se guardan como resultado incierto para revisión, igual que un timeout.
**Consecuencia:** Ninguno de esos casos autoriza el corte ni la reconexión. El registro queda local, con el código del backend y pendiente de sincronizar; la acción física no se repite.

## D016 — Mensajes de error en español; códigos en inglés

**Estado:** vigente
**Decisión:** Los mensajes de error que ve el técnico o el administrador, tanto del backend como de `DomainError`, están en español. Los `code` siguen en inglés: son el contrato.
**Consecuencia:** Las pruebas comparan códigos; un texto puede cambiar sin cambiar el contrato. Los errores internos de IndexedDB y los identificadores técnicos siguen en inglés.

## D017 — Verificación de reconexión por habilitación, no por sincronización

**Estado:** vigente
**Decisión:** Una reconexión que no se confirmó localmente (`INTENT_PERSISTED` o `PHYSICAL_UNKNOWN`) se verifica solo consultando su habilitación por `operationId` (`recoverReconnection`), desde el botón "Verificar con servidor" o al sincronizar. La cola de sincronización no la consulta en `/v1/sync/operations` ni la reintenta. Una consulta no concluyente conserva la causa original del registro.
**Consecuencia:** `/v1/sync/operations` solo se consulta para reconexiones confirmadas localmente. Una habilitación `expired`, `not_found` o no consultable deja la reconexión incierta con su código (`ENABLEMENT_RESERVATION_EXPIRED`, `ENABLEMENT_NOT_FOUND`, `ENABLEMENT_LOOKUP_UNKNOWN`) y sin envío. Cuando la consulta demuestra que la habilitación no se usó, el técnico la resuelve según D022; los demás casos siguen inciertos.

## D018 — Tamaño de la foto de evidencia

**Estado:** vigente
**Decisión:** La app prepara cada foto en ≤ 5 MP, ≤ 4096 px por lado (límite del backend) y ≤ 1 000 000 bytes (`EVIDENCE_MAX_BYTES`, `field-app/src/state/evidence.ts`). Conserva el original si ya cumple; si no, baja la calidad JPEG y después la resolución. Un PNG que no cabe se convierte a JPEG. Si ningún intento cabe, la captura se bloquea con `EVIDENCE_TOO_LARGE`. El backend desplegado acepta cuerpos de hasta 2 MB (`HTTP_MAX_BODY_BYTES` = 2097152), suficiente para la foto en base64.
**Consecuencia:** Con el límite anterior (1 MiB) una foto normal de móvil fallaba con `PAYLOAD_TOO_LARGE`, el corte no se enviaba y su autorización vencía. El hash SHA-256 y las dimensiones guardadas corresponden siempre a los bytes finales.

## D019 — Reintento idempotente del consumo de una autorización

**Estado:** vigente
**Decisión:** Si el consumo de una habilitación de un solo uso termina en resultado incierto (red, tiempo agotado de 15 s o 5xx), la app lo reintenta con el mismo `operationId` y token, con esperas de 1 s y 3 s (`consumeWithRetries`, `field-app/src/use-cases/consume-retry.ts`). Un 401 (`UNAUTHENTICATED`) no se reintenta. No hay límite por vigencia: el backend devuelve `consumed` al replay del mismo `operationId` aunque la habilitación haya vencido, y `not_enabled` si no se consumió, así que toda respuesta concluyente es verdadera.
**Consecuencia:** Una respuesta perdida deja de producir una reconexión incierta en la mayoría de los casos. Si los tres intentos fallan, la operación queda `PHYSICAL_UNKNOWN` con su causa y se verifica como en D017. Nunca se pide una habilitación nueva automáticamente.

## D020 — El corte consume su autorización al confirmar

**Estado:** vigente
**Decisión:** La autorización de corte se consume cuando el técnico confirma el corte (`POST /v1/authorizations/cut/consume`), con el reintento de D019, y no al aceptar la sincronización. El sync de un CUT acepta una autorización `CONSUMED` por esa misma operación sin volver a exigir vigencia. Una reserva `RESERVED` de una versión anterior de la app se sigue consumiendo en el sync, solo si no venció. `GET /v1/authorizations/cut/{operation_id}` permite verificar un consumo incierto.
**Consecuencia:** Antes, un corte físico ya hecho cuya sincronización llegaba después de `AUTHORIZATION_TTL_SECONDS` (300 s) era rechazado y quedaba sin registro en el servidor. Ahora el vencimiento solo limita el tiempo entre autorizar y confirmar. El backend se despliega antes que la app: acepta ambos flujos.

## D021 — Entrega documental como copia fechada

**Estado:** vigente
**Decisión:** La documentación de entrega para SEPSA vive en `docs/entrega-sepsa/`. Es una copia autocontenida y fechada, derivada de las fuentes activas (`docs/RULES.md`, `docs/ARCHITECTURE.md`, `docs/DOMAIN.md`, `docs/features/`, `docs/api/`, `docs/operations/` y el código). No reemplaza ninguna fuente activa.
**Consecuencia:** Cada documento de la entrega indica su fuente y su fecha. Un cambio en una fuente se refleja en la entrega en la misma tarea. Si la entrega y una fuente difieren, manda la fuente y la entrega se corrige. Los pendientes de SEPSA se listan en `docs/entrega-sepsa/14-pendientes-sepsa.md` y no se presentan como reglas oficiales.

## D022 — Nueva autorización cuando el servidor demuestra que la anterior no se usó

**Estado:** vigente
**Decisión:** Si la consulta de la autorización de un corte o una reconexión incierta devuelve `expired`, `rejected` o `not_found`, el técnico puede pedir una nueva tras confirmarlo. La app vuelve a consultar al servidor en ese momento; con la prueba, cierra la operación (`BLOCKED`, `AUTHORIZATION_CLOSED_NOT_CONSUMED`, fuera de la cola), devuelve la orden a su estado previo, registra una visita `closure-<uuid>` que se sincroniza como constancia y repite la acción con un `operationId` nuevo, la misma foto (copiada y ligada a la operación nueva) y los mismos datos (`demora`, captura de campo). `effectiveAt` es la hora de la nueva autorización. Un corte cuyo POST de sync ya empezó no se cierra así.
**Consecuencia:** Una orden no queda bloqueada sin salida cuando el servidor demuestra que la autorización no se consumió, y el técnico no recaptura datos. La prueba es sobre la autorización, no sobre el medidor: la interfaz no afirma que la acción física no ocurrió. El administrador no interviene. La consulta de reconexión informa `rejected` en lugar de `unknown`.

## D023 — El modo simulado no viaja en producción

**Estado:** vigente
**Decisión:** La autoridad simulada, los datos de demostración y su store (`SimulatedApp.tsx`, `bootstrap/simulated-runtime.ts`) se cargan con `import()` solo si `simulationEnabled()`: en desarrollo o con `VITE_ENABLE_SIMULATION=true`. El build de producción no los incluye; sin URL de backend ni simulación, la app muestra que no tiene servidor configurado. El CI construye el build de producción, comprueba que no contiene el modo simulado y después construye el build de humo con la bandera.
**Consecuencia:** Un evaluador nunca ve datos de demostración en el despliegue. Las pruebas de humo (`smoke:ui`, `smoke:pwa`) exigen el marcador `simulated-explicit`, que ahora requiere también la bandera.

## D024 — El administrador ve las operaciones por conciliar sin poder resolverlas

**Estado:** vigente
**Decisión:** `GET /v1/admin/reconciliation` (solo ADMIN) lista, a partir de tablas existentes, los conflictos de sincronización, las autorizaciones consumidas cuya operación aún no llegó del dispositivo y las operaciones cerradas porque su autorización no se usó (D022). La vista del administrador las muestra en solo lectura. El estado incierto de un dispositivo no se envía al servidor; esta lista es lo que el servidor puede saber.
**Consecuencia:** El administrador da seguimiento sin intervenir; el técnico verifica o pide una autorización nueva desde su dispositivo. `POST /v1/sync/operations/{id}/review` sigue existiendo sin interfaz.

## D025 — Sesión de 7 días en el despliegue

**Estado:** vigente
**Decisión:** `SESSION_TTL_SECONDS` vale `604800` (7 días) en `render.yaml` y en `backend/.env.example`, igual que el valor por defecto de `backend/src/config.ts`. La pantalla de acceso dice «La sesión dura 7 días». Sustituye a la sesión de 14 horas (`50400`, tarea 2.4 del plan de consolidación).
**Consecuencia:** Con la sesión vigente se trabaja sin conexión; entrar sí exige conexión (`docs/RULES.md`, Offline-first). Si la duración cambia, debe cambiar también el texto de la pantalla de acceso. Render aplica el valor al sincronizar el blueprint o al cambiar la variable en su panel.

## D026 — La carga de datos de prueba no se ejecuta al arrancar

**Estado:** vigente
**Decisión:** El `CMD` de la imagen aplica solo el esquema de arranque (`002`, `007_work_package_versions` y `008`) y los grants de roles. La carga `migrations/20260923-load-excel-20260922.mjs` (99 morosos de prueba y 10 órdenes) se ejecuta a mano con `npm run pilot:migrate:field-test` y necesita el archivo `backend/migrations/data/EXCEL_20260922.json`, que dejó de estar en el repo. Sustituye la parte de la tarea 0.2 del plan de consolidación que ejecutaba la carga en cada arranque.
**Consecuencia:** Un arranque nuevo no crea órdenes de prueba ni escribe morosos. La guarda `pilot_migrations` se mantiene para la ejecución manual. El archivo de datos se gestiona fuera del repo. Los seeds `005` y `006` tenían filas de personas y se retiraron en D031. El umbral de tres meses no es constante: lo define el administrador al cargar (P-01).

## D027 — Alcance del SC08 y responsabilidades de SEPSA

**Estado:** vigente
**Decisión:** Los campos `FECHA_PAGO`, `HORA_PAGO`, `FECHA_REPO`, `HORA_REPO`, `TIEMPO`, `DEMORA`, `ENER_PROM`, `POT_FACT` e `IMP_REDUC` quedan fuera del alcance del piloto; SEPSA responde por su fuente y su validez. `NRO_CORREL` y `NIV_CALIDAD` los asigna SEPSA y la aplicación los recibe sin calcularlos. La elegibilidad para cortar, los cargos y la prioridad de reconexión los decide el administrador; el sistema no los valida. La infraestructura, la retención, el responsable del tratamiento, las copias de seguridad y las métricas los define SEPSA; el proyecto entrega la información. Las filas de personas de los seeds `005` y `006` se eliminan del repo.
**Consecuencia:** La entrega (`docs/entrega-sepsa/`) no trata esos campos ni las reglas de elegibilidad como requisitos. Sustituye las preguntas correspondientes de la lista anterior de la entrega. Eliminar los seeds requiere un cambio de código, porque `005` lo usa el bootstrap, y reescribir el historial de git es una decisión aparte.

## D028 — Consulta no concluyente: reintento por el técnico, sin política de conciliación

**Estado:** vigente
**Decisión:** Si la consulta de una autorización de corte o de reconexión no es concluyente, el técnico la reintenta con el mismo identificador. Mientras no sea concluyente, no hay corte ni reconexión, y la acción física no se repite. No se define una política de conciliación adicional: el administrador ve en solo lectura las operaciones por conciliar (D024). Los datos locales no se borran al cerrar sesión.
**Consecuencia:** Sustituye la pregunta correspondiente de la lista anterior de la entrega. D022 sigue vigente para la consulta que demuestra que la autorización no se usó. Pendiente de código: confirmar que «Verificar con servidor» cubre cortes y reconexiones, y que no hay reintento automático de la consulta.

## D029 — Evidencias permanentes y datos del técnico desde otro dispositivo

**Estado:** vigente
**Decisión:** Las fotos de evidencia se guardan en PostgreSQL de forma permanente, sin excepciones de retención. Los datos sincronizados del técnico deben poder consultarse desde otro dispositivo, y el servidor es la fuente para ese acceso.
**Implementación:** El técnico consulta su registro (`GET /v1/technician/record`) y sus fotos (`GET /v1/evidence/assets/{evidence_id}`) solo con su propia sesión; en el piloto el administrador no las consulta. Cada consulta queda auditada. La foto se pide al pulsarla y el cliente comprueba su SHA-256 antes de mostrarla. Verificado en navegador con un dispositivo nuevo (almacenamiento local limpio, identificador de dispositivo distinto) y con el build de producción. Verificado a mano por el responsable del proyecto el 2026-10-14 en dos dispositivos físicos y en vista móvil.
**Consecuencia:** La entrega marcaba el requisito de acceso desde otro dispositivo como parcial hasta esa verificación, que se registró el 2026-10-14 (lista de verificación, tarea 2.7). Lo que nunca se sincronizó no aparece en otro dispositivo. Ninguna función del código borra evidencias; cambiar esta regla exige una decisión nueva.

## D030 — Formato de la entrega SEPSA

**Estado:** vigente
**Decisión:** La entrega (`docs/entrega-sepsa/`) se mantiene en unas 36 páginas medidas en A4 con letra de 10 pt, sin anexos separados. Dentro de la entrega no se enlazan archivos `.md` internos; solo se citan rutas de código o de documentos cuando hacen falta para verificar una fuente. La copia en Word (`.docx`) se genera con `docs/entrega-sepsa/generador/` (D032) y no se commitea salvo petición.
**Consecuencia:** Si la entrega cambia, la copia Word se regenera. Reducir más la entrega exige quitar contenido de algún punto de la carta, decisión que no se ha tomado.

## D031 — Se retiran los seeds con datos de personas

**Estado:** vigente
**Decisión:** `backend/sql/seeds/005_definitive_seed.sql` (28 filas) y `006_replace-betanzos-20260923-jhonny.sql` (948 filas) se eliminan del repo, de `scripts/bootstrap-pilot.mjs` y de `docker-compose.yml`. Bootstrap y Compose crean el esquema y los usuarios de `002_seed.sql`, sin deudores. Los datos de prueba se cargan fuera del repo (D026).
**Consecuencia:** El historial de git conserva ambos archivos y no se reescribe. Mientras eso sea así, la entrega no afirma que el repositorio completo carezca de datos de personas; afirma que el árbol de trabajo actual no los contiene.

## D032 — Generador y presentación de la copia Word

**Estado:** vigente
**Decisión:** El generador de la copia Word vive en `docs/entrega-sepsa/generador/` (`build-docx.js`, con dependencias fijadas en `package.json`) y escribe `docs/entrega-sepsa/entrega-sepsa-SEPSA.docx`, que no se commitea (D030). La copia no muestra las líneas `Fuente`, `Fecha` ni `Estado` de cada documento, ni fechas de la copia; muestra el marcador de pendiente como «Pendiente de SEPSA». Las fuentes conservan ambos. Los documentos siguen uno tras otro, con contenido de nivel 1; las capturas del manual y el diagrama entidad-relación van como imágenes, y el diagrama en hoja apaisada.
**Consecuencia:** Cualquier cambio en `docs/entrega-sepsa/` exige regenerar la copia. La última medición con LibreOffice dio 29 páginas, por debajo de las 36 de D030. La copia Word no es fuente: ante una diferencia, manda el Markdown.

## D033 — Cuerpo resumido y anexos de detalle

**Estado:** reemplazada por D034
**Decisión:** La entrega tiene dos niveles. El cuerpo (índice y documentos 01 a 14) resume cada punto de la carta. Los anexos A01 a A14 (`docs/entrega-sepsa/anexos/`) conservan el detalle completo: tablas, matrices, criterios, evidencias y pendientes. El documento 04 no tiene anexo porque ya es breve. No se elimina información: cada dato de las fuentes aparece en el resumen o en su anexo.
**Consecuencia:** Un cambio de dato se hace en el anexo y en el resumen que lo cita. La copia Word pone los anexos después del cuerpo; medida con LibreOffice, mide unas 13 páginas de cuerpo y 24 de anexos (37 en total, cerca de las 36 de D030). Reducir el cuerpo más exige quitar contenido de un anexo, decisión que no se ha tomado.

## D034 — Estructura por punto de la carta, sin anexos

**Estado:** vigente
**Decisión:** La entrega sigue la estructura de la carta de SEPSA: cinco puntos y un apartado transversal. Cada apartado tiene subtítulos numerados (1.1, 1.2…). Cada documento de `docs/entrega-sepsa/` es un apartado con su detalle completo; no hay anexos ni resúmenes separados. La copia Word numera los apartados según el índice de `README.md`. La entrega no muestra códigos de commit: la trazabilidad queda en el historial de git y en las decisiones.
**Consecuencia:** D033 queda sustituida. Un cambio se hace en el apartado que lo describe. La copia Word mide 31 páginas medidas con LibreOffice.

## D035 — `docs/archive/` fuera del árbol de entrega

**Estado:** vigente
**Decisión:** `docs/archive/` sale del árbol versionado. Contenía especificaciones anteriores y datos de personas (cédula, correo institucional, nombres de clientes, cuentas y medidores). Sus hallazgos abiertos pasan a `docs/operations/verificacion-entrega.md` (sección Hallazgos abiertos). El seed `002_seed.sql` conserva el usuario de un técnico real por decisión del equipo; queda como pendiente de SEPSA en `14-pendientes-sepsa.md`, sección B.
**Consecuencia:** El historial de git conserva los archivos y no se reescribe (D031). Reescribirlo es una decisión aparte que requiere aprobación explícita. Los enlaces a `docs/archive/` se retiran de `README.md`, `AGENTS.md`, `docs/PROJECT.md` y `docs/ARCHITECTURE.md`.

## D036 — El importador de Excel genera SQL y no escribe en la base

**Estado:** vigente
**Decisión:** `backend/scripts/import-debtors-xlsx.py` recibe la ruta del `.xlsx` y escribe `backend/sql/carga-<nombre>.sql`. No usa `DATABASE_URL` ni ejecuta `psql`; la carga la hace quien opera, con `psql --set ON_ERROR_STOP=1 --file`. El importe de `DEUDA` solo acepta formatos sin ambigüedad (`1.250,50`, `1250,50`, `1,250.50`, `1.250.000`); `1.250` y `1,250` se rechazan en vez de interpretarse.
**Consecuencia:** Los opcionales `--replace-pilot`, `--create-cut-orders` y `--assign-technician` solo cambian el SQL generado. `npm run pilot:field-test` ya no carga la base. El `.sql` puede contener datos de personas y no se versiona (D031, D035). Si el Excel real trae `DEUDA` con un formato ambiguo, el importador falla y el formato se confirma con SEPSA antes de cargar.

## D037 — Carga de órdenes sin reemplazo y roles por grant

**Estado:** vigente
**Decisión:** `--create-cut-orders` crea órdenes CUT sin borrar datos del piloto. `--replace-pilot` queda como opción explícita, ya no como requisito. Solo se crea una orden a un deudor que no tenga una orden `GENERADO` para el propósito CUT, la misma regla que impone la base (`orders_active_debtor_purpose_idx`). Una orden `EJECUTADO` no bloquea. El técnico y el administrador se buscan por `user_role_grants`, como hace la aplicación, y no por `users.role`. `--admin-username` elige el administrador (por defecto `admin.sepsa`).
**Consecuencia:** El `.sql` sirve para una sola ejecución. Si después de generarlo un deudor del archivo pasa a `EJECUTADO`, volver a ejecutarlo falla por `orders_pkey` y revierte todo; hay que regenerarlo. Si la cuenta elegida no tiene el grant requerido, la carga falla antes de crear órdenes. Los deudores que ya existen se actualizan con los datos del Excel (`ON CONFLICT`), como antes de este cambio.

## D038 — Mutación, propiedades y revisión adversarial sobre las políticas de dominio

**Estado:** vigente
**Decisión:** `fast-check`, `@stryker-mutator/core` y `@stryker-mutator/vitest-runner` son dependencias de desarrollo de `field-app`. Las propiedades (`src/domain/policies.properties.test.ts`) comparan cada política con un oráculo escrito desde la especificación y corren en `npm test`. La mutación (`npm run test:mutation`, `stryker.config.mjs` con `vitest.mutation.config.ts`) muta solo `src/domain/policies.ts`, corre solo los tests de `src/domain/` y se ejecuta a mano, no en CI, porque es lenta. La revisión adversarial vive en `.claude/`: el agente `atacante` lee solo la especificación y el módulo, no los tests, y deja cada hallazgo como un test que falla; el comando `/revision-adversarial` lanza dos atacantes en paralelo (bordes y reglas) y el agente principal juzga cada fallo como confirmado, falso positivo o pendiente SEPSA.
**Consecuencia:** La línea base del 2026-11-28 fue 46,28 % de mutantes muertos; quedó en 69,31 %. La segunda pasada (2026-11-29) cubrió las funciones restantes y llevó el score a 90,78 %. Los sobrevivientes que quedan son textos de mensaje y mutantes equivalentes. Durante la mutación, fast-check usa una seed fija (`vitest.mutation.setup.ts`) para que el score sea comparable entre corridas; `npm test` sigue con seeds al azar. Los reportes (`reports/`) y la carpeta temporal (`.stryker-tmp/`) no se versionan. Los tests adversariales son temporales: los confirmados pasan a `policies.test.ts` como regresión y el resto se borra.

## D039 — Interfaz del técnico: listas con scroll en móvil y textos visibles en español

**Estado:** vigente
**Decisión:** En móvil (≤760 px) las listas del técnico se recorren con scroll en lugar de paginar de a un elemento: **Mis órdenes**, **Pendientes** y los datos, kardex y actividad del detalle de orden. En escritorio **Mis órdenes** conserva la paginación de 5 en 5, por decisión del usuario. Los filtros de estado de **Mis órdenes** son chips siempre visibles. El inicio prioriza la **Siguiente orden** y reúne la sincronización en un bloque con un solo botón **Sincronizar** (comprueba la red, envía lo pendiente y actualiza la bandeja). Los identificadores internos (orden, CUC, operación, dispositivo) salen de tarjetas y cabeceras: quedan en la pestaña **Datos** del detalle, en el `title`/`aria-label` de la cola y en el menú de cuenta. Todo texto visible está en español, incluidos los errores del frontend, del modo simulado y del backend; los códigos de error no cambian y la cola los muestra con su título en español y el código entre paréntesis.
**Consecuencia:** Desaparecen `paginateReviewFields`, `orderActivityReviewPages`, `splitReviewText` y `queuePageItem`. Los estilos de cada pantalla del técnico tienen una hoja propia (`field-*.css`, ver `docs/design.md`); las reglas antiguas que quedaron sin uso se borraron. Los códigos frecuentes sin guía propia en `utils/error-catalog.ts` reciben solo título; su siguiente paso sigue siendo el genérico, que nunca sugiere repetir una acción física incierta.

## D040 — Interfaz del administrador: pestañas Suministros y Órdenes con ficha lateral

**Estado:** vigente
**Decisión:** La pantalla del administrador tiene dos pestañas con su conteo: **Suministros** (buscar morosos, elegir y crear órdenes) y **Órdenes** (todas las órdenes, filtradas por chips de estado). Lo elegido se abre en una ficha a la derecha; hasta 1040 px la ficha ocupa la pantalla con un botón para volver. Cada orden cae en un solo grupo de filtro (`adminOrderGroup`): sin asignar, asignada, físico incierto, ejecutada, reconectada o anulada; el físico incierto manda sobre el estado. La selección en lote vive en una barra fija abajo. En móvil los filtros de búsqueda se pliegan y la lista de órdenes llega completa con scroll; en escritorio se pagina de 8 en 8 (los suministros siguen paginados por el servidor, de 7 en 7). El total de trazas de auditoría pasa al menú de cuenta. Mismo criterio de textos que D039: sin etiquetas que repitan el título ni subtítulos de relleno; CUC y versión en una sección **Referencia** de la ficha.
**Motivo:** La página única obligaba a bajar hasta el final para ver la ficha de la orden (más de 6000 px en móvil), repetía cada título dos o tres veces y dispersaba la selección en lote en tres lugares. El usuario pidió mejorar la experiencia del administrador, usable y cómoda en móvil sin dejar de priorizar escritorio, y delegó la estructura.
**Consecuencia:** Desaparecen `AdminOverview` (sus indicadores pasan a los chips de la pestaña Órdenes) y `RecentOrdersPreview` (pasa a `AdminOrderList`). Crear una orden o chocar con una orden activa abre esa orden en la pestaña Órdenes. Los estilos del administrador viven en `admin-layout.css`, `admin-supplies.css`, `admin-sheet.css` y `admin-dialogs.css`; se borraron ~350 reglas sin uso de la pantalla anterior. Las reglas de negocio, las llamadas a la autoridad, los `operationId`, las versiones y la selección entre páginas no cambian.
