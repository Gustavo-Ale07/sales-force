import { useCallback } from "react";
import { View } from "react-native";
import type { ManagementRegions } from "@salesforce/contracts";
import type { ManagementArea, ManagementFilter, ManagementPort } from "../data/management";
import { formatCount, titleCase } from "../data/display-format";
import { heatColors } from "../theme";
import { BackLink } from "./back-link";
import { moneyText, percentText } from "./goals-screen";
import { EmptyData, Kpi, KpiRow, ListCard, RemoteView, Row, ShortList, monthName, parts, useBackStep } from "./management-parts";
import { useRemote } from "./use-remote";

/** Heat of an area against the largest one of the list (same steps as the site's map). */
export function heatColor(value: number, max: number): string {
  const ratio = max > 0 ? value / max : 0;
  const step = ratio > 0.6 ? 4 : ratio > 0.3 ? 3 : ratio > 0.12 ? 2 : ratio > 0.04 ? 1 : 0;
  return heatColors[step]!;
}

/** One level up; null at the country. */
export function parentArea(area: ManagementArea): ManagementArea | null {
  if (area.neighborhood !== undefined) return { uf: area.uf!, city: area.city! };
  if (area.city !== undefined) return { uf: area.uf! };
  return area.uf === undefined ? null : {};
}

const LIST_TITLE = { country: "Estados", state: "Cidades", city: "Bairros", neighborhood: "Clientes" } as const;

function areaName(area: ManagementArea): string {
  return area.neighborhood !== undefined ? titleCase(area.neighborhood) : area.city !== undefined ? titleCase(area.city) : (area.uf ?? "Brasil");
}

function Content({ data, area, onArea }: { data: ManagementRegions; area: ManagementArea; onArea: (area: ManagementArea) => void }) {
  // Number only draws the bars; values are shown from the server's strings.
  const max = Math.max(0, ...data.areas.map((item) => Number(item.value)));
  const down = (key: string): ManagementArea =>
    data.level === "country" ? { uf: key } : data.level === "state" ? { uf: area.uf!, city: key } : { uf: area.uf!, city: area.city!, neighborhood: key };
  return (
    <View style={parts.stack}>
      <KpiRow>
        <Kpi target={{ card: "invoiced", scope: "region", ...area }} label={areaName(area)} value={moneyText(data.value)} {...(data.share === null ? {} : { detail: percentText(data.share) })} />
      </KpiRow>
      {data.macroRegions.length > 0 && (
        <ListCard title="Regiões">
          {data.macroRegions.map((region) => (
            <Row key={region.name} title={region.name} value={moneyText(region.value)} detail={percentText(region.share)} />
          ))}
        </ListCard>
      )}
      {data.level !== "neighborhood" && (
        <ListCard title={LIST_TITLE[data.level]}>
          <ShortList
            items={data.areas}
            limit={10}
            label={LIST_TITLE[data.level]}
            render={(item) => {
              const name = data.level === "country" ? item.name : titleCase(item.name);
              const value = Number(item.value);
              return (
                <Row
                  key={item.key}
                  title={name}
                  value={moneyText(item.value)}
                  detail={percentText(item.share)}
                  bar={{ percent: max > 0 ? Math.min(100, Math.max(0, (value / max) * 100)) : 0, color: heatColor(value, max), testID: `management-heat-${item.key}` }}
                  onPress={() => onArea(down(item.key))}
                  accessibilityLabel={`Abrir ${name}`}
                />
              );
            }}
          />
        </ListCard>
      )}
      {data.level === "neighborhood" && (
        <ListCard title={LIST_TITLE.neighborhood}>
          <ShortList
            items={data.customers}
            limit={10}
            label={LIST_TITLE.neighborhood}
            render={(customer) => (
              <Row
                key={customer.customerCode}
                title={titleCase(customer.name)}
                subtitle={`${formatCount(customer.orders)} ${customer.orders === 1 ? "nota" : "notas"}`}
                value={moneyText(customer.value)}
              />
            )}
          />
        </ListCard>
      )}
      {data.sellers.length > 0 && (
        <ListCard title="Representantes">
          <ShortList items={data.sellers} label="Representantes" render={(seller) => <Row key={seller.sellerCode} title={seller.name} {...(seller.region === null ? {} : { subtitle: seller.region })} />} />
        </ListCard>
      )}
      {data.products.length > 0 && (
        <ListCard title="Produtos">
          {data.products.map((product) => (
            <Row key={product.productCode} title={product.name} value={moneyText(product.value)} detail={percentText(product.share)} />
          ))}
        </ListCard>
      )}
    </View>
  );
}

/** Sales by the customer's address: a ranked list per level, no map (so no map credit). The position lives in the screen. */
export function ManagementRegionsTab({
  management,
  filter,
  area,
  onArea,
  onUnauthenticated,
}: {
  management: ManagementPort;
  filter: ManagementFilter;
  area: ManagementArea;
  onArea: (area: ManagementArea) => void;
  onUnauthenticated: () => void;
}) {
  const load = useCallback(() => management.regions(filter, area), [management, filter, area]);
  const remote = useRemote(load, onUnauthenticated);
  const parent = parentArea(area);
  useBackStep(parent === null ? null : () => onArea(parent));
  return (
    <View style={parts.stack}>
      {parent !== null && <BackLink label={areaName(parent)} accessibilityLabel={`Voltar para ${areaName(parent)}`} onPress={() => onArea(parent)} />}
      <RemoteView remote={remote}>
        {(data) =>
          data.syncedAt === null ? (
            <EmptyData />
          ) : data.areas.length === 0 && data.customers.length === 0 ? (
            <Row title={`Sem venda em ${monthName(data.month)}`} />
          ) : (
            <Content data={data} area={area} onArea={onArea} />
          )
        }
      </RemoteView>
    </View>
  );
}
