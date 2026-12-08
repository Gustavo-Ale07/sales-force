import { useCallback, useState } from "react";
import { View } from "react-native";
import type { ManagementMonth, ManagementSellerDetail } from "@salesforce/contracts";
import type { ManagementPort } from "../data/management";
import { formatCount } from "../data/display-format";
import { BackLink } from "./back-link";
import { moneyText, percentText } from "./goals-screen";
import { Kpi, KpiRow, ListCard, PortfolioCard, RemoteView, Row, ShortList, barWidth, deltaText, monthName, parts, previousMonth, useBackStep, variationText } from "./management-parts";
import { attainedColor } from "./management-screen-colors";
import { useRemote } from "./use-remote";

const PERFORMANCE = { high: "Alta", medium: "Média", low: "Baixa" } as const;
const MONTHS_SHORT = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
const shortMonth = (key: string): string => MONTHS_SHORT[Number(key.slice(5, 7)) - 1] ?? key;

function Detail({ detail }: { detail: ManagementSellerDetail }) {
  const { seller, figures, performance, portfolio, comparisons } = detail;
  const against = `contra ${monthName(previousMonth(detail.month))}`;
  return (
    <View style={parts.stack}>
      <ListCard title={seller.name}>
        <Row title={[seller.region, seller.supervisor?.name ?? null].filter((part) => part !== null).join(" · ") || "—"} />
      </ListCard>
      <KpiRow>
        <Kpi
          label={`Vendas de ${monthName(detail.month)}`}
          value={moneyText(figures.monthSales)}
          detail={figures.attainedPercent === null ? "—" : `${percentText(figures.attainedPercent)} do objetivo`}
        />
        <Kpi
          label="Performance"
          value={performance.level === null ? "—" : PERFORMANCE[performance.level]}
          {...(performance.percent === null ? {} : { detail: `${variationText(performance.percent)} média de 6 meses` })}
        />
      </KpiRow>
      <KpiRow>
        {portfolio != null && (
          <Kpi
            label="Clientes atendidos"
            value={`${formatCount(portfolio.served)} / ${formatCount(portfolio.counts.total)}`}
            {...(portfolio.servedDelta === null ? {} : { detail: `${deltaText(portfolio.servedDelta)} ${against}` })}
          />
        )}
        <Kpi
          label="Produtos vendidos"
          value={formatCount(detail.productCount)}
          {...(detail.productCountDelta === null ? {} : { detail: `${deltaText(detail.productCountDelta)} ${against}` })}
        />
      </KpiRow>
      <ListCard title="Comparativos">
        {(
          [
            ["Trimestre", comparisons.quarter],
            ["Semestre", comparisons.semester],
            ["Ano", comparisons.year],
          ] as const
        ).map(([label, comparison]) => (
          <Row
            key={label}
            title={label}
            subtitle={`contra ${shortMonth(comparison.againstFrom)}/${comparison.againstFrom.slice(0, 4)} a ${shortMonth(comparison.againstTo)}/${comparison.againstTo.slice(0, 4)}`}
            value={moneyText(comparison.value)}
            detail={variationText(comparison.percent)}
          />
        ))}
      </ListCard>
      <ListCard title="Produtos">
        <ShortList items={detail.topProducts} label="Produtos" render={(product) => <Row key={product.productCode} title={product.name} value={moneyText(product.value)} />} />
      </ListCard>
      {portfolio != null && (
        <>
          <PortfolioCard title="Carteira" counts={portfolio.counts} />
          <KpiRow>
            <Kpi label="Novos" value={formatCount(portfolio.newCustomers)} />
            <Kpi label="Reativados" value={formatCount(portfolio.reactivated)} />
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
  const [selected, setSelected] = useState<number | null>(null);
  useBackStep(selected === null ? null : () => setSelected(null));
  if (selected !== null) {
    return (
      <View style={parts.stack}>
        <BackLink label="Representantes" accessibilityLabel="Voltar para Representantes" onPress={() => setSelected(null)} />
        <SellerDetail management={management} sellerCode={selected} month={data.month} onUnauthenticated={onUnauthenticated} />
      </View>
    );
  }
  // Largest sales first; Number only orders the rows.
  const sellers = [...data.sellers].sort((a, b) => Number(b.figures.monthSales) - Number(a.figures.monthSales));
  return (
    <ListCard title={`Vendas de ${monthName(data.month)}`}>
      {sellers.map((row) => (
        <Row
          key={row.sellerCode}
          title={row.name}
          {...(row.region === null ? {} : { subtitle: row.region })}
          value={moneyText(row.figures.monthSales)}
          detail={percentText(row.figures.attainedPercent)}
          bar={{ percent: barWidth(row.figures.attainedPercent), color: attainedColor(row.figures.attainedPercent) }}
          onPress={() => setSelected(row.sellerCode)}
          accessibilityLabel={`Abrir ${row.name}`}
        />
      ))}
    </ListCard>
  );
}
