import type { CustomerFilters, CustomerListItem, CustomerRepository } from "../data/ports";
import type { LocalOrdersPort } from "../offline/local-orders";
import { EMPTY_SALES_FILTERS } from "../offline/sales";
import { isQuotationDraft } from "../offline/order-number";
import { addCivilDays, civilDateInSaoPaulo } from "../lib/sao-paulo-time";
import type { FieldDef } from "./field-filter";

/** The clickable cards above the customer list. Days are São Paulo civil days. */
export type CustomerCardKey = "month" | "week" | "today" | "idle30" | "never";

export const CUSTOMER_CARDS: ReadonlyArray<{ key: CustomerCardKey; label: string }> = [
  { key: "month", label: "Positivados no mês" },
  { key: "week", label: "Positivados na semana" },
  { key: "today", label: "Positivados hoje" },
  { key: "idle30", label: "30 dias sem pedidos" },
  { key: "never", label: "Nunca comprou" },
];

/** Last sale (ISO instant) per customer code, as far as the orders on this device know. Absent = never bought. */
export type CustomerActivity = ReadonlyMap<number, string>;
export interface CustomerActivityPort {
  load(): Promise<CustomerActivity>;
}

/** Monday of the week of a civil day (weeks start on Monday). */
function weekStart(today: string): string {
  const [y, m, d] = today.split("-").map(Number) as [number, number, number];
  const weekday = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0 = Sunday
  return addCivilDays(today, -((weekday + 6) % 7)) ?? today;
}

export function cardMatches(key: CustomerCardKey, lastOrderAt: string | undefined, now: Date): boolean {
  const today = civilDateInSaoPaulo(now);
  const last = lastOrderAt === undefined ? null : civilDateInSaoPaulo(new Date(lastOrderAt));
  switch (key) {
    case "never":
      return last === null;
    case "today":
      return last === today;
    case "week":
      return last !== null && last >= weekStart(today) && last <= today;
    case "month":
      return last !== null && last.slice(0, 7) === today.slice(0, 7) && last <= today;
    case "idle30":
      // No order in the last 30 days (never having bought counts as well).
      return last === null || last < (addCivilDays(today, -29) ?? today);
  }
}

export function cardCounts(customers: readonly CustomerListItem[], activity: CustomerActivity, now: Date): Record<CustomerCardKey, number> {
  const counts: Record<CustomerCardKey, number> = { month: 0, week: 0, today: 0, idle30: 0, never: 0 };
  for (const customer of customers) {
    const last = activity.get(customer.code);
    for (const { key } of CUSTOMER_CARDS) if (cardMatches(key, last, now)) counts[key] += 1;
  }
  return counts;
}

/** Every customer of the list (all pages), in the repository's order. */
export async function loadAllCustomers(customers: CustomerRepository, search: string, filters: CustomerFilters | undefined): Promise<CustomerListItem[]> {
  const all: CustomerListItem[] = [];
  const pageSize = 100;
  for (let page = 1, total = 1; all.length < total; page += 1) {
    const result = await customers.list({ search, page, pageSize, ...(filters === undefined ? {} : { filters }) });
    total = result.total;
    all.push(...result.items);
    if (result.items.length === 0) break;
  }
  return all;
}

/** Sales of the orders kept on this device (a seller's own, a manager's team): the date of the last sale of each customer. */
export function activityFromLocalOrders(localOrders: Pick<LocalOrdersPort, "listSales">): CustomerActivityPort {
  return {
    async load() {
      const last = new Map<number, string>();
      const pageSize = 100;
      for (let page = 1, seen = 0, total = 1; seen < total; page += 1) {
        const result = await localOrders.listSales({ group: "all", ...EMPTY_SALES_FILTERS }, { search: "", page, pageSize });
        total = result.total;
        seen += result.items.length;
        for (const { draft } of result.items) {
          // Only sales count as "positivado": a quotation is not a purchase.
          if (isQuotationDraft(draft, null)) continue;
          const known = last.get(draft.customerCode);
          if (known === undefined || draft.createdAt > known) last.set(draft.customerCode, draft.createdAt);
        }
        if (result.items.length === 0) break;
      }
      return last;
    },
  };
}

const STATUS_OF = (customer: CustomerListItem): string => (customer.blocked ? "Bloqueado" : customer.active ? "Ativo" : "Inativo");

/** Fields offered by "Ordenar por campo" / "Filtrar por campo" in Clientes. Region/city only where the device holds the registry data. */
export function customerFields(activity: CustomerActivity): readonly FieldDef<CustomerListItem>[] {
  return [
    { key: "name", label: "Nome", type: "text", read: (c) => c.name },
    { key: "document", label: "Documento", type: "text", read: (c) => c.document },
    { key: "status", label: "Situação", type: "category", read: STATUS_OF },
    { key: "financial", label: "Financeiro", type: "category", read: (c) => (c.overdue === undefined ? null : c.overdue ? "Em atraso" : "Em dia") },
    { key: "sales", label: "Vendas", type: "category", read: (c) => (activity.has(c.code) ? "Já comprou" : "Nunca comprou") },
    { key: "region", label: "Região (UF)", type: "category", read: (c) => c.registry?.state ?? null },
    { key: "city", label: "Cidade", type: "category", read: (c) => c.registry?.city ?? null },
  ];
}

/** The distinct values of each category field in the loaded customers, sorted. */
export function customerCategories(customers: readonly CustomerListItem[], defs: readonly FieldDef<CustomerListItem>[]): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const def of defs) {
    if (def.type !== "category") continue;
    const values = new Set<string>();
    for (const customer of customers) {
      const value = def.read(customer);
      if (value !== null && value !== "") values.add(value);
    }
    out[def.key] = [...values].sort((a, b) => a.localeCompare(b, "pt-BR"));
  }
  return out;
}
