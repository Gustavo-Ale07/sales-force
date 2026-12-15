import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { ClearTableFilters, ColumnHead, SearchableTitle, SortMenuHead } from "./column-header";
import { Table, TableBody, TableCell, TableHeader, TableRow } from "./table";
import { compareDecimals, parseDecimalInput, useTableControls, type ColumnDef } from "../lib/table-controls";
import { useState } from "react";

interface Row {
  name: string;
  klass: string;
  total: string;
  day: string;
}

const ROWS: Row[] = [
  { name: "Ágata", klass: "A", total: "1234.50", day: "2026-01-10" },
  { name: "Bruno", klass: "B", total: "99.99", day: "2026-03-02" },
  { name: "Carla", klass: "A", total: "10.10", day: "2026-02-15" },
  { name: "Davi", klass: "C", total: "1000.00", day: "2025-12-31" },
];

const COLUMNS: ColumnDef<Row>[] = [
  { key: "name", type: "text", value: (r) => r.name },
  { key: "klass", type: "category", value: (r) => r.klass },
  { key: "total", type: "number", value: (r) => r.total },
  { key: "day", type: "date", value: (r) => r.day },
];

function Harness() {
  const controls = useTableControls(ROWS, { columns: COLUMNS, searchText: (r) => r.name });
  return (
    <div>
      <SearchableTitle title="Lista" label="Buscar nome" value={controls.search} onChange={controls.setSearch} />
      <ClearTableFilters controls={controls} />
      <Table label="Teste">
        <TableHeader>
          <TableRow>
            <ColumnHead controls={controls} column="name">Nome</ColumnHead>
            <ColumnHead controls={controls} column="klass">Classe</ColumnHead>
            <ColumnHead controls={controls} column="total" numeric>Total</ColumnHead>
            <ColumnHead controls={controls} column="day">Data</ColumnHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {controls.rows.map((r) => (
            <TableRow key={r.name}>
              <TableCell>{r.name}</TableCell>
              <TableCell>{r.klass}</TableCell>
              <TableCell numeric>{r.total}</TableCell>
              <TableCell>{r.day}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

const names = () => screen.getAllByRole("row").slice(1).map((row) => within(row).getAllByRole("cell")[0]?.textContent);

describe("decimals", () => {
  it("parses pt-BR and compares exactly", () => {
    expect(parseDecimalInput("R$ 1.234,56")).toBe("1234.56");
    expect(parseDecimalInput("abc")).toBeNull();
    expect(compareDecimals("0.30000000000000004", "0.3")).toBe(1);
    expect(compareDecimals("-1.5", "-1.50")).toBe(0);
    expect(compareDecimals("-2", "1")).toBe(-1);
  });
});

describe("ColumnHead", () => {
  it("sorts text both ways and toggles off", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(screen.getByRole("button", { name: "Nome" }));
    await user.click(screen.getByRole("button", { name: "Ordenar Z → A" }));
    expect(names()).toEqual(["Davi", "Carla", "Bruno", "Ágata"]);
    expect(screen.getByRole("img", { name: "Ordenado decrescente" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Nome/ }));
    await user.click(screen.getByRole("button", { name: "Ordenar A → Z" }));
    expect(names()).toEqual(["Ágata", "Bruno", "Carla", "Davi"]);
  });

  it("sorts numbers and dates", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(screen.getByRole("button", { name: "Total" }));
    await user.click(screen.getByRole("button", { name: "Ordenar maior → menor" }));
    expect(names()).toEqual(["Ágata", "Davi", "Bruno", "Carla"]);
    await user.click(screen.getByRole("button", { name: /Total/ }));
    await user.click(screen.getByRole("button", { name: "Ordenar menor → maior" }));
    expect(names()).toEqual(["Carla", "Bruno", "Davi", "Ágata"]);
    await user.click(screen.getByRole("button", { name: "Data" }));
    await user.click(screen.getByRole("button", { name: "Ordenar mais recente" }));
    expect(names()).toEqual(["Bruno", "Carla", "Ágata", "Davi"]);
    await user.click(screen.getByRole("button", { name: /Data/ }));
    await user.click(screen.getByRole("button", { name: "Ordenar mais antiga" }));
    expect(names()).toEqual(["Davi", "Ágata", "Carla", "Bruno"]);
  });

  it("filters by contains and clears", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(screen.getByRole("button", { name: "Nome" }));
    await user.type(screen.getByLabelText("Contém (name)"), "AGA");
    expect(names()).toEqual(["Ágata"]);
    expect(screen.getByRole("img", { name: "Filtro ativo" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Limpar filtros" }));
    expect(names()).toHaveLength(4);
    expect(screen.queryByRole("button", { name: "Limpar filtros" })).toBeNull();
  });

  it("filters by category", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(screen.getByRole("button", { name: "Classe" }));
    await user.click(screen.getByRole("checkbox", { name: "A" }));
    expect(names()).toEqual(["Ágata", "Carla"]);
    await user.click(screen.getByRole("button", { name: "Selecionar tudo" }));
    expect(names()).toHaveLength(4);
    await user.click(screen.getByRole("button", { name: "Limpar" }));
    expect(names()).toHaveLength(4);
  });

  it("filters by above, below and between", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(screen.getByRole("button", { name: "Total" }));
    await user.click(screen.getByRole("button", { name: "Acima de" }));
    await user.type(screen.getByLabelText("Acima de", { selector: "input" }), "1.000,00");
    expect(names()).toEqual(["Ágata", "Davi"]);
    await user.click(screen.getByRole("button", { name: "Abaixo de" }));
    await user.type(screen.getByLabelText("Abaixo de", { selector: "input" }), "99,99");
    expect(names()).toEqual(["Bruno", "Carla"]);
    await user.click(screen.getByRole("button", { name: "Entre" }));
    await user.clear(screen.getByLabelText("Mínimo"));
    await user.type(screen.getByLabelText("Mínimo"), "50");
    expect(names()).toEqual(["Bruno"]);
  });

  it("closes with Esc and returns focus to the header", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const head = screen.getByRole("button", { name: "Nome" });
    await user.click(head);
    expect(screen.getByRole("button", { name: "Ordenar A → Z" })).toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("button", { name: "Ordenar A → Z" })).toBeNull();
    expect(head).toHaveFocus();
  });

  it("combines with the magnifier search", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(screen.getByRole("button", { name: "Classe" }));
    await user.click(screen.getByRole("checkbox", { name: "A" }));
    await user.keyboard("{Escape}");
    await user.click(screen.getByRole("button", { name: "Buscar nome" }));
    expect(screen.getByRole("textbox", { name: "Buscar nome" })).toHaveFocus();
    await user.type(screen.getByRole("textbox", { name: "Buscar nome" }), "carl");
    expect(names()).toEqual(["Carla"]);
    await user.keyboard("{Escape}");
    expect(names()).toEqual(["Ágata", "Carla"]);
    expect(screen.getByRole("button", { name: "Buscar nome" })).toBeInTheDocument();
  });

  it("SortMenuHead asks the owner to sort and clear", async () => {
    const user = userEvent.setup();
    const calls: (string | null)[] = [];
    render(
      <table>
        <thead>
          <tr>
            <SortMenuHead direction="asc" onSort={(d) => calls.push(d)}>
              Código
            </SortMenuHead>
          </tr>
        </thead>
      </table>,
    );
    await user.click(screen.getByRole("button", { name: /Código/ }));
    await user.click(screen.getByRole("button", { name: "Ordenar Z → A" }));
    await user.click(screen.getByRole("button", { name: /Código/ }));
    await user.click(screen.getByRole("button", { name: /Ordenar A → Z/ }));
    expect(calls).toEqual(["desc", null]);
  });

  it("closes the search with X", async () => {
    const user = userEvent.setup();
    function Solo() {
      const [q, setQ] = useState("");
      return <SearchableTitle title="Lista" label="Buscar" value={q} onChange={setQ} />;
    }
    render(<Solo />);
    await user.click(screen.getByRole("button", { name: "Buscar" }));
    await user.type(screen.getByRole("textbox", { name: "Buscar" }), "x");
    await user.click(screen.getByRole("button", { name: "Fechar busca" }));
    expect(screen.getByText("Lista")).toBeInTheDocument();
  });
});
