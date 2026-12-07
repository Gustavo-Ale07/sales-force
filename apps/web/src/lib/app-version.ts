import type { ReleaseChannel } from "./runtime-config";

/** The product version the app of the same environment shows. Without a channel (development) it is the staging one. */
export function productVersionOf(channel: ReleaseChannel | undefined): string {
  return __PRODUCT_VERSION__[channel ?? "staging"];
}
