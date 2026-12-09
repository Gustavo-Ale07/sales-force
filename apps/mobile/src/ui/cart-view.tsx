import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import {
  DISCOUNT_ABOVE_LIMIT_MESSAGE,
  decrementLineQuantity,
  discountExceedsLimit,
  discountProblemMessages,
  incrementLineQuantity,
  limitText,
  lineAmountsOf,
  quantityProblemMessages,
  type DraftPreview,
  type EditorLine,
  type LinePreview,
} from "../data/order-draft";
import { describeListPrice, formatBrl } from "../lib/money";
import { colors, spacing } from "../theme";
import { QuantityField } from "./quantity-field";
import { Thumb } from "./product-views";
import { Icon } from "./icons";
import { formatCount } from "../data/display-format";
import { FIT_ONE_LINE } from "./fit-text";

function itemsOf(count: number): string {
  return count === 1 ? "1 item" : `${formatCount(count)} itens`;
}

function money(value: string | null): string {
  if (value === null) return "—";
  return formatBrl(value) ?? "—";
}

interface CartLineProps {
  readonly line: EditorLine;
  readonly preview: LinePreview;
  readonly onQuantityChange: (key: string, text: string) => void;
  readonly onDiscountChange: (key: string, text: string) => void;
  /** The discount field was left (blur or submit): the moment the typed percentage is checked against the product limit. */
  readonly onDiscountCommit: (key: string) => void;
  readonly onRemove: (key: string) => void;
  /** Selection mode (mobile's phone-appropriate stand-in for the desktop's checkboxes + toolbar, DISC-1/MOB-4). */
  readonly selectionMode: boolean;
  readonly selected: boolean;
  readonly onToggleSelect: (key: string) => void;
  /** Long-pressing any line enters selection mode and selects it in one gesture. */
  readonly onLongPress: (key: string) => void;
  readonly limitMessage?: boolean;
}

function CartLine({ line, preview, onQuantityChange, onDiscountChange, onDiscountCommit, onRemove, selectionMode, selected, onToggleSelect, onLongPress, limitMessage = false }: CartLineProps) {
  const amounts = lineAmountsOf(preview);
  const noPrice = line.price.state === "none";
  const decrement = decrementLineQuantity(line);
  // At the minimum step the "−" is inert: taking an item out of the cart is the explicit "Remover" button.
  const canDecrement = decrement?.kind === "set";
  const hasDiscount = amounts.discountAmount !== null && amounts.discountAmount !== "0" && amounts.discountAmount !== "0.00";
  const overLimit = discountExceedsLimit(line);
  return (
    <View style={[styles.line, selected && styles.lineSelected]} accessible>
      <Pressable
        style={styles.lineHeader}
        onPress={() => selectionMode && onToggleSelect(line.key)}
        onLongPress={() => onLongPress(line.key)}
        accessibilityRole={selectionMode ? "checkbox" : undefined}
        accessibilityState={selectionMode ? { checked: selected } : undefined}
        accessibilityLabel={selectionMode ? `Selecionar ${line.description}` : undefined}
      >
        {selectionMode && (
          <View style={[styles.checkbox, selected && styles.checkboxChecked]}>{selected && <Icon name="check" size={16} color={colors.onNavy} />}</View>
        )}
        <Thumb code={line.productCode} description={line.description} version={line.imageVersion} size="row" />
        <View style={styles.lineHeaderText}>
          <Text style={styles.name} numberOfLines={2}>
            {line.description}
          </Text>
          <Text style={styles.meta}>{`Cód. ${line.productCode} · ${line.unit}`}</Text>
          <Text style={styles.unitPrice}>{noPrice ? "Sem preço" : `${describeListPrice(line.price)} por ${line.unit}`}</Text>
        </View>
        {!selectionMode && (
          <Pressable
            style={styles.removeButton}
            onPress={() => onRemove(line.key)}
            accessibilityRole="button"
            accessibilityLabel={`Remover ${line.description} do carrinho`}
            hitSlop={8}
          >
            <Text style={styles.remove}>Remover</Text>
          </Pressable>
        )}
      </Pressable>

      <View style={styles.fields}>
        <View style={styles.fieldWide}>
          <Text style={styles.fieldLabel}>Quantidade</Text>
          <View style={styles.stepperRow}>
            <Pressable
              style={[styles.stepButton, !canDecrement && styles.stepButtonDisabled]}
              onPress={() => decrement?.kind === "set" && onQuantityChange(line.key, decrement.quantityText)}
              disabled={!canDecrement}
              accessibilityRole="button"
              accessibilityLabel={`Diminuir quantidade de ${line.description}`}
            >
              <Icon name="minus" color={colors.navy} size={20} />
            </Pressable>
            <QuantityField
              value={line.quantityText}
              productName={line.description}
              zeroRemoves={false}
              onCommit={(result) => result.kind === "set" && onQuantityChange(line.key, result.quantityText)}
            />
            <Pressable
              style={styles.stepButton}
              onPress={() => onQuantityChange(line.key, incrementLineQuantity(line).quantityText)}
              accessibilityRole="button"
              accessibilityLabel={`Aumentar quantidade de ${line.description}`}
            >
              <Icon name="plus" color={colors.navy} size={20} />
            </Pressable>
            <Text style={styles.unitBeside}>{line.unit}</Text>
          </View>
          {preview.quantityProblem !== undefined && (
            <Text style={styles.error}>{quantityProblemMessages[preview.quantityProblem]}</Text>
          )}
        </View>
        <View style={styles.fieldNarrow}>
          <View style={styles.discountLabelRow}>
            <Text style={styles.fieldLabel}>Desconto</Text>
            {overLimit && <Icon name="alert" size={16} color={colors.amber} />}
          </View>
          <View style={styles.percentRow}>
            <TextInput
              style={[styles.input, styles.percentInput, noPrice && styles.inputDisabled, overLimit && styles.inputOverLimit]}
              value={line.discountText}
              onChangeText={(text) => onDiscountChange(line.key, text)}
              onEndEditing={() => onDiscountCommit(line.key)}
              keyboardType="decimal-pad"
              editable={!noPrice}
              placeholder={noPrice ? "—" : "0"}
              selectTextOnFocus
              accessibilityLabel={`Desconto de ${line.description}`}
            />
            <Text style={styles.percentSign}>%</Text>
          </View>
          {preview.discountProblem !== undefined && (
            <Text style={styles.error}>{discountProblemMessages[preview.discountProblem]}</Text>
          )}
          {limitMessage && <Text style={styles.error}>{DISCOUNT_ABOVE_LIMIT_MESSAGE}</Text>}
          {line.maxDiscountPercent != null && !noPrice && (
            <Text style={[styles.limitInfo, overLimit && styles.limitInfoOver]} accessibilityLabel={`Desconto máximo ${limitText(line.maxDiscountPercent)}%`}>
              {`Máx. ${limitText(line.maxDiscountPercent)}%`}
            </Text>
          )}
        </View>
      </View>

      <View style={styles.amounts}>
        <View style={styles.amountRow}>
          <Text style={styles.amountLabel} numberOfLines={1}>
            {noPrice ? "Tabela" : `Tabela · ${line.quantityText.trim()} ${line.unit} × ${describeListPrice(line.price)}`}
          </Text>
          <Text style={styles.amountValue} {...FIT_ONE_LINE}>{money(amounts.subtotal)}</Text>
        </View>
        {hasDiscount && (
          <View style={styles.amountRow}>
            <Text style={styles.discountLabel}>{`Desconto ${line.discountText.trim().replace(/\s*%$/, "")}%`}</Text>
            <Text style={styles.discountAmount} {...FIT_ONE_LINE}>{`− ${money(amounts.discountAmount)}`}</Text>
          </View>
        )}
        <View style={styles.amountRow}>
          <Text style={styles.amountLabelStrong}>{hasDiscount ? "Subtotal com desconto" : "Subtotal"}</Text>
          <Text style={styles.lineTotal} {...FIT_ONE_LINE}>{money(amounts.lineTotal)}</Text>
        </View>
      </View>
    </View>
  );
}

export interface CartViewProps {
  readonly lines: readonly EditorLine[];
  readonly preview: DraftPreview;
  readonly onQuantityChange: (key: string, text: string) => void;
  readonly onDiscountChange: (key: string, text: string) => void;
  readonly onDiscountCommit: (key: string) => void;
  readonly onRemove: (key: string) => void;
  /** Selection mode: choosing a subset of lines for group discount (long-press or the "Selecionar itens" toggle). */
  readonly selectionMode: boolean;
  readonly selected: ReadonlySet<string>;
  readonly onToggleSelect: (key: string) => void;
  readonly onLongPressLine: (key: string) => void;
  /** Lines that show "Desconto acima do permitido..." (refused typing or an old value above the limit). */
  readonly limitMessageKeys?: ReadonlySet<string>;
}

/**
 * Step 3 of the new-order flow: cart lines with quantity/discount editing, per-line amounts and the order
 * financial summary. Every number shown comes from `packages/domain` via `order-draft.ts` previews — this
 * component only renders text and forwards edits.
 */
export function CartView({ lines, preview, onQuantityChange, onDiscountChange, onDiscountCommit, onRemove, selectionMode, selected, onToggleSelect, onLongPressLine, limitMessageKeys }: CartViewProps) {
  if (lines.length === 0) {
    return (
      <View style={styles.empty}>
        <Text style={styles.emptyText}>Nenhum item no carrinho. Adicione produtos no catálogo.</Text>
      </View>
    );
  }

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      {lines.map((line, index) => (
        <CartLine
          key={line.key}
          line={line}
          preview={preview.lines[index] ?? { key: line.key, item: null }}
          onQuantityChange={onQuantityChange}
          onDiscountChange={onDiscountChange}
          onDiscountCommit={onDiscountCommit}
          onRemove={onRemove}
          selectionMode={selectionMode}
          selected={selected.has(line.key)}
          onToggleSelect={onToggleSelect}
          onLongPress={onLongPressLine}
          limitMessage={limitMessageKeys?.has(line.key) === true}
        />
      ))}

      <OrderTotals preview={preview} />
    </ScrollView>
  );
}

/** Totals block (items, discounts, IPI, grand total): same numbers as the cart, reused by the order summary. */
export function OrderTotals({ preview }: { readonly preview: DraftPreview }) {
  return (
  <View style={styles.summary}>
    {preview.discounts.discountedLineCount > 0 && (
      <>
        <View style={styles.summaryRow}>
          <Text style={styles.summaryLabel}>Subtotal da tabela</Text>
          <Text style={styles.summaryValue} {...FIT_ONE_LINE}>{money(preview.discounts.listTotal)}</Text>
        </View>
        <View style={styles.summaryRow}>
          <Text style={styles.summaryLabel}>Descontos</Text>
          <Text style={[styles.summaryValue, styles.summaryDiscountValue]} {...FIT_ONE_LINE}>{`− ${money(preview.discounts.discountTotal)}`}</Text>
        </View>
      </>
    )}
    <View style={styles.summaryRow}>
      <Text style={styles.summaryLabel}>Total sem IPI</Text>
      <Text style={styles.summaryValue} {...FIT_ONE_LINE}>{money(preview.totals.estimatedTotal)}</Text>
    </View>
    {preview.totals.isPartial && (
      <Text style={styles.partialNotice}>
        {`Pedido parcial: ${itemsOf(preview.totals.unpricedLineCount)} sem preço ${preview.totals.unpricedLineCount === 1 ? "não entra" : "não entram"} no total.`}
      </Text>
    )}
    <View style={styles.summaryRow}>
      <Text style={styles.summaryLabel}>IPI</Text>
      <Text style={styles.summaryValue} {...FIT_ONE_LINE}>{money(preview.ipi.ipiEstimated)}</Text>
    </View>
    <View style={styles.summaryRow}>
      <Text style={styles.summaryTotalLabel}>{preview.ipi.isPartial ? "Total parcial com IPI" : "Total com IPI"}</Text>
      <Text style={styles.summaryTotalValue} {...FIT_ONE_LINE}>{money(preview.ipi.grandTotalEstimated)}</Text>
    </View>
    {preview.ipi.unavailableLineCount > 0 && (
      <Text style={styles.partialNotice}>{`IPI não disponível em ${itemsOf(preview.ipi.unavailableLineCount)}.`}</Text>
    )}
    {preview.ipi.exemptLineCount > 0 && (
      <Text style={styles.partialNotice}>{`IPI isento/não informado em ${itemsOf(preview.ipi.exemptLineCount)}.`}</Text>
    )}
    {preview.ipi.tariffLineCount > 0 && (
      <Text style={styles.partialNotice}>{`IPI por pauta — não calculado em ${itemsOf(preview.ipi.tariffLineCount)}.`}</Text>
    )}
  </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  content: { padding: spacing.lg, gap: spacing.sm, paddingBottom: spacing.xl },
  empty: { flex: 1, alignItems: "center", justifyContent: "center", padding: spacing.xl },
  emptyText: { color: colors.textMuted, textAlign: "center" },
  line: {
    backgroundColor: colors.surface,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
    gap: spacing.sm,
  },
  lineSelected: { borderColor: colors.navy, borderWidth: 2 },
  lineHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start", gap: spacing.sm },
  lineHeaderText: { flex: 1, minWidth: 0, gap: 2 },
  checkbox: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 2,
    borderColor: colors.border,
    alignItems: "center",
    justifyContent: "center",
  },
  checkboxChecked: { borderColor: colors.navy, backgroundColor: colors.navy },
  checkboxMark: { color: colors.onNavy, fontSize: 13, fontWeight: "800" },
  name: { fontSize: 15, fontWeight: "700", color: colors.text },
  meta: { fontSize: 12, color: colors.textMuted },
  unitPrice: { fontSize: 13, color: colors.text, fontWeight: "600" },
  removeButton: { minHeight: 44, minWidth: 44, justifyContent: "center", alignItems: "flex-end" },
  remove: { color: colors.red, fontWeight: "700", fontSize: 13 },
  fields: { flexDirection: "row", gap: spacing.md, alignItems: "flex-start" },
  fieldWide: { flex: 3, minWidth: 0, gap: 4 },
  fieldNarrow: { flex: 2, minWidth: 0, gap: 4 },
  fieldLabel: { fontSize: 12, color: colors.textMuted, fontWeight: "600" },
  stepperRow: { flexDirection: "row", alignItems: "center", gap: 4 },
  stepButton: {
    width: 44,
    height: 44,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 8,
    borderWidth: 1,
    borderColor: colors.navy,
  },
  stepButtonDisabled: { opacity: 0.35 },
  quantityInput: { flex: 1, minWidth: 44, textAlign: "center" },
  unitBeside: { flexShrink: 1, fontSize: 12,color: colors.textMuted, fontWeight: "600" },
  percentRow: { flexDirection: "row", alignItems: "center", gap: 4 },
  percentInput: { flex: 1, minWidth: 48, textAlign: "right" },
  percentSign: { fontSize: 16, fontWeight: "700", color: colors.textMuted },
  input: {
    minHeight: 44,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 6,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.sm,
    fontSize: 16,
    color: colors.text,
    backgroundColor: colors.background,
  },
  inputDisabled: { color: colors.textMuted, backgroundColor: colors.border },
  inputOverLimit: { borderColor: colors.amberBorder, backgroundColor: colors.amberBackground, color: colors.amber, borderWidth: 2 },
  discountLabelRow: { flexDirection: "row", alignItems: "center", gap: spacing.xs },
  limitInfo: { fontSize: 11, color: colors.textMuted, textAlign: "right" },
  limitInfoOver: { color: colors.amber, fontWeight: "700" },
  error: { color: colors.red, fontSize: 11 },
  amounts: { gap: 2 },
  amountRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: spacing.md },
  amountLabel: { flex: 1, fontSize: 12, color: colors.textMuted },
  amountValue: { flexShrink: 1, fontSize: 13, color: colors.text },
  amountLabelStrong: { flex: 1, fontSize: 13, fontWeight: "700", color: colors.text },
  discountLabel: { flex: 1, fontSize: 12, color: colors.red },
  discountAmount: { flexShrink: 1, fontSize: 13, color: colors.red, fontWeight: "700" },
  lineTotal: { flexShrink: 1, fontSize: 16, fontWeight: "800", color: colors.navy },
  summary: {
    backgroundColor: colors.surface,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
    gap: spacing.xs,
    marginTop: spacing.sm,
  },
  summaryRow: { flexDirection: "row", justifyContent: "space-between" },
  summaryLabel: { fontSize: 13, color: colors.textMuted },
  summaryValue: { flexShrink: 1, fontSize: 13, color: colors.text, fontWeight: "600" },
  summaryDiscountValue: { color: colors.red },
  summaryTotalLabel: { fontSize: 15, fontWeight: "800", color: colors.text, marginTop: spacing.xs },
  summaryTotalValue: { flexShrink: 1, fontSize: 20, fontWeight: "800", color: colors.navy, marginTop: spacing.xs },
  partialNotice: { fontSize: 12, color: colors.warning, marginTop: spacing.xs },
});
