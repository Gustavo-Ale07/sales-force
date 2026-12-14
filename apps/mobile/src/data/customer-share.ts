import { Share } from "react-native";
import { API_BASE_PATH } from "@salesforce/contracts";
import type { ShareLinkRepository, ShareLinkView } from "./ports";

/**
 * "Enviar para o cliente" (SHARE-1), seller side. Generates the one-use link online and opens the phone's share list with the message.
 * The token lives only in the local variables of `shareLink` until the share list closes: never logged, stored or put in an error.
 */
export interface CustomerSharePort {
  /** Generates the link and opens the share list. Rejects (nothing shared) when the server refuses or the device is offline. */
  shareLink(customerCode: number, kind?: "usual"): Promise<void>;
  /** Whether "Mandar itens de sempre" is offered for the customer (server rule: enough order history). */
  usualAvailable(customerCode: number): Promise<boolean>;
  list(customerCode: number): Promise<readonly ShareLinkView[]>;
  revoke(id: string): Promise<ShareLinkView>;
}

/** Opens the OS text share list (WhatsApp, e-mail...). `react-native`'s own `Share`: no native module beyond the build. */
export type TextShare = (message: string) => Promise<void>;

export const nativeTextShare: TextShare = async (message) => {
  await Share.share({ message });
};

/** The site's origin is the server's: the configured API base URL without the API path. */
export function siteOriginOf(baseUrl: string): string {
  const trimmed = baseUrl.replace(/\/+$/, "");
  return trimmed.endsWith(API_BASE_PATH) ? trimmed.slice(0, trimmed.length - API_BASE_PATH.length) : trimmed;
}

const SHARE_PATH = /^\/p\/[A-Za-z0-9_-]{43}$/;

/** Exact wording agreed with the owner (same on the site). */
export function shareMessage(origin: string, path: string): string {
  if (!SHARE_PATH.test(path)) throw new Error("share_path_invalid");
  return `Olá! Segue o link para fazer seu pedido na Plac: ${origin}${path}`;
}

export function createCustomerSharePort(repository: ShareLinkRepository, baseUrl: string, share: TextShare = nativeTextShare): CustomerSharePort {
  const origin = siteOriginOf(baseUrl);
  return {
    async shareLink(customerCode, kind) {
      const { path } = await repository.create(customerCode, kind);
      await share(shareMessage(origin, path));
    },
    usualAvailable: (customerCode) => repository.usualAvailable(customerCode),
    list: (customerCode) => repository.list(customerCode),
    revoke: (id) => repository.revoke(id),
  };
}
