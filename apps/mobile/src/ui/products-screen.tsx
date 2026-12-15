import type { ConnectivityState } from "../connectivity/connectivity";
import type { CustomerRepository, ProductRepository } from "../data/ports";
import { ProductBrowser } from "./product-browser";

export interface ProductsScreenProps {
  readonly products: ProductRepository;
  /** Lets the Filtro choose the customer whose prices the catalog shows (same as the site). */
  readonly customers?: CustomerRepository | undefined;
  readonly onUnauthenticated: () => void;
  readonly connectivity?: ConnectivityState;
}

/**
 * Catálogo tab: read-only consultation (no customer, no cart) of the products on the device, with the list price of
 * the catalog reference table. The price for a customer is resolved inside Novo pedido and revalidated by the server.
 */
export function ProductsScreen({ products, customers, onUnauthenticated, connectivity }: ProductsScreenProps) {
  return <ProductBrowser title="Catálogo" products={products} customers={customers} onUnauthenticated={onUnauthenticated} connectivity={connectivity} />;
}
