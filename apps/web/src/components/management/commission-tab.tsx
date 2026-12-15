import type { ApiSchema } from "@salesforce/contracts/client";
import { commissionBaseTotal } from "@salesforce/domain";
import {
  Button,
  Card,
  ClearTableFilters,
  ColumnHead,
  type ColumnDef,
  SearchableTitle,
  useTableControls,
  cn,
  EmptyState,
  LoadingPanel,
  StatTile,
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  titleCase,
} from "@salesforce/ui";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { BadgeDollarSign, Percent, Receipt, TrendingUp, Wallet } from "lucide-react";
import { Fragment, useState } from "react";
import { callApi } from "../../lib/api";
import { useApi } from "../../lib/app-context";
import { amountCell, isZeroAmount, money, NONE, percent, plainDecimal, ratePercent, type ManagementMonthParams } from "../../lib/management";
import { QueryError } from "../query-error";
import { useOpenDetail } from "./open-detail";
import { CardHit, sellerName } from "./pieces";
import { PaneScroll, SplitPane } from "./split-pane";

type Commission = ApiSchema<"ManagementCommission">;
type Seller = Commission["sellers"][number];
type Band = ApiSchema<"CommissionBand">;

const VISIBLE_ROWS = 14;

/** Discount range of a registered band: "até X%", "X% a Y%" or "acima de X%". */
function bandRange({ floorPercent, ceilingPercent }: Band): string {
  if (ceilingPercent === null) return floorPercent === null ? NONE : `acima de ${plainDecimal(floorPercent)}%`;
  if (floorPercent === null) return `até ${plainDecimal(ceilingPercent)}%`;
  return `${plainDecimal(floorPercent)}% a ${plainDecimal(ceilingPercent)}%`;
}

/** Bands under their rule, in the order the server sent the rules. */
function byRule(bands: readonly Band[]): { key: string; name: string; groups: string[]; bands: Band[] }[] {
  const rules = new Map<string, { key: string; name: string; groups: string[]; bands: Band[] }>();
  for (const band of bands) {
    const key = `${band.ruleCode}|${band.ruleName}`;
    const rule = rules.get(key) ?? { key, name: band.ruleName, groups: band.groups, bands: [] };
    rule.bands.push(band);
    rules.set(key, rule);
  }
  return [...rules.values()];
}

const cell = "px-3 last:pr-5";
const stickyCell = "sticky left-0 z-[1] border-b border-line py-2 pl-5 pr-3 text-left max-sm:max-w-[150px] max-sm:pl-4 [tr:last-child>&]:border-b-0";

function Amount({ value, strong }: { value: string | null; strong?: boolean }) {
  // Null: commission calculated outside the Force.
  const text = value === null ? NONE : amountCell(value);
  return (
    <TableCell numeric className={cn(cell, strong && "font-semibold", text === NONE && "text-fg-faint")}>
      {text}
    </TableCell>
  );
}

const SELLER_COLUMNS: ColumnDef<Seller>[] = [
  { key: "seller", type: "text", value: (row) => sellerName(row) },
  { key: "invoiced", type: "number", value: (row) => row.invoiced },
  { key: "discount", type: "number", value: (row) => row.averageDiscountPercent },
  { key: "conventional", type: "number", value: (row) => row.conventional },
  { key: "promo", type: "number", value: (row) => row.promo },
  { key: "billing", type: "number", value: (row) => row.billing },
  { key: "payable", type: "number", value: (row) => row.payable },
  { key: "forecast", type: "number", value: (row) => row.forecast },
];
const sellerSearchText = (row: Seller) => `${sellerName(row)} ${row.region ?? ""}`;

function SellersTable({ sellers, billing, selected, onSelect }: { sellers: Seller[]; billing: boolean; selected: number; onSelect: (code: number) => void }) {
  const [expanded, setExpanded] = useState(false);
  const controls = useTableControls(sellers, { columns: SELLER_COLUMNS, searchText: sellerSearchText });
  const filtering = controls.hasActive || controls.search !== "";
  const all = expanded || filtering || sellers.findIndex((row) => row.sellerCode === selected) >= VISIBLE_ROWS;
  const headers: [string, string][] = [
    ["invoiced", "Faturado"],
    ["discount", "Desconto médio"],
    ["conventional", "Convencional"],
    ["promo", "Promo"],
    ...(billing ? [["billing", "Faturamento"] as [string, string]] : []),
    ["payable", "A pagar"],
    ["forecast", "Previsto"],
  ];
  return (
    <Card className="min-w-0 overflow-hidden lg:flex lg:min-h-0 lg:flex-[1.6_1_620px] lg:flex-col">
      <div className="flex items-center gap-3 border-b border-line px-5 py-3.5">
        <h2 className="m-0 text-[15px] font-semibold">
          <SearchableTitle title="Representantes" label="Buscar representante" value={controls.search} onChange={controls.setSearch} />
        </h2>
        <span className="flex-1" />
        <ClearTableFilters controls={controls} />
        <span className="text-sm text-fg-faint">Valores em R$</span>
      </div>
      <Table label="Representantes" className="w-full min-w-[860px]" containerClassName="lg:min-h-0 lg:flex-1">
        <TableCaption>Representantes</TableCaption>
        <TableHeader>
          <TableRow className="hover:bg-surface">
            <ColumnHead controls={controls} column="seller" className="sticky left-0 z-[1] bg-surface pl-5 pr-3">
              Representante
            </ColumnHead>
            {headers.map(([key, header]) => (
              <ColumnHead key={key} controls={controls} column={key} numeric className={cell}>
                {header}
              </ColumnHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {(all ? controls.rows : controls.rows.slice(0, VISIBLE_ROWS)).map((row) => {
            const on = row.sellerCode === selected;
            return (
              <TableRow key={row.sellerCode} className={on ? "bg-accent-weak" : undefined}>
                <th scope="row" className={cn(stickyCell, "font-normal sm:whitespace-nowrap", on ? "bg-accent-weak" : "bg-surface")}>
                  <button type="button" aria-current={on ? "true" : undefined} onClick={() => onSelect(row.sellerCode)} className="block w-full cursor-pointer text-left">
                    <span className="block font-semibold">{sellerName(row)}</span>
                    {row.region ? <span className="block text-xs text-fg-faint">{row.region}</span> : null}
                  </button>
                </th>
                <Amount value={row.invoiced} />
                <TableCell numeric className={cell}>
                  {percent(row.averageDiscountPercent)}
                </TableCell>
                <Amount value={row.conventional} />
                <Amount value={row.promo} />
                {billing ? <Amount value={row.billing} /> : null}
                <Amount value={row.payable} strong />
                <Amount value={row.forecast} />
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
      {sellers.length > VISIBLE_ROWS && !filtering ? (
        <div className="flex justify-center border-t border-line px-5 py-2.5">
          <Button variant="ghost" size="sm" aria-expanded={all} onClick={() => setExpanded(!all)}>
            {all ? "Ver menos" : "Ver todos"}
          </Button>
        </div>
      ) : null}
    </Card>
  );
}

function TotalLine({ label, base, value }: { label: string; base?: string; value: string }) {
  return (
    <TableRow className="bg-surface-2 font-semibold">
      <th scope="row" className="py-2 pl-5 pr-3 text-left font-semibold">
        {label}
      </th>
      <TableCell numeric className={cell} />
      <TableCell numeric className={cell}>
        {base === undefined ? null : amountCell(base)}
      </TableCell>
      <Amount value={value} />
    </TableRow>
  );
}

function SellerPanel({ seller }: { seller: Seller }) {
  const name = sellerName(seller);
  return (
    <Card aria-label={name} className="min-w-0 overflow-hidden lg:flex lg:min-h-0 lg:flex-[1_1_400px] lg:flex-col">
      <div className="border-b border-line px-5 py-3.5">
        <h2 className="m-0 text-[15px] font-semibold">{name}</h2>
        {seller.region ? <span className="text-sm text-fg-faint">{seller.region}</span> : null}
      </div>
      {seller.outsideForce ? null : (
      <PaneScroll label={`Detalhe de ${name}`}>
      <Table label={`Comissão de ${name}`} className="w-full">
        <TableCaption>{`Comissão de ${name}`}</TableCaption>
        <TableHeader>
          <TableRow className="hover:bg-surface">
            <TableHead className="pl-5 pr-3">Desconto</TableHead>
            {["Comissão", "Base", "Valor"].map((header) => (
              <TableHead key={header} numeric className={cell}>
                {header}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {byRule(seller.bands).map((rule) => (
            <Fragment key={rule.key}>
              <TableRow className="hover:bg-surface">
                <th scope="colgroup" colSpan={4} className="border-b border-line pb-1 pl-5 pr-5 pt-3 text-left">
                  <span className="block text-sm font-semibold">{rule.name}</span>
                  {rule.groups.length > 0 ? <span className="block text-xs font-normal text-fg-faint">{rule.groups.map((group) => titleCase(group)).join(" · ")}</span> : null}
                </th>
              </TableRow>
              {rule.bands.map((band) => (
                <TableRow key={`${band.floorPercent}-${band.ceilingPercent}-${band.ratePercent}`}>
                  <th scope="row" className="border-b border-line py-2 pl-5 pr-3 text-left font-normal">
                    {bandRange(band)}
                  </th>
                  <TableCell numeric className={cell}>
                    {ratePercent(band.ratePercent)}
                  </TableCell>
                  <Amount value={band.base} />
                  <Amount value={band.value} />
                </TableRow>
              ))}
            </Fragment>
          ))}
          <TotalLine label="Convencional" base={commissionBaseTotal(seller.bands)} value={seller.conventional ?? "0"} />
          <TotalLine label="Promo" base={seller.promoBase} value={seller.promo ?? "0"} />
          {seller.billing === null || isZeroAmount(seller.billing) ? null : <TotalLine label="Faturamento" value={seller.billing} />}
        </TableBody>
      </Table>
      <div className="flex items-baseline gap-3 border-t border-line px-5 py-4">
        <span className="flex-1 text-[15px] font-semibold">A pagar</span>
        <span className="whitespace-nowrap text-[26px] font-semibold leading-[34px] tracking-[-0.02em] tabular-nums">{money(seller.payable ?? "0")}</span>
      </div>
      <div className="flex items-baseline gap-3 border-t border-line px-5 py-3">
        <span className="flex-1 font-semibold">Previsto</span>
        <span className="whitespace-nowrap text-lg font-semibold tabular-nums">{money(seller.forecast ?? "0")}</span>
      </div>
      </PaneScroll>
      )}
    </Card>
  );
}

export function CommissionTab({ params }: { params: ManagementMonthParams }) {
  const api = useApi();
  const [chosen, setChosen] = useState<number>();
  const open = useOpenDetail();
  const query = useQuery({
    queryKey: ["management", "commission", params] as const,
    queryFn: () => callApi(() => api.GET("/management/commission", { params: { query: params } })),
    placeholderData: keepPreviousData,
  });

  if (query.isPending) return <LoadingPanel title="Carregando comissão…" lines={6} />;
  if (query.isError) {
    return (
      <Card>
        <QueryError error={query.error} onRetry={() => void query.refetch()} retrying={query.isRefetching} />
      </Card>
    );
  }
  const data = query.data;
  const first = data.sellers[0];
  if (data.syncedAt === null || first === undefined) {
    return (
      <Card>
        <EmptyState title={data.syncedAt === null ? "Sem dados ainda" : "Sem comissão no mês"} />
      </Card>
    );
  }
  const selected = data.sellers.find((seller) => seller.sellerCode === chosen) ?? first;
  // Opposite signs may cancel in the total, so the column follows the rows.
  const billing = data.sellers.some((seller) => seller.billing !== null && !isZeroAmount(seller.billing));
  const { total } = data;
  const tile = (label: string, value: string, detalhe: "commissionConventional" | "commissionPromo" | "commissionBilling" | "commissionPayable") => (
    <>
      {label}
      <CardHit label={label} value={money(value)} onOpen={() => open({ detalhe })} />
    </>
  );

  return (
    <div aria-busy={query.isPlaceholderData} className={cn("flex min-w-0 flex-col gap-6", query.isPlaceholderData && "opacity-70")}>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(250px,1fr))] gap-4">
        <StatTile label={tile("Convencional", total.conventional, "commissionConventional")} value={money(total.conventional)} tone="accent" icon={<Percent size={15} aria-hidden="true" />} />
        <StatTile label={tile("Promo", total.promo, "commissionPromo")} value={money(total.promo)} icon={<BadgeDollarSign size={15} aria-hidden="true" />} />
        {isZeroAmount(total.billing) ? null : <StatTile label={tile("Faturamento", total.billing, "commissionBilling")} value={money(total.billing)} icon={<Receipt size={15} aria-hidden="true" />} />}
        <StatTile label={tile("A pagar", total.payable, "commissionPayable")} value={money(total.payable)} tone="success" icon={<Wallet size={15} aria-hidden="true" />} />
        <StatTile label="Previsto" value={money(total.forecast)} icon={<TrendingUp size={15} aria-hidden="true" />} />
      </div>
      <SplitPane list={<SellersTable sellers={data.sellers} billing={billing} selected={selected.sellerCode} onSelect={setChosen} />} detail={<SellerPanel seller={selected} />} />
    </div>
  );
}
