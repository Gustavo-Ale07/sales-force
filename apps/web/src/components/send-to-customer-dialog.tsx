import { Alert, Button, Dialog, DialogClose, DialogContent, FormField, Input } from "@salesforce/ui";
import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { createOrderPreviewLink } from "../lib/api-mutations";
import { useApi } from "../lib/app-context";
import { describeApiError } from "../lib/error-message";
import { isEmailAddress, mailtoUrlOf, whatsappNumberOf, whatsappUrlOf } from "../lib/send-to-customer";

type Channel = "whatsapp" | "email";

export interface SendToCustomerDialogProps {
  /** An order already saved on the server: the server builds the document from it, nothing of the content comes from here. */
  orderId: string;
  customerName: string;
  /** From the customer's registry; the seller may correct them here (nothing is written back). */
  initialMobile: string;
  initialEmail: string;
  /** The order already left the assembly: the message does not call it unconfirmed. */
  confirmed?: boolean;
  onClose: () => void;
}

/** "Enviar para o cliente" (owner 2026-12-15): a read-only link to the PDF of the order, sent by WhatsApp or e-mail. */
export function SendToCustomerDialog({ orderId, customerName, initialMobile, initialEmail, confirmed = false, onClose }: SendToCustomerDialogProps) {
  const api = useApi();
  const [mobile, setMobile] = useState(initialMobile);
  const [email, setEmail] = useState(initialEmail);
  const [attempted, setAttempted] = useState<Channel | null>(null);

  const create = useMutation({ mutationFn: () => createOrderPreviewLink(api, orderId) });

  const whatsappNumber = whatsappNumberOf(mobile);
  const emailOk = isEmailAddress(email);

  async function send(channel: Channel) {
    setAttempted(channel);
    if (channel === "whatsapp" ? whatsappNumber === null : !emailOk) return;
    // Opened now and filled once the link exists: browsers block a window opened after an await.
    const target = window.open("about:blank", "_blank");
    // The page that receives it gets no handle back to this one.
    if (target !== null) target.opener = null;
    try {
      const link = await create.mutateAsync();
      if (!link) throw new Error("no link");
      const url = `${window.location.origin}${link.path}`;
      const message = confirmed ? `Olá, ${customerName}. Segue o seu pedido: ${url}` : `Olá, ${customerName}. Segue o pedido para sua conferência (ainda não confirmado): ${url}`;
      const destination =
        channel === "whatsapp" && whatsappNumber !== null ? whatsappUrlOf(whatsappNumber, message) : mailtoUrlOf(email, confirmed ? "Seu pedido" : "Pedido para conferência", message);
      if (target !== null) target.location.href = destination;
      else window.location.href = destination;
      onClose();
    } catch {
      target?.close();
    }
  }

  const failure = create.isError ? describeApiError(create.error, "Não foi possível gerar o link") : null;

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        title="Enviar para o cliente"
        footer={
          <>
            <DialogClose asChild>
              <Button variant="secondary">Voltar</Button>
            </DialogClose>
            <Button variant="secondary" loading={create.isPending} onClick={() => void send("email")}>
              E-mail
            </Button>
            <Button variant="primary" loading={create.isPending} onClick={() => void send("whatsapp")}>
              WhatsApp
            </Button>
          </>
        }
      >
        {failure ? (
          <Alert tone="danger" title={failure.title}>
            {failure.description}
          </Alert>
        ) : null}
        <FormField label="Celular" error={attempted === "whatsapp" && whatsappNumber === null ? "Informe o celular com DDD" : undefined}>
          <Input size="md" inputMode="tel" autoComplete="off" value={mobile} onChange={(event) => setMobile(event.target.value)} />
        </FormField>
        <FormField label="E-mail" error={attempted === "email" && !emailOk ? "Informe um e-mail válido" : undefined}>
          <Input size="md" type="email" autoComplete="off" value={email} onChange={(event) => setEmail(event.target.value)} />
        </FormField>
      </DialogContent>
    </Dialog>
  );
}
