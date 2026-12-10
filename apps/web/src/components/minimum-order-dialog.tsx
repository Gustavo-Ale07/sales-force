import { Button, Dialog, DialogClose, DialogContent } from "@salesforce/ui";
import { isHttpError } from "../lib/http-error";

/** The question the server asks before creating a document below a minimum that only warns; `null` for any other failure. */
export function minimumWarningOf(error: unknown): string | null {
  if (!isHttpError(error) || error.status !== 409 || (error as { reason?: string }).reason !== "minimum_order_warning") return null;
  return error.message ?? null;
}

/** "Avisar" (owner 2026-12-10): the message with the value, and the seller goes on only by confirming. */
export function MinimumOrderDialog({ message, onConfirm, onCancel }: { message: string | null; onConfirm: () => void; onCancel: () => void }) {
  return (
    <Dialog open={message !== null} onOpenChange={(open) => !open && onCancel()}>
      <DialogContent
        title="Pedido abaixo do mínimo"
        description={message ?? ""}
        footer={
          <>
            <DialogClose asChild>
              <Button variant="secondary">Voltar</Button>
            </DialogClose>
            <Button variant="primary" onClick={onConfirm}>
              Seguir assim mesmo
            </Button>
          </>
        }
      />
    </Dialog>
  );
}
