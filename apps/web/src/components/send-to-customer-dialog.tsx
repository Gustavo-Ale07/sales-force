import { Alert, Button, Dialog, DialogClose, DialogContent, FormField, Input } from "@salesforce/ui";
import type { ApiSchema } from "@salesforce/contracts/client";
import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { createOrderPreviewLink } from "../lib/api-mutations";
import { useApi } from "../lib/app-context";
import { describeApiError } from "../lib/error-message";
import { isEmailAddress, mailtoUrlOf, whatsappNumberOf, whatsappUrlOf } from "../lib/send-to-customer";

type Channel = "whatsapp" | "email";

export interface SendToCustomerDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  customerName: string;
  /** From the customer's registry; the seller may correct them here (nothing is written back). */
  initialMobile: string;
  initialEmail: string;
  /** The document of the order as it is now, before it is saved or confirmed. */
  buildRequest: () => ApiSchema<"CreateOrderPreviewLinkRequest">;
}

/** Mounted only while open, so each opening starts from the registry values. "Enviar para o cliente" (owner 2026-12-15): a link that only reads the unconfirmed document, sent by WhatsApp or e-mail. */
export function SendToCustomerDialog({ open, onOpenChange, customerName, initialMobile, initialEmail, buildRequest }: SendToCustomerDialogProps) {
  const api = useApi();
  const [mobile, setMobile] = useState(initialMobile);
  const [email, setEmail] = useState(initialEmail);
  const [attempted, setAttempted] = useState<Channel | null>(null);

  const create = useMutation({ mutationFn: () => createOrderPreviewLink(api, buildRequest()) });

  const whatsappNumber = whatsappNumberOf(mobile);
  const emailOk = isEmailAddress(email);

  async function send(channel: Channel) {
    setAttempted(channel);
    if (channel === "whatsapp" ? whatsappNumber === null : !emailOk) return;
    // Opened now and filled once the link exists: browsers block a window opened after an await.
    const target = window.open("about:blank", "_blank");
    try {
      const link = await create.mutateAsync();
      const url = `${window.location.origin}${link.path}`;
      const message = `Olá, ${customerName}. Segue o pedido para sua conferência (ainda não confirmado): ${url}`;
      const destination =
        channel === "whatsapp" && whatsappNumber !== null ? whatsappUrlOf(whatsappNumber, message) : mailtoUrlOf(email, "Pedido para conferência", message);
      if (target !== null) target.location.href = destination;
      else window.location.href = destination;
      onOpenChange(false);
    } catch {
      target?.close();
    }
  }

  const failure = create.isError ? describeApiError(create.error, "Não foi possível gerar o link") : null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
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
