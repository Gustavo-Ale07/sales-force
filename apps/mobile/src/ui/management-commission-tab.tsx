import { useCallback, useState } from "react";
import { View } from "react-native";
import type { ManagementCommission } from "@salesforce/contracts";
import type { ManagementFilter, ManagementPort } from "../data/management";
import { BackLink } from "./back-link";
import { moneyText, percentText } from "./goals-screen";
import { EmptyData, Kpi, KpiRow, ListCard, RemoteView, Row, parts, signedMoneyText, useBackStep } from "./management-parts";
import { useRemote } from "./use-remote";

type Seller = ManagementCommission["sellers"][number];

const isZero = (value: string): boolean => Number(value) === 0;

function SellerDetail({ seller }: { seller: Seller }) {
  return (
    <View style={parts.stack}>
      <ListCard title={seller.name}>
        {seller.region !== null && <Row title={seller.region} />}
        <Row title="Faturado" value={moneyText(seller.invoiced)} />
        <Row title="Desconto médio" value={percentText(seller.averageDiscountPercent)} />
      </ListCard>
      {seller.bands.length > 0 && (
        <ListCard title="Desconto" aside="Comissão">
          {seller.bands.map((band) => (
            <Row
              key={band.ratePercent}
              title={`${band.discountFrom.replace(".", ",")} a ${percentText(band.discountTo)}`}
              subtitle={`Base ${signedMoneyText(band.base)}`}
              value={signedMoneyText(band.value)}
              detail={percentText(band.ratePercent)}
            />
          ))}
        </ListCard>
      )}
      <ListCard>
        <Row title="Convencional" value={signedMoneyText(seller.conventional)} />
        <Row title="Promo" subtitle={`Base ${signedMoneyText(seller.promoBase)}`} value={signedMoneyText(seller.promo)} />
        {!isZero(seller.billing) && <Row title="Faturamento" value={signedMoneyText(seller.billing)} />}
        <Row title="A pagar" value={signedMoneyText(seller.payable)} />
      </ListCard>
    </View>
  );
}

function Content({ data }: { data: ManagementCommission }) {
  const [selected, setSelected] = useState<number | null>(null);
  useBackStep(selected === null ? null : () => setSelected(null));
  const seller = data.sellers.find((item) => item.sellerCode === selected);
  if (seller !== undefined) {
    return (
      <View style={parts.stack}>
        <BackLink label="Comissão" accessibilityLabel="Voltar para Comissão" onPress={() => setSelected(null)} />
        <SellerDetail seller={seller} />
      </View>
    );
  }
  const { total } = data;
  return (
    <View style={parts.stack}>
      <KpiRow>
        <Kpi target={{ card: "commissionConventional" }} label="Convencional" value={signedMoneyText(total.conventional)} />
        <Kpi target={{ card: "commissionPromo" }} label="Promo" value={signedMoneyText(total.promo)} />
      </KpiRow>
      <KpiRow>
        {!isZero(total.billing) && <Kpi target={{ card: "commissionBilling" }} label="Faturamento" value={signedMoneyText(total.billing)} />}
        <Kpi target={{ card: "commissionPayable" }} label="A pagar" value={signedMoneyText(total.payable)} />
      </KpiRow>
      <ListCard title="Representantes" aside="A pagar">
        {data.sellers.map((item) => (
          <Row
            key={item.sellerCode}
            title={item.name}
            {...(item.region === null ? {} : { subtitle: item.region })}
            value={signedMoneyText(item.payable)}
            onPress={() => setSelected(item.sellerCode)}
            accessibilityLabel={`Abrir comissão de ${item.name}`}
          />
        ))}
      </ListCard>
    </View>
  );
}

export function ManagementCommissionTab({ management, filter, onUnauthenticated }: { management: ManagementPort; filter: ManagementFilter; onUnauthenticated: () => void }) {
  const load = useCallback(() => management.commission(filter), [management, filter]);
  const remote = useRemote(load, onUnauthenticated);
  return <RemoteView remote={remote}>{(data) => (data.syncedAt === null ? <EmptyData /> : <Content data={data} />)}</RemoteView>;
}
