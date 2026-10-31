from datetime import datetime
from decimal import Decimal

from sqlalchemy import (
    JSON,
    BigInteger,
    Boolean,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    Numeric,
    String,
    Text,
    UniqueConstraint,
    and_,
    func,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.modules.catalog.pricing import OFFER_CONSTRAINT
from app.modules.catalog.validation import PRICE_UNIT_CHECK, PRODUCT_SELLING_UNIT_COHERENT
from app.platform.database.database import Base
from app.platform.storage.models import DerivedAssetCleanupJob  # noqa: F401 - compatibility export


class Product(Base):
    __tablename__ = "products"
    __table_args__ = (
        CheckConstraint("price >= 0", name="price_nonnegative"),
        CheckConstraint(PRICE_UNIT_CHECK, name="product_price_unit_allowed"),
        CheckConstraint(PRODUCT_SELLING_UNIT_COHERENT, name="product_selling_unit_coherent"),
        CheckConstraint(OFFER_CONSTRAINT, name="scheduled_offer_coherent"),
        CheckConstraint("stock >= 0", name="stock_nonnegative"),
        CheckConstraint("reserved_stock >= 0", name="reserved_stock_nonnegative"),
        CheckConstraint("stock >= reserved_stock", name="stock_not_below_reserved"),
        CheckConstraint("non_sellable_stock >= 0", name="product_non_sellable_stock_nonnegative"),
        CheckConstraint("inventory_unit_version > 0", name="product_inventory_unit_version"),
        CheckConstraint(
            "stock::bigint >= reserved_stock::bigint + non_sellable_stock::bigint",
            name="product_sellable_reservation_bound",
        ),
        CheckConstraint("order_increment > 0", name="order_increment_positive"),
        CheckConstraint("minimum_order > 0", name="minimum_order_positive"),
        CheckConstraint("max_quantity IS NULL OR max_quantity > 0", name="max_quantity_positive"),
    )

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    sku: Mapped[str] = mapped_column(String(60), nullable=False, unique=True)
    name: Mapped[str] = mapped_column(String(180), nullable=False)
    description: Mapped[str] = mapped_column(Text, nullable=False, default="")
    localized: Mapped[dict[str, dict[str, str]] | None] = mapped_column(JSON, nullable=True)
    category: Mapped[str] = mapped_column(String(100), nullable=False)
    pack: Mapped[str] = mapped_column(String(120), nullable=False, default="")
    price: Mapped[Decimal] = mapped_column(Numeric(14, 2), nullable=False)
    price_unit: Mapped[str] = mapped_column(
        String(8), nullable=False, default="each", server_default="each"
    )
    pieces_per_unit: Mapped[int] = mapped_column(
        Integer, nullable=False, default=1, server_default="1"
    )
    custom_unit_label: Mapped[str | None] = mapped_column(String(40), nullable=True)
    old_price: Mapped[Decimal | None] = mapped_column(Numeric(14, 2), nullable=True)
    offer_price: Mapped[Decimal | None] = mapped_column(Numeric(14, 2), nullable=True)
    offer_starts_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True, index=True
    )
    offer_ends_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True, index=True
    )
    stock: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    # Optional inventory module (spec §7.2): units committed to open orders
    reserved_stock: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    non_sellable_stock: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    inventory_unit_version: Mapped[int] = mapped_column(
        Integer, nullable=False, default=1, server_default="1"
    )
    inventory_initialized: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="false"
    )
    # Ordering rules (spec §7.1): quantities must be a multiple of order_increment
    order_increment: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    max_quantity: Mapped[int | None] = mapped_column(Integer, nullable=True)
    low_stock_threshold: Mapped[int | None] = mapped_column(Integer, nullable=True)
    image_url: Mapped[str | None] = mapped_column(Text, nullable=True)
    images: Mapped[list["ProductImage"]] = relationship(
        back_populates="product",
        cascade="all, delete-orphan",
        order_by="ProductImage.position",
        primaryjoin=lambda: and_(
            Product.id == ProductImage.product_id,
            ProductImage.deleted_at.is_(None),
        ),
    )
    additional_category_links: Mapped[list["ProductAdditionalCategory"]] = relationship(
        back_populates="product",
        cascade="all, delete-orphan",
        order_by="ProductAdditionalCategory.category_id",
    )
    badge: Mapped[str | None] = mapped_column(String(40), nullable=True)
    minimum_order: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    featured_rank: Mapped[int] = mapped_column(Integer, nullable=False, default=100)
    show_stock_to_buyers: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        onupdate=func.clock_timestamp(),
    )

    @property
    def available_stock(self) -> int:
        """Reported sellable units: on-hand less reservations and non-sellable stock."""
        return self.stock - self.reserved_stock - (self.non_sellable_stock or 0)

    @property
    def image_urls(self) -> list[str]:
        urls = [image.url for image in self.images]
        if self.image_url and self.image_url not in urls:
            urls.insert(0, self.image_url)
        return urls

    @property
    def preferred_image_urls(self) -> list[str]:
        urls: list[str] = []
        for image in self.images:
            enhancement = image.__dict__.get("enhancement")
            if isinstance(enhancement, ProductImageEnhancement) and enhancement.optimized_url:
                urls.append(enhancement.optimized_url)
            else:
                urls.append(image.url)
        if self.image_url and not urls:
            urls.insert(0, self.image_url)
        return [url for url in urls if url]


class ProductImage(Base):
    __tablename__ = "product_images"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    product_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("products.id", ondelete="CASCADE"), nullable=False, index=True
    )
    url: Mapped[str] = mapped_column(Text, nullable=False, index=True)
    position: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    responsive_sources: Mapped[list[dict] | None] = mapped_column(JSON, nullable=True)
    responsive_source_url: Mapped[str | None] = mapped_column(Text, nullable=True)
    responsive_source_sha256: Mapped[str | None] = mapped_column(String(64), nullable=True)
    responsive_last_error: Mapped[str | None] = mapped_column(String(200), nullable=True)
    responsive_attempts: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    responsive_next_attempt_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    responsive_updated_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    # Retain a source tombstone while an old provider request or late worker
    # completion may still exist. Hard deletion would cascade the queue
    # history and make a late result impossible to fence/audit.
    deleted_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True, index=True
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    product: Mapped[Product] = relationship(back_populates="images")
    enhancement: Mapped["ProductImageEnhancement | None"] = relationship(
        back_populates="product_image", cascade="all, delete-orphan", uselist=False
    )


class StagedProductUpload(Base):
    """An administrator-owned object awaiting attachment to a product."""

    __tablename__ = "staged_product_uploads"

    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    actor_user_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("portal_users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    product_id: Mapped[int | None] = mapped_column(
        BigInteger, ForeignKey("products.id", ondelete="SET NULL"), nullable=True, index=True
    )
    object_key: Mapped[str] = mapped_column(String(255), nullable=False, unique=True)
    public_url: Mapped[str] = mapped_column(Text, nullable=False)
    mime_type: Mapped[str] = mapped_column(String(80), nullable=False)
    detected_format: Mapped[str] = mapped_column(String(20), nullable=False)
    size_bytes: Mapped[int] = mapped_column(Integer, nullable=False)
    status: Mapped[str] = mapped_column(String(20), nullable=False, default="pending", index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    expires_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, index=True
    )
    claimed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class ProductImageEnhancement(Base):
    """A generated candidate and the approved derivative for an immutable original."""

    __tablename__ = "product_image_enhancements"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    product_image_id: Mapped[int] = mapped_column(
        BigInteger,
        ForeignKey("product_images.id", ondelete="CASCADE"),
        nullable=False,
        unique=True,
        index=True,
    )
    # SHA-256 of the fetched source bytes. It is null until the worker has
    # actually fetched and verified the source; URL identity lives only in the
    # immutable job execution specification.
    source_sha256: Mapped[str | None] = mapped_column(String(64), nullable=True)
    generation: Mapped[int] = mapped_column(Integer, nullable=False, default=1, server_default="1")
    status: Mapped[str] = mapped_column(String(20), nullable=False, default="queued", index=True)
    optimized_url: Mapped[str | None] = mapped_column(Text, nullable=True)
    candidate_url: Mapped[str | None] = mapped_column(Text, nullable=True)
    model: Mapped[str] = mapped_column(String(120), nullable=False)
    prompt_version: Mapped[str] = mapped_column(String(80), nullable=False)
    width: Mapped[int | None] = mapped_column(Integer, nullable=True)
    height: Mapped[int | None] = mapped_column(Integer, nullable=True)
    mime_type: Mapped[str | None] = mapped_column(String(80), nullable=True)
    attempts: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    next_attempt_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True, index=True
    )
    leased_until: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    last_error: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )
    processed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    reviewed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    reviewed_by: Mapped[int | None] = mapped_column(
        BigInteger, ForeignKey("portal_users.id", ondelete="SET NULL"), nullable=True
    )
    product_image: Mapped[ProductImage] = relationship(back_populates="enhancement")
    jobs: Mapped[list["ProductImageJob"]] = relationship(
        back_populates="enhancement", cascade="all, delete-orphan"
    )


class ProductImageJob(Base):
    """Durable, idempotent queue entry for an enhancement attempt."""

    __tablename__ = "product_image_jobs"
    __table_args__ = (
        UniqueConstraint("idempotency_key", name="uq_product_image_jobs_idempotency"),
    )

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    enhancement_id: Mapped[int] = mapped_column(
        BigInteger,
        ForeignKey("product_image_enhancements.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    idempotency_key: Mapped[str] = mapped_column(String(180), nullable=False)
    # The model selected when this durable job was created.  This is kept on
    # the job, rather than read from runtime settings while processing, so a
    # default-model change cannot rewrite the history of an existing job.
    model: Mapped[str | None] = mapped_column(String(120), nullable=True)
    provider: Mapped[str | None] = mapped_column(String(40), nullable=True)
    executed_model: Mapped[str | None] = mapped_column(String(120), nullable=True)
    provider_model: Mapped[str | None] = mapped_column(String(120), nullable=True)
    model_verification_status: Mapped[str] = mapped_column(
        String(20), nullable=False, default="pending", server_default="unverified"
    )
    model_verified_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    status: Mapped[str] = mapped_column(String(20), nullable=False, default="queued", index=True)
    available_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), index=True
    )
    locked_until: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    claim_token: Mapped[str | None] = mapped_column(String(64), nullable=True)
    claimed_by: Mapped[str | None] = mapped_column(String(120), nullable=True)
    claimed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    heartbeat_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    generation: Mapped[int] = mapped_column(Integer, nullable=False, default=1, server_default="1")
    execution_spec: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    execution_spec_hash: Mapped[str | None] = mapped_column(String(64), nullable=True)
    dispatch_status: Mapped[str] = mapped_column(
        String(30), nullable=False, default="not_dispatched", server_default="not_dispatched"
    )
    replay_of_job_id: Mapped[int | None] = mapped_column(
        BigInteger, ForeignKey("product_image_jobs.id", ondelete="SET NULL"), nullable=True
    )
    provider_batch_name: Mapped[str | None] = mapped_column(String(255), nullable=True)
    provider_batch_submitted_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    provider_started_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    provider_completed_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    attempts: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    last_error: Mapped[str | None] = mapped_column(Text, nullable=True)
    diagnostics: Mapped[list[dict[str, object]] | None] = mapped_column(JSON, nullable=True)
    first_failed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    last_failed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    terminal_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    dead_lettered_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    requested_by: Mapped[int | None] = mapped_column(
        BigInteger, ForeignKey("portal_users.id", ondelete="SET NULL"), nullable=True, index=True
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )
    enhancement: Mapped[ProductImageEnhancement] = relationship(back_populates="jobs")


class ProductCategory(Base):
    __tablename__ = "product_categories"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    name: Mapped[str] = mapped_column(String(100), nullable=False, unique=True)
    __table_args__ = (Index("uq_product_categories_name_lower", func.lower(name), unique=True),)
    parent_id: Mapped[int | None] = mapped_column(
        BigInteger,
        ForeignKey("product_categories.id", ondelete="RESTRICT"),
        nullable=True,
        index=True,
    )
    localized: Mapped[dict[str, str] | None] = mapped_column(JSON, nullable=True)
    sort_order: Mapped[int] = mapped_column(Integer, nullable=False, default=100)
    active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class ProductAdditionalCategory(Base):
    """Optional category assignments; ``products.category`` remains primary."""

    __tablename__ = "product_additional_categories"
    __table_args__ = (Index("ix_product_additional_categories_category_id", "category_id"),)

    product_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("products.id", ondelete="CASCADE"), primary_key=True
    )
    category_id: Mapped[int] = mapped_column(
        BigInteger,
        ForeignKey("product_categories.id", ondelete="RESTRICT"),
        primary_key=True,
    )
    product: Mapped[Product] = relationship(back_populates="additional_category_links")
    category: Mapped[ProductCategory] = relationship()
