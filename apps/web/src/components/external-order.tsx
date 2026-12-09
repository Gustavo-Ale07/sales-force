import type { ApiSchema } from "@salesforce/contracts/client";
import {
  Button,
  Card,
  formatDate,
  formatMoney,
  formatQuantity,
  PageHeader,
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  titleCase,
} from "@salesforce/ui";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";
import type { ReactNode } from "react";
import { orderEntryConfigurationQueryOptions, sellersQueryOptions } from "../lib/api-queries";
import { useApi } from "../lib/app-context";
import { ratePercent } from "../lib/management";
import { sellerLabel } from "../routes/metas";
import { OrderCommission } from "./management/order-commission";

const NONE = "—";
const FREIGHT: Record<string, string> = { CIF: "CIF", FOB: "FOB", SEM_FRETE: "Sem frete" };
const cell = "px-3 last:pr-5";

/** An amount the ERP gave, as it gave it; "—" when it gave none. */
const amount = (value: string | null | undefined): string => formatMoney(value);

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs font-medium text-fg-muted">{label}</dt>
      <dd className="m-0 break-words font-medium">{children}</dd>
    </div>
  );
}

/**
 * Order born in Sankhya: shown, never edited. Everything comes from the ERP document the server mirrored: no catalog price, no
 * estimated IPI and no default for what did not come.
 */
export function ExternalOrder({
  order,
  title,
  badges,
  actions,
  notice,
  onClose,
}: {
  order: ApiSchema<"OrderDetail">;
  title: string;
  badges: ReactNode;
  /** What stays allowed for these orders (print, duplicate). */
  actions: ReactNode;
  notice?: ReactNode;
  onClose: () => void;
}) {
  const api = useApi();
  const sales = useQuery(orderEntryConfigurationQueryOptions(api)).data?.sales;
  const sellers = useQuery(sellersQueryOptions(api)).data;
  const document = order.erpDocument;
  const payment = sales?.negotiationTypes.find((type) => type.code === order.negotiationTypeCode)?.label;
  const seller = order.sellerCode === null ? NONE : sellerLabel(sellers?.items.find((item) => item.code === order.sellerCode)?.name ?? null, order.sellerCode);

  return (
    <>
      <PageHeader
        title={title}
        badges={badges}
        actions={
          <>
            <Button type="button" variant="ghost" leftIcon={<ArrowLeft size={14} aria-hidden="true" />} onClick={onClose}>
              Voltar
            </Button>
            {actions}
          </>
        }
      />
      {notice}
      <div className="flex min-w-0 flex-col gap-4">
        <Card className="p-5">
          <dl aria-label="Documento" className="m-0 grid grid-cols-[repeat(auto-fit,minmax(190px,1fr))] gap-x-6 gap-y-4">
            <Field label="Cliente">
              <Link to="/clientes/$code" params={{ code: String(order.customerCode) }}>
                {`${order.customerCode} — ${titleCase(order.customerName)}`}
              </Link>
            </Field>
            <Field label="Representante">{seller}</Field>
            <Field label="Data">{formatDate(order.createdAt)}</Field>
            <Field label="Operação">{order.topName ?? NONE}</Field>
            <Field label="Pagamento">{payment ?? NONE}</Field>
            <Field label="Tipo de frete">{order.freightType === null ? NONE : (FREIGHT[order.freightType] ?? order.freightType)}</Field>
            <Field label="Valor do frete">{amount(document?.freightAmount)}</Field>
            <Field label="Transportadora">{document?.carrierName ?? NONE}</Field>
            <Field label="Observações">
              <span className="whitespace-pre-wrap">{order.notes || NONE}</span>
            </Field>
          </dl>
        </Card>

        <Card className="min-w-0 overflow-hidden">
          <Table label="Itens" className="w-full min-w-[720px]">
            <TableCaption>Itens</TableCaption>
            <TableHeader>
              <TableRow className="hover:bg-surface">
                <TableHead className="pl-5 pr-3">Produto</TableHead>
                <TableHead numeric className={cell}>
                  Quantidade
                </TableHead>
                <TableHead className={cell}>Unidade</TableHead>
                {["Preço unitário", "Desconto", "Total", "IPI"].map((header) => (
                  <TableHead key={header} numeric className={cell}>
                    {header}
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {order.items.map((item) => (
                <TableRow key={item.lineNo}>
                  <th scope="row" className="border-b border-line py-2 pl-5 pr-3 text-left font-normal [tr:last-child>&]:border-b-0">
                    <span className="block font-semibold">{item.productDescription}</span>
                    <span className="block text-xs text-fg-faint">{item.productCode}</span>
                  </th>
                  <TableCell numeric className={cell}>
                    {formatQuantity(item.quantity)}
                  </TableCell>
                  <TableCell className={cell}>{item.unit || NONE}</TableCell>
                  <TableCell numeric className={cell}>
                    {formatMoney(item.unitListPrice, { minFractionDigits: 2, maxFractionDigits: 6 })}
                  </TableCell>
                  <TableCell numeric className={cell}>
                    {ratePercent(item.discountPercent)}
                  </TableCell>
                  <TableCell numeric className={cell}>
                    {amount(item.estimatedLineTotal)}
                  </TableCell>
                  <TableCell numeric className={cell}>
                    {amount(item.erpIpiAmount)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <dl aria-label="Totais" className="m-0 flex flex-wrap items-baseline justify-end gap-x-6 gap-y-1 border-t border-line px-5 py-4 [&_dd]:whitespace-nowrap">
            <div className="flex items-baseline gap-2">
              <dt className="text-fg-muted">IPI</dt>
              <dd className="m-0 font-medium" data-testid="erp-ipi">
                {amount(document?.ipiAmount)}
              </dd>
            </div>
            <div className="flex items-baseline gap-2">
              <dt className="text-fg-muted">Total</dt>
              <dd className="m-0 text-lg font-semibold tabular-nums" data-testid="erp-total">
                {amount(document?.total)}
              </dd>
            </div>
          </dl>
        </Card>

        <OrderCommission orderId={order.id} version={order.version} />
      </div>
    </>
  );
}
