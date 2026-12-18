import { render, screen } from "@testing-library/react-native";
import type { GoalsPort, GoalsSnapshot } from "../offline/goals-service";
import { GoalsScreen, goalRowText, isPlaceholderSellerName } from "./goals-screen";

const revenue = (target: string | null, realized: string | null, percent: string | null) => ({ target, realized, percent });

function snapshot(): GoalsSnapshot {
  return {
    fetchedAt: "2026-12-01T12:00:00.000Z",
    data: {
      month: "2026-12",
      salesParts: { invoiced: "300000.00", openOrders: "10000.00", previousBalance: "60000.00", sold: "250000.00" },
      total: { revenue: revenue("100000.00", "250000.00", "250"), positivation: { positivated: 1200, total: 5000, percent: "24" } },
      bySeller: [
        { sellerCode: 0, sellerName: "<SEM VENDEDOR>", revenue: revenue(null, "10.00", null), positivation: null },
        { sellerCode: 7, sellerName: "Ana", revenue: revenue(null, null, null), positivation: null },
        { sellerCode: 8, sellerName: "Bruno", revenue: revenue("1000.00", "500.00", "50"), positivation: { positivated: 3, total: 10, percent: "30" } },
      ],
    },
  } as unknown as GoalsSnapshot;
}

const port = (): GoalsPort => ({ cached: async () => snapshot(), load: async () => snapshot() });

describe("goals text", () => {
  it("recognises the ERP placeholder for no seller", () => {
    expect(isPlaceholderSellerName("<SEM VENDEDOR>")).toBe(true);
    expect(isPlaceholderSellerName("Ana")).toBe(false);
    expect(isPlaceholderSellerName(null)).toBe(false);
  });

  it("keeps only the parts that have a value (no lone dash)", () => {
    expect(goalRowText(revenue(null, null, null))).toBe("");
    expect(goalRowText(revenue(null, "10.00", null))).toBe("Faturado R$ 10,00");
    expect(goalRowText(revenue("1000.00", "500.00", "50"))).toBe("Meta R$ 1.000,00 · Faturado R$ 500,00 · 50%");
  });
});

describe("GoalsScreen", () => {
  it("hides the placeholder seller and empty lines, and keeps money values on one line", async () => {
    await render(<GoalsScreen goals={port()} onBack={() => undefined} />);
    expect(await screen.findByText("Bruno")).toBeTruthy();
    expect(screen.queryByText(/SEM VENDEDOR/)).toBeNull();
    expect(screen.queryByText(/—/)).toBeNull();
    expect(screen.queryByText(/Positivação —/)).toBeNull();
    const money = screen.getByText("R$ 250.000,00");
    expect(money.props.numberOfLines).toBe(1);
    expect(money.props.adjustsFontSizeToFit).toBe(true);
    expect(screen.getByText("1.200 de 5.000 (24%)")).toBeTruthy();
    for (const line of [/^Faturado: R\$\s300\.000,00$/, /^\+ Pedidos na empresa: R\$\s10\.000,00$/, /^− Saldo anterior: R\$\s60\.000,00$/, /^Total: R\$\s250\.000,00$/]) {
      expect(screen.getByText(line)).toBeTruthy();
    }
  });
});
