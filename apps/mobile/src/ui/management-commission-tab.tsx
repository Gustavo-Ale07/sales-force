import { useCallback } from "react";
import { Text, View } from "react-native";
import type { CommissionBand, ManagementCommission } from "@salesforce/contracts";
import type { ManagementFilter, ManagementPort } from "../data/management";
import { BackLink } from "./back-link";
import { moneyText, percentText } from "./goals-screen";
import { EmptyData, Kpi, KpiRow, ListCard, RemoteView, Row, parts, plainDecimalText, rateText, signedMoneyText, useBackStep } from "./management-parts";
import { BoundedList, useListSelection } from "./management-scroll";
import { SearchableListCard } from "./searchable-title";
import { useRemote } from "./use-remote";

type Seller = ManagementCommission["sellers"][number];

const isZero = (value: string | null): boolean => value === null || Number(value) === 0;

/** A commission figure; null = calculated outside the Force. */
const commissionText = (value: string | null): string => (value === null ? "—" : signedMoneyText(value));

/** Discount range of one registered band: the ceiling is inclusive and the floor is the previous ceiling. */
function bandTitle(band: CommissionBand): string {
  if (band.floorPercent === null) return band.ceilingPercent === null ? "—" : `Até ${rateText(band.ceilingPercent)}`;
  if (band.ceilingPercent === null) return `Acima de ${rateText(band.floorPercent)}`;
  return `${plainDecimalText(band.floorPercent)} a ${rateText(band.ceilingPercent)}`;
}

/** The bands of each rule together, in the server's order (general rule first). */
function byRule(bands: readonly CommissionBand[]) {
  const rules = new Map<string, { name: string; groups: string; bands: CommissionBand[] }>();
  for (const band of bands) {
    const key = `${band.ruleCode}:${band.ruleName}`;
    const rule = rules.get(key) ?? { name: band.ruleName, groups: band.groups.join(", "), bands: [] };
    rule.bands.push(band);
    rules.set(key, rule);
  }
  return [...rules.entries()];
}

function SellerDetail({ seller }: { seller: Seller }) {
  return (
    <View style={parts.stack}>
      <ListCard title={seller.name}>
        {seller.region !== null && <Row title={seller.region} />}
        <Row title="Faturado" value={moneyText(seller.invoiced)} />
        <Row title="Desconto médio" value={percentText(seller.averageDiscountPercent)} />
      </ListCard>
      {!seller.outsideForce && byRule(seller.bands).map(([key, rule]) => (
        <ListCard key={key} title={rule.name} aside="Comissão">
          {rule.groups !== "" && <Text style={parts.none}>{rule.groups}</Text>}
          {rule.bands.map((band, index) => (
            <Row
              key={index}
              title={bandTitle(band)}
              subtitle={`Base ${signedMoneyText(band.base)}`}
              value={signedMoneyText(band.value)}
              detail={rateText(band.ratePercent)}
            />
          ))}
        </ListCard>
      ))}
      {!seller.outsideForce && (
        <ListCard>
          <Row title="Convencional" value={commissionText(seller.conventional)} />
          <Row title="Promo" subtitle={`Base ${signedMoneyText(seller.promoBase)}`} value={commissionText(seller.promo)} />
          {!isZero(seller.billing) && <Row title="Faturamento" value={commissionText(seller.billing)} />}
          <Row title="A pagar" value={commissionText(seller.payable)} />
          <Row title="Previsto" value={commissionText(seller.forecast)} />
        </ListCard>
      )}
    </View>
  );
}

function Content({ data }: { data: ManagementCommission }) {
  const { selected, open, close, memory } = useListSelection<number>();
  useBackStep(selected === null ? null : close);
  const seller = data.sellers.find((item) => item.sellerCode === selected);
  if (seller !== undefined) {
    return (
      <View style={parts.stack}>
        <BackLink label="Comissão" accessibilityLabel="Voltar para Comissão" onPress={close} />
        <SellerDetail seller={seller} />
      </View>
    );
  }
  const { total } = data;
  return (
    <View style={parts.stack}>
      <KpiRow>
        <Kpi target={{ card: "commissionConventional" }} label="Convencional" value={commissionText(total.conventional)} />
        <Kpi target={{ card: "commissionPromo" }} label="Promo" value={commissionText(total.promo)} />
      </KpiRow>
      {!isZero(total.billing) && (
        <KpiRow>
          <Kpi target={{ card: "commissionBilling" }} label="Faturamento" value={commissionText(total.billing)} />
        </KpiRow>
      )}
      <KpiRow>
        <Kpi target={{ card: "commissionPayable" }} label="A pagar" value={commissionText(total.payable)} />
        <Kpi label="Previsto" value={commissionText(total.forecast)} />
      </KpiRow>
      <SearchableListCard title="Representantes" aside="A pagar">
        {(match) => (
          <BoundedList memory={memory}>
            {data.sellers
              .filter((item) => match(item.name))
              .map((item) => (
                <Row
                  key={item.sellerCode}
                  title={item.name}
                  {...(item.region === null ? {} : { subtitle: item.region })}
                  value={commissionText(item.payable)}
                  detail={`Previsto ${commissionText(item.forecast)}`}
                  onPress={() => open(item.sellerCode)}
                  accessibilityLabel={`Abrir comissão de ${item.name}`}
                />
              ))}
          </BoundedList>
        )}
      </SearchableListCard>
    </View>
  );
}

export function ManagementCommissionTab({ management, filter, onUnauthenticated }: { management: ManagementPort; filter: ManagementFilter; onUnauthenticated: () => void }) {
  const load = useCallback(() => management.commission(filter), [management, filter]);
  const remote = useRemote(load, onUnauthenticated);
  return <RemoteView remote={remote}>{(data) => (data.syncedAt === null ? <EmptyData /> : <Content data={data} />)}</RemoteView>;
}
