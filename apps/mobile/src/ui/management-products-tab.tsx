import { useCallback, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import type { ManagementProducts, ManagementProductsQuery } from "@salesforce/contracts";
import { formatCount } from "../data/display-format";
import type { ManagementPort } from "../data/management";
import type { SearchOption } from "../data/option-search";
import { spacing } from "../theme";
import { FilterButton, MultiFilterSheet, type FilterSection, type FilterSelection } from "./filter-sheet";
import { moneyText } from "./goals-screen";
import { LookupField, type LookupSearch } from "./management-lookup-field";
import { BoundedList } from "./management-scroll";
import { Kpi, KpiRow, RemoteView, Row, parts, rateText, type CardTarget } from "./management-parts";
import { SearchSelectField } from "./search-field";
import { SearchableListCard } from "./searchable-title";
import { useRemote } from "./use-remote";

export type ProductsPeriod = NonNullable<ManagementProductsQuery["period"]>;

/** What "Produtos" is showing; kept by the panel so a month change does not drop it. */
export interface ProductsChoice {
  readonly period: ProductsPeriod;
  readonly productGroup?: number;
  readonly productSubgroup?: number;
  readonly seller?: number;
  readonly customer?: SearchOption;
}

const PERIODS: readonly (readonly [ProductsPeriod, string])[] = [
  ["month", "Mês"],
  ["quarter", "Trimestre"],
  ["semester", "Semestre"],
  ["year", "Ano"],
];

const CARDS = { A: "abcA", B: "abcB", C: "abcC" } as const;
const PAGE = 30;

function queryOf(choice: ProductsChoice): Omit<ManagementProductsQuery, "month"> {
  return {
    period: choice.period,
    ...(choice.productGroup === undefined ? {} : { productGroup: choice.productGroup }),
    ...(choice.productSubgroup === undefined ? {} : { productSubgroup: choice.productSubgroup }),
    ...(choice.seller === undefined ? {} : { seller: choice.seller }),
    ...(choice.customer === undefined ? {} : { customer: choice.customer.code }),
  };
}

function Content({ data, choice }: { data: ManagementProducts; choice: ProductsChoice }) {
  const [shown, setShown] = useState(PAGE);
  const target = (abc: keyof typeof CARDS): CardTarget => ({ card: CARDS[abc], ...queryOf(choice) });
  return (
    <>
      <KpiRow>
        {data.classes.map((item) => (
          <Kpi
            key={item.abc}
            label={`Classe ${item.abc}`}
            value={moneyText(item.value)}
            detail={`${formatCount(item.count)} ${item.count === 1 ? "produto" : "produtos"} · ${rateText(item.share)}`}
            target={target(item.abc)}
          />
        ))}
      </KpiRow>
      <SearchableListCard title="Produtos" aside={moneyText(data.total)}>
        {(match) => {
          const items = data.items.filter((item) => match(item.name, String(item.productCode)));
          return (
            <BoundedList>
              {items.length === 0 && <Text style={parts.none}>Nenhum</Text>}
              {items.slice(0, shown).map((item) => (
                <Row key={item.productCode} title={item.name} subtitle={`${rateText(item.share)} · ${item.abc}`} value={moneyText(item.value)} />
              ))}
              {shown < items.length && (
                <Pressable style={parts.more} onPress={() => setShown((current) => current + PAGE * 3)} accessibilityRole="button" accessibilityLabel="Ver mais produtos">
                  <Text style={parts.moreText}>Ver mais</Text>
                </Pressable>
              )}
            </BoundedList>
          );
        }}
      </SearchableListCard>
    </>
  );
}

export function ManagementProductsTab({
  management,
  month,
  choice,
  onChoice,
  customers,
  onUnauthenticated,
}: {
  management: ManagementPort;
  /** Absent = the server's current month. */
  month?: string;
  choice: ProductsChoice;
  onChoice: (choice: ProductsChoice) => void;
  /** Customer search; absent = no customer filter. */
  customers?: LookupSearch;
  onUnauthenticated: () => void;
}) {
  const [filtersOpen, setFiltersOpen] = useState(false);
  // The customer picked in the sheet (with its name), before "Aplicar".
  const [picked, setPicked] = useState<SearchOption | null>(choice.customer ?? null);
  const load = useCallback(() => management.products({ ...(month === undefined ? {} : { month }), ...queryOf(choice) }), [management, month, choice]);
  const remote = useRemote(load, onUnauthenticated);
  const options = remote.last;

  const selection: FilterSelection = {
    ...(choice.productGroup === undefined ? {} : { productGroup: [choice.productGroup] }),
    ...(choice.productSubgroup === undefined ? {} : { productSubgroup: [choice.productSubgroup] }),
    ...(choice.seller === undefined ? {} : { seller: [choice.seller] }),
    ...(choice.customer === undefined ? {} : { customer: [choice.customer.code] }),
  };

  const sections = (draft: FilterSelection): FilterSection[] => {
    const group = draft.productGroup?.[0];
    const subgroups = (options?.productSubgroups ?? []).filter((item) => group === undefined || item.groupCode === group);
    const list: FilterSection[] = [
      { key: "productGroup", title: "Grupo", mode: "single", searchable: true, options: (options?.productGroups ?? []).map((item) => ({ value: item.code, label: item.name })) },
      { key: "productSubgroup", title: "Subgrupo", mode: "single", searchable: true, options: subgroups.map((item) => ({ value: item.code, label: item.name })) },
      { key: "seller", title: "Representante", mode: "single", searchable: true, options: (options?.sellers ?? []).map((item) => ({ value: item.code, label: item.name })) },
    ];
    if (customers !== undefined) {
      list.push({
        key: "customer",
        title: "Cliente",
        options: [],
        render: (current, change) => (
          <LookupField
            label="Cliente"
            search={customers}
            selected={picked !== null && current.customer?.[0] === picked.code ? picked : null}
            onSelect={(option) => {
              setPicked(option);
              change({ ...current, customer: option === null ? [] : [option.code] });
            }}
          />
        ),
      });
    }
    return list;
  };

  // A subgroup of another group is dropped when the group changes.
  const normalize = (draft: FilterSelection): FilterSelection => {
    const group = draft.productGroup?.[0];
    const subgroup = draft.productSubgroup?.[0];
    if (group === undefined || subgroup === undefined) return draft;
    return options?.productSubgroups.some((item) => item.code === subgroup && item.groupCode === group) === true ? draft : { ...draft, productSubgroup: [] };
  };

  const count = Object.values(selection).length;
  return (
    <View style={parts.stack}>
      <View style={styles.selectors}>
        <View style={styles.period}>
          <SearchSelectField
            emptyLabel="Período"
            searchLabel="Pesquisar período"
            optionPrefix="Período"
            options={PERIODS.map(([, label], index) => ({ code: index, label }))}
            selectedCode={PERIODS.findIndex(([key]) => key === choice.period)}
            plainUpTo={PERIODS.length}
            onSelect={(index) => {
              const next = PERIODS[index]?.[0];
              if (next !== undefined && next !== choice.period) onChoice({ ...choice, period: next });
            }}
          />
        </View>
        <FilterButton count={count} onPress={() => setFiltersOpen(true)} />
      </View>
      <MultiFilterSheet
        visible={filtersOpen}
        onClose={() => setFiltersOpen(false)}
        selection={selection}
        sections={sections}
        normalize={normalize}
        onApply={(next) => {
          setFiltersOpen(false);
          const productGroup = next.productGroup?.[0];
          const productSubgroup = next.productSubgroup?.[0];
          const seller = next.seller?.[0];
          const customer = picked !== null && next.customer?.[0] === picked.code ? picked : undefined;
          onChoice({
            period: choice.period,
            ...(productGroup === undefined ? {} : { productGroup }),
            ...(productSubgroup === undefined ? {} : { productSubgroup }),
            ...(seller === undefined ? {} : { seller }),
            ...(customer === undefined ? {} : { customer }),
          });
        }}
      />
      <RemoteView remote={remote}>{(data) => <Content data={data} choice={choice} />}</RemoteView>
    </View>
  );
}

const styles = StyleSheet.create({
  selectors: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  period: { flex: 1, minWidth: 0 },
});
