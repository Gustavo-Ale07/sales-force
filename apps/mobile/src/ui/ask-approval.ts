import type { useAppModal } from "./app-modal";

/**
 * Before a sales order (never a quote, which stays editable) is confirmed for Sankhya: the customer must have approved it, because
 * after the send it can no longer be changed (owner 2026-12-15). Asked at the moment the seller confirms, also when the sending
 * itself happens later, on reconnecting. Same words as the site (PAR-1). Resolves `true` only on "Sim, enviar".
 */
export function askCustomerApproval(modal: Pick<ReturnType<typeof useAppModal>, "show">): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    modal.show({
      variant: "confirm",
      title: "O cliente aprovou este pedido?",
      message: "Depois de enviado ao Sankhya, o pedido não poderá mais ser alterado.",
      buttons: [
        { label: "Sim, enviar", role: "primary", onPress: () => resolve(true) },
        { label: "Voltar", role: "cancel", onPress: () => resolve(false) },
      ],
    });
  });
}
