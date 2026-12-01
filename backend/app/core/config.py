from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    app_name: str = "DocuFlow"
    environment: str = "development"

    # Origenes permitidos, separados por coma. En produccion hay que poner el
    # dominio real del frontend: con localhost cableado, el navegador bloquea
    # todas las llamadas desde el sitio desplegado.
    cors_origins: str = "http://localhost:3000"

    database_url: str = "postgresql+psycopg://docuflow:docuflow@db:5432/docuflow"
    redis_url: str = "redis://redis:6379/0"

    storage_dir: str = "/data/uploads"
    page_image_dir: str = "/data/pages"
    # Tope por archivo para admins. Los revisores tienen el suyo, mas bajo.
    max_upload_mb: int = 25
    # Una imagen se descomprime entera en RAM (48 MP son ~140 MB) y la VM
    # tiene 1 GB. Mas de esto se rechaza al subir, antes de abrirla en serio.
    max_image_megapixels: int = 60

    # --- Autenticacion ---
    # Google dice quien es; la tabla users decide si entra. Sin estas dos
    # variables la entrada con Google responde 503 (util en tests y local).
    google_client_id: str | None = None
    google_client_secret: str | None = None
    # Tiene que coincidir caracter por caracter con la registrada en Google.
    # Pasa por el proxy de Vercel, asi la cookie queda en el dominio del front.
    oauth_redirect_url: str = "http://localhost:3000/api/auth/google/callback"
    frontend_url: str = "http://localhost:3000"
    # Firma la cookie de sesion. En produccion es obligatoria.
    session_secret: str | None = None
    session_max_age_seconds: int = 12 * 3600
    # Correos que arrancan como admin (separados por coma). Solo siembran:
    # nunca pisan el rol de alguien que ya existe ni reactivan a nadie.
    admin_emails: str = ""

    # --- Usuario demo ---
    # Cuenta compartida de un clic. Ve todo, corrige en modo simulado y
    # pregunta al chat con tope; no sube ni reprocesa.
    demo_email: str = "demo@docuflow.app"
    demo_enabled: bool = True
    demo_login_global_per_minute: int = 30
    demo_chat_per_visitor_per_day: int = 10
    demo_chat_global_per_day: int = 40
    # Tope de seguridad para cuentas reales: evita que un bucle vacie el saldo.
    user_chat_per_day: int = 200

    # --- Cupos de un revisor (alguien probando con sus facturas) ---
    # Por defecto de cada revisor; el admin los cambia por persona en el panel.
    # Los admins no tienen tope de documentos ni de paginas.
    reviewer_max_documents: int = 30
    reviewer_chat_per_day: int = 30
    # Un PDF de 100 paginas cuesta 100 veces mas y ocupa el worker de la VM
    # chica por un buen rato. Una factura cabe de sobra en 10.
    reviewer_max_pages: int = 10
    # Una factura, aun foto de celular, pesa 1-6 MB. 10 deja margen.
    reviewer_max_upload_mb: int = 10
    # Los topes diarios se reinician a medianoche de aqui, no de UTC.
    timezone: str = "America/El_Salvador"

    # --- LLM ---
    # Cuando es True el pipeline corre completo sin gastar tokens ni necesitar API key.
    mock_llm: bool = True
    anthropic_api_key: str | None = None

    # Extraccion: alto volumen, tarea acotada -> modelo barato.
    extraction_model: str = "claude-haiku-4-5-20251001"
    # Respuestas del chat RAG: bajo volumen, requiere razonar -> modelo fuerte.
    answer_model: str = "claude-sonnet-5"
    # Analista del panel: elige consultas SQL fijas y redacta con el resultado.
    # Haiku 5.5: en una comparacion de 8 preguntas eligio las mismas consultas
    # y dio las mismas cifras que Sonnet 5, a ~1/26 del costo (0.055 vs 1.4
    # centavos por pregunta). Los numeros salen de SQL, no del modelo.
    analyst_model: str = "claude-haiku-5-5"
    llm_max_tokens: int = 4096

    # Precio por millon de tokens, por modelo. Consulta claude.com/pricing
    # y ajusta en el .env. Se usa solo para calcular cost_usd en llm_calls.
    price_input_per_mtok: dict[str, float] = {}
    price_output_per_mtok: dict[str, float] = {}

    # --- Embeddings (locales, sin costo por token) ---
    # "voyage" llama a la API y no necesita torch en el contenedor.
    # "local" usa sentence-transformers: sin costo por token, pero ~760 MB
    # residentes y torch instalado.
    embedding_provider: str = "voyage"
    voyage_api_key: str | None = None
    voyage_model: str = "voyage-4-lite"
    # Llamadas a Voyage por minuto, por proceso. Sin metodo de pago Voyage
    # permite 3; con tarjeta el limite sube y se puede poner 0 (sin tope).
    voyage_requests_per_minute: int = 3
    embedding_dim: int = 1024

    # Cuantas consultas distintas se recuerdan por proceso. Cada vector de
    # 1024 dimensiones ocupa unos 8 KB, asi que 256 entradas son ~2 MB.
    query_cache_size: int = 256

    # Solo aplican con embedding_provider="local".
    embedding_model: str = "intfloat/multilingual-e5-small"
    embedding_batch_size: int = 4
    chunk_size_chars: int = 900
    chunk_overlap_chars: int = 150

    # --- OCR ---
    ocr_languages: str = "spa+eng"
    ocr_dpi: int = 300
    # Lado mayor de la pagina que se le pasa al OCR. 3508 px es un A4 a 300
    # dpi: mas resolucion no mejora la lectura y multiplica la memoria. Las
    # fotos de 48 MP y los PDFs con paginas gigantes se reducen a esto.
    ocr_max_side_px: int = 3508
    # Debajo de esta confianza media, la página se marca para revisión humana.
    ocr_min_confidence: float = 70.0

    # Un campo extraído por debajo de este umbral entra a la cola de revisión.
    field_review_threshold: float = 0.85
    # Campos sin los cuales una factura no se puede contabilizar. Si vienen
    # vacios van a revision en vez de quedar como "sin dato".
    required_fields: list[str] = ["vendor_tax_id", "invoice_number", "total"]

    @property
    def is_production(self) -> bool:
        return self.environment == "production"

    @property
    def admin_email_list(self) -> list[str]:
        return [e.strip().lower() for e in self.admin_emails.split(",") if e.strip()]

    @property
    def cors_origin_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]


@lru_cache
def get_settings() -> Settings:
    return Settings()


settings = get_settings()
