import type { ReactNode } from "react";
import styles from "./ProductCard.module.css";

export function PartnerCardMedia({ children, sku }: { children: ReactNode; sku: string }) {
  return (
    <div className={styles.media} data-product-card-media>
      {children}
      <span className={styles.number} data-product-number>{sku}</span>
    </div>
  );
}
