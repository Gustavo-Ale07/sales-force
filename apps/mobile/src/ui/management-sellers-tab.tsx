import { useCallback, useContext } from "react";
import { View } from "react-native";
import type { ManagementMonth, ManagementSellerDetail } from "@salesforce/contracts";
import type { ManagementPort } from "../data/management";
import { formatCount } from "../data/display-format";
import { BackLink } from "./back-link";
import { moneyText, percentText } from "./goals-screen";
import { Kpi, KpiRow, ListCard, OpenCardContext, PortfolioCard, RemoteView, Row, ShortList, barWidth, deltaText, monthName, parts, previousMonth, signedMoneyText, useBackStep, variationText } from "./management-parts";
import { BoundedList, useListSelection } from "./management-scroll";
import { attainedColor } from "./management-screen-colors";
import { EvolutionChart } from "./evolution-chart";
import { optionalInsight, sellerSalesInsight } from "./management-insight";
import { SearchableListCard } from "./searchable-title";
import { useRemote } from "./use-remote";

const PERFORMANCE = { high: "Alta", medium: "Média", low: "Baixa" } as const;
const MONTHS_SHORT = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
const shortMonth = (key: string): string => MONTHS_SHORT[Number(key.slice(5, 7)) - 1] ?? key;

function Detail({ detail }: { detail: ManagementSellerDetail }) {
  const openCard = useContext(OpenCardContext);
  const { seller, figures, performance, portfolio, comparisons } = detail;
  const against = `contra ${monthName(previousMonth(detail.month))}`;
  const sellerCode = seller.sellerCode;
  return (
    <View style={parts.stack}>
      <ListCard title={seller.name}>
        <Row title={[seller.region, seller.supervisor?.name ?? null].filter((part) => part !== null).join(" · ") || "—"} />
      </ListCard>
      <KpiRow>
        <Kpi label={`Faturado em ${monthName(detail.month)} (sem IPI)`} value={moneyText(figures.invoiced)} target={{ card: "invoiced", seller: sellerCode }} />
        <Kpi label="Faturado na semana" value={moneyText(figures.week)} target={{ card: "invoicedWeek", seller: sellerCode }} />
      </KpiRow>
      <KpiRow>
        <Kpi label="Pedidos na empresa" value={moneyText(figures.openOrders)} target={{ card: "openOrders", seller: sellerCode }} />
        <Kpi label="Saldo anterior" value={signedMoneyText(figures.previousBalance)} detail={`pedidos até ${monthName(previousMonth(detail.month))}`} target={{ card: "previousBalance", seller: sellerCode }} />
      </KpiRow>
      <KpiRow>
        <Kpi
          target={{ card: "monthSales", seller: sellerCode }}
          label={`Vendas de ${monthName(detail.month)} (sem IPI)`}
          value={moneyText(figures.monthSales)}
          detail={figures.attainedPercent === null ? "—" : `${percentText(figures.attainedPercent)} do objetivo`}
        />
        {performance.percent === null ? null : (
          <Kpi
            target={{ card: "performance", seller: sellerCode }}
            label="Performance"
            value={performance.level === null ? "—" : PERFORMANCE[performance.level]}
            detail={`${variationText(performance.percent)} média de 6 meses`}
          />
        )}
      </KpiRow>
      <KpiRow>
        {portfolio != null && (
          <Kpi
            target={{ card: "servedCustomers", seller: sellerCode }}
            label="Clientes atendidos"
            value={`${formatCount(portfolio.served)} / ${formatCount(portfolio.counts.total)}`}
            {...(portfolio.servedDelta === null ? {} : { detail: `${deltaText(portfolio.servedDelta)} ${against}` })}
          />
        )}
        <Kpi
          target={{ card: "productsSold", seller: sellerCode }}
          label="Produtos vendidos"
          value={formatCount(detail.productCount)}
          {...(detail.productCountDelta === null ? {} : { detail: `${deltaText(detail.productCountDelta)} ${against}` })}
        />
      </KpiRow>
      <EvolutionChart
        evolution={detail.evolution}
        name={seller.name}
        onOpenMonth={(monthNumber) => {
          const key = `${detail.evolution.year}-${String(monthNumber).padStart(2, "0")}`;
          openCard({ card: "monthSales", title: `Vendas de ${monthName(key)} (sem IPI)`, seller: sellerCode, month: key });
        }}
      />
      {[comparisons.quarter, comparisons.semester, comparisons.year].every((comparison) => comparison.percent === null) ? null : (
        <ListCard title="Comparativos">
          {(
            [
              ["Trimestre", comparisons.quarter],
              ["Semestre", comparisons.semester],
              ["Ano", comparisons.year],
            ] as const
          )
            // A comparison without data is not shown at all.
            .filter(([, comparison]) => comparison.percent !== null)
            .map(([label, comparison]) => (
              <Row
                key={label}
                title={label}
                subtitle={`contra ${shortMonth(comparison.againstFrom)}/${comparison.againstFrom.slice(0, 4)} a ${shortMonth(comparison.againstTo)}/${comparison.againstTo.slice(0, 4)}`}
                value={moneyText(comparison.value)}
                detail={variationText(comparison.percent)}
              />
            ))}
        </ListCard>
      )}
      <ListCard title="Produtos">
        <ShortList items={detail.topProducts} label="Produtos" render={(product) => <Row key={product.productCode} title={product.name} value={moneyText(product.value)} />} />
      </ListCard>
      {portfolio != null && (
        <>
          <PortfolioCard title="Carteira" counts={portfolio.counts} onOpen={(card, title) => openCard({ card, title, seller: sellerCode })} />
          <KpiRow>
            <Kpi label="Novos" value={formatCount(portfolio.newCustomers)} target={{ card: "newCustomers", seller: sellerCode }} />
            <Kpi label="Reativados" value={formatCount(portfolio.reactivated)} target={{ card: "reactivated", seller: sellerCode }} />
          </KpiRow>
        </>
      )}
    </View>
  );
}

function SellerDetail({ management, sellerCode, month, onUnauthenticated }: { management: ManagementPort; sellerCode: number; month: string; onUnauthenticated: () => void }) {
  const load = useCallback(() => management.seller(sellerCode, month), [management, sellerCode, month]);
  const remote = useRemote(load, onUnauthenticated);
  return <RemoteView remote={remote}>{(detail) => <Detail detail={detail} />}</RemoteView>;
}

/** Sales of the month per representative (from the month read); a tap opens one representative. */
export function ManagementSellersTab({ management, data, onUnauthenticated }: { management: ManagementPort; data: ManagementMonth; onUnauthenticated: () => void }) {
  const { selected, open, close, memory } = useListSelection<number>();
  const openCard = useContext(OpenCardContext);
  useBackStep(selected === null ? null : close);
  if (selected !== null) {
    return (
      <View style={parts.stack}>
        <BackLink label="Representantes" accessibilityLabel="Voltar para Representantes" onPress={close} />
        <SellerDetail management={management} sellerCode={selected} month={data.month} onUnauthenticated={onUnauthenticated} />
      </View>
    );
  }
  // Largest sales first; Number only orders the rows.
  const sellers = [...data.sellers].sort((a, b) => Number(b.figures.monthSales) - Number(a.figures.monthSales));
  return (
    <SearchableListCard title={`Vendas de ${monthName(data.month)} (sem IPI)`}>
      {(match) => (
      <BoundedList memory={memory}>
      {sellers.map((row, index) => (!match(row.name) ? null :
        <Row
          key={row.sellerCode}
          title={row.name}
          {...(row.region === null ? {} : { subtitle: row.region })}
          value={moneyText(row.figures.monthSales)}
          detail={percentText(row.figures.attainedPercent)}
          bar={{ percent: barWidth(row.figures.attainedPercent), color: attainedColor(row.figures.attainedPercent) }}
          {...optionalInsight(sellerSalesInsight(sellers, index, () => openCard({ card: "monthSales", title: `Vendas de ${row.name}`, seller: row.sellerCode })))}
          onPress={() => open(row.sellerCode)}
          accessibilityLabel={`Abrir ${row.name}`}
        />
      ))}
      </BoundedList>
      )}
    </SearchableListCard>
  );
}
