import { useCallback, useRef, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { TextInput } from "./text-input";
import type { CommissionSimulation, CommissionSimulationRequest, ManagementOrderCommission, ManagementSellerRow } from "@salesforce/contracts";
import { describeDataError } from "../data/errors";
import type { ManagementPort } from "../data/management";
import type { SearchOption } from "../data/option-search";
import { colors, control, radius, spacing } from "../theme";
import { moneyText } from "./goals-screen";
import { LookupField, type LookupSearch } from "./management-lookup-field";
import { EmptyData, RemoteView, parts, plainDecimalText, rateText, signedMoneyText } from "./management-parts";
import { SearchSelectField } from "./search-field";
import { useRemote } from "./use-remote";

interface Line {
  readonly key: number;
  readonly product: SearchOption | null;
  readonly gross: string;
  readonly discount: string;
}

interface Initial {
  readonly seller: SearchOption | null;
  readonly lines: readonly Line[];
}

const MAX_EXTRA_SCENARIOS = 5;

/** Typed pt-BR number ("1.234,56", "1.234", "10,5") as the contract's plain decimal string; null when it is not one. */
export function typedDecimal(text: string): string | null {
  let plain = text.trim();
  if (plain.includes(",")) plain = plain.replace(/\./g, "").replace(",", ".");
  else if (/^\d{1,3}(\.\d{3})+$/.test(plain)) plain = plain.replace(/\./g, "");
  return /^\d+(\.\d+)?$/.test(plain) ? plain : null;
}

function typedDiscount(text: string): string | null {
  if (text.trim() === "") return "0";
  const plain = typedDecimal(text);
  return plain !== null && Number(plain) <= 100 ? plain : null;
}

/** The request for what is typed; null while something is missing or malformed. Empty scenario fields are left out. */
function requestOf(seller: SearchOption | null, lines: readonly Line[], scenarios: readonly string[]): CommissionSimulationRequest | null {
  if (seller === null) return null;
  const parsed: CommissionSimulationRequest["lines"] = [];
  for (const line of lines) {
    const gross = typedDecimal(line.gross);
    const discountPercent = typedDiscount(line.discount);
    if (gross === null || discountPercent === null) return null;
    parsed.push({ productCode: line.product?.code ?? null, gross, discountPercent });
  }
  const extra: CommissionSimulationRequest["scenarios"] = [];
  for (const text of scenarios) {
    if (text.trim() === "") continue;
    const discountPercent = typedDiscount(text);
    if (discountPercent === null) return null;
    extra.push({ discountPercent });
  }
  return { sellerCode: seller.code, lines: parsed, scenarios: [{ discountPercent: null }, ...extra] };
}

function Field({ label, value, onChange }: { label: string; value: string; onChange: (text: string) => void }) {
  return (
    <View style={styles.field}>
      <Text style={parts.label}>{label}</Text>
      <TextInput style={styles.input} value={value} onChangeText={onChange} keyboardType="decimal-pad" accessibilityLabel={label} />
    </View>
  );
}

function Button({ label, onPress, primary = false, disabled = false }: { label: string; onPress: () => void; primary?: boolean; disabled?: boolean }) {
  return (
    <Pressable
      style={[styles.button, primary && styles.primary, disabled && styles.off]}
      disabled={disabled}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
    >
      <Text style={[styles.buttonText, primary && styles.primaryText]}>{label}</Text>
    </Pressable>
  );
}

function Form({
  management,
  sellers,
  products,
  initial,
  onUnauthenticated,
}: {
  management: ManagementPort;
  sellers: readonly ManagementSellerRow[];
  products?: LookupSearch;
  initial: Initial;
  onUnauthenticated: () => void;
}) {
  const [seller, setSeller] = useState(initial.seller);
  const [lines, setLines] = useState<readonly Line[]>(initial.lines);
  const [scenarios, setScenarios] = useState<readonly string[]>([""]);
  const [result, setResult] = useState<CommissionSimulation | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const nextKey = useRef(initial.lines.length);
  // Anything typed after asking makes the answer on its way stale.
  const asked = useRef(0);
  const changed = () => {
    asked.current += 1;
    setResult(null);
    setError(null);
    setBusy(false);
  };
  const edit = (key: number, patch: Partial<Line>) => {
    setLines((current) => current.map((line) => (line.key === key ? { ...line, ...patch } : line)));
    changed();
  };
  const request = requestOf(seller, lines, scenarios);

  async function simulate() {
    if (request === null) return;
    const mine = ++asked.current;
    setBusy(true);
    setError(null);
    try {
      const answer = await management.simulate(request);
      if (asked.current === mine) setResult(answer);
    } catch (failure) {
      if (asked.current !== mine) return;
      const info = describeDataError(failure);
      if (info.kind === "unauthenticated") onUnauthenticated();
      else setError(info.message);
    } finally {
      if (asked.current === mine) setBusy(false);
    }
  }

  return (
    <View style={parts.stack}>
      <SearchSelectField
        emptyLabel="Representante"
        searchLabel="Pesquisar representante"
        optionPrefix="Representante"
        options={sellers.map((row) => ({ code: row.sellerCode, label: row.name }))}
        selectedCode={seller?.code ?? null}
        {...(seller === null ? {} : { fallbackLabel: seller.label })}
        plainUpTo={6}
        onSelect={(code) => {
          setSeller({ code, label: sellers.find((row) => row.sellerCode === code)?.name ?? String(code) });
          changed();
        }}
      />
      {lines.map((line, index) => (
        <View key={line.key} style={[parts.card, styles.card]}>
          {products !== undefined ? (
            <LookupField label="Produto" search={products} selected={line.product} onSelect={(product) => edit(line.key, { product })} />
          ) : (
            line.product !== null && <Text style={parts.rowTitle}>{line.product.label}</Text>
          )}
          <View style={styles.pair}>
            <Field label={`Valor ${index + 1}`} value={line.gross} onChange={(gross) => edit(line.key, { gross })} />
            <Field label={`Desconto % ${index + 1}`} value={line.discount} onChange={(discount) => edit(line.key, { discount })} />
          </View>
          {lines.length > 1 && (
            <Button
              label={`Remover item ${index + 1}`}
              onPress={() => {
                setLines((current) => current.filter((item) => item.key !== line.key));
                changed();
              }}
            />
          )}
        </View>
      ))}
      <Button
        label="Adicionar item"
        onPress={() => {
          const key = nextKey.current++;
          setLines((current) => [...current, { key, product: null, gross: "", discount: "" }]);
          changed();
        }}
      />
      <View style={[parts.card, styles.card]}>
        <View style={styles.wrap}>
          {scenarios.map((value, index) => (
            <View key={index} style={styles.scenarioField}>
              <Field
                label={`Cenário ${index + 1} %`}
                value={value}
                onChange={(text) => {
                  setScenarios((current) => current.map((item, i) => (i === index ? text : item)));
                  changed();
                }}
              />
            </View>
          ))}
        </View>
        {scenarios.length < MAX_EXTRA_SCENARIOS && <Button label="Adicionar cenário" onPress={() => setScenarios((current) => [...current, ""])} />}
      </View>
      <Button label="Simular" primary disabled={request === null || busy} onPress={() => void simulate()} />
      {error !== null && (
        <View style={parts.notice} accessibilityRole="alert">
          <Text style={parts.noticeText}>{error}</Text>
        </View>
      )}
      {result !== null &&
        (result.available ? (
          <ScrollView horizontal contentContainerStyle={styles.results}>
            {result.scenarios.map((scenario, index) => {
              const title = scenario.discountPercent === null ? "Atual" : rateText(scenario.discountPercent);
              return (
                <View key={index} style={[parts.card, styles.result]} testID={`simulation-${index}`}>
                  <Text style={parts.label}>{title}</Text>
                  <Text style={parts.kpiValue}>{result.outsideForce ? "—" : signedMoneyText(scenario.commission)}</Text>
                  <Text style={parts.label}>{rateText(scenario.ratePercent)}</Text>
                  <Text style={parts.label}>{`Base ${moneyText(scenario.base)}`}</Text>
                </View>
              );
            })}
          </ScrollView>
        ) : (
          <EmptyData />
        ))}
    </View>
  );
}

const EMPTY: Initial = { seller: null, lines: [{ key: 0, product: null, gross: "", discount: "" }] };

function initialOf(order: ManagementOrderCommission): Initial {
  if (order.lines.length === 0) return EMPTY;
  return {
    seller: order.sellerCode === null ? null : { code: order.sellerCode, label: order.sellerName ?? String(order.sellerCode) },
    lines: order.lines.map((line, key) => ({
      key,
      product: { code: line.productCode, label: line.productName },
      gross: plainDecimalText(line.gross),
      discount: plainDecimalText(line.discountPercent),
    })),
  };
}

interface SimulatorProps {
  readonly management: ManagementPort;
  readonly sellers: readonly ManagementSellerRow[];
  /** Product search; absent = lines without a product. */
  readonly products?: LookupSearch;
  /** Server id of the order to start from. */
  readonly orderId?: string;
  readonly onUnauthenticated: () => void;
}

function FromOrder({ orderId, ...props }: SimulatorProps & { orderId: string }) {
  const { management } = props;
  const load = useCallback(() => management.orderCommission(orderId), [management, orderId]);
  const remote = useRemote(load, props.onUnauthenticated);
  return <RemoteView remote={remote}>{(order) => (order.available ? <Form {...props} initial={initialOf(order)} /> : <EmptyData />)}</RemoteView>;
}

/** Commission scenarios without an order. Online only; nothing typed or answered is kept after leaving. */
export function ManagementSimulatorTab(props: SimulatorProps) {
  return props.orderId === undefined ? <Form {...props} initial={EMPTY} /> : <FromOrder {...props} orderId={props.orderId} />;
}

const styles = StyleSheet.create({
  card: { padding: spacing.md, gap: spacing.sm },
  pair: { flexDirection: "row", gap: spacing.sm },
  wrap: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  scenarioField: { flexBasis: "45%", flexGrow: 1 },
  field: { flex: 1, gap: 2 },
  input: { minHeight: control.height, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, paddingHorizontal: spacing.md, fontSize: 16, color: colors.text, backgroundColor: colors.surface },
  button: { minHeight: control.height, alignItems: "center", justifyContent: "center", borderRadius: radius.md, borderWidth: 1, borderColor: colors.navy, paddingHorizontal: spacing.md },
  primary: { backgroundColor: colors.navy },
  buttonText: { color: colors.navy, fontWeight: "700", fontSize: 15 },
  primaryText: { color: colors.onNavy },
  off: { opacity: 0.45 },
  results: { gap: spacing.sm },
  result: { minWidth: 140, padding: spacing.md, gap: spacing.xs },
});
