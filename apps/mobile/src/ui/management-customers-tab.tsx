import { useCallback, useContext, useState } from "react";
import type { ManagementCustomers, PortfolioCustomer } from "@salesforce/contracts";
import type { ManagementFilter, ManagementPort } from "../data/management";
import { formatCount, titleCase } from "../data/display-format";
import { View } from "react-native";
import { dataColors } from "../theme";
import { moneyText, percentText } from "./goals-screen";
import { EmptyData, Kpi, KpiRow, ListCard, OpenCardContext, PortfolioCard, RemoteView, Row, ShortList, Toggle, barWidth, deltaText, monthName, monthsText, parts, previousMonth } from "./management-parts";
import { useRemote } from "./use-remote";

type ListKey = "reactivations" | "atRiskList" | "stoppedList";

const customerSubtitle = (item: PortfolioCustomer, key: ListKey): string =>
  [item.city === null ? null : titleCase(item.city), key === "reactivations" ? `${monthsText(item.months)} parado` : `há ${monthsText(item.months)}`, item.sellerName]
    .filter((part) => part !== null)
    .join(" · ");

function Content({ data }: { data: ManagementCustomers }) {
  const openCard = useContext(OpenCardContext);
  const [list, setList] = useState<ListKey>("atRiskList");
  const against = `contra ${monthName(previousMonth(data.month))}`;
  const compared = (figure: { value: number; previous: number | null }) =>
    figure.previous === null ? {} : { detail: `${deltaText(figure.value - figure.previous)} ${against}` };
  const chosen = data[list];
  return (
    <View style={parts.stack}>
      <KpiRow>
        <Kpi target={{ card: "newCustomers" }} label="Novos" value={formatCount(data.newCustomers.value)} {...compared(data.newCustomers)} />
        <Kpi target={{ card: "reactivated" }} label="Reativados" value={formatCount(data.reactivated.value)} {...compared(data.reactivated)} />
      </KpiRow>
      <KpiRow>
        <Kpi target={{ card: "atRisk" }} label="Em risco" value={formatCount(data.atRisk.value)} {...compared(data.atRisk)} />
        <Kpi target={{ card: "stopped" }} label="Parados" value={formatCount(data.stopped.value)} {...compared(data.stopped)} />
      </KpiRow>
      <PortfolioCard title="Carteira" counts={data.counts} onOpen={(card, title) => openCard({ card, title })} />
      <ListCard title="Representantes" aside="Ativos">
        <ShortList
          items={data.bySeller}
          label="Representantes"
          render={(seller) => (
            <Row key={seller.sellerCode} title={seller.name} value={percentText(seller.activePercent)} bar={{ percent: barWidth(seller.activePercent), color: dataColors.good }} />
          )}
        />
      </ListCard>
      <ListCard>
        <Toggle
          value={list}
          onChange={setList}
          options={[
            { key: "atRiskList", label: "Em risco", count: data.atRiskList.total },
            { key: "stoppedList", label: "Parados", count: data.stoppedList.total },
            { key: "reactivations", label: "Reativações", count: data.reactivations.total },
          ]}
        />
        <Row title={list === "reactivations" ? `${moneyText(chosen.value)} em pedidos` : `Compravam ${moneyText(chosen.value)} por mês`} />
        <ShortList
          key={list}
          items={chosen.items}
          label="Clientes"
          render={(item) => (
            <Row
              key={item.customerCode}
              title={titleCase(item.name)}
              subtitle={customerSubtitle(item, list)}
              value={moneyText(item.value)}
              {...(list === "reactivations" ? {} : { detail: "por mês" })}
            />
          )}
        />
      </ListCard>
    </View>
  );
}

export function ManagementCustomersTab({ management, filter, onUnauthenticated }: { management: ManagementPort; filter: ManagementFilter; onUnauthenticated: () => void }) {
  const load = useCallback(() => management.customers(filter), [management, filter]);
  const remote = useRemote(load, onUnauthenticated);
  return <RemoteView remote={remote}>{(data) => (data.syncedAt === null ? <EmptyData /> : <Content data={data} />)}</RemoteView>;
}
