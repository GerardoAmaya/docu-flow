# DocuFlow

**Convierte facturas escaneadas en datos contables verificables.** OCR, extracción
estructurada con LLM, búsqueda semántica y revisión humana asistida — con la
confianza de cada dato medida, no supuesta.

[![CI](https://github.com/GerardoAmaya/docu-flow/actions/workflows/ci.yml/badge.svg)](https://github.com/GerardoAmaya/docu-flow/actions/workflows/ci.yml)
[![Python](https://img.shields.io/badge/Python-3.11-3776AB?logo=python&logoColor=white)](https://www.python.org/)
[![FastAPI](https://img.shields.io/badge/FastAPI-009688?logo=fastapi&logoColor=white)](https://fastapi.tiangolo.com/)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL%20+%20pgvector-4169E1?logo=postgresql&logoColor=white)](https://github.com/pgvector/pgvector)
[![Celery](https://img.shields.io/badge/Celery-37814A?logo=celery&logoColor=white)](https://docs.celeryq.dev/)
[![Next.js](https://img.shields.io/badge/Next.js-000000?logo=nextdotjs&logoColor=white)](https://nextjs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Docker](https://img.shields.io/badge/Docker-2496ED?logo=docker&logoColor=white)](https://www.docker.com/)
[![License: MIT](https://img.shields.io/badge/License-MIT-informational)](LICENSE)

Subís un PDF o la foto de un recibo; el sistema hace OCR, extrae los campos a
tablas de Postgres con un score de confianza por campo, marca los dudosos para
revisión humana, y te deja preguntarle en lenguaje natural: al chat, con citas a
la página exacta, y al **Analista IA** del panel, con cifras exactas sacadas de
consultas SQL ("¿cuál fue el mes más alto?").
Todo se descarga en un **Excel** listo para el contador: resumen con
indicadores y gráficos nativos, tabla de facturas con filtros, totales por mes
y por proveedor, y el detalle de cada línea. Cada factura se clasifica en una
**categoría de gasto** en la misma llamada que la lee, y las variantes de un
mismo proveedor ("Ferretería El Constructor" / "Ferreteria El Constructor,
S.A. de C.V.") se **unifican** antes de sumar. Las **facturas electrónicas de
Hacienda (DTE)** se suben como JSON y se leen directo: sin OCR, sin modelo,
datos exactos y costo cero. La interfaz, los mensajes del servidor, las
respuestas del analista y el Excel están en **español e inglés**.

**[Demo en vivo](https://docu-flow-nine-xi.vercel.app)** · [API y documentación](https://34-26-167-167.sslip.io/docs)

Entrá con **"Probar la demo"**, sin registro: ves las facturas, la revisión y el
panel con sus gráficos; las correcciones se simulan y el chat y el analista tienen
un tope diario de preguntas. Las
cuentas completas entran con Google, por invitación. Cada invitado trabaja en
su propio espacio: ve y consulta solo las facturas que subió, con cupos de
documentos, páginas y preguntas que el admin ajusta por persona.

La demo trae 12 facturas ya procesadas. Empezá por `hard_01.jpg` en la cola de
revisión: es una foto degradada a propósito, y ahí se ve el flujo completo de
corrección humana.

<p align="center">
  <img src="docs/img/revision.gif" width="860" alt="Revisión de hard_01.jpg: la lupa muestra de dónde salió el proveedor, se corrige 'sdora Cus atan' a 'Distribuidora Cuscatlan' y el campo queda verificado con el valor original tachado">
</p>
<p align="center">Revisión en el demo: el OCR leyó "sdora Cus atan" con 61 % de confianza;
la lupa muestra la zona exacta de la página, se corrige y el valor original queda guardado aparte.</p>

## Capturas

<table>
  <tr>
    <td width="50%"><img src="frontend/public/landing/panel-light.webp" alt="Panel con indicadores, facturado por mes y estado de los documentos"></td>
    <td width="50%"><img src="frontend/public/landing/categorias-light.webp" alt="Gasto por categoría"></td>
  </tr>
  <tr>
    <td><b>Panel.</b> Facturado por mes, documentos que pasaron sin revisión y lo que espera confirmación.</td>
    <td><b>Categorías.</b> Cada factura se clasifica en la misma llamada que la lee.</td>
  </tr>
  <tr>
    <td><img src="frontend/public/landing/proveedores-light.webp" alt="Mapa de proveedores"></td>
    <td><img src="frontend/public/landing/excel.webp" alt="Hoja de resumen del Excel exportado"></td>
  </tr>
  <tr>
    <td><b>Proveedores.</b> Las variantes de un mismo nombre se unifican antes de sumar.</td>
    <td><b>Excel.</b> Resumen con gráficos nativos; los totales son fórmulas que se recalculan.</td>
  </tr>
</table>

<p align="center">
  <img src="frontend/public/landing/telefono-revision-light.webp" width="230" alt="Revisión en el teléfono">
  &nbsp;
  <img src="frontend/public/landing/telefono-calendario-light.webp" width="230" alt="Calendario de gasto en el teléfono">
  &nbsp;
  <img src="frontend/public/landing/telefono-categorias-dark.webp" width="230" alt="Categorías en el teléfono, tema oscuro">
</p>
<p align="center">En el teléfono: revisión, calendario de gasto y categorías (tema oscuro).</p>

<p align="center">
  <img src="frontend/public/landing/en/panel-dark.webp" width="860" alt="Dashboard in English, dark theme">
</p>
<p align="center">La misma app en inglés y tema oscuro: el idioma se cambia desde el encabezado.</p>

---

## El problema

Una PyME recibe facturas en tres formatos a la vez: PDFs de facturación
electrónica, PDFs escaneados y fotos tomadas con el celular. Pasarlas al sistema
contable es digitación manual.

Automatizar la digitación es fácil de empezar y difícil de terminar, porque el
modelo se equivoca y el OCR también. DocuFlow asume eso desde el diseño: cada
campo extraído lleva su confianza y su procedencia, y los que no superan el
umbral entran a una cola de revisión en lugar de contaminar la base.

## Arquitectura

```
Documentos (PDF, JPG, PNG, TIFF)
        ↓
Worker asíncrono (Celery)     OCR → extracción con LLM → embeddings
        ↓
PostgreSQL + pgvector         tablas normalizadas + búsqueda híbrida
        ↓
API (FastAPI)                 RAG con citas, analista con consultas SQL fijas,
                              alcance por usuario, cupos, trazas de costo
        ↓
Frontend (Next.js)            revisión con lupa sobre la imagen, panel con
                              gráficos, administración de accesos
```

El sistema tiene dos mitades que responden preguntas distintas:

**Preguntas semánticas** ("qué le compré a Cuscatlán") van por búsqueda híbrida
y RAG con citas verificadas.

**Preguntas de agregación** ("cuánto pagué de IVA") van por SQL sobre los campos
extraídos. Un recuperador top-k solo ve una muestra del corpus, así que el RAG
responde con seguridad sobre un subconjunto. Medido: el RAG contestó $1,298.96
sumando las 7 facturas que le tocó ver; el total real sobre las 12 es
**$1,881.06**, un 31% más. Por eso el chat declara el alcance de su respuesta, y
las preguntas de cifras las responde el **Analista IA** del panel: el modelo elige
entre consultas SQL fijas y redacta con lo que devuelven, así que contesta
$1,881.06.

## Stack

| Capa | Tecnología | Por qué |
|---|---|---|
| Backend | Python 3.11, FastAPI, Pydantic | Validación de schema en el borde y en la salida del LLM |
| Cola | Celery + Redis | El OCR tarda segundos; no puede bloquear un request HTTP |
| Base de datos | PostgreSQL 16 + pgvector | Datos estructurados y vectores en un solo motor |
| OCR | Tesseract (`spa+eng`) con preprocesamiento OpenCV | Umbral adaptativo para fotos con sombra |
| Embeddings | API de Voyage (`voyage-4-lite`) | Ver "Decisiones" |
| Extracción | Claude Haiku 4.5 | Alto volumen, tarea acotada |
| Respuestas RAG | Claude Sonnet 5 | Lee cifras dentro de texto de OCR desordenado |
| Analista del panel | Claude Haiku 5.5 con tool use | Solo elige consultas y redacta: ver "Decisiones" |
| Acceso | Google OAuth + cookie HttpOnly firmada | Lista de acceso en la base, roles y alcance por usuario |
| Frontend | Next.js, TypeScript, Tailwind, shadcn/ui, Recharts | — |

## Resultados

Medido sobre 12 facturas sintéticas con etiquetas de referencia
(`fixtures/ground_truth.json`), 120 campos comparados.

| Métrica | Valor |
|---|---|
| Exactitud cuando el sistema responde | **93.3%** |
| Cobertura global | 81.7% |
| Abstención (campos donde dice "no sé") | 12% |
| **Fallos silenciosos** (error con confianza ≥ 0.85) | **2 de 120 campos (1.7%)** |
| Costo por documento | $0.0045 |
| Costo proyectado por 1000 documentos | $4.51 |

El número que más importa es el último de los de exactitud: **1.7% de fallos
silenciosos**. Es la tasa a la que el sistema se equivoca sin avisar. Todo lo
demás lo agarra un humano en la cola de revisión.

### Degradación por calidad del documento

| Dificultad | Cobertura | Exactitud si responde | Abstención |
|---|---|---|---|
| `clean` (PDF vectorial) | 100% | 100% | 0% |
| `scanned` (escáner, ruido, 1° de giro) | 100% | 100% | 0% |
| `photo` (foto de celular, sombra) | 90% | 90% | 0% |
| `hard` (fotocopia gastada, 7° de giro) | 5% | 20% | 75% |

La fila `hard` parece un desastre y no lo es del todo: de 20 campos, el modelo se
abstuvo en 15. No inventó — reconoció que no podía leer la imagen. Ese es el
comportamiento buscado, pero también indica que documentos con OCR por debajo de
60 de confianza deberían rechazarse en la entrada en lugar de consumir tokens.

### Contra una línea base sin LLM

`scripts/generate_fixtures.py` incluye un extractor por expresiones regulares que
además funciona como modo mock. Comparado con el modelo:

| Campo | Regex | LLM |
|---|---|---|
| `invoice_number` | 83% | 100% |
| `issue_date` | 83% | 100% |
| `vendor_tax_id` | 83% | 82% |
| **`total`** | **25%** | **91%** |
| `subtotal`, `tax_amount`, `buyer_name` | no lo intenta | 100%, 100%, 80% |

Las regex empatan en campos con formato fijo y colapsan en el total: agarran la
cifra más grande del documento y aciertan una de cada cuatro veces. El modelo
cuesta dinero solo donde aporta.

Reproducir:

```bash
python scripts/evaluate.py --api https://docu-flow-nine-xi.vercel.app/api
```

## Decisiones técnicas

### Confianza combinada de tres señales

Un LLM reporta 0.95 con la misma seguridad cuando acierta que cuando alucina. La
confianza de cada campo se calcula cruzando tres señales independientes y
quedándose con la más débil:

1. **La confianza autorreportada del modelo.** Mal calibrada por sí sola.
2. **Anclaje en el OCR.** Al modelo se le exige devolver el fragmento literal de
   donde sacó cada valor, y ese fragmento se busca entre las palabras que produjo
   Tesseract. Si no aparece, el valor se lo inventó. Verificado: valores reales
   anclan con confianza 0.92–0.96; valores inventados a mano quedan en 0.
3. **Validación por reglas.** Si `subtotal + IVA ≠ total`, los tres campos pierden
   confianza aunque el modelo jure lo contrario. Un total inconsistente reportado
   con 0.95 termina en **0.158** y entra a revisión.

El anclaje además da el bounding box gratis: ya sabemos qué palabras respaldan el
valor, así que el frontend puede resaltar la zona exacta de la página.

**Limitación conocida:** el anclaje protege de alucinaciones, no de errores de OCR
con alta confianza. Los 2 fallos silenciosos son Tesseract leyendo "GA" como "OA"
en un nombre. El modelo transcribió fielmente. La solución sería pasarle también
la imagen al modelo para que contraste.

### Búsqueda híbrida en Postgres, no una vector DB

`pgvector` con índice HNSW para la parte densa, más el full-text nativo de
Postgres (`tsvector` en español, índice GIN) para la léxica, fusionados con
Reciprocal Rank Fusion.

RRF fusiona por **posición**, no por puntaje: una distancia coseno y un `ts_rank`
no son magnitudes comparables, y normalizarlas exige calibrar pesos que cambian
con cada corpus.

Por qué las dos ramas, medido: buscando el número de factura `FAC-2026-1117`, la
rama léxica lo puso en posición 1 y la vectorial en la 7, enterrado bajo cuatro
documentos irrelevantes. Los embeddings son malos con identificadores porque
`FAC-2026-1117` y `FAC-2026-9882` son casi el mismo vector. Cuando ambas ramas
coinciden, el score de RRF se duplica (0.0313 contra 0.0164), que es exactamente
la señal de fusión funcionando.

*Trade-off:* por encima de unos pocos millones de fragmentos, un motor dedicado
escalaría mejor. A la escala de una PyME no se justifica la dependencia extra.

### El tamaño de fragmento se descubrió midiendo

El valor inicial de 900 caracteres hacía que cada factura cupiera en un solo
fragmento. La búsqueda semántica devolvía encabezados en lugar de la línea del
IVA, porque el embedding de una factura entera queda dominado por el nombre del
proveedor. Bajarlo a 350 alinea los fragmentos con la estructura real del
documento — encabezado, detalle, totales — y la línea del IVA pasa a tener su
propio vector.

Los cortes se hacen en límites de línea: partir a la mitad de
`IVA 13%: USD 401.57` haría que ese dato no se encuentre por ninguno de los dos
lados.

### Embeddings: por qué cambió la decisión tres veces

Se empezó con un modelo local (`multilingual-e5-base`) para que el costo no
escalara con el volumen. Al desplegar, el contenedor recibía SIGKILL: el modelo
con torch cargado ocupa unos 760 MB residentes, por encima del límite del plan
gratuito.

Reducir a `e5-small` bajó el pico a 762 MB — insuficiente, porque los modelos
multilingües cargan un vocabulario de 250.000 tokens y esa matriz domina el
tamaño sin importar cuántas capas tenga el modelo.

La solución fue mover los embeddings a la API de Voyage y sacar torch de la
imagen: de ~2 GB a 747 MB de imagen, y de ~760 MB a ~200 MB de memoria residente.
La recuperación además mejoró de forma visible.

La capa gratuita de Voyage limita a 3 peticiones por minuto, así que se agregó un
caché LRU de vectores de consulta y un control de ritmo por ventana deslizante
(`VOYAGE_REQUESTS_PER_MINUTE`). Medido: la segunda vez que se repite una consulta
pasa de 435 ms a 30 ms. Con método de pago el límite sube y el control se apaga
(`0`): una factura pasa de esperar ~20 s su turno a procesarse en 5–10 s.

La restricción real casi nunca es la que uno anticipa. El proveedor de embeddings
quedó detrás de una interfaz, así que el modelo local sigue disponible con
`EMBEDDING_PROVIDER=local`.

### La corrección humana se guarda aparte del valor original

`extracted_fields` conserva `value_text` (lo que dijo el modelo) y
`corrected_value` (lo que dijo el humano). El uso normal de la aplicación genera
un set de evaluación etiquetado sin pedirle a nadie que etiquete nada.

La corrección se propaga a la tabla `invoices`. Sin esa propagación aparece el
bug silencioso clásico: el usuario corrige, la interfaz muestra el valor bueno, y
los reportes siguen leyendo el valor malo de la otra tabla.

### Deduplicación de proveedores por trigramas

El OCR lee "Servicios Informaticos Pipil, S.A. de C.V." en un documento y
"Servicios informaticos Pipil, S.A." en otro. Agrupar por texto exacto parte el
mismo proveedor en dos y arruina cualquier reporte por proveedor.

`GET /invoices/vendors` agrupa por similitud de trigramas usando `pg_trgm`, y
expone las variantes fusionadas de cada grupo para que un humano pueda auditar la
decisión. El umbral es un parámetro con consecuencias de negocio: fusionar de más
mezcla el gasto de dos empresas distintas, fusionar de menos parte un proveedor en
dos.

*Limitación:* la asignación es voraz, no un clustering transitivo.

### Un analista con consultas fijas, no SQL libre

"¿Cuál fue el mes más alto?" no se puede responder con RAG (ver Arquitectura) y
darle SQL libre a un modelo es abrirle la base. El analista usa *tool use* con
cinco consultas escritas a mano —resumen, por mes, por proveedor, búsqueda de
facturas y estado de revisión— con parámetros enlazados. El modelo decide cuál
correr y con qué filtros; los números salen de Postgres. El alcance del usuario
lo pone el servidor, no es un argumento que el modelo controle.

<table>
  <tr>
    <td width="57%"><img src="docs/img/chat.webp" alt="El chat responde USD 3,209.20 y avisa que solo vio 8 fragmentos"></td>
    <td width="43%"><img src="docs/img/analista.webp" alt="El analista responde USD 3,490.57 con una consulta a los datos"></td>
  </tr>
  <tr>
    <td><b>Chat (RAG).</b> Contesta con lo que recuperó, cita la línea y avisa que no vio todas las facturas.</td>
    <td><b>Analista.</b> La misma pregunta sale de una consulta a Postgres: la factura más alta es otra.</td>
  </tr>
</table>

Las consultas devuelven nombres para el usuario y no de columna: con
`vendor_tax_id` el modelo traducía "CUIT" o "RUC", que no existen en El
Salvador; con "NIT del proveedor" acierta.

El modelo se eligió midiendo. Sobre 8 preguntas, Haiku 5.5 eligió las mismas
consultas y dio las mismas cifras que Sonnet 5, a **0.055 centavos por pregunta
contra 1.4** (26 veces menos) y más rápido. En el chat de facturas la comparación
salió distinta: sobre 15 preguntas Haiku falló 3 veces en leer un número que sí
estaba en el texto del OCR, así que el chat sigue en Sonnet. Cada modelo quedó
donde rinde.

### Espacios privados por dueño

Cada documento tiene dueño. Un revisor ve y consulta solo lo suyo; el demo
público, solo la vitrina que sube un admin; un admin, todo. La regla vive en un
solo lugar (`app/core/scope.py`) y la usan listados, revisión, búsqueda, RAG,
agregados, panel y analista. Un documento ajeno responde 404, no 403: no se
confirma que exista. La deduplicación por hash pasó a ser por dueño; global, la
segunda persona que subiera la misma factura recibiría la de otro.

### La VM gratuita pone los límites

Corre en una e2-micro de 1 GB. El OCR procesa una página a la vez (una lista de
diez páginas a 300 dpi eran ~250 MB vivos), reduce cada página a A4 a 300 dpi,
decodifica los JPEG ya reducidos y rechaza imágenes de más de 60 megapíxeles
leyendo solo la cabecera. Cada revisor tiene cupos de facturas, páginas, peso y
preguntas por día que el admin ajusta en el panel de administración.

### La factura electrónica no necesita IA

En El Salvador, el DTE de Hacienda llega por correo como PDF y como JSON. Leer
el PDF con OCR y un modelo para sacar datos que ya vienen estructurados sería
gastar dinero en adivinar. Si se sube el JSON, `app/services/dte.py` lo mapea
según los esquemas oficiales (factura 01, crédito fiscal 03, sujeto excluido
14; plano, envuelto en la respuesta de Hacienda o como JWS firmado): campos con
confianza 1.0, cero llamadas al modelo y la factura queda verificada al
instante. El proveedor se toma por su nombre comercial ("Super Selectos", no la
razón social), la misma factura subida dos veces se reconoce por su código de
generación, y las notas de crédito se rechazan por ahora: restarían del gasto y
el panel todavía no las descuenta.

### Proveedores unificados y categorías sin llamada extra

El OCR y el modelo escriben el mismo proveedor de varias formas: sin acentos,
con o sin "S.A. de C.V.", con una letra mal leída. Contados por separado, el
"proveedor principal" del panel mentía. Cada nombre se reduce a una clave
(minúsculas, sin acentos, sin sufijo legal) y se compara con trigramas de
`pg_trgm` contra los nombres ya unificados **del mismo dueño**; desde 0.6 de
similitud es el mismo proveedor ("ferreteria el constructor" /
"ferretena el constructor": 0.76), por debajo no ("super selectos" /
"super repuestos": 0.36). Se muestra la variante con acentos, porque el OCR los
pierde pero casi nunca los inventa. El nombre leído se conserva aparte.

La categoría (11 fijas: alimentos, combustible, servicios básicos…) sale de la
misma llamada de extracción, así que no cuesta una llamada más. Las facturas
anteriores se clasifican con un script: palabras clave primero y el modelo, en
lotes de 40, solo para lo que queda. Una persona puede cambiarla desde la
factura.

### Un Excel que se recalcula solo

`GET /invoices/export.xlsx` arma seis hojas con XlsxWriter: resumen con
tarjetas y gráficos nativos de Excel, facturas en una tabla con filtros, totales
por mes (sin saltarse meses vacíos), por proveedor y por categoría, y el detalle
de líneas. Los
resúmenes son fórmulas `SUMIFS` sobre la hoja de facturas, así que corregir un
total en el Excel actualiza los gráficos; cada fórmula lleva además su valor ya
calculado para que la vista previa del correo o del teléfono no muestre ceros.
Solo se suma la moneda principal y el formato no depende del estilo de tabla,
así se ve igual en Excel, Numbers, LibreOffice y Google Sheets.

### Dos idiomas sin librería de traducción

El idioma vive en una cookie. El layout raíz la lee en el servidor, así que la
primera respuesta ya llega en el idioma correcto, sin parpadeo. Los textos están
en diccionarios tipados: el español es la fuente y el inglés tiene que cumplir
el mismo tipo, así que un texto faltante es un error de compilación y no una
clave cruda en pantalla. Como la API entra por el proxy de Next en el mismo
dominio, la cookie llega sola al backend: un middleware ASGI la deja en una
`ContextVar` y cada mensaje se escribe donde se usa, `tr("…", "…")`. Los hilos
del chat y del analista copian el contexto, así que también responden en el
idioma de quien pregunta; el Excel cambia nombres de hojas y fórmulas.

### Una fila por llamada al modelo

`llm_calls` guarda tokens, costo estimado y latencia de cada invocación. Permite
responder "¿cuánto cuesta procesar mil facturas al mes?" con un número medido en
lugar de una estimación, que es la primera pregunta de quien firma el cheque.

## Endpoints

| Método | Ruta | Qué hace |
|---|---|---|
| `POST` | `/documents` | Sube un archivo. Deduplica por sha256 |
| `GET` | `/documents` | Lista con estado del pipeline |
| `POST` | `/documents/{id}/reprocess` | Reencola sin resubir el archivo |
| `GET` | `/documents/{id}/pages/{n}` | Texto OCR y palabras con bounding box |
| `GET` | `/documents/{id}/fields` | Campos con confianza y procedencia |
| `PATCH` | `/fields/{id}` | Corrección humana, se propaga a `invoices` |
| `GET` | `/review/queue` | Documentos pendientes, los peores primero |
| `GET` | `/search` | Búsqueda híbrida, expone el rango de cada rama |
| `POST` | `/chat` · `/chat/stream` | RAG con citas verificadas; la versión stream emite cada etapa |
| `POST` | `/analyst/ask` | Analista: tool use sobre consultas SQL fijas, por etapas (NDJSON) |
| `GET` | `/dashboard/overview` | Todo lo que dibuja el panel, filtrado por quien mira |
| `GET` | `/invoices/export.xlsx` | Excel con resumen, gráficos, facturas, totales y detalle |
| `GET` | `/invoices/categories` | Las categorías de gasto |
| `PUT` | `/documents/{id}/category` | Cambiar la categoría de una factura |
| `GET` | `/invoices/summary` | Agregados SQL sobre las facturas visibles |
| `GET` | `/invoices/vendors` | Proveedores deduplicados |
| `GET` | `/stats/cost` | Costo, latencia y volumen de llamadas |
| `GET` | `/auth/google/start` · `POST /auth/demo` | Entrada con Google o demo de un clic |
| `GET` · `POST` · `PATCH` | `/admin/users` | Accesos, roles y cupos por persona (admin) |
| `GET` | `/admin/activity` | Bitácora armada con los datos existentes (admin) |
| `DELETE` | `/documents/{id}` | Borra un documento y sus archivos (admin: cualquiera; revisor: lo suyo) |
| `POST` | `/admin/users/{id}/purge` | Vacía el espacio de una persona (admin) |

Documentación interactiva en `/docs`.

## Correr localmente

Requiere Docker.

```bash
cp .env.example .env      # poné tus API keys
docker compose up -d --build
docker compose exec api alembic upgrade head
python scripts/generate_fixtures.py
python scripts/seed_demo.py
```

`MOCK_LLM=true` (por defecto) corre el pipeline completo sin llamar al modelo ni
necesitar API key: usa el extractor heurístico, que además es la línea base de los
evals.

Los datos de prueba son sintéticos y reproducibles (`SEED = 20260907`). No hay
datos reales de ninguna empresa en este repositorio.

Para desplegar, ver [DEPLOY.md](DEPLOY.md).

## Qué demuestra este proyecto

| Área | En el código |
|---|---|
| **IA aplicada** | Extracción con schema validado, confianza calibrada contra tres señales, detección de alucinaciones por anclaje en el texto fuente |
| **OCR** | Tesseract con preprocesamiento adaptativo, bounding boxes por palabra, confianza ponderada por página |
| **RAG** | Búsqueda híbrida (pgvector + full-text) fusionada con RRF, citas verificadas carácter por carácter contra el original |
| **Agentes** | Tool use con consultas SQL fijas y alcance impuesto por el servidor, etapas en vivo, elección de modelo por costo medido |
| **Embeddings** | Proveedor intercambiable (API o modelo local), caché LRU de consultas, control de ritmo ante límites de cuota |
| **Backend** | FastAPI, Celery, SQLAlchemy 2.0, migraciones Alembic reversibles y probadas en CI |
| **Base de datos** | Modelado con procedencia y auditoría, índices HNSW y GIN, columnas generadas, deduplicación por trigramas |
| **Seguridad** | Google OAuth con lista de acceso, roles por permiso, espacios privados, cupos por usuario, topes del demo en Postgres |
| **Frontend** | Next.js 16 con TypeScript, revisión con lupa sobre la imagen original, panel con Recharts, administración de accesos, español e inglés |
| **Producción** | Docker, despliegue en GCP (Compute Engine) y Vercel, observabilidad de costo y latencia, GitHub Actions |

## Autor

**Gerardo Alberto Amaya** — Software Engineer

[![LinkedIn](https://img.shields.io/badge/LinkedIn-Gerardo%20Alberto%20Amaya-0A66C2?logo=linkedin&logoColor=white)](https://www.linkedin.com/in/gerardoalbertoamaya/)
[![GitHub](https://img.shields.io/badge/GitHub-GerardoAmaya-181717?logo=github&logoColor=white)](https://github.com/GerardoAmaya)
[![Email](https://img.shields.io/badge/Email-gerardoamayasv2000@gmail.com-EA4335?logo=gmail&logoColor=white)](mailto:gerardoamayasv2000@gmail.com)
[![Ubicación](https://img.shields.io/badge/El%20Salvador-Remoto%20tiempo%20completo-0F6B5C)](#)
