from pydantic import model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    environment: str = "development"
    database_url: str = "postgresql+asyncpg://alphatrade:alphatrade@localhost:5432/alphatrade"
    auth_jwks_url: str = "http://auth-service:3000/api/auth/jwks"
    auth_jwt_issuer: str = "http://localhost:8080"
    auth_jwt_audience: str = "alpha-trade-fastapi"
    auth_service_url: str = "http://auth-service:3000"
    internal_mail_token: str = "local-mail-token"
    cors_origins: str = "http://localhost:5173"
    database_pool_size: int = 10
    database_max_overflow: int = 20
    # Optional inventory module (spec §7): stock checks/reservations apply only when enabled
    enable_inventory: bool = False
    # Buyer may cancel while the order is pending, within this many minutes of submission (spec §9)
    order_cancel_cutoff_minutes: int = 120
    # Idempotency keys are retained for this long (spec §8.2)
    idempotency_ttl_hours: int = 24
    # Unconfirmed reservations auto-release after this many days (spec §7.2)
    reservation_expiry_days: int = 7

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        case_sensitive=False,
        extra="ignore",
    )

    @property
    def cors_origin_list(self) -> list[str]:
        return [origin.strip() for origin in self.cors_origins.split(",") if origin.strip()]

    @model_validator(mode="after")
    def validate_production_secrets(self) -> "Settings":
        if self.environment.lower() == "production":
            if self.internal_mail_token == "local-mail-token":
                raise ValueError("INTERNAL_MAIL_TOKEN must be configured in production")
            if self.auth_jwt_issuer.startswith("http://localhost"):
                raise ValueError("AUTH_JWT_ISSUER must be configured in production")
        return self


settings = Settings()
