import { Button } from "@salesforce/ui";
import { useQuery } from "@tanstack/react-query";
import { Send } from "lucide-react";
import { useState } from "react";
import { customerQueryOptions } from "../lib/api-queries";
import { useApi } from "../lib/app-context";
import { SendToCustomerDialog } from "./send-to-customer-dialog";

/** "Enviar para o cliente" on an order already sent (or born in Sankhya): the order as it is; nothing is changed or saved. */
export function SendToCustomerButton({ order }: { order: { id: string; customerCode: number; customerName: string; items: readonly unknown[] } }) {
  const api = useApi();
  const [open, setOpen] = useState(false);
  // Contacts of the registry; asked only when the seller wants to send.
  const customer = useQuery({ ...customerQueryOptions(api, order.customerCode), enabled: open });
  const registry = customer.data?.registry;
  return (
    <>
      <Button
        type="button"
        variant="secondary"
        leftIcon={<Send size={14} aria-hidden="true" />}
        loading={open && customer.isLoading}
        disabled={order.items.length === 0}
        onClick={() => setOpen(true)}
      >
        Enviar para o cliente
      </Button>
      {open && !customer.isLoading ? (
        <SendToCustomerDialog
          orderId={order.id}
          customerName={order.customerName}
          initialMobile={registry?.mobile ?? registry?.phone ?? ""}
          initialEmail={registry?.email ?? ""}
          confirmed
          onClose={() => setOpen(false)}
        />
      ) : null}
    </>
  );
}
