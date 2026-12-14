import { useEffect, useState, type ReactNode } from "react";
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import type { ConnectivityState } from "../connectivity/connectivity";
import type { SellerChoice } from "../data/customer-form";
import type { CustomerDetail, CustomerFinancial, CustomerListItem, CustomerRepository } from "../data/ports";
import { hasNoSeller, isRefusedCustomer, isUnconfirmedCustomer, NO_SELLER_ORDER_MESSAGE, PENDING_CREDIT_NOTE, PENDING_CUSTOMER_ORDER_MESSAGE } from "../data/pending-status";
import { formatCep, formatCount, formatDocument, formatPhone, titleCase } from "../data/display-format";
import { colors, fontSize, radius, spacing } from "../theme";
import type { LocalOrdersPort } from "../offline/local-orders";
import { EMPTY_SALES_FILTERS, type SalesRow } from "../offline/sales";
import { BackLink } from "./back-link";
import { describeCustomerStatus, sameName } from "./customers-screen";
import { SaleRowView } from "./sales-screen";
import type { CustomerSharePort } from "../data/customer-share";
import { ShareActions, ShareLinksSection } from "./customer-share";
import { SellerPicker } from "./seller-picker";
import { Icon } from "./icons";

/** "1234.5" -> "R$ 1.234,50" without depending on Intl (not guaranteed on every Hermes build). */
function formatMoney(decimal: string): string {
  const [integer = "0", fraction = ""] = decimal.split(".");
  const grouped = integer.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return `R$ ${grouped},${fraction.padEnd(2, "0").slice(0, 2)}`;
}

/** "2026-11-30" -> "30/11/2026" (a due date has no time zone). */
function formatDueDate(iso: string): string {
  const [year = "", month = "", day = ""] = iso.slice(0, 10).split("-");
  return `${day}/${month}/${year}`;
}

const CUSTOMER_ORDERS_SHOWN = 500;

/** "Rua A, 10, Sala 2 - Centro - Campinas/SP - CEP 13000-000", only with the parts that exist. */
function describeAddress(registry: NonNullable<CustomerListItem["registry"]>): string {
  const street = [registry.street, registry.number, registry.complement].filter((part) => part !== null && part !== "").join(", ");
  const place = [registry.city, registry.state].filter((part) => part !== null && part !== "").join("/");
  const cep = formatCep(registry.postalCode);
  return [street, registry.neighborhood ?? "", place, cep === "" ? "" : `CEP ${cep}`].filter((part) => part !== "").join(" - ");
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.field} accessible accessibilityLabel={`${label}: ${value}`}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <Text style={styles.fieldValue}>{value}</Text>
    </View>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <View style={styles.section}>
      <Text style={styles.sectionTitle} accessibilityRole="header">{title}</Text>
      {children}
    </View>
  );
}

export interface CustomerDetailScreenProps {
  /** The row already on the device: the ficha always opens from it, offline included. */
  readonly customer: CustomerListItem;
  readonly customers: CustomerRepository;
  readonly connectivity?: ConnectivityState;
  readonly onBack: () => void;
  readonly onNewOrder: (customer: CustomerListItem) => void;
  /** Sellers to choose from (manager/admin) and the save of the choice, for a customer held without a seller. Absent = no selector. */
  readonly sellers?: readonly SellerChoice[];
  readonly onAssignSeller?: (sellerCode: number) => Promise<void>;
  /** "Editar": offered only when the installation released customer edit and the customer is a confirmed one. Absent = no button. */
  readonly onEdit?: (customer: CustomerListItem) => void;
  /** Manager / administrator, online: "Trocar vendedor". Absent = no button. */
  readonly onChangeSeller?: (customer: CustomerListItem) => void;
  /** The device's own orders (the sync brings the account's orders from the site too): "Pedidos do cliente" and "Repetir último pedido". Absent = neither. */
  readonly localOrders?: Pick<LocalOrdersPort, "listSales">;
  /** "Repetir último pedido": opens a new order with the same customer and the products and quantities of that order, at today's price. */
  readonly onRepeatLast?: (localId: string) => void;
  /** Opens an order of the customer in the Vendas detail. */
  readonly onOpenOrder?: (localId: string) => void;
  /** "Pedidos recorrentes" of the customer (the section is built by the shell). Absent = none. */
  readonly templatesSection?: ReactNode;
  /** SHARE-1: "Enviar para o cliente" and the customer's links with state and revoke, online. Absent = neither. */
  readonly customerShare?: CustomerSharePort;
}

/**
 * Customer sheet. Every section shows only data that really exists: the list item (cache) plus, when online,
 * the server detail (price table name, credit limit if the installation enables it). Contact, address, financial
 * position and purchase history are not delivered by the ERP mirror yet, so they are not shown (no zeros, no placeholders).
 * BUSINESS_RULE_UNDEFINED: whether a blocked/inactive customer may start an order is not decided anywhere (domain
 * `blocked` is "not decided here"; BLOQUEAR semantics NEEDS VALIDATION), so the ficha shows the real status only and never blocks.
 */
export function CustomerDetailScreen({ customer, customers, connectivity, onBack, onNewOrder, sellers, onAssignSeller, onEdit, onChangeSeller, localOrders, onRepeatLast, onOpenOrder, templatesSection, customerShare }: CustomerDetailScreenProps) {
  const [detail, setDetail] = useState<CustomerDetail | null>(null);
  const [financial, setFinancial] = useState<CustomerFinancial | null>(null);
  const [orders, setOrders] = useState<readonly SalesRow[]>([]);
  const [ordersLoaded, setOrdersLoaded] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const online = connectivity !== "offline";
  const status = describeCustomerStatus(customer);
  // Waiting, queued or refused: no real code, no orders. A customer the ERP confirmed already has its real code and takes orders.
  const isPending = isUnconfirmedCustomer(customer);
  const noSeller = hasNoSeller(customer);
  const cannotOrder = isRefusedCustomer(customer) || noSeller;

  useEffect(() => {
    // A customer not confirmed yet does not exist on the server: nothing to ask for.
    if (!online || customers.get === undefined || isPending) return;
    let current = true;
    customers
      .get(customer.code)
      .then((found) => {
        if (current) setDetail(found);
      })
      .catch(() => undefined); // The ficha stays complete from the device data; the extra fields are optional.
    return () => {
      current = false;
    };
  }, [customer.code, isPending, customers, online]);

  useEffect(() => {
    if (!online || customers.financial === undefined || isPending) return;
    let current = true;
    customers
      .financial(customer.code)
      .then((found) => {
        if (current) setFinancial(found);
      })
      .catch(() => undefined); // Informational only: the sheet stays complete without it.
    return () => {
      current = false;
    };
  }, [customer.code, isPending, customers, online]);

  useEffect(() => {
    if (localOrders === undefined || isPending) return;
    let current = true;
    const filters = { ...EMPTY_SALES_FILTERS, customer: { code: customer.code, name: customer.name } };
    // Every order of the customer, the ones born in Sankhya included (same list and rule as the Vendas screen).
    void localOrders
      .listSales({ ...filters, group: "all" }, { search: "", page: 1, pageSize: CUSTOMER_ORDERS_SHOWN })
      .then((page) => {
        if (!current) return;
        const rows = [...page.items].sort((a, b) => b.draft.updatedAt.localeCompare(a.draft.updatedAt));
        setOrders(rows);
        setOrdersLoaded(true);
      })
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, [customer.code, customer.name, isPending, localOrders]);

  // Same rule as the site: the most recent order recorded in the Force (already accepted by the server) feeds the repeat.
  const lastRecorded = orders.find((row) => row.draft.status === "synced" && row.draft.remoteId !== null);

  const hasTradeName = customer.tradeName !== null && customer.tradeName !== "" && !sameName(customer.tradeName, customer.name);
  const priceTable = customer.priceTableCode === null ? "Sem tabela" : `${customer.priceTableCode}${detail?.priceTableName ? ` — ${detail.priceTableName}` : ""}`;
  const resolved = detail?.resolvedPriceTable;
  const registry = detail?.registry ?? customer.registry;
  const address = registry === undefined ? "" : describeAddress(registry);
  const phone = formatPhone(registry?.phone);
  const mobile = formatPhone(registry?.mobile);
  const email = registry?.email ?? "";

  // "Editar cliente" and "Trocar vendedor" live in the menu of the header; only "Novo pedido" stays fixed (owner 2026-12-04).
  const menuActions: { label: string; run: () => void }[] = [];
  if (onEdit !== undefined && !isPending) menuActions.push({ label: "Editar cliente", run: () => onEdit(customer) });
  if (onChangeSeller !== undefined && !isPending) menuActions.push({ label: "Trocar vendedor", run: () => onChangeSeller(customer) });

  return (
    <View style={styles.container}>
      <View style={styles.bar}>
        <BackLink label="Clientes" onPress={onBack} accessibilityLabel="Voltar para Clientes" />
        {menuActions.length > 0 && (
          <Pressable style={styles.menuButton} onPress={() => setMenuOpen(true)} accessibilityRole="button" accessibilityLabel="Mais ações">
            <Icon name="moreVertical" color={colors.navy} size={22} />
          </Pressable>
        )}
      </View>
      <Modal visible={menuOpen} transparent animationType="fade" onRequestClose={() => setMenuOpen(false)}>
        <Pressable style={styles.backdrop} onPress={() => setMenuOpen(false)} accessibilityLabel="Fechar menu" accessibilityRole="button">
          <View style={styles.menuSheet} accessibilityViewIsModal>
            {menuActions.map((action) => (
              <Pressable
                key={action.label}
                style={styles.menuItem}
                onPress={() => {
                  setMenuOpen(false);
                  action.run();
                }}
                accessibilityRole="button"
                accessibilityLabel={action.label}
              >
                <Text style={styles.menuItemText}>{action.label}</Text>
              </Pressable>
            ))}
          </View>
        </Pressable>
      </Modal>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <View style={styles.header}>
          <Text style={styles.name} accessibilityRole="header">{titleCase(customer.name)}</Text>
          {hasTradeName && <Text style={styles.trade}>{titleCase(customer.tradeName)}</Text>}
          <Text style={styles.meta}>{isPending ? (customer.document !== null ? formatDocument(customer.document) : "") : `Código ${customer.code}${customer.document !== null ? ` · ${formatDocument(customer.document)}` : ""}`}</Text>
          {status !== null ? <Text style={[styles.status, customer.blocked && !isPending && styles.statusBlocked]}>{status}</Text> : <Text style={styles.statusActive}>Ativo</Text>}
        </View>

        <Section title="Dados principais">
          {!isPending && <Field label="Código" value={String(customer.code)} />}
          <Field label="Razão social" value={titleCase(customer.name)} />
          {hasTradeName && <Field label="Nome fantasia" value={titleCase(customer.tradeName)} />}
          <Field label="CNPJ/CPF" value={formatDocument(customer.document)} />
          <Field label="Vendedor preferencial" value={customer.sellerName ?? "—"} />
          {address !== "" && <Field label="Endereço" value={address} />}
          {phone !== "" && <Field label="Telefone" value={phone} />}
          {mobile !== "" && <Field label="Celular" value={mobile} />}
          {email !== "" && <Field label="E-mail" value={email} />}
        </Section>

        {customer.pending?.needsSeller === true && sellers !== undefined && onAssignSeller !== undefined && (
          <SellerPicker sellers={sellers} selectedCode={null} onSelect={(code) => void onAssignSeller(code).catch(() => undefined)} />
        )}

        {isPending && (
          <Section title="Financeiro">
            <Text style={styles.fieldValue}>{PENDING_CREDIT_NOTE}</Text>
          </Section>
        )}

        {!isPending && (
          <Section title="Tabela de preço">
            <Field label="Tabela de preço do cadastro" value={priceTable} />
            {detail !== null && (
              <Field
                label="Tabela usada nos pedidos"
                value={resolved == null ? "Sem tabela" : `Tabela ${resolved.code}`}
              />
            )}
          </Section>
        )}

        {financial !== null && (
          <Section title="Financeiro">
            {financial.creditLimit !== null && <Field label="Limite de crédito" value={formatMoney(financial.creditLimit)} />}
            {financial.monthlyCreditLimit !== null && <Field label="Limite mensal" value={formatMoney(financial.monthlyCreditLimit)} />}
            <Field label="Em aberto" value={`${formatCount(financial.summary.openCount)} ${financial.summary.openCount === 1 ? "título" : "títulos"} · ${formatMoney(financial.summary.openAmount)}`} />
            {financial.summary.overdueCount !== null && financial.summary.overdueAmount !== null && (
              <Field
                label="Vencido"
                value={financial.summary.overdueCount === 0 ? "Nenhum título vencido" : `${formatCount(financial.summary.overdueCount)} ${financial.summary.overdueCount === 1 ? "título" : "títulos"} · ${formatMoney(financial.summary.overdueAmount)}${financial.summary.oldestOverdueDueDate ? ` · mais antigo venceu em ${formatDueDate(financial.summary.oldestOverdueDueDate)}` : ""}`}
              />
            )}
            <Field label="Bloqueio" value={financial.blocked ? `Bloqueado${financial.blockReason ? ` — ${financial.blockReason}` : ""}` : "Sem bloqueio"} />
            <Text style={styles.sectionTitle} accessibilityRole="header">Títulos em aberto</Text>
            {financial.titles.length === 0 ? (
              <Text style={styles.note}>Nenhum título em aberto</Text>
            ) : (
              financial.titles.map((title) => (
                <View key={title.nufin} style={styles.field} accessible accessibilityLabel={`Título com vencimento em ${formatDueDate(title.dueDate)}${title.overdue ? ", vencido" : ""}, saldo ${formatMoney(title.balance)}`}>
                  <Text style={styles.fieldValue}>{`${formatDueDate(title.dueDate)}${title.overdue ? " · Vencido" : ""}`}</Text>
                  <Text style={styles.fieldLabel}>{`${title.documentNumber !== null ? `Nota ${title.documentNumber} · ` : ""}Valor ${formatMoney(title.amount)} · Saldo ${formatMoney(title.balance)}`}</Text>
                </View>
              ))
            )}
          </Section>
        )}

        {localOrders !== undefined && !isPending && ordersLoaded && (
          <Section title="Vendas">
            {orders.length === 0 && <Text style={styles.note}>Nenhuma venda</Text>}
            {orders.map((row) => (
              <SaleRowView key={row.draft.localId} row={row} onOpen={(localId) => onOpenOrder?.(localId)} />
            ))}
          </Section>
        )}

        {financial === null && detail?.creditLimit != null && (
          <Section title="Financeiro">
            <Field label="Limite de crédito" value={formatMoney(detail.creditLimit)} />
          </Section>
        )}

        {!isUnconfirmedCustomer(customer) && templatesSection}

        {customerShare !== undefined && !isPending && !noSeller && <ShareActions customerCode={customer.code} port={customerShare} {...(connectivity === undefined ? {} : { connectivity })} />}

        {customerShare !== undefined && !isPending && !noSeller && <ShareLinksSection customerCode={customer.code} port={customerShare} {...(connectivity === undefined ? {} : { connectivity })} />}

        {!online && <Text style={styles.note}>Sem conexão: dados salvos neste aparelho.</Text>}
      </ScrollView>

      <View style={styles.footer}>
        {isRefusedCustomer(customer) && <Text style={styles.status}>{PENDING_CUSTOMER_ORDER_MESSAGE}</Text>}
        {noSeller && <Text style={styles.status}>{NO_SELLER_ORDER_MESSAGE}</Text>}
        <Pressable
          style={[styles.cta, cannotOrder && styles.ctaDisabled]}
          onPress={() => !cannotOrder && onNewOrder(customer)}
          disabled={cannotOrder}
          accessibilityRole="button"
          accessibilityLabel="Novo pedido"
          accessibilityState={{ disabled: cannotOrder }}
        >
          <Text style={styles.ctaText}>Novo pedido</Text>
        </Pressable>
        {onRepeatLast !== undefined && lastRecorded !== undefined && !cannotOrder && (
          <Pressable style={styles.ctaSecondary} onPress={() => onRepeatLast(lastRecorded.draft.localId)} accessibilityRole="button" accessibilityLabel="Repetir último pedido">
            <Text style={styles.ctaSecondaryText}>Repetir último pedido</Text>
          </Pressable>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  bar: { backgroundColor: colors.surface, borderBottomWidth: 1, borderBottomColor: colors.border, paddingHorizontal: spacing.sm, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  menuButton: { minWidth: 48, minHeight: 48, alignItems: "center", justifyContent: "center" },
  backdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.35)", alignItems: "flex-end", paddingTop: 56, paddingHorizontal: spacing.sm },
  menuSheet: { minWidth: 220, backgroundColor: colors.surface, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, overflow: "hidden" },
  menuItem: { minHeight: 48, justifyContent: "center", paddingHorizontal: spacing.lg },
  menuItemText: { fontSize: 16, fontWeight: "700", color: colors.navy },
  back: { minHeight: 48, justifyContent: "center", paddingHorizontal: spacing.md, alignSelf: "flex-start" },
  backText: { fontSize: 16, fontWeight: "700", color: colors.navy },
  content: { padding: spacing.lg, gap: spacing.lg },
  header: { gap: 2 },
  name: { fontSize: fontSize.title, fontWeight: "800", color: colors.navy },
  trade: { fontSize: 15, color: colors.text },
  meta: { fontSize: 14, color: colors.textMuted },
  status: { fontSize: 13, fontWeight: "700", color: colors.warning, marginTop: spacing.xs },
  statusBlocked: { color: colors.red },
  statusActive: { fontSize: 13, fontWeight: "700", color: colors.ok, marginTop: spacing.xs },
  section: { backgroundColor: colors.surface, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, padding: spacing.md, gap: spacing.sm },
  sectionTitle: { fontSize: 14, fontWeight: "800", color: colors.navy },
  field: { gap: 1 },
  fieldLabel: { fontSize: 12, color: colors.textMuted },
  fieldValue: { fontSize: 15, color: colors.text, fontWeight: "600" },
  note: { fontSize: 12, color: colors.textMuted },
  footer: { padding: spacing.lg, gap: spacing.sm, backgroundColor: colors.surface, borderTopWidth: 1, borderTopColor: colors.border },
  cta: { minHeight: 50, borderRadius: radius.md, backgroundColor: colors.red, alignItems: "center", justifyContent: "center" },
  ctaSecondary: { minHeight: 50, borderRadius: radius.md, borderWidth: 1, borderColor: colors.navy, backgroundColor: colors.surface, alignItems: "center", justifyContent: "center" },
  ctaSecondaryText: { color: colors.navy, fontSize: 16, fontWeight: "800" },
  ctaDisabled: { opacity: 0.4 },
  ctaText: { color: colors.onNavy, fontSize: 16, fontWeight: "800" },
});
