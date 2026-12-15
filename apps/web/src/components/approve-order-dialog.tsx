import { Button, Dialog, DialogContent } from "@salesforce/ui";

export interface ApproveOrderDialogProps {
  open: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

/**
 * Asked before a sales order (never a quote, which stays editable) goes to Sankhya: the customer must have approved it, because
 * after the send it can no longer be changed (owner 2026-12-15). Same words as the app (PAR-1).
 */
export function ApproveOrderDialog({ open, onCancel, onConfirm }: ApproveOrderDialogProps) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onCancel()}>
      <DialogContent
        title="O cliente aprovou este pedido?"
        description="Depois de enviado ao Sankhya, o pedido não poderá mais ser alterado."
        footer={
          <>
            <Button variant="secondary" onClick={onCancel}>
              Voltar
            </Button>
            <Button variant="primary" onClick={onConfirm}>
              Sim, enviar
            </Button>
          </>
        }
      >
        <span className="sr-only">Confirmação do envio</span>
      </DialogContent>
    </Dialog>
  );
}
