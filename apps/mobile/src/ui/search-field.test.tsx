import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { filterOptions } from "../data/option-search";
import { createLastChoiceStore, setLastChoiceStore } from "../data/last-choice";
import type { ImageFileSystem } from "../images/image-fs";
import { SearchSelectField } from "./search-field";

const options = [
  { code: 1, label: "Água Viva Transportes" },
  { code: 22, label: "Braspress" },
  { code: 33, label: "Zélia Cargas" },
];

function field(onSelect = jest.fn(), selectedCode: number | null = null, list = options) {
  return render(
    <SearchSelectField emptyLabel="Escolher transportadora" options={list} selectedCode={selectedCode} onSelect={onSelect} memoryKey="carrier" searchLabel="Pesquisar transportadora" optionPrefix="Transportadora" />,
  );
}

const rows = () => screen.queryAllByLabelText(/^Transportadora /).map((row) => row.props.accessibilityLabel as string);

describe("filterOptions", () => {
  it("ignores case and accents, takes part of the name or the code, puts the last choice first", () => {
    expect(filterOptions(options, "agua").map((o) => o.code)).toEqual([1]);
    expect(filterOptions(options, "ZELIA car").map((o) => o.code)).toEqual([33]);
    expect(filterOptions(options, "22").map((o) => o.code)).toEqual([22]);
    expect(filterOptions(options, "", 33).map((o) => o.code)).toEqual([33, 1, 22]);
    expect(filterOptions(options, "xyz")).toEqual([]);
  });
});

describe("SearchSelectField", () => {
  // The virtualized list schedules a render batch on a timer; let it settle inside act before the next test.
  afterEach(async () => {
    await new Promise<void>((resolve) => setTimeout(() => resolve(), 400));
  });

  it("shows only the empty label until opened, then a focused search and the list", async () => {
    await field();
    expect(screen.getByText("Escolher transportadora")).toBeTruthy();
    expect(rows()).toEqual([]);
    await fireEvent.press(screen.getByRole("button", { name: "Escolher transportadora" }));
    expect(screen.getByLabelText("Pesquisar transportadora").props.autoFocus).toBe(true);
    expect(rows()).toHaveLength(3);
  });

  it("filters while typing and shows the plain empty state", async () => {
    await field();
    await fireEvent.press(screen.getByRole("button", { name: "Escolher transportadora" }));
    await fireEvent.changeText(screen.getByLabelText("Pesquisar transportadora"), "braS");
    expect(rows()).toEqual(["Transportadora Braspress"]);
    await fireEvent.changeText(screen.getByLabelText("Pesquisar transportadora"), "nada");
    expect(screen.getByText("Nenhum resultado encontrado.")).toBeTruthy();
  });

  it("chooses on tap, closes, marks the selected one and shows the chosen value in the field", async () => {
    const onSelect = jest.fn();
    await field(onSelect, 22);
    expect(screen.getByText("Braspress")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Escolher transportadora" }));
    expect(screen.getByRole("button", { name: "Transportadora Braspress" }).props.accessibilityState).toMatchObject({ selected: true });
    await fireEvent.press(screen.getByRole("button", { name: "Transportadora Zélia Cargas" }));
    expect(onSelect).toHaveBeenCalledWith(33);
    expect(screen.queryByLabelText("Pesquisar transportadora")).toBeNull();
  });

  it("remembers the last choice per field and lists it first the next time", async () => {
    const files = new Map<string, string>();
    const fs = {
      readText: async (name: string) => files.get(name) ?? null,
      writeText: async (name: string, text: string) => void files.set(name, text),
    } as unknown as ImageFileSystem;
    const store = createLastChoiceStore(fs);
    setLastChoiceStore(store);
    try {
      await store.set("carrier", 33);
      expect(JSON.parse(files.get("last-choice.json") ?? "{}")).toEqual({ carrier: 33 });
      await field();
      await waitFor(() => undefined);
      await fireEvent.press(screen.getByRole("button", { name: "Escolher transportadora" }));
      await waitFor(() => expect(rows()[0]).toBe("Transportadora Zélia Cargas"));
      await fireEvent.press(screen.getByRole("button", { name: "Transportadora Braspress" }));
      await waitFor(() => expect(JSON.parse(files.get("last-choice.json") ?? "{}")).toEqual({ carrier: 22 }));
    } finally {
      setLastChoiceStore(null);
    }
  });

  it("stays light with hundreds of options: only a window of rows is rendered", async () => {
    const many = Array.from({ length: 600 }, (_, index) => ({ code: index + 1, label: `Transportadora ${String(index + 1).padStart(3, "0")}` }));
    await field(jest.fn(), null, many);
    await fireEvent.press(screen.getByRole("button", { name: "Escolher transportadora" }));
    expect(rows().length).toBeLessThan(60);
  });

  describe("multiple selection", () => {
    const sellers = Array.from({ length: 3000 }, (_, i) => ({ code: i + 1, label: i === 2500 ? "Zélia Vendas" : `Vendedor ${i + 1}` }));
    const multiField = (selectedCodes: number[], onChange = jest.fn()) =>
      render(<SearchSelectField emptyLabel="Vendedor" options={sellers} selectedCode={null} onSelect={jest.fn()} searchLabel="Pesquisar vendedor" optionPrefix="Vendedor" plainUpTo={6} multi={{ selectedCodes, onChange }} />);

    it("shows the name for one choice and 'N selecionados' for several", async () => {
      await multiField([2501]);
      expect(screen.getByRole("button", { name: "Vendedor" }).props.accessibilityValue).toEqual({ text: "Zélia Vendas" });
    });

    it("says N selecionados for several choices", async () => {
      await multiField([1, 2]);
      expect(screen.getByRole("button", { name: "Vendedor" }).props.accessibilityValue).toEqual({ text: "2 selecionados" });
    });

    it("searches without accent or case in a long list, renders a window only, lists the marked first and toggles", async () => {
      const onChange = jest.fn();
      await multiField([2501], onChange);
      await fireEvent.press(screen.getByRole("button", { name: "Vendedor" }));
      expect(screen.queryAllByLabelText(/^Vendedor /).length).toBeLessThan(60);
      expect(screen.queryAllByLabelText(/^Vendedor /)[0]?.props.accessibilityLabel).toBe("Vendedor Zélia Vendas");
      await fireEvent.changeText(screen.getByLabelText("Pesquisar vendedor"), "ZELIA");
      expect(screen.queryAllByLabelText(/^Vendedor /).map((row) => row.props.accessibilityLabel)).toEqual(["Vendedor Zélia Vendas"]);
      await fireEvent.press(screen.getByLabelText("Vendedor Zélia Vendas"));
      expect(onChange).toHaveBeenCalledWith([]);
    });
  });
});
