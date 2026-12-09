import type { DraftRecord } from "@salesforce/mobile-db";
import type { OrderRepository } from "../data/ports";
import type { LocalOrdersPort } from "../offline/local-orders";
import type { AppModalApi } from "./app-modal";

export interface DeleteSaleInput {
  readonly draft: Pick<DraftRecord, "localId" | "remoteId">;
  readonly localOrders: Pick<LocalOrdersPort, "discard" | "purgeAfterServerDelete">;
  readonly orders?: Partial<Pick<OrderRepository, "remove">> | undefined;
  readonly offline: boolean;
  readonly modal: AppModalApi;
  /** "pedido" or "orçamento". */
  readonly noun: string;
  /** Called right after the question is confirmed and before anything is removed (a screen that watches its own record marks that it is leaving). */
  readonly onDeleting?: () => void;
}

/**
 * The one delete flow of a sale saved on the device, shared by the sale menu and the open draft ("Excluir"): same rule, same question.
 * Never sent to the server: dropped here, online or offline. Already saved on the server as a plain draft: the server deletes it first
 * (online only), then the local copy. Resolves `true` only when the sale is gone.
 */
export async function deleteSale({ draft, localOrders, orders, offline, modal, noun, onDeleting }: DeleteSaleInput): Promise<boolean> {
  const remoteId = draft.remoteId;
  const onServer = remoteId !== null;
  if (onServer && (offline || orders?.remove === undefined)) {
    modal.show({ variant: "error", title: "Sem conexão", message: `Conecte-se à internet para excluir este ${noun}, que já foi salvo no Force.` });
    return false;
  }
  const confirmed = await modal.confirm({
    title: `Excluir ${noun}?`,
    message: `Este ${noun} será removido deste aparelho e não será enviado ao Force. Esta ação não pode ser desfeita.`,
    confirmLabel: "Excluir",
    destructive: true,
  });
  if (!confirmed) return false;
  onDeleting?.();
  try {
    if (onServer && orders?.remove !== undefined) {
      try {
        await orders.remove(remoteId);
      } catch (error) {
        // Already gone from the server (404) is the same as deleted: only the local copy is left to drop.
        if ((error as { status?: number } | null)?.status !== 404) throw error;
      }
      await localOrders.purgeAfterServerDelete(draft.localId);
    } else {
      await localOrders.discard(draft.localId);
    }
    return true;
  } catch {
    modal.show({ variant: "error", title: "Não foi possível excluir", message: "Este pedido já foi enviado ao Force e não pode ser excluído por aqui." });
    return false;
  }
}
