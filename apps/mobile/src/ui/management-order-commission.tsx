import { createContext, useCallback, useContext } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import type { ManagementOrderCommission } from "@salesforce/contracts";
import { colors, control, radius, spacing } from "../theme";
import { ListCard, Row, ShortList, parts, rateText, signedMoneyText } from "./management-parts";
import { useRemote } from "./use-remote";

export interface OrderCommissionAccess {
  /** Must be stable: a new function is a new request. */
  readonly load: (orderId: string) => Promise<ManagementOrderCommission>;
  readonly offline: boolean;
  /** Opens the simulator starting from this order. */
  readonly simulate: (orderId: string) => void;
  readonly onUnauthenticated: () => void;
}

/**
 * Provided by the shell only for an account with the management panel. Absent (every seller) = the block renders nothing and
 * nothing is requested. The server authorizes every read; this is not the authorization.
 */
export const OrderCommissionContext = createContext<OrderCommissionAccess | null>(null);

function Loaded({ access, orderId, stamp }: { access: OrderCommissionAccess; orderId: string; stamp: string }) {
  const { load: read } = access;
  // `stamp` changes when the order changes: read again.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const load = useCallback(() => read(orderId), [read, orderId, stamp]);
  const remote = useRemote(load, access.onUnauthenticated);
  // Any failure (403 included) and rules that cannot be trusted (`available` false) show nothing.
  const data = remote.error !== null ? null : (remote.data ?? remote.last);
  if (data === null || data.outsideForce || !data.available) return null;
  return (
    <View style={parts.stack} testID="order-commission">
      <ListCard title="Comissão" aside={signedMoneyText(data.commission)}>
        <Row title={data.sellerName ?? "—"} subtitle={`Base ${signedMoneyText(data.base)}`} />
        <ShortList
          items={data.lines.map((line, index) => ({ ...line, index }))}
          limit={3}
          label="Comissão"
          render={(line) => (
            <Row
              key={line.index}
              title={line.productName}
              subtitle={`Desconto ${rateText(line.discountPercent)}${line.ruleName === null ? "" : ` · ${line.ruleName}`}`}
              value={signedMoneyText(line.commission)}
              detail={rateText(line.ratePercent)}
            />
          )}
        />
      </ListCard>
      <Pressable style={styles.button} onPress={() => access.simulate(orderId)} accessibilityRole="button" accessibilityLabel="Simular comissão">
        <Text style={styles.buttonText}>Simular</Text>
      </Pressable>
    </View>
  );
}

/** The commission the order generates with its current discounts. Online only, held in memory while the order is open. */
export function OrderCommissionBlock({ orderId, stamp = "", offline = false }: { orderId: string; stamp?: string; offline?: boolean }) {
  const access = useContext(OrderCommissionContext);
  if (access === null || access.offline || offline) return null;
  return <Loaded key={orderId} access={access} orderId={orderId} stamp={stamp} />;
}

const styles = StyleSheet.create({
  button: { minHeight: control.height, alignItems: "center", justifyContent: "center", borderRadius: radius.md, borderWidth: 1, borderColor: colors.navy, paddingHorizontal: spacing.md },
  buttonText: { color: colors.navy, fontSize: 15, fontWeight: "700" },
});
