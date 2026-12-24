import { ProductThumbnail } from "./ProductThumbnail";
import { resolveProductImageFit } from "./product-image-source";

export function CatalogCardImage({
  alt,
  contain = false,
  priority = false,
  sizes = "(max-width: 639px) calc(100vw - 2rem), (max-width: 1279px) 40vw, 260px",
  src,
  variant = "lg",
}: {
  alt: string;
  contain?: boolean;
  priority?: boolean;
  sizes?: string;
  src: string | null;
  variant?: "xs" | "sm" | "md" | "lg";
}) {
  const fit = contain ? "contain" : resolveProductImageFit(src);

  return (
    <ProductThumbnail
      alt={alt}
      className={`${fit === "cover" ? "object-cover" : "object-contain"} object-center`}
      fallbackClassName="object-contain p-8"
      priority={priority}
      sizes={sizes}
      src={src}
      variant={variant}
    />
  );
}
