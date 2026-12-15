import { fireEvent, render, screen } from "@testing-library/react-native";
import { Text } from "react-native";
import { SearchableListCard, matchesQuery } from "./searchable-title";

const CLIENTS = [
  { code: "10", name: "Padaria São João" },
  { code: "20", name: "Confeitaria Açúcar" },
  { code: "30", name: "Mercado Central" },
];

function Sample() {
  return (
    <SearchableListCard title="Clientes">
      {(match) => CLIENTS.filter((client) => match(client.name, client.code)).map((client) => <Text key={client.code}>{client.name}</Text>)}
    </SearchableListCard>
  );
}

describe("matchesQuery", () => {
  it("ignores accents and case and needs every word", () => {
    expect(matchesQuery("SAO joao", "Padaria São João")).toBe(true);
    expect(matchesQuery("acucar conf", "Confeitaria Açúcar")).toBe(true);
    expect(matchesQuery("padaria mercado", "Padaria São João")).toBe(false);
  });
  it("an empty query matches everything and any of the texts can match", () => {
    expect(matchesQuery("  ", "x")).toBe(true);
    expect(matchesQuery("30", "Mercado", "30")).toBe(true);
    expect(matchesQuery("a", null, undefined)).toBe(false);
  });
});

describe("SearchableTitle", () => {
  it("shows the title with a magnifier; tapping opens a focused field that filters while typing; X restores the title and clears", async () => {
    await render(<Sample />);
    expect(screen.getByText("Clientes")).toBeTruthy();
    expect(screen.getAllByText(/Padaria|Confeitaria|Mercado/)).toHaveLength(3);

    await fireEvent.press(screen.getByTestId("searchable-title-open"));
    const input = screen.getByTestId("searchable-title-input");
    expect(input.props.autoFocus).toBe(true);
    expect(screen.queryByText("Clientes")).toBeNull();

    await fireEvent.changeText(input, "acucar");
    expect(screen.getByText("Confeitaria Açúcar")).toBeTruthy();
    expect(screen.queryByText("Padaria São João")).toBeNull();

    await fireEvent.changeText(input, "30");
    expect(screen.getByText("Mercado Central")).toBeTruthy();
    expect(screen.queryByText("Confeitaria Açúcar")).toBeNull();

    await fireEvent.press(screen.getByTestId("searchable-title-close"));
    expect(screen.getByText("Clientes")).toBeTruthy();
    expect(screen.queryByTestId("searchable-title-input")).toBeNull();
    expect(screen.getAllByText(/Padaria|Confeitaria|Mercado/)).toHaveLength(3);
  });
});
