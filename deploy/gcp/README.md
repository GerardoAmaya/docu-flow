# Despliegue en GCP (e2-micro, capa gratuita)

Una VM con Docker corre la API + worker, Redis y Caddy (HTTPS automatico).
Postgres sigue en Neon.

Para que no cobre: e2-micro en `us-east1`, `us-west1` o `us-central1`, disco
`pd-standard` de hasta 30 GB, y que sea la unica e2-micro de la cuenta de
facturacion.

## En la VM

```bash
# Copiar backend/ y deploy/gcp/ a ~/docuflow conservando la estructura, y
# crear deploy/gcp/.env.prod a partir de .env.example (nunca va al repo).
cd ~/docuflow/deploy/gcp
echo "DOMAIN=<ip-con-guiones>.sslip.io" > .env
sudo docker compose up -d --build
curl https://<ip-con-guiones>.sslip.io/health   # auth_enabled: true
```

`sslip.io` resuelve `34-26-167-167.sslip.io` a esa IP, lo que basta para que
Caddy obtenga un certificado sin comprar dominio.

Variables minimas de `.env.prod`: `DATABASE_URL`, `ANTHROPIC_API_KEY`,
`MOCK_LLM=false`, `VOYAGE_API_KEY`, `EMBEDDING_PROVIDER=voyage`,
`CORS_ORIGINS=<dominio de Vercel>`, `AUTH_PASSWORD`.
