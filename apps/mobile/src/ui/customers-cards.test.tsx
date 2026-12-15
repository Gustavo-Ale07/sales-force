import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import type { CustomerRepository } from "../data/ports";
import { customer, pageOf } from "../test-doubles";
import { CustomersScreen } from "./customers-screen";

const noop = () => undefined;
const clock = () => new Date("2026-12-15T15:00:00Z");

function setup() {
  const all = [
    customer(1, { name: "Comprou Hoje" }),
    customer(2, { name: "Parado Antigo" }),
    customer(3, { name: "Jamais Comprou" }),
  ];
  const customers: CustomerRepository = { list: async (request) => pageOf(all.filter((c) => c.name.toLowerCase().includes(request.search.toLowerCase())), all.length) };
  const activity = { load: async () => new Map<number, string>([[1, "2026-12-15T12:00:00Z"], [2, "2026-10-01T12:00:00Z"]]) };
  return { customers, activity };
}

describe("Clientes cards", () => {
  it("shows the counts and filters the list when a card is pressed; pressing again clears", async () => {
    const { customers, activity } = setup();
    await render(<CustomersScreen customers={customers} onUnauthenticated={noop} activity={activity} clock={clock} />);
    await screen.findByText("Comprou Hoje");
    expect(screen.getByText("Jamais Comprou")).toBeTruthy();
    await waitFor(() => expect(screen.getByRole("button", { name: "Positivados hoje: 1" })).toBeTruthy());
    expect(screen.getByRole("button", { name: "30 dias sem pedidos: 2" })).toBeTruthy();

    fireEvent.press(screen.getByRole("button", { name: "Nunca comprou: 1" }));
    await waitFor(() => expect(screen.queryByText("Comprou Hoje")).toBeNull());
    expect(screen.getByText("Jamais Comprou")).toBeTruthy();
    expect(screen.queryByText("Parado Antigo")).toBeNull();

    fireEvent.press(screen.getByRole("button", { name: "Nunca comprou: 1" }));
    await waitFor(() => expect(screen.getByText("Comprou Hoje")).toBeTruthy());
    expect(screen.getByText("Parado Antigo")).toBeTruthy();
  });

  it("shows no cards without the activity port", async () => {
    const { customers } = setup();
    await render(<CustomersScreen customers={customers} onUnauthenticated={noop} />);
    await screen.findByText("Comprou Hoje");
    expect(screen.queryByRole("button", { name: /Positivados hoje/ })).toBeNull();
  });
});
