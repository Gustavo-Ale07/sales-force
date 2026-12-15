import type { ApiSchema } from "@salesforce/contracts/client";
import { Button, Card, cn, Combobox, EmptyState, formatDate, Input, LoadingPanel, titleCase } from "@salesforce/ui";
import { useQuery } from "@tanstack/react-query";
import { Plus, Trash2, X } from "lucide-react";
import { useRef, useState } from "react";
import { callApi } from "../../lib/api";
import { sellersQueryOptions } from "../../lib/api-queries";
import { useApi } from "../../lib/app-context";
import { money, orderCommissionQueryOptions, parseAmountText, parsePercentText, plainDecimal, ratePercent } from "../../lib/management";
import { useDebounced } from "../../lib/use-debounced";
import { useOrderReference } from "../../lib/use-order-reference";
import { sellerLabel } from "../../routes/metas";
import { ProductPicker } from "../product-picker";
import { QueryError } from "../query-error";
import { SellerPicker } from "../seller-picker";

type Loaded = ApiSchema<"ManagementOrderCommission">;
type Request = ApiSchema<"CommissionSimulationRequest">;

interface Line {
  key: number;
  product: { code: number; name: string } | null;
  gross: string;
  discount: string;
}

const SCENARIOS = ["Atual", "Cenário 1", "Cenário 2"] as const;

/** "Carregar pedido": the chosen order seeds the representative and the lines. */
function OrderSearch({ onPick }: { onPick: (id: string) => void }) {
  const api = useApi();
  const reference = useOrderReference();
  const [text, setText] = useState("");
  const [resetKey, setResetKey] = useState(0);
  const search = useDebounced(text.trim(), 300);
  const query = useQuery({
    queryKey: ["management", "simulator-orders", search] as const,
    queryFn: () => callApi(() => api.GET("/orders", { params: { query: { ...(search ? { search } : {}), page: 1, pageSize: 10 } } })),
  });
  return (
    <Combobox
      key={resetKey}
      aria-label="Carregar pedido"
      placeholder="Carregar pedido"
      wrapperClassName="w-full max-w-[420px]"
      value={null}
      loading={query.isFetching}
      emptyText={query.isError ? "Não foi possível buscar" : "Nenhum pedido encontrado"}
      onSearchChange={setText}
      options={(query.data?.items ?? []).map((order) => ({
        value: order.id,
        label: `${reference(order)} · ${titleCase(order.customerName)}`,
        description: `${formatDate(order.createdAt)} · ${money(order.estimatedTotal)}`,
      }))}
      onValueChange={(id) => {
        if (id === null) return;
        setText("");
        setResetKey((current) => current + 1);
        onPick(id);
      }}
    />
  );
}

/** The request, or null while something required is missing or invalid. Empty lines and empty scenarios are left out. */
function buildRequest(sellerCode: number | null, lines: readonly Line[], scenarios: readonly string[]): { body: Request; columns: number[] } | null {
  if (sellerCode === null) return null;
  const items: Request["lines"] = [];
  for (const line of lines) {
    if (line.gross.trim() === "") continue;
    const gross = parseAmountText(line.gross);
    const discountPercent = parsePercentText(line.discount);
    if (gross === null || discountPercent === null) return null;
    items.push({ productCode: line.product?.code ?? null, gross, discountPercent });
  }
  if (items.length === 0) return null;
  const sent: Request["scenarios"] = [{ discountPercent: null }];
  const columns = [0];
  scenarios.forEach((text, index) => {
    const value = text.trim() === "" ? null : parsePercentText(text);
    if (value === null) return;
    sent.push({ discountPercent: value });
    columns.push(index + 1);
  });
  return { body: { sellerCode, lines: items, scenarios: sent }, columns };
}

function LineRow({ line, index, onChange, onRemove }: { line: Line; index: number; onChange: (patch: Partial<Line>) => void; onRemove?: () => void }) {
  const n = index + 1;
  const grossInvalid = line.gross.trim() !== "" && parseAmountText(line.gross) === null;
  const discountInvalid = parsePercentText(line.discount) === null;
  return (
    <li className="grid grid-cols-2 items-start gap-3 border-t border-line px-5 py-3 first:border-t-0 sm:grid-cols-[minmax(0,1fr)_160px_120px_36px]">
      <div className="col-span-2 min-w-0 sm:col-span-1">
        {line.product ? (
          <div className="flex min-h-[30px] items-center gap-2">
            <span className="line-clamp-2 min-w-0 flex-1 break-words font-medium" title={line.product.name}>
              {`${line.product.code} — ${titleCase(line.product.name)}`}
            </span>
            <Button type="button" variant="ghost" size="sm" aria-label={`Remover produto do item ${n}`} onClick={() => onChange({ product: null })}>
              <X size={14} aria-hidden="true" />
            </Button>
          </div>
        ) : (
          <ProductPicker aria-label={`Produto do item ${n}`} onSelect={(product) => onChange({ product: { code: product.code, name: product.description } })} />
        )}
      </div>
      <Input
        aria-label={`Valor do item ${n} (R$)`}
        aria-invalid={grossInvalid || undefined}
        inputMode="decimal"
        placeholder="Valor (R$)"
        value={line.gross}
        onChange={(event) => onChange({ gross: event.target.value })}
      />
      <Input
        aria-label={`Desconto do item ${n} (%)`}
        aria-invalid={discountInvalid || undefined}
        inputMode="decimal"
        placeholder="Desconto (%)"
        value={line.discount}
        onChange={(event) => onChange({ discount: event.target.value })}
      />
      {onRemove ? (
        <Button type="button" variant="ghost" size="sm" aria-label={`Remover item ${n}`} onClick={onRemove}>
          <Trash2 size={14} aria-hidden="true" />
        </Button>
      ) : null}
    </li>
  );
}

function Figure({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline gap-3">
      <dt className="flex-1 text-fg-muted">{label}</dt>
      <dd className="m-0 whitespace-nowrap font-semibold tabular-nums">{value}</dd>
    </div>
  );
}

function SimulatorForm({ loaded }: { loaded: Loaded | undefined }) {
  const api = useApi();
  const sellers = useQuery(sellersQueryOptions(api));
  const nextKey = useRef(loaded?.lines.length ?? 0);
  const [sellerCode, setSellerCode] = useState<number | null>(loaded?.sellerCode ?? null);
  const [lines, setLines] = useState<Line[]>(() =>
    loaded && loaded.lines.length > 0
      ? loaded.lines.map((line, index) => ({
          key: index,
          product: { code: line.productCode, name: line.productName },
          gross: plainDecimal(line.gross),
          discount: plainDecimal(line.discountPercent),
        }))
      : [{ key: 0, product: null, gross: "", discount: "" }],
  );
  const [scenarios, setScenarios] = useState<string[]>(["", ""]);

  const options = (sellers.data?.items ?? []).filter((seller) => seller.active).map((seller) => ({ code: seller.code, name: sellerLabel(seller.name, seller.code) }));
  // The loaded order keeps its representative even when no longer active.
  if (loaded?.sellerCode != null && !options.some((seller) => seller.code === loaded.sellerCode)) {
    options.push({ code: loaded.sellerCode, name: sellerLabel(loaded.sellerName ?? "", loaded.sellerCode) });
  }

  const request = buildRequest(sellerCode, lines, scenarios);
  const current = request === null ? "" : JSON.stringify(request);
  const settled = useDebounced(current, 400);
  const result = useQuery({
    queryKey: ["management", "simulation", settled] as const,
    queryFn: async () => {
      const sent = JSON.parse(settled) as NonNullable<typeof request>;
      const data = await callApi(() => api.POST("/management/commission/simulate", { body: sent.body }));
      return { ...data, columns: sent.columns };
    },
    enabled: settled !== "",
  });
  // Only a result of exactly what is on screen is shown.
  const fresh = current !== "" && current === settled;
  const data = fresh ? result.data : undefined;

  const change = (key: number, patch: Partial<Line>) => setLines((list) => list.map((line) => (line.key === key ? { ...line, ...patch } : line)));

  return (
    <>
      <Card className="min-w-0">
        <div className="border-b border-line px-5 py-3.5">
          <div className="max-w-[420px]">
            <SellerPicker aria-label="Representante" sellers={options} value={sellerCode} onChange={setSellerCode} />
          </div>
          {sellers.isError ? <QueryError error={sellers.error} onRetry={() => void sellers.refetch()} retrying={sellers.isRefetching} /> : null}
        </div>
        <ul aria-label="Itens" className="m-0 list-none p-0">
          {lines.map((line, index) => (
            <LineRow
              key={line.key}
              line={line}
              index={index}
              onChange={(patch) => change(line.key, patch)}
              onRemove={lines.length > 1 ? () => setLines((list) => list.filter((other) => other.key !== line.key)) : undefined}
            />
          ))}
        </ul>
        <div className="border-t border-line px-5 py-2.5">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            leftIcon={<Plus size={14} aria-hidden="true" />}
            disabled={lines.length >= 500}
            onClick={() => {
              nextKey.current += 1;
              const key = nextKey.current;
              setLines((list) => [...list, { key, product: null, gross: "", discount: "" }]);
            }}
          >
            Adicionar item
          </Button>
        </div>
      </Card>

      {fresh && result.isError ? (
        <Card>
          <QueryError error={result.error} onRetry={() => void result.refetch()} retrying={result.isRefetching} />
        </Card>
      ) : data && !data.available ? (
        <Card>
          <EmptyState title="Comissão indisponível" />
        </Card>
      ) : (
        <div aria-busy={current !== "" && !data} aria-live="polite" className="grid grid-cols-[repeat(auto-fit,minmax(220px,1fr))] gap-4">
          {SCENARIOS.map((name, column) => {
            const position = data?.columns.indexOf(column) ?? -1;
            const scenario = position < 0 ? undefined : data?.scenarios[position];
            const text = column === 0 ? "" : (scenarios[column - 1] ?? "");
            return (
              <Card key={name} role="group" aria-label={name} className="flex min-w-0 flex-col gap-3 p-5">
                <h2 className="m-0 text-[15px] font-semibold">{name}</h2>
                {column === 0 ? (
                  <div className="hidden h-[30px] sm:block" />
                ) : (
                  <Input
                    aria-label={`Desconto do ${name.toLowerCase()} (%)`}
                    aria-invalid={parsePercentText(text) === null || undefined}
                    inputMode="decimal"
                    placeholder="Desconto (%)"
                    value={text}
                    onChange={(event) => setScenarios((list) => list.map((value, index) => (index === column - 1 ? event.target.value : value)))}
                  />
                )}
                <div className={cn("whitespace-nowrap text-[26px] font-semibold leading-[34px] tracking-[-0.02em] tabular-nums", !scenario && "text-fg-faint")}>
                  {scenario && !data?.outsideForce ? money(scenario.commission) : "—"}
                </div>
                <dl className="m-0 flex flex-col gap-1">
                  <Figure label="Base" value={scenario && !data?.outsideForce ? money(scenario.base) : "—"} />
                  <Figure label="Comissão (%)" value={scenario && !data?.outsideForce && scenario.ratePercent !== null ? ratePercent(scenario.ratePercent) : "—"} />
                </dl>
              </Card>
            );
          })}
        </div>
      )}
    </>
  );
}

export function SimulatorTab({ orderId, onOrder }: { orderId: string | undefined; onOrder: (id: string) => void }) {
  const api = useApi();
  const order = useQuery({ ...orderCommissionQueryOptions(api, orderId ?? ""), enabled: orderId !== undefined });
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <OrderSearch onPick={onOrder} />
      {orderId !== undefined && order.isPending ? (
        <LoadingPanel title="Carregando pedido…" lines={4} />
      ) : (
        <>
          {orderId !== undefined && order.isError ? (
            <Card>
              <QueryError error={order.error} onRetry={() => void order.refetch()} retrying={order.isRefetching} />
            </Card>
          ) : null}
          <SimulatorForm key={orderId ?? "novo"} loaded={orderId === undefined ? undefined : order.data} />
        </>
      )}
    </div>
  );
}
