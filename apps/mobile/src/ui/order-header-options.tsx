import { useMemo, useRef } from "react";
import { Pressable, StyleSheet, Text, View, type LayoutChangeEvent } from "react-native";
import type { OrderHeaderIssueCode } from "@salesforce/domain";
import { sortByLabel } from "../data/option-search";
import { sellableNegotiationTypes, topOptions } from "../data/order-header";
import type { Carrier, OrderEntryConfiguration } from "../data/ports";
import { colors, spacing } from "../theme";
import { SearchSelectField } from "./search-field";

export interface OrderHeaderOptionsProps {
  readonly sales: OrderEntryConfiguration["sales"];
  /** The order's current TOP; `null` = none chosen, the server applies the default order TOP (D-A). */
  readonly topCode: number | null;
  readonly negotiationTypeCode: number | null;
  readonly onTopChange: (code: number) => void;
  readonly onNegotiationChange: (code: number) => void;
  /** Mandatory carrier. `null` list = still loading; empty = nothing to choose from (offline with no stored list). */
  readonly carriers: readonly Carrier[] | null;
  readonly carrierCode: number | null;
  readonly onCarrierChange: (code: number) => void;
  /** Mandatory freight. `null` = not chosen. */
  readonly freightType: FreightType | null;
  readonly onFreightChange: (value: FreightType) => void;
  /** Header fields still missing (shared domain rule); highlighted once `showMissing`. */
  readonly missing?: readonly OrderHeaderIssueCode[];
  readonly showMissing?: boolean;
  /** Vertical offset of each field inside the scroll content, so the screen can scroll to the first empty one. */
  readonly onFieldOffset?: (code: OrderHeaderIssueCode, y: number) => void;
}

type FreightType = "CIF" | "FOB" | "SEM_FRETE";

const FREIGHT_OPTIONS: readonly { readonly value: FreightType; readonly label: string }[] = [
  { value: "CIF", label: "CIF" },
  { value: "FOB", label: "FOB" },
  { value: "SEM_FRETE", label: "Sem frete" },
];

/** Up to this many TOPs stay as buttons; more become the searchable field. */
const TOP_BUTTONS_MAX = 6;

/**
 * Negotiation step fields: TOP (D-A), negotiation type (D-B: only the sellable ones), freight and carrier. Type, TOP (when there
 * are many) and carrier are searchable selection fields; freight is a simple choice. What is eligible is decided by the server.
 */
export function OrderHeaderOptions({ sales, topCode, negotiationTypeCode, onTopChange, onNegotiationChange, carriers, carrierCode, onCarrierChange, freightType, onFreightChange, missing = [], showMissing = false, onFieldOffset }: OrderHeaderOptionsProps) {
  const boxY = useRef(0);
  const isMissing = (code: OrderHeaderIssueCode) => showMissing && missing.includes(code);
  const groupProps = (code: OrderHeaderIssueCode) => ({
    style: styles.group,
    onLayout: (event: LayoutChangeEvent) => onFieldOffset?.(code, boxY.current + event.nativeEvent.layout.y),
  });
  const caption = (label: string, code: OrderHeaderIssueCode) => (
    <Text style={[styles.caption, isMissing(code) && styles.captionMissing]}>
      {label}
      <Text style={styles.required}> *</Text>
      {isMissing(code) ? " — obrigatório" : ""}
    </Text>
  );
  const tops = topOptions(sales.orderTops);
  const negotiations = useMemo(() => sellableNegotiationTypes(sales.negotiationTypes), [sales.negotiationTypes]);
  const carrierOptions = useMemo(() => sortByLabel((carriers ?? []).map((carrier) => ({ code: carrier.code, label: carrier.name }))), [carriers]);
  const currentTop = topCode ?? sales.orderTops.defaultTopCode;
  return (
    <View
      style={styles.box}
      accessibilityLabel="Opções do pedido"
      onLayout={(event) => {
        boxY.current = event.nativeEvent.layout.y;
      }}
    >
      {tops.length > 0 && (
        <View {...groupProps("missing_top")}>
          {caption("Tipo de operação", "missing_top")}
          {tops.length > TOP_BUTTONS_MAX ? (
            <SearchSelectField
              emptyLabel="Escolher tipo de operação"
              options={tops}
              selectedCode={currentTop}
              onSelect={onTopChange}
              memoryKey="top"
              searchLabel="Pesquisar tipo de operação"
              optionPrefix="Operação"
              missing={isMissing("missing_top")}
            />
          ) : (
            <View style={styles.chips}>
              {tops.map((option) => {
                const selected = option.code === currentTop;
                return (
                  <Pressable
                    key={option.code}
                    style={[styles.chip, selected && styles.chipActive]}
                    onPress={() => onTopChange(option.code)}
                    accessibilityRole="radio"
                    accessibilityState={{ selected }}
                    accessibilityLabel={`Operação ${option.label}`}
                  >
                    <Text style={[styles.chipText, selected && styles.chipTextActive]}>{option.label}</Text>
                  </Pressable>
                );
              })}
            </View>
          )}
        </View>
      )}
      {negotiations.length > 0 && (
        <View {...groupProps("missing_negotiation_type")}>
          {caption("Tipo de negociação", "missing_negotiation_type")}
          <SearchSelectField
            emptyLabel="Escolher tipo de negociação"
            options={negotiations}
            selectedCode={negotiationTypeCode !== null && negotiations.some((type) => type.code === negotiationTypeCode) ? negotiationTypeCode : null}
            onSelect={onNegotiationChange}
            memoryKey="negotiation"
            searchLabel="Pesquisar tipo de negociação"
            optionPrefix="Negociação"
            missing={isMissing("missing_negotiation_type")}
          />
        </View>
      )}
      <View {...groupProps("missing_freight_type")}>
        {caption("Frete", "missing_freight_type")}
        <View style={styles.chips}>
          {FREIGHT_OPTIONS.map((option) => {
            const selected = option.value === freightType;
            return (
              <Pressable
                key={option.value}
                style={[styles.chip, selected && styles.chipActive]}
                onPress={() => onFreightChange(option.value)}
                accessibilityRole="radio"
                accessibilityState={{ selected }}
                accessibilityLabel={`Frete ${option.label}`}
              >
                <Text style={[styles.chipText, selected && styles.chipTextActive]}>{option.label}</Text>
              </Pressable>
            );
          })}
        </View>
      </View>
      <View {...groupProps("missing_carrier")}>
        {caption("Transportadora", "missing_carrier")}
        <SearchSelectField
          emptyLabel="Escolher transportadora"
          options={carrierOptions}
          selectedCode={carrierCode}
          fallbackLabel={carrierCode === null ? undefined : `Transportadora ${carrierCode}`}
          onSelect={onCarrierChange}
          memoryKey="carrier"
          searchLabel="Pesquisar transportadora"
          optionPrefix="Transportadora"
          disabled={carriers === null}
          missing={isMissing("missing_carrier")}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  box: { padding: spacing.md, gap: spacing.lg },
  group: { gap: spacing.sm },
  captionMissing: { color: colors.warning, fontWeight: "700" },
  required: { color: colors.warning, fontWeight: "700" },
  caption: { fontSize: 13, fontWeight: "600", color: colors.textMuted },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  chip: { minHeight: 44, justifyContent: "center", paddingHorizontal: spacing.md, borderRadius: 22, backgroundColor: colors.background, borderWidth: 1, borderColor: colors.border },
  chipActive: { backgroundColor: colors.navy, borderColor: colors.navy },
  chipText: { fontSize: 14, fontWeight: "600", color: colors.textMuted },
  chipTextActive: { color: colors.onNavy },
});
