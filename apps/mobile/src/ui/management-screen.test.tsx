import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import type { ManagementFigures, ManagementMonth, ManagementSellerRow } from "@salesforce/contracts";
import { ApiRequestError } from "../data/api";
import type { ManagementFilter, ManagementPort } from "../data/management";
import { dataColors } from "../theme";
import { ManagementScreen } from "./management-screen";

const figures = (overrides: Partial<ManagementFigures> = {}): ManagementFigures => ({
  goal: "3675000.00",
  week: "0.00",
  invoiced: "2383983.85",
  openOrders: "236019.28",
  total: "2620003.13",
  previousBalance: "270377.00",
  monthSales: "2349626.13",
  missing: "1054996.87",
  invoicedPercent: "64.9",
  openPercent: "6.4",
  missingPercent: "28.7",
  totalPercent: "71.3",
  attainedPercent: "63.9",
  ...overrides,
});

const seller = (sellerCode: number, name: string, attainedPercent: string | null, region: string | null = null): ManagementSellerRow => ({
  sellerCode,
  name,
  region,
  supervisor: null,
  group: null,
  figures: figures({ attainedPercent }),
});

const month = (overrides: Partial<ManagementMonth> = {}): ManagementMonth => ({
  month: "2026-11",
  availableMonths: ["2026-11", "2026-10"],
  syncedAt: "2026-11-30T12:00:00.000Z",
  weekStart: "2026-11-30",
  referenceDate: "2026-11-30",
  total: figures(),
  groups: [],
  groupOptions: [],
  supervisorOptions: [],
  sellers: [
    seller(1, "Adriana", "109.0", "SP - Vale do Paraíba"),
    seller(2, "Alessandra", "13.6", "SC - Chapecó"),
    seller(3, "Vendedor Alfa", "80.7"),
    seller(4, "Bruno", null),
    seller(5, "Carla", "100.0"),
  ],
  ...overrides,
});

const portOf = (load: ManagementPort["month"]) => ({ month: load, outlook: async () => ({ month: "2026-11", forecast: null, leadTimes: [] }) }) as unknown as ManagementPort;

const barOf = (code: number) => Object.assign({}, ...[screen.getByTestId(`management-bar-${code}`).props.style].flat()) as { width: string; backgroundColor: string };

describe("Gestão (month view)", () => {
  it("shows the month card, the two figures and every representative with the situation color", async () => {
    const load = jest.fn(async () => month());
    await render(<ManagementScreen management={portOf(load)} onUnauthenticated={jest.fn()} />);

    expect(await screen.findByText("Faturado em novembro (sem IPI)")).toBeTruthy();
    expect(load).toHaveBeenCalledWith({});
    for (const text of [
      "Gestão",
      "Novembro de 2026",
      "R$ 2.383.983,85",
      "Objetivo R$ 3.675.000,00",
      "64,9%",
      "Faturado",
      "Na empresa",
      "Falta",
      "Pedidos na empresa",
      "R$ 236.019,28",
      "em 30/11",
      "Vendas de novembro (sem IPI)",
      "R$ 2.349.626,13",
      "63,9% do objetivo",
      "Atingido",
      "SP - Vale do Paraíba",
      "109,0%",
      "—",
    ]) {
      expect(screen.getByText(text)).toBeTruthy();
    }
    expect(screen.getByLabelText("Do objetivo: 64,9% faturado, 6,4% em pedidos na empresa, falta 28,7%")).toBeTruthy();
    expect(screen.queryByText("Área")).toBeNull();
    // Only 109,0% and 100,0% reached the goal.
    expect(screen.getAllByLabelText("Objetivo batido")).toHaveLength(2);
    expect(barOf(1)).toMatchObject({ width: "100%", backgroundColor: dataColors.good });
    expect(barOf(2)).toMatchObject({ width: "13.6%", backgroundColor: dataColors.bad });
    expect(barOf(3)).toMatchObject({ width: "80.7%", backgroundColor: dataColors.warn });
    expect(barOf(4).width).toBe("0%");
    expect(barOf(5).backgroundColor).toBe(dataColors.good);
  });

  it("reads the month picked in the selector", async () => {
    const load = jest.fn(async ({ month: key }: ManagementFilter) => month(key === undefined ? {} : { month: key, referenceDate: "2026-10-31" }));
    await render(<ManagementScreen management={portOf(load)} onUnauthenticated={jest.fn()} />);
    await screen.findByText("Faturado em novembro (sem IPI)");

    await fireEvent.press(screen.getByRole("button", { name: "Mês" }));
    await fireEvent.press(screen.getByRole("button", { name: "Mês Outubro de 2026" }));

    expect(await screen.findByText("Faturado em outubro (sem IPI)")).toBeTruthy();
    expect(load).toHaveBeenLastCalledWith({ month: "2026-10" });
    expect(screen.getByText("em 31/10")).toBeTruthy();
  });

  it("says there is no data yet while the summary was never read, with no numbers", async () => {
    await render(<ManagementScreen management={portOf(async () => month({ syncedAt: null }))} onUnauthenticated={jest.fn()} />);

    expect(await screen.findByText("Sem dados ainda")).toBeTruthy();
    expect(screen.queryByText("Representantes")).toBeNull();
    expect(screen.queryByText("R$ 2.383.983,85")).toBeNull();
  });

  it("offline shows the short message and retries on demand", async () => {
    const load = jest
      .fn<Promise<ManagementMonth>, [ManagementFilter]>()
      .mockRejectedValueOnce(new ApiRequestError({ status: 0, message: "offline" }))
      .mockResolvedValue(month());
    await render(<ManagementScreen management={portOf(load)} onUnauthenticated={jest.fn()} />);

    expect(await screen.findByText("Sem conexão com o servidor. Nesta versão os dados só estão disponíveis online.")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Tentar novamente" }));

    expect(await screen.findByText("Faturado em novembro (sem IPI)")).toBeTruthy();
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("an expired session goes back to sign-in", async () => {
    const onUnauthenticated = jest.fn();
    await render(<ManagementScreen management={portOf(async () => Promise.reject(new ApiRequestError({ status: 401, message: "x" })))} onUnauthenticated={onUnauthenticated} />);

    await waitFor(() => expect(onUnauthenticated).toHaveBeenCalledTimes(1));
  });
});
