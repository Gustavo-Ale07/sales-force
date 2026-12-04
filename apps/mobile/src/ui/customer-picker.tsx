import { Pressable, StyleSheet, Text } from "react-native";
import type { CustomerListItem, CustomerRepository } from "../data/ports";
import { hasNoSeller, isRefusedCustomer, isUnconfirmedCustomer, NO_SELLER_ORDER_MESSAGE, PENDING_CUSTOMER_ORDER_MESSAGE } from "../data/pending-status";
import { colors, spacing } from "../theme";
import { describeCustomerStatus } from "./customers-screen";
import { PagedListView } from "./paged-list-view";
import { formatDocument, titleCase } from "../data/display-format";

function PickRow({ customer, onSelect, allowUnavailable }: { customer: CustomerListItem; onSelect: (customer: CustomerListItem) => void; allowUnavailable: boolean }) {
  const status = describeCustomerStatus(customer);
  // A customer the ERP refused can never start an order; one still waiting takes the order queued behind it.
  const unconfirmed = isUnconfirmedCustomer(customer);
  // The badge of a customer created here is not a block reason; only blocked/inactive are.
  const unavailable = customer.blocked || !customer.active;
  // A customer without a seller cannot start an order (owner 2026-11-13); filtering past orders may still reach it.
  const noSeller = hasNoSeller(customer);
  const refused = isRefusedCustomer(customer);
  const disabled = refused || ((unavailable || noSeller) && !allowUnavailable);
  return (
    <Pressable
      style={({ pressed }) => [styles.row, disabled && styles.rowDisabled, pressed && !disabled && styles.rowPressed]}
      onPress={() => !disabled && onSelect(customer)}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={`Selecionar cliente ${titleCase(customer.name)}`}
      accessibilityState={{ disabled }}
    >
      <Text style={styles.name}>{titleCase(customer.name)}</Text>
      {customer.tradeName !== null && customer.tradeName !== customer.name && (
        <Text style={styles.meta}>{titleCase(customer.tradeName)}</Text>
      )}
      <Text style={styles.meta}>
        {unconfirmed ? formatDocument(customer.document, "") : `Código ${customer.code}${customer.document !== null ? ` · ${formatDocument(customer.document)}` : ""}`}
      </Text>
      {noSeller && <Text style={styles.status}>Sem vendedor</Text>}
      {noSeller && !allowUnavailable && <Text style={styles.status}>{NO_SELLER_ORDER_MESSAGE}</Text>}
      {status !== null && <Text style={styles.status}>{status}</Text>}
      {refused && <Text style={styles.status}>{PENDING_CUSTOMER_ORDER_MESSAGE}</Text>}
    </Pressable>
  );
}

export interface CustomerPickerProps {
  readonly customers: CustomerRepository;
  readonly onSelect: (customer: CustomerListItem) => void;
  readonly onUnauthenticated: () => void;
  /** Filtering past orders must reach blocked/inactive customers too; only starting an order excludes them. */
  readonly allowUnavailable?: boolean;
}

/** Step 1 of the new-order flow: pick the customer the draft is for. Blocked/inactive customers cannot be selected. */
export function CustomerPicker({ customers, onSelect, onUnauthenticated, allowUnavailable = false }: CustomerPickerProps) {
  return (
    <PagedListView
      load={(request) => customers.list(request)}
      keyOf={(customer) => String(customer.code)}
      renderItem={(customer) => <PickRow customer={customer} onSelect={onSelect} allowUnavailable={allowUnavailable} />}
      searchLabel="Buscar cliente por nome ou código"
      emptyText="Nenhum cliente encontrado na sua carteira."
      onUnauthenticated={onUnauthenticated}
    />
  );
}

const styles = StyleSheet.create({
  row: {
    backgroundColor: colors.surface,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
    marginBottom: spacing.sm,
    gap: 2,
  },
  rowPressed: { backgroundColor: colors.background },
  rowDisabled: { opacity: 0.5 },
  name: { fontSize: 16, fontWeight: "700", color: colors.text },
  meta: { fontSize: 13, color: colors.textMuted },
  status: { fontSize: 12, fontWeight: "700", color: colors.warning, marginTop: spacing.xs },
});
