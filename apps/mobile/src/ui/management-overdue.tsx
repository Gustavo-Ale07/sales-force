import { useCallback } from "react";
import { Text } from "react-native";
import type { ManagementOverdue } from "@salesforce/contracts";
import { formatCount, titleCase } from "../data/display-format";
import type { ManagementFilter, ManagementPort } from "../data/management";
import { moneyText } from "./goals-screen";
import { BlockView, Row, ShortList, parts } from "./management-parts";
import { BoundedList } from "./management-scroll";
import { SearchableListCard } from "./searchable-title";
import { useRemote } from "./use-remote";

const TITLE = "Já devia ter comprado";
const VISIBLE = 10;

type Item = ManagementOverdue["items"][number];

const dateBr = (iso: string): string => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;

const subtitle = (item: Item): string =>
  [item.city === null ? null : titleCase(item.city), item.sellerName, `Última compra ${dateBr(item.lastPurchase)}`].filter((part) => part !== null).join(" · ");

/** Customers past their own buying interval, largest delay first (server order). */
export function ManagementOverdueCard({ management, filter, onUnauthenticated }: { management: ManagementPort; filter: ManagementFilter; onUnauthenticated: () => void }) {
  const load = useCallback(() => management.overdue(filter), [management, filter]);
  const remote = useRemote(load, onUnauthenticated);
  return (
    <BlockView title={TITLE} remote={remote}>
      {(data) => (
        <SearchableListCard title={TITLE} aside={formatCount(data.total)}>
          {(match) => {
            // With nothing typed `match()` of no text is true: the list starts short; a search looks through everything.
            const searching = !match();
            const items = data.items.filter((item) => match(item.name, String(item.customerCode), item.city, item.sellerName));
            return items.length === 0 ? (
              <Text style={parts.none}>Nenhum cliente</Text>
            ) : (
              <BoundedList testID="management-list-scroll-overdue">
                <ShortList
                  items={items}
                  limit={searching ? items.length : VISIBLE}
                  label={TITLE}
                  render={(item) => (
                    <Row
                      key={item.customerCode}
                      title={titleCase(item.name)}
                      subtitle={subtitle(item)}
                      value={`${formatCount(item.lateDays)} ${item.lateDays === 1 ? "dia" : "dias"} de atraso`}
                      detail={`Pedido médio ${moneyText(item.averageOrder)}`}
                    />
                  )}
                />
              </BoundedList>
            );
          }}
        </SearchableListCard>
      )}
    </BlockView>
  );
}
