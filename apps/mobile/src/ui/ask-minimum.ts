import type { CustomerPlace } from "@salesforce/domain";
import { minimumOrderOf, type CachedMinimumOrder } from "../data/minimum-order";
import type { EditorLine } from "../data/order-draft";
import type { OrderEntryConfiguration } from "../data/ports";
import type { useAppModal } from "./app-modal";

/**
 * Minimum order (owner 2026-12-10) before creating or sending: a block only informs (resolves `false`); a warning asks and
 * resolves `true` when the seller confirms.
 */
export function askMinimum(modal: Pick<ReturnType<typeof useAppModal>, "show">, outcome: { readonly action: "block" | "warn"; readonly message: string }): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    if (outcome.action === "block") {
      modal.show({ variant: "info", title: outcome.message, buttons: [{ label: "Ok", role: "primary", onPress: () => resolve(false) }] });
      return;
    }
    modal.show({
      variant: "confirm",
      title: outcome.message,
      buttons: [
        { label: "Seguir assim mesmo", role: "primary", onPress: () => resolve(true) },
        { label: "Voltar", role: "cancel", onPress: () => resolve(false) },
      ],
    });
  });
}

/**
 * "Duplicar" and "Repetir último pedido" make the copy on the device: the minimum is checked when it is created, as in a
 * new order. No negotiation type is copied, so the seller rule applies here; the negotiation minimum applies once chosen.
 */
export async function passesCopyMinimum(input: {
  readonly isSeller: boolean;
  readonly lines: readonly EditorLine[];
  readonly modal: Parameters<typeof askMinimum>[0];
  readonly configuration: () => Promise<OrderEntryConfiguration | null>;
  readonly rules: () => Promise<CachedMinimumOrder | null>;
  /** City and state of the customer of the copy. */
  readonly place?: () => Promise<CustomerPlace | null>;
}): Promise<boolean> {
  if (!input.isSeller) return true;
  const sales = (await input.configuration().catch(() => null))?.sales ?? null;
  const minimum = minimumOrderOf({ lines: input.lines, topCode: null, negotiationTypeCode: null, sales, cached: await input.rules(), place: (await input.place?.()) ?? null });
  return minimum === null || askMinimum(input.modal, minimum);
}
