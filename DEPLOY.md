# Despliegue

Tres piezas: Postgres con pgvector, el backend (API + worker + Redis en una VM)
y el frontend. La combinación de abajo entra completa en capas gratuitas.

| Pieza | Proveedor | Por qué |
|---|---|---|
| Postgres + pgvector | Neon | Capa gratuita con pgvector disponible |
| Backend (API + worker + Redis + HTTPS) | GCP Compute Engine, e2-micro | Gratis siempre, con disco persistente para `/data` |
| Frontend | Vercel | Next.js sin configuración |

Lo único que cuesta dinero son los tokens: Claude para extraer y responder,
Voyage para embeddings (tiene capa gratuita).

---

## 1. Postgres

Creá un proyecto en Neon y habilitá las extensiones desde su consola SQL:

```sql
CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS pg_trgm;
```

Neon entrega la cadena en formato `postgresql://`; este proyecto usa psycopg 3,
así que cambiá el prefijo:

```
postgresql+psycopg://usuario:clave@host/basedatos?sslmode=require
```

Las migraciones corren solas al arrancar el contenedor.

## 2. La VM

### Condiciones para que sea gratis

La capa gratuita de Compute Engine cubre **una** e2-micro por cuenta de
facturación, y solo si se cumple todo esto:

- región `us-east1`, `us-west1` o `us-central1`;
- disco **`pd-standard`** de hasta 30 GB. La consola propone `pd-balanced` por
  defecto, y ese **se cobra**;
- ninguna otra e2-micro encendida en la misma cuenta de facturación.

La IP externa de esa VM no se cobra dentro de la capa gratuita.

Usá un proyecto de GCP propio para la demo y ponele una alerta de presupuesto
de 1 USD. La alerta avisa, no frena el gasto, pero alcanza para enterarse de
una configuración equivocada antes de fin de mes.

### Crearla

```bash
PROJECT=tu-proyecto
gcloud compute firewall-rules create allow-web --project=$PROJECT \
  --allow=tcp:80,tcp:443 --target-tags=web

gcloud compute instances create docuflow --project=$PROJECT \
  --zone=us-east1-b --machine-type=e2-micro \
  --boot-disk-type=pd-standard --boot-disk-size=30GB \
  --image-family=debian-12 --image-project=debian-cloud \
  --tags=web --metadata-from-file=startup-script=startup.sh
```

`startup.sh` agrega 2 GB de swap e instala Docker:

```bash
#!/bin/bash
if [ ! -f /swapfile ]; then
  fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile
  echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi
swapon -a
command -v docker >/dev/null || curl -fsSL https://get.docker.com | sh
```

**El swap no es opcional.** 1 GB de RAM alcanza para la API, el worker y
Tesseract porque los embeddings van por la API de Voyage y no hay torch en la
imagen. Pero OCR a 300 DPI sobre una foto grande deja picos que, sin swap,
terminan en el OOM killer.

Esperá a que el script termine antes de seguir: si lanzás `docker compose`
mientras Docker se instala, falla con `docker.sock: no such file`.

## 3. Backend

Copiá `backend/` y `deploy/gcp/` a la VM conservando la estructura, y creá
`deploy/gcp/.env.prod` **directamente en la VM** (nunca va al repo):

```
DATABASE_URL=postgresql+psycopg://...?sslmode=require
ANTHROPIC_API_KEY=sk-ant-...
MOCK_LLM=false
VOYAGE_API_KEY=...
EMBEDDING_PROVIDER=voyage
CORS_ORIGINS=https://tu-frontend.vercel.app
ENVIRONMENT=production
GOOGLE_CLIENT_ID=...apps.googleusercontent.com
GOOGLE_CLIENT_SECRET=GOCSPX-...
OAUTH_REDIRECT_URL=https://tu-frontend.vercel.app/api/auth/google/callback
FRONTEND_URL=https://tu-frontend.vercel.app
SESSION_SECRET=<python -c "import secrets; print(secrets.token_urlsafe(48))">
ADMIN_EMAILS=tu-correo@gmail.com
CHUNK_SIZE_CHARS=350
CHUNK_OVERLAP_CHARS=80
PRICE_INPUT_PER_MTOK={"claude-haiku-4-5-20251001": 1.0, "claude-sonnet-5": 2.0, "claude-haiku-5-5": 0.10}
PRICE_OUTPUT_PER_MTOK={"claude-haiku-4-5-20251001": 5.0, "claude-sonnet-5": 10.0, "claude-haiku-5-5": 0.50}
VOYAGE_REQUESTS_PER_MINUTE=0   # 3 sin método de pago en Voyage
# Opcionales (estos son los valores por defecto):
# REVIEWER_MAX_DOCUMENTS=30  REVIEWER_CHAT_PER_DAY=30
# REVIEWER_MAX_PAGES=10      REVIEWER_MAX_UPLOAD_MB=10
# ANALYST_MODEL=claude-haiku-5-5
```

Verificá los precios en claude.com/pricing antes de dejarlos fijos.

Levantalo:

```bash
cd ~/docuflow/deploy/gcp
echo "DOMAIN=34-26-167-167.sslip.io" > .env   # tu IP con guiones
sudo docker compose up -d --build
```

Qué corre ([`deploy/gcp/docker-compose.yml`](deploy/gcp/docker-compose.yml)):

- **api**: el Dockerfile de `backend/`, que migra, reencola documentos
  atascados y levanta uvicorn y el worker de Celery en el mismo contenedor.
- **redis**: local, sin persistencia. Celery consulta el broker
  constantemente; un Redis gestionado gratuito agota su cuota de comandos en
  días.
- **caddy**: HTTPS con Let's Encrypt. `sslip.io` resuelve
  `34-26-167-167.sslip.io` a esa IP, lo que basta para obtener un certificado
  sin comprar dominio. Hace falta HTTPS sí o sí: el frontend se sirve por
  HTTPS y el navegador bloquea llamadas a una API en HTTP plano.

El build en una e2-micro tarda varios minutos.

```bash
curl https://34-26-167-167.sslip.io/health
```

Esperás `pgvector: true`, `mock_llm: false` y **`google_auth: true`**. Sin
sesión, cualquier ruta de datos responde 401.

## 4. Datos de la demo

```bash
# Entrá con Google en el navegador y copiá la cookie docuflow_session.
DOCUFLOW_SESSION=... python scripts/seed_demo.py --api https://tu-frontend.vercel.app/api
```

Sube las 12 facturas, espera a que se procesen e imprime la cola de revisión.
Es idempotente: la deduplicación por hash evita crear documentos repetidos.
Cuesta unos cinco centavos en tokens.

**Antes de reprocesar, confirmá que la API key de Anthropic tiene saldo.**
Reprocesar borra primero los campos extraídos y después llama al modelo. Sin
crédito, el documento queda en `failed` y sin los datos que tenía. Probá con
un solo documento antes de lanzar todos.

## 5. Frontend

En Vercel, importá el repositorio con `frontend` como directorio raíz:

```
API_ORIGIN=https://34-26-167-167.sslip.io
```

El navegador nunca habla con la VM: Next reenvía `/api/*` a `API_ORIGIN`
(ver `frontend/next.config.ts`). Así la cookie de sesión es del mismo dominio
que el frontend, que es lo que los navegadores aceptan hoy, y las imágenes de
página cargan sin token en la URL. `API_ORIGIN` se lee al construir: si cambia,
hay que redesplegar.

## 6. Google

En Google Cloud → Google Auth Platform, creá un cliente "Aplicación web" con
la URI de redirección `https://tu-frontend.vercel.app/api/auth/google/callback`
(exactamente igual que `OAUTH_REDIRECT_URL`). Mientras la app esté en modo
"Prueba", solo entran los correos agregados como usuarios de prueba; al
publicarla, decide la lista de la tabla `users`, que se administra desde el
panel de **Administración** (`/admin`): personas, roles, cupos y bitácora.

---

## Verificación

```bash
API=https://tu-frontend.vercel.app/api

curl -s $API/health | python3 -m json.tool
curl -s -o /dev/null -w "%{http_code}\n" $API/documents        # 401 sin sesión
curl -s -c /tmp/demo -X POST $API/auth/demo | python3 -m json.tool   # entra el demo
curl -s -b /tmp/demo -o /dev/null -w "%{http_code}\n" -F file=@x.pdf $API/documents  # 403
```

Y en el navegador: entrá con Google (o con "Probar la demo"), abrí
`hard_01.jpg`, hacé clic en distintos campos y comprobá que la lupa sigue al
recuadro sobre la imagen. En **Panel**, preguntale al analista "¿cuál fue el mes
más alto?".

## Actualizar a una versión nueva

La carpeta de la VM no es un clon de git: se sube lo que está commiteado. Los
`.env` no están en git, así que el paquete no los pisa.

```bash
git archive --format=tar.gz -o bundle.tgz HEAD \
  backend deploy/gcp/docker-compose.yml deploy/gcp/Caddyfile
gcloud compute scp bundle.tgz docuflow:~/bundle.tgz --zone us-east1-b --project $PROJECT
gcloud compute ssh docuflow --zone us-east1-b --project $PROJECT --command \
  'cd ~/docuflow && tar xzf ~/bundle.tgz && cd deploy/gcp && sudo docker compose up -d --build api'
```

El contenedor corre las migraciones al arrancar. El frontend se despliega solo
con cada push a `main` (Vercel).

## Costo

Hospedaje: 0 USD si la VM cumple las condiciones de la sección 2.

Tokens, medidos:

| Qué | Modelo | Costo |
|---|---|---|
| Extraer una factura | Haiku 4.5 | ~0.4 centavos |
| Una pregunta al chat | Sonnet 5 | ~0.7 centavos |
| Una pregunta al analista | Haiku 5.5 | ~0.06 centavos |

Los topes acotan el peor caso: el demo admite 40 preguntas al día entre todos
los visitantes, y cada revisor sus propios cupos. El costo real queda en
`llm_calls`, se ve en el panel de Administración y en `/stats/cost`. Un modelo
sin precio en `PRICE_*_PER_MTOK` suma 0: configuralos todos.

Poné un límite de gasto mensual en la consola de Anthropic. Es lo único que
frena el gasto de verdad: las alertas de GCP solo avisan.

## Decisiones y limitaciones

**Google con lista de acceso, y un demo de un clic.** Google prueba quién es;
la tabla `users` decide si entra y con qué rol (admin o revisión). El demo es
público pero no puede subir, reprocesar ni guardar correcciones, y el chat
tiene dos topes diarios en Postgres: por visitante y global. El global es el
que acota el gasto, porque un visitante puede volver a entrar. Falta
aislamiento por organización para uso real.

**API y worker corren en el mismo contenedor.** Ambos necesitan el mismo
`/data`: el worker escribe las imágenes de página y la API las sirve. A
volumen real, lo correcto es mover los archivos a almacenamiento de objetos
(Cloud Storage) y separarlos.

**Los archivos viven en el disco de la VM.** Si la VM se borra, se pierden
los originales y las imágenes de página, aunque la base en Neon siga intacta.
Así se cayó la versión anterior en Railway: al desaparecer el servicio
desapareció el volumen. Se recupera resubiendo los fixtures (el hash
reconstruye la misma ruta) y reprocesando.

**La IP es efímera.** Sobrevive a reinicios, pero si detenés la VM y la
volvés a encender puede cambiar. Entonces hay que actualizar `DOMAIN`,
`NEXT_PUBLIC_API_URL` y redesplegar el frontend.
