import re
import time
from urllib.parse import urlsplit

from pydantic import Field, PrivateAttr, SecretStr, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    environment: str = "development"
    log_level: str = "INFO"
    app_version: str = "1.0.0"
    release_sha: str = "unknown"
    deployment_generation: str = "unknown"
    deployed_at: str = "unknown"
    base_domain: str = "localhost"
    buyer_base_url: str = ""
    admin_base_url: str = ""
    super_admin_base_url: str = ""
    feedback_notification_email: str = "superadmin@example.com"
    database_url: str = "postgresql+asyncpg://alphatrade:alphatrade@localhost:5432/alphatrade"
    database_application_name: str = "alphatrade-backend"
    auth_jwks_url: str = "http://auth-service:3000/api/auth/jwks"
    auth_jwt_issuer: str = "http://localhost:8080"
    auth_jwt_audience: str = "alpha-trade-fastapi"
    auth_service_url: str = "http://auth-service:3000"
    internal_mail_token: str = "local-mail-token"
    internal_auth_admin_token: str = "local-auth-admin-token"
    mail_provider: str = "smtp"
    usesend_webhook_secret: str = ""
    cors_origins: str = "http://localhost:5173,http://localhost:5174,http://localhost:5175"
    database_pool_size: int = Field(default=10, ge=1, le=50)
    database_max_overflow: int = Field(default=20, ge=0, le=50)
    database_pool_timeout_seconds: float = Field(default=10.0, gt=0, le=60)
    database_connect_timeout_seconds: float = Field(default=10.0, gt=0, le=60)
    database_command_timeout_seconds: float = Field(default=30.0, gt=0, le=300)
    health_database_timeout_seconds: float = Field(default=3.0, gt=0, le=30)
    health_auth_timeout_seconds: float = Field(default=3.0, gt=0, le=30)
    # Optional inventory module (spec §7): stock checks/reservations apply only when enabled
    enable_inventory: bool = False
    # Idempotency keys are retained for this long (spec §8.2)
    idempotency_ttl_hours: int = 24
    # Preparation only: activation is permitted exclusively in ENVIRONMENT=test.
    # No production sender or scheduled delivery worker is installed; a receiver
    # identifier is an internal alias, never an endpoint or approval.
    order_webhook_enabled: bool = False
    order_webhook_receiver_id: str = ""
    order_webhook_signing_secret: SecretStr = SecretStr("")
    facebook_app_id: str = ""
    facebook_app_secret: SecretStr = SecretStr("")
    facebook_oauth_redirect_uri: str = ""
    facebook_graph_api_version: str = "v26.0"
    whatsapp_enabled: bool = False
    whatsapp_live_enabled: bool = False
    # Deployment-supplied owner approval, independent of the portal. Never set
    # by a configuration request. A settings copy must also pass runtime checks.
    whatsapp_owner_approval: SecretStr = SecretStr("")
    _whatsapp_authorized_until: float = PrivateAttr(default=0)
    whatsapp_public_business_number: str = ""
    whatsapp_waba_id: str = ""
    whatsapp_phone_number_id: str = ""
    whatsapp_access_token: SecretStr = SecretStr("")
    whatsapp_app_secret: SecretStr = SecretStr("")
    whatsapp_webhook_verify_token: SecretStr = SecretStr("")
    whatsapp_graph_api_version: str = "v26.0"
    whatsapp_pilot_recipients: SecretStr = SecretStr("")
    whatsapp_flows_enabled: bool = False
    whatsapp_flow_id: str = ""
    whatsapp_flow_private_key_file: str = ""
    whatsapp_marketing_enabled: bool = False
    whatsapp_template_mappings: SecretStr = SecretStr("")
    # Outbox delivery loop: enabled by default; set to false to disable the
    # background flusher (e.g. when an external worker drains email_outbox).
    outbox_flush_enabled: bool = True
    outbox_flush_interval_seconds: int = 5
    outbox_flush_batch_size: int = 20
    outbox_email_delivery_concurrency: int = Field(default=4, ge=1, le=20)
    outbox_sms_delivery_concurrency: int = Field(default=4, ge=1, le=20)
    outbox_pending_warning_threshold: int = 50
    outbox_failed_warning_threshold: int = 1
    campaign_fanout_batch_size: int = Field(default=100, ge=10, le=500)
    campaign_worker_interval_seconds: float = Field(default=2.0, ge=0.1, le=60)
    campaign_job_lease_seconds: int = Field(default=120, ge=30, le=900)
    campaign_job_max_attempts: int = Field(default=5, ge=1, le=20)
    stock_alert_worker_interval_seconds: float = Field(default=15.0, ge=1, le=300)
    stock_alert_batch_size: int = Field(default=100, ge=10, le=500)
    # Unapproved reservations auto-release after this many days (spec §7.2).
    reservation_expiry_days: int = 7
    reservation_expiry_interval_seconds: int = 3600
    reservation_expiry_batch_size: int = 100
    mail_transaction_retention_days: int = Field(default=180, ge=30, le=730)
    mail_transaction_cleanup_interval_seconds: int = Field(default=86400, ge=3600, le=604800)
    mail_transaction_cleanup_batch_size: int = Field(default=500, ge=25, le=5000)
    mail_transaction_cleanup_max_batches_per_cycle: int = Field(default=10, ge=1, le=100)
    analytics_retention_days: int = Field(default=400, ge=30, le=3650)
    analytics_cleanup_interval_seconds: int = Field(default=86400, ge=86400, le=604800)
    analytics_cleanup_batch_size: int = Field(default=500, ge=25, le=5000)
    # RustFS / S3-compatible object storage for product images
    rustfs_endpoint: str = "http://rustfs:9000"
    rustfs_access_key: str = "alphatrade"
    rustfs_secret_key: str = "alphatrade-secret"
    rustfs_bucket: str = "products"
    feedback_storage_bucket: str = "feedback-private"
    claim_storage_bucket: str = "claims-private"
    rustfs_public_url: str = "http://localhost:9000"
    feedback_screenshot_upload_max_bytes: int = Field(
        default=4 * 1024 * 1024, ge=1, le=8 * 1024 * 1024
    )
    feedback_screenshot_stored_max_bytes: int = Field(
        default=2 * 1024 * 1024, ge=1, le=4 * 1024 * 1024
    )
    feedback_diagnostics_max_bytes: int = Field(default=256 * 1024, ge=1024, le=1024 * 1024)
    feedback_artifact_cleanup_interval_seconds: int = Field(default=3600, ge=60, le=604800)
    feedback_artifact_orphan_age_hours: int = Field(default=24, ge=1, le=720)
    feedback_artifact_cleanup_batch_size: int = Field(default=100, ge=1, le=1000)
    feedback_artifact_retention_days: int = Field(default=14, ge=1, le=14)
    object_storage_connect_timeout_seconds: float = Field(default=5.0, gt=0, le=30)
    object_storage_read_timeout_seconds: float = Field(default=15.0, gt=0, le=120)
    object_storage_max_attempts: int = Field(default=2, ge=1, le=5)
    min_image_dimension_px: int = 200
    max_image_dimension_px: int = 6000
    product_upload_ttl_hours: int = 1
    product_upload_cleanup_interval_seconds: int = 900
    # Loki + observability
    loki_url: str = "http://loki:3100"
    loki_basic_auth: str = ""
    loki_request_timeout_seconds: int = 4
    loki_max_limit: int = 1000
    loki_max_window_seconds: int = 7 * 24 * 60 * 60
    loki_max_response_bytes: int = 200_000
    slow_request_threshold_ms: int = 2000
    slow_query_threshold_ms: int = 1000
    # Gemini image enhancement. The API key is supplied only through deployment secrets.
    gemini_api_key: str = ""
    openai_api_key: str = ""
    gemini_model: str = "mai-image-2-6-flash"
    gemini_allowed_models: str = (
        "gemini-3.1-flash-lite-image,gemini-3.1-flash-image,mai-image-2-5-flash,mai-image-2-6-flash"
    )
    gemini_prompt_version: str = "product-white-background-v1"
    gemini_worker_enabled: bool = True
    gemini_batch_enabled: bool = True
    gemini_batch_poll_interval_seconds: int = Field(default=30, ge=10, le=300)
    gemini_batch_max_age_hours: int = Field(default=26, ge=24, le=48)
    gemini_input_max_dimension: int = Field(default=1024, ge=512, le=2048)
    gemini_max_attempts: int = 3
    gemini_request_timeout_seconds: int = 120
    gemini_output_size: int = 1024
    gemini_output_quality: int = 88
    azure_mai_endpoint: str = "https://mfmfazrinnew-resource.services.ai.azure.com"
    azure_mai_deployment_name: str = "mai-image-2-6-flash"
    azure_mai_api_key: str = ""
    azure_mai_use_entra_id: bool = False
    runtime_settings_encryption_key: str = ""
    invoice_signing_secret: str = ""
    recovery_controller_socket: str = "/run/alphatrade/recovery-controller.sock"
    recovery_controller_timeout_seconds: float = Field(default=5.0, gt=0, le=30)
    worker_group: str = "all"
    media_cpu_concurrency: int = Field(default=2, ge=1, le=4)

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        case_sensitive=False,
        extra="ignore",
    )

    @property
    def cors_origin_list(self) -> list[str]:
        return [origin.strip() for origin in self.cors_origins.split(",") if origin.strip()]

    @property
    def gemini_allowed_model_list(self) -> list[str]:
        return [model.strip() for model in self.gemini_allowed_models.split(",") if model.strip()]

    def is_mai_image_model(self, model: str) -> bool:
        from app.platform.storage.image_provider_registry import image_provider_for_model

        try:
            return image_provider_for_model(model).id == "azure-mai"
        except ValueError:
            return False

    @property
    def buyer_portal_url(self) -> str:
        if self.buyer_base_url:
            return self.buyer_base_url.rstrip("/")
        if self.base_domain and self.base_domain not in ("localhost", "127.0.0.1"):
            return f"https://{self.base_domain}"
        if self.environment.lower() == "production":
            return "https://alphatradecentre.com"
        return "http://localhost:5173"

    @property
    def admin_portal_url(self) -> str:
        if self.admin_base_url:
            return self.admin_base_url.rstrip("/")
        if self.base_domain and self.base_domain not in ("localhost", "127.0.0.1"):
            return f"https://admin.{self.base_domain}"
        return "http://localhost:5174"

    @property
    def meta_facebook_redirect_uri(self) -> str:
        if self.facebook_oauth_redirect_uri:
            return self.facebook_oauth_redirect_uri.rstrip("/")
        if self.base_domain in ("localhost", "127.0.0.1"):
            return "http://localhost:8080/api/v1/admin/facebook/callback"
        return f"https://api.{self.base_domain}/api/v1/admin/facebook/callback"

    @property
    def meta_facebook_credentials(self) -> tuple[str, str] | None:
        app_id = self.facebook_app_id.strip()
        secret = self.facebook_app_secret.get_secret_value()
        return (app_id, secret) if app_id and secret.strip() else None

    @property
    def whatsapp_flow_configuration_valid(self) -> bool:
        return bool(
            self.whatsapp_flows_enabled
            and re.fullmatch(r"[1-9][0-9]{0,31}", self.whatsapp_flow_id)
            and self.whatsapp_flow_private_key_file.startswith("/")
        )

    @property
    def whatsapp_configuration_issue(self) -> str | None:
        """Return the first safe readiness failure without blocking portal startup."""
        if not self.whatsapp_enabled:
            return "disabled"
        if not all(
            re.fullmatch(r"[1-9][0-9]{0,31}", value)
            for value in (self.whatsapp_waba_id, self.whatsapp_phone_number_id)
        ):
            return "invalid_provider_identity"
        if self.whatsapp_graph_api_version != "v26.0":
            return "unsupported_graph_version"
        credentials = (
            self.whatsapp_access_token.get_secret_value(),
            self.whatsapp_app_secret.get_secret_value(),
            self.whatsapp_webhook_verify_token.get_secret_value(),
            self.runtime_settings_encryption_key,
        )
        if any(
            not value.strip() or value.strip().lower().startswith("change-me")
            for value in credentials
        ):
            return "missing_credentials"
        if self.whatsapp_public_business_number and not re.fullmatch(
            r"\+[1-9][0-9]{1,14}", self.whatsapp_public_business_number
        ):
            return "invalid_business_number"
        raw_pilot = self.whatsapp_pilot_recipients.get_secret_value()
        if len(raw_pilot) > 1600 or any(
            not re.fullmatch(r"\+[1-9][0-9]{1,14}", number.strip())
            for number in raw_pilot.split(",")
            if raw_pilot.strip()
        ):
            return "invalid_pilot_recipients"
        # Invalid optional Flow configuration disables that feature, not chat.
        # A proposed global activation must still reject all incomplete flags.
        if (
            self.whatsapp_live_enabled
            and self.whatsapp_flows_enabled
            and not self.whatsapp_flow_configuration_valid
        ):
            return "missing_flow_configuration"
        if self.environment.lower() == "production" and not re.fullmatch(
            r"(?:[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)+[a-zA-Z]{2,63}",
            self.base_domain,
        ):
            return "invalid_public_domain"
        if self.whatsapp_live_enabled and (
            self.whatsapp_marketing_enabled or time.time() >= self._whatsapp_authorized_until
        ):
            return "live_authorization_unverified"
        return None

    def whatsapp_recipient_allowed(self, recipient: str) -> bool:
        """Apply the outer activation and pilot fence; domain consent is separate."""
        if self.whatsapp_configuration_issue is not None or not re.fullmatch(
            r"\+[1-9][0-9]{1,14}", recipient
        ):
            return False
        return self.whatsapp_live_enabled or recipient in {
            number.strip()
            for number in self.whatsapp_pilot_recipients.get_secret_value().split(",")
        }

    @property
    def super_admin_portal_url(self) -> str:
        if self.super_admin_base_url:
            return self.super_admin_base_url.rstrip("/")
        if self.base_domain and self.base_domain not in ("localhost", "127.0.0.1"):
            return f"https://superadmin.{self.base_domain}"
        return "http://localhost:5175"

    def order_webhook_credentials(self) -> tuple[str, bytes] | None:
        if not self.order_webhook_enabled:
            return None
        if self.environment.lower() != "test":
            raise ValueError(
                "ORDER_WEBHOOK_ENABLED is supported only in the test environment; "
                "no production sender or scheduled worker is installed"
            )
        receiver = self.order_webhook_receiver_id
        if not re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}", receiver):
            raise ValueError("ORDER_WEBHOOK_RECEIVER_ID must be a bounded receiver identifier")
        secret = self.order_webhook_signing_secret.get_secret_value()
        if (
            not secret.strip()
            or len(secret.encode()) < 32
            or secret.strip().lower().startswith("change-me")
        ):
            raise ValueError(
                "ORDER_WEBHOOK_SIGNING_SECRET must be at least 32 non-placeholder bytes"
            )
        return receiver, secret.encode()

    @model_validator(mode="after")
    def validate_production_secrets(self) -> "Settings":
        self.order_webhook_credentials()
        facebook_app_id = self.facebook_app_id.strip()
        facebook_app_secret = self.facebook_app_secret.get_secret_value()
        if bool(facebook_app_id) != bool(facebook_app_secret):
            raise ValueError("FACEBOOK_APP_ID and FACEBOOK_APP_SECRET must be configured together")
        if facebook_app_id and not self.runtime_settings_encryption_key.strip():
            raise ValueError(
                "RUNTIME_SETTINGS_ENCRYPTION_KEY is required when Facebook Page tokens are enabled"
            )
        if not re.fullmatch(r"v[0-9]+\.[0-9]+", self.facebook_graph_api_version):
            raise ValueError("FACEBOOK_GRAPH_API_VERSION must use the vNN.N format")
        if self.facebook_oauth_redirect_uri:
            redirect = urlsplit(self.facebook_oauth_redirect_uri)
            local_http = redirect.scheme == "http" and redirect.hostname in {
                "localhost",
                "127.0.0.1",
            }
            if (
                (redirect.scheme != "https" and not local_http)
                or not redirect.hostname
                or redirect.path.rstrip("/") != "/api/v1/admin/facebook/callback"
                or redirect.username
                or redirect.password
                or redirect.query
                or redirect.fragment
            ):
                raise ValueError(
                    "FACEBOOK_OAUTH_REDIRECT_URI must be an HTTPS Meta callback URL "
                    "or a localhost callback"
                )
        if not self.feedback_notification_email.strip() or not re.fullmatch(
            r"[^@\s]+@[^@\s]+\.[^@\s]+", self.feedback_notification_email.strip()
        ):
            raise ValueError("FEEDBACK_NOTIFICATION_EMAIL must be a valid email address")
        if self.min_image_dimension_px < 1:
            raise ValueError("MIN_IMAGE_DIMENSION_PX must be at least 1")
        if self.max_image_dimension_px < self.min_image_dimension_px:
            raise ValueError(
                "MAX_IMAGE_DIMENSION_PX must be greater than or equal to MIN_IMAGE_DIMENSION_PX"
            )
        mai_endpoint = self.azure_mai_endpoint.strip().rstrip("/")
        if not re.fullmatch(r"https://[a-z0-9-]+\.services\.ai\.azure\.com", mai_endpoint):
            raise ValueError(
                "AZURE_MAI_ENDPOINT must be an HTTPS Microsoft Foundry resource endpoint"
            )
        if not re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9_.-]{2,127}", self.azure_mai_deployment_name):
            raise ValueError("AZURE_MAI_DEPLOYMENT_NAME must be a bounded deployment name")
        if self.worker_group not in {"all", "core", "notification", "media", "maintenance"}:
            raise ValueError(
                "WORKER_GROUP must be one of: all, core, notification, media, maintenance"
            )
        if not re.fullmatch(r"[a-zA-Z0-9_.-]{3,63}", self.database_application_name):
            raise ValueError(
                "DATABASE_APPLICATION_NAME must be a bounded PostgreSQL application name"
            )
        if (
            not re.fullmatch(r"[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]", self.feedback_storage_bucket)
            or self.feedback_storage_bucket == self.rustfs_bucket
        ):
            raise ValueError(
                "FEEDBACK_STORAGE_BUCKET must be a valid bucket distinct from RUSTFS_BUCKET"
            )
        if not re.fullmatch(
            r"[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]", self.claim_storage_bucket
        ) or self.claim_storage_bucket in {self.rustfs_bucket, self.feedback_storage_bucket}:
            raise ValueError(
                "CLAIM_STORAGE_BUCKET must be a valid bucket distinct from other buckets"
            )
        if self.environment.lower() == "production":
            if self.internal_mail_token == "local-mail-token":
                raise ValueError("INTERNAL_MAIL_TOKEN must be configured in production")
            if self.mail_provider.strip().lower() == "usesend":
                webhook_secret = self.usesend_webhook_secret.strip()
                if len(webhook_secret) < 32 or webhook_secret.lower().startswith("change-me"):
                    raise ValueError(
                        "USESEND_WEBHOOK_SECRET must be a dedicated secret of at least 32 characters when MAIL_PROVIDER=usesend"
                    )
            elif self.usesend_webhook_secret and len(self.usesend_webhook_secret) < 32:
                raise ValueError("USESEND_WEBHOOK_SECRET must be at least 32 characters")
            if self.auth_jwt_issuer.startswith("http://localhost"):
                raise ValueError("AUTH_JWT_ISSUER must be configured in production")
            invoice_key = self.invoice_signing_secret.strip()
            if len(invoice_key) < 32:
                raise ValueError(
                    "INVOICE_SIGNING_SECRET must be a dedicated production secret of at least 32 characters"
                )
        return self


settings = Settings()
