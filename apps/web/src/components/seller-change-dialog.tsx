import { Alert, Button, Dialog, DialogClose, DialogContent, FormField, formatInteger } from "@salesforce/ui";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { sellersQueryOptions } from "../lib/api-queries";
import { useApi } from "../lib/app-context";
import { batchPending, batchProblems, batchUndoable, useSellerChange } from "../lib/seller-change";
import { SellerPicker } from "./seller-picker";

export interface SellerChangeDialogProps {
  customerCodes: number[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Called once the worker settled the batch (Sankhya confirmed or refused), so the caller can clear its selection. */
  onSettled?: () => void;
}

/** Manager/admin: assign a seller to one or many customers. The new seller shows only after Sankhya confirmed. */
export function SellerChangeDialog({ customerCodes, open, onOpenChange, onSettled }: SellerChangeDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {open ? <Body customerCodes={customerCodes} onSettled={onSettled} /> : null}
    </Dialog>
  );
}

function Body({ customerCodes, onSettled }: { customerCodes: number[]; onSettled?: () => void }) {
  const api = useApi();
  const sellers = useQuery(sellersQueryOptions(api));
  const active = (sellers.data?.items ?? []).filter((seller) => seller.active !== false);
  const [sellerCode, setSellerCode] = useState<number | null>(null);
  const change = useSellerChange();
  const { batch } = change;
  const pending = batchPending(batch);
  const problems = batchProblems(batch);
  const undoable = batchUndoable(batch);
  const settled = batch !== undefined && !pending;
  const single = customerCodes.length === 1;

  const submit = () => {
    if (sellerCode === null || change.busy) return;
    change.start.mutate({ customerCodes, sellerCode }, { onSuccess: (result) => result.pending === 0 && onSettled?.() });
  };

  return (
    <DialogContent
      title={single ? "Trocar vendedor" : "Atribuir vendedor"}
      description={single ? `Cliente ${customerCodes[0]}` : `${formatInteger(customerCodes.length)} clientes`}
      footer={
        <>
          <DialogClose asChild>
            <Button variant="secondary">{settled ? "Fechar" : "Cancelar"}</Button>
          </DialogClose>
          {settled && undoable.length > 0 ? (
            <Button variant="secondary" loading={change.busy} disabled={change.busy} onClick={() => change.undo.mutate(undefined, { onSuccess: () => onSettled?.() })}>
              Desfazer
            </Button>
          ) : null}
          {batch === undefined ? (
            <Button variant="primary" loading={change.busy} disabled={sellerCode === null || change.busy} onClick={submit}>
              {change.busy ? "Enviando..." : "Salvar"}
            </Button>
          ) : null}
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {change.failure ? (
          <Alert tone="danger" title={change.failure.title}>
            {change.failure.description}
          </Alert>
        ) : null}
        {batch === undefined ? (
          <FormField label="Vendedor">
            <SellerPicker sellers={active} value={sellerCode} loading={sellers.isPending} disabled={sellers.isPending || change.busy} onChange={setSellerCode} />
          </FormField>
        ) : (
          <p role="status" className="text-sm text-fg-muted">
            {pending ? "Enviando ao Sankhya..." : `${formatInteger(batch.sent)} de ${formatInteger(batch.total)} confirmados pelo Sankhya`}
          </p>
        )}
        {problems.length > 0 ? (
          <ul className="flex flex-col gap-1 text-sm">
            {problems.map((item) => (
              <li key={item.customerCode}>
                <span className="tabular-nums">{item.customerCode}</span>: {item.reasonMessage ?? "Não alterado"}
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </DialogContent>
  );
}
