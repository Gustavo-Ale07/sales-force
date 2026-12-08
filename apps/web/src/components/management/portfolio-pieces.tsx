import type { ApiSchema } from "@salesforce/contracts/client";
import { Card, cn } from "@salesforce/ui";
import { CardHit } from "./pieces";

type Counts = ApiSchema<"PortfolioCounts">;

const SITUATIONS = [
  { key: "active", label: "Ativos", colour: "bg-ok", text: "text-white" },
  { key: "atRisk", label: "Em risco", colour: "bg-data-warn", text: "text-fg" },
  { key: "stopped", label: "Parados", colour: "bg-danger", text: "text-white" },
] as const;

export const count = (value: number): string => value.toLocaleString("pt-BR");

const spoken = (counts: Pick<Counts, "active" | "atRisk" | "stopped">): string =>
  `${count(counts.active)} ativos, ${count(counts.atRisk)} em risco, ${count(counts.stopped)} parados`;

export function Legend({ items }: { items: readonly { label: string; colour: string }[] }) {
  return (
    <ul className="m-0 flex list-none flex-wrap items-center gap-4 p-0 text-sm text-fg-muted">
      {items.map((item) => (
        <li key={item.label} className="inline-flex items-center gap-1.5 whitespace-nowrap">
          <span aria-hidden="true" className={cn("size-2.5 rounded-[3px]", item.colour)} />
          {item.label}
        </li>
      ))}
    </ul>
  );
}

/** Thin split bar of one portfolio. */
export function SituationBar({ counts }: { counts: Pick<Counts, "active" | "atRisk" | "stopped"> }) {
  const total = counts.active + counts.atRisk + counts.stopped;
  return (
    <div role="img" aria-label={spoken(counts)} className="flex h-2 min-w-0 gap-0.5 overflow-hidden rounded-full bg-data-track">
      {SITUATIONS.map(({ key, colour }) =>
        counts[key] > 0 ? <span key={key} className={cn("h-full min-w-0.5", colour)} style={{ width: `${(counts[key] / total) * 100}%` }} /> : null,
      )}
    </div>
  );
}

/** Title with the size of the portfolio, the tall split bar with its numbers and the legend. */
export function PortfolioHeading({ counts, name }: { counts: Counts; name?: string }) {
  return (
    <>
      <div className="flex items-baseline gap-2">
        <h2 className="m-0 flex-1 text-[15px] font-semibold">Carteira</h2>
        <span className="text-sm text-fg-faint">{`${count(counts.total)} ${counts.total === 1 ? "cliente" : "clientes"}`}</span>
      </div>
      <div role="img" aria-label={`Carteira${name ? ` de ${name}` : ""}: ${spoken(counts)}`} className="flex h-7 min-w-0 gap-0.5 overflow-hidden rounded-[4px] bg-data-track">
        {SITUATIONS.map(({ key, colour, text }) =>
          counts[key] > 0 ? (
            <span
              key={key}
              className={cn("flex min-w-fit items-center overflow-hidden whitespace-nowrap rounded-[4px] px-2 text-xs font-semibold tabular-nums", colour, text)}
              style={{ width: `${(counts[key] / counts.total) * 100}%` }}
            >
              {count(counts[key])}
            </span>
          ) : null,
        )}
      </div>
      <Legend items={SITUATIONS} />
    </>
  );
}

export function Metric({ label, value, onOpen }: { label: string; value: string; onOpen?: () => void }) {
  return (
    <div className="relative">
      {onOpen ? <CardHit label={label} value={value} onOpen={onOpen} /> : null}
      <div className="text-xs text-fg-muted">{label}</div>
      <div className="text-xl font-semibold tabular-nums">{value}</div>
    </div>
  );
}

/** "Carteira" of one representative. */
export function SellerPortfolioCard({
  portfolio,
  name,
  onOpen,
}: {
  portfolio: ApiSchema<"ManagementSellerPortfolio">;
  name: string;
  onOpen: (card: "newCustomers" | "reactivated" | "atRisk" | "stopped") => void;
}) {
  return (
    <Card aria-label="Carteira" className="flex min-w-0 flex-col gap-3.5 p-5">
      <PortfolioHeading counts={portfolio.counts} name={name} />
      <div className="flex flex-wrap gap-x-8 gap-y-3">
        <Metric label="Novos" value={count(portfolio.newCustomers)} onOpen={() => onOpen("newCustomers")} />
        <Metric label="Reativados" value={count(portfolio.reactivated)} onOpen={() => onOpen("reactivated")} />
        <Metric label="Em risco" value={count(portfolio.counts.atRisk)} onOpen={() => onOpen("atRisk")} />
        <Metric label="Parados" value={count(portfolio.counts.stopped)} onOpen={() => onOpen("stopped")} />
      </div>
    </Card>
  );
}
