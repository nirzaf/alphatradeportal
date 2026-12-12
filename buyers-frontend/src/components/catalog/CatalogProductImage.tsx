import { useState } from "react";
import { PackageSearch } from "lucide-react";
import { useLanguage, type Product } from "@alphatrade/shared";

export function CatalogProductImage({
  product,
  sizes,
  compact,
  alt = "",
}: {
  product: Product;
  sizes: string;
  compact?: boolean;
  alt?: string;
}) {
  const { t } = useLanguage();
  const image = product.images?.[0] || product.image;
  const [failedImage, setFailedImage] = useState<string>();

  if (!image || failedImage === image) {
    return (
      <span
        className="flex size-full flex-col items-center justify-center gap-2 bg-surface-subtle px-2 text-center text-ink-muted"
        aria-hidden="true"
      >
        <PackageSearch className="size-8 shrink-0" strokeWidth={1.5} />
        {!compact && <span className="text-xs font-semibold">{t("imageUnavailable")}</span>}
      </span>
    );
  }

  return (
    <picture className="block size-full">
      {["image/avif", "image/webp"].map((type) => {
        const sources = product.imageSources?.filter((source) => source.type === type);
        if (!sources?.length) return null;
        return (
          <source
            key={type}
            type={type}
            sizes={sizes}
            srcSet={sources.map((source) => `${source.url} ${source.width}w`).join(", ")}
          />
        );
      })}
      <img
        src={image}
        alt={alt}
        width={640}
        height={480}
        loading="lazy"
        decoding="async"
        className="size-full object-contain motion-safe:transition-transform motion-safe:duration-300 motion-safe:group-hover:scale-105"
        onError={() => setFailedImage(image)}
      />
    </picture>
  );
}
