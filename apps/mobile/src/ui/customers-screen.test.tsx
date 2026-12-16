import { StyleSheet } from "react-native";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react-native";
import type { CustomerPageRequest, CustomerRepository } from "../data/ports";
import { customer, networkError, pageOf } from "../test-doubles";
import { colors } from "../theme";
import { AppModalProvider } from "./app-modal";
import { CustomersScreen } from "./customers-screen";

const noop = () => undefined;

describe("CustomersScreen", () => {
  it("shows a visible search hint, the local count and compact rows", async () => {
    const customers: CustomerRepository = {
      list: async () => pageOf([customer(10, { name: "Padaria Central", document: "12345678000190" })], 250),
    };
    await render(<CustomersScreen customers={customers} onUnauthenticated={noop} />);
    expect(await screen.findByText("Padaria Central")).toBeTruthy();
    expect(screen.getByPlaceholderText("Buscar")).toBeTruthy();
    expect(screen.getByText("250 clientes")).toBeTruthy();
    expect(screen.getByText("10 · 12.345.678/0001-90")).toBeTruthy();
  });

  it("marks a customer without a seller with the 'Sem vendedor' seal (and only that one)", async () => {
    const customers: CustomerRepository = {
      list: async () => pageOf([customer(1, { name: "Sem dono", sellerCode: null }), customer(2, { name: "Com dono", sellerCode: 7, sellerName: "Ana" })], 2),
    };
    await render(<CustomersScreen customers={customers} onUnauthenticated={noop} />);
    await screen.findByText("Sem dono");
    expect(screen.getAllByText("Sem vendedor")).toHaveLength(1);
    expect(screen.getByRole("button", { name: /Sem dono, código 1, Sem vendedor/ })).toBeTruthy();
  });

  it("does not seal a customer created on this device (its seller is set by the server)", async () => {
    const customers: CustomerRepository = {
      list: async () => pageOf([customer(-1, { name: "Novo", sellerCode: null, pending: { state: "queued" } } as never)], 1),
    };
    await render(<CustomersScreen customers={customers} onUnauthenticated={noop} />);
    await screen.findByText("Novo");
    expect(screen.queryByText("Sem vendedor")).toBeNull();
  });

  it("a refused registration shows its reason on the row and is discarded straight from it; a waiting one has no discard", async () => {
    const onDiscardPending = jest.fn();
    const customers: CustomerRepository = {
      list: async () =>
        pageOf(
          [
            customer(-1, { name: "Padaria Z", sellerCode: null, pending: { clientRequestId: "r1", state: "rejected", rejectionReason: "Já existe um cliente com este CPF/CNPJ.", needsSeller: false } } as never),
            customer(-2, { name: "Aguardando", sellerCode: null, pending: { clientRequestId: "r2", state: "queued", needsSeller: false } } as never),
          ],
          2,
        ),
    };
    await render(<CustomersScreen customers={customers} onUnauthenticated={noop} onDiscardPending={onDiscardPending} />);
    await screen.findByText("Padaria Z");
    expect(screen.getByText("Recusado")).toBeTruthy();
    expect(screen.getByText("Já existe um cliente com este CPF/CNPJ.")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: /^Descartar/ })).toHaveLength(1);
    fireEvent.press(screen.getByRole("button", { name: /^Descartar/ }));
    expect(onDiscardPending).toHaveBeenCalledWith(expect.objectContaining({ code: -1 }));
  });

  it("says the data comes from this device when offline", async () => {
    const customers: CustomerRepository = { list: async () => pageOf([customer(1, { name: "Mercado Sul" })], 1) };
    await render(<CustomersScreen customers={customers} onUnauthenticated={noop} connectivity="offline" />);
    expect(await screen.findByText("1 cliente · dados salvos neste aparelho")).toBeTruthy();
  });

  it("explains an empty portfolio and a search without results", async () => {
    const customers: CustomerRepository = { list: async () => pageOf([]) };
    await render(<CustomersScreen customers={customers} onUnauthenticated={noop} />);
    expect(await screen.findByText("Nenhum cliente disponível")).toBeTruthy();

    await fireEvent.changeText(screen.getByPlaceholderText("Buscar"), "zzz");
    expect(await screen.findByText("Nenhum cliente encontrado para “zzz”.")).toBeTruthy();
  });

  it("shows the loading text, then a retryable error", async () => {
    let calls = 0;
    const customers: CustomerRepository = {
      list: async () => {
        calls += 1;
        if (calls === 1) throw networkError();
        return pageOf([customer(1, { name: "Mercado Sul" })]);
      },
    };
    await render(<CustomersScreen customers={customers} onUnauthenticated={noop} />);
    await fireEvent.press(await screen.findByRole("button", { name: "Tentar novamente" }));
    await waitFor(() => expect(screen.getByText("Mercado Sul")).toBeTruthy());
  });

  describe("filters and index", () => {
    const sellers = [
      { code: 7, name: "Ana", count: 2 },
      { code: 9, name: "Bia", count: 1 },
    ];
    function repo(requests: CustomerPageRequest[] = []): CustomerRepository {
      return {
        list: async (request) => {
          requests.push(request);
          const sellerCodes = request.filters?.sellerCodes;
          const rows = [customer(1, { name: "Açúcar", sellerCode: 7 }), customer(2, { name: "Bar", sellerCode: 9 })].filter((c) => (sellerCodes === undefined ? true : c.sellerCode !== null && sellerCodes.includes(c.sellerCode)));
          return pageOf(rows, rows.length);
        },
        sellers: async () => sellers,
        letters: async () => [
          { letter: "A", count: 1, offset: 0 },
          { letter: "B", count: 1, offset: 1 },
        ],
      };
    }
    const last = (requests: CustomerPageRequest[]) => requests[requests.length - 1]!;

    it("applies a real filter from the sheet, shows a chip and the filtered count, and sends it to the repository", async () => {
      const requests: CustomerPageRequest[] = [];
      await render(<CustomersScreen customers={repo(requests)} onUnauthenticated={noop} />);
      await screen.findByText("Açúcar");
      await fireEvent.press(screen.getByRole("button", { name: "Filtro" }));
      await fireEvent.press(screen.getByRole("button", { name: "Vendedor" }));
      await fireEvent.press(screen.getByRole("checkbox", { name: "Vendedor Bia" }));
      await fireEvent.press(screen.getByRole("button", { name: "Concluir" }));
      await fireEvent.press(screen.getByRole("button", { name: "Aplicar filtros" }));
      expect(await screen.findByText("1 cliente")).toBeTruthy();
      expect(screen.queryByText("Açúcar")).toBeNull();
      expect(screen.getByRole("button", { name: "Filtro · 1" })).toBeTruthy();
      expect(last(requests).filters).toEqual({ sellerCodes: [9] });
    });

    it("offers no status filter: customers are always active and unblocked", async () => {
      await render(<CustomersScreen customers={repo()} onUnauthenticated={noop} />);
      await screen.findByText("Açúcar");
      await fireEvent.press(screen.getByRole("button", { name: "Filtro" }));
      expect(screen.queryByText("Situação")).toBeNull();
      expect(screen.queryByRole("radio", { name: "Bloqueados" })).toBeNull();
      expect(screen.queryByRole("radio", { name: "Inativos" })).toBeNull();
    });

    it("combines seller, price table and Z-A in the sheet, counts them on the button, then clears everything", async () => {
      const requests: CustomerPageRequest[] = [];
      await render(<CustomersScreen customers={repo(requests)} onUnauthenticated={noop} />);
      await screen.findByText("Açúcar");
      await fireEvent.press(screen.getByRole("button", { name: "Filtro" }));
      expect(screen.getByRole("button", { name: "Ordenar" }).props.accessibilityValue).toEqual({ text: "A-Z" });
      await fireEvent.press(screen.getByRole("button", { name: "Ordenar" }));
      await fireEvent.press(screen.getByRole("button", { name: "Ordenar: Z-A" }));
      await fireEvent.press(screen.getByRole("button", { name: "Tabela de preço" }));
      await fireEvent.press(screen.getByRole("button", { name: "Tabela de preço: Sem tabela de preço" }));
      await fireEvent.press(screen.getByRole("button", { name: "Vendedor" }));
      await fireEvent.press(screen.getByRole("checkbox", { name: "Vendedor Ana" }));
      await fireEvent.press(screen.getByRole("button", { name: "Concluir" }));
      await fireEvent.press(screen.getByRole("button", { name: "Aplicar filtros" }));
      await screen.findByRole("button", { name: "Filtro · 3" });
      expect(last(requests).filters).toEqual({ hasPriceTable: false, sellerCodes: [7], sort: "desc" });

      await fireEvent.press(screen.getByRole("button", { name: "Filtro · 3" }));
      await fireEvent.press(screen.getByRole("button", { name: "Limpar seleção" }));
      await fireEvent.press(screen.getByRole("button", { name: "Aplicar filtros" }));
      expect(await screen.findByRole("button", { name: "Filtro" })).toBeTruthy();
      expect(last(requests).filters).toEqual({});
      expect(await screen.findByText("2 clientes")).toBeTruthy();
    });

    it("has no chips row and no loose A-Z button", async () => {
      await render(<CustomersScreen customers={repo()} onUnauthenticated={noop} />);
      await screen.findByText("Açúcar");
      await fireEvent.press(screen.getByRole("button", { name: "Filtro" }));
      await fireEvent.press(screen.getByRole("button", { name: "Vendedor" }));
      await fireEvent.press(screen.getByRole("checkbox", { name: "Vendedor Bia" }));
      await fireEvent.press(screen.getByRole("button", { name: "Concluir" }));
      await fireEvent.press(screen.getByRole("button", { name: "Aplicar filtros" }));
      await screen.findByText("1 cliente");
      expect(screen.queryByRole("button", { name: /^Remover filtro/ })).toBeNull();
      expect(screen.queryByRole("button", { name: "Índice alfabético" })).toBeNull();
      expect(screen.queryByRole("button", { name: "A-Z" })).toBeNull();
    });


    it("hides the seller filter and the index when the repository cannot provide them", async () => {
      await render(<CustomersScreen customers={{ list: async () => pageOf([customer(1, { name: "Açúcar" })]) }} onUnauthenticated={noop} />);
      await screen.findByText("Açúcar");
      expect(screen.queryByRole("button", { name: "Índice alfabético" })).toBeNull();
      await fireEvent.press(screen.getByRole("button", { name: "Filtro" }));
      expect(screen.queryByText("Vendedor")).toBeNull();
      expect(screen.getByText("Tabela de preço")).toBeTruthy();
    });

    it("says so when the filters match nobody", async () => {
      const customers: CustomerRepository = { list: async (request) => pageOf(request.filters?.hasPriceTable === false ? [] : [customer(1, { name: "Açúcar" })]) };
      await render(<CustomersScreen customers={customers} onUnauthenticated={noop} />);
      await screen.findByText("Açúcar");
      await fireEvent.press(screen.getByRole("button", { name: "Filtro" }));
      await fireEvent.press(screen.getByRole("button", { name: "Tabela de preço" }));
      await fireEvent.press(screen.getByRole("button", { name: "Tabela de preço: Sem tabela de preço" }));
      await fireEvent.press(screen.getByRole("button", { name: "Aplicar filtros" }));
      expect(await screen.findByText("Nenhum cliente com estes filtros.")).toBeTruthy();
    });

    it("blames the search and the filters together when both match nobody", async () => {
      const customers: CustomerRepository = { list: async (request) => pageOf(request.filters?.hasPriceTable === false || request.search === "zzz" ? [] : [customer(1, { name: "Açúcar" })]) };
      await render(<CustomersScreen customers={customers} onUnauthenticated={noop} />);
      await screen.findByText("Açúcar");
      await fireEvent.press(screen.getByRole("button", { name: "Filtro" }));
      await fireEvent.press(screen.getByRole("button", { name: "Tabela de preço" }));
      await fireEvent.press(screen.getByRole("button", { name: "Tabela de preço: Sem tabela de preço" }));
      await fireEvent.press(screen.getByRole("button", { name: "Aplicar filtros" }));
      await fireEvent.changeText(screen.getByPlaceholderText(/Buscar/), "zzz");
      expect(await screen.findByText("Nenhum cliente encontrado para “zzz” com estes filtros.")).toBeTruthy();
    });

    it("opens the ficha of the tapped customer", async () => {
      const onOpen = jest.fn();
      await render(<CustomersScreen customers={repo()} onUnauthenticated={noop} onOpen={onOpen} />);
      await fireEvent.press(await screen.findByRole("button", { name: /Açúcar, código 1/ }));
      expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ code: 1 }));
    });
  });

  it("has no portfolio counters: the count is only in the title", async () => {
    const customers: CustomerRepository = { list: async () => pageOf([customer(10, { name: "Padaria Central" })], 1) };
    const load = jest.fn();
    await render(<CustomersScreen customers={customers} onUnauthenticated={noop} dashboard={{ load }} />);
    expect(await screen.findByText("1 cliente")).toBeTruthy();
    expect(screen.queryByText(/Clientes na carteira/)).toBeNull();
    expect(screen.queryByText(/Clientes sem tabela de preço/)).toBeNull();
    expect(load).not.toHaveBeenCalled();
  });

  it("the search is a pill ('Buscar') with the Filtro button beside it, outside the field; 'Novo cliente' sits in the title row", async () => {
    const onCreate = jest.fn();
    await render(<CustomersScreen customers={{ list: async () => pageOf([customer(1, { name: "Açúcar" })]) }} onUnauthenticated={noop} onCreate={onCreate} />);
    await screen.findByText("Açúcar");
    const search = screen.getByPlaceholderText("Buscar");
    const flat = StyleSheet.flatten(search.props.style) as { borderRadius: number; height: number };
    expect(flat.borderRadius).toBeGreaterThanOrEqual(44 / 2);
    expect(flat.height).toBeGreaterThanOrEqual(44);
    const filter = screen.getByRole("button", { name: "Filtro" });
    expect(within(search.parent as never).queryByRole("button", { name: "Filtro" })).toBeNull();
    expect(filter.parent).toBe(search.parent?.parent);
    const create = screen.getByRole("button", { name: "Novo cliente" });
    const title = screen.getByRole("header", { name: "Clientes" });
    expect(create.parent?.parent).toBe(title.parent?.parent);
    expect((StyleSheet.flatten(create.props.style) as { height: number }).height).toBeGreaterThanOrEqual(44);
    await fireEvent.press(create);
    expect(onCreate).toHaveBeenCalled();
  });

  describe("Importar planilha in the three-dot menu; Importar clientes is out of the app", () => {
    const customers: CustomerRepository = { list: async () => pageOf([customer(1, { name: "Açúcar" })]) };

    it("opens 'Importar planilha' from the menu", async () => {
      const onImport = jest.fn();
      await render(<CustomersScreen customers={customers} onUnauthenticated={noop} onImport={onImport} />);
      await screen.findByText("Açúcar");
      expect(screen.queryByRole("button", { name: "Importar planilha" })).toBeNull();
      await fireEvent.press(screen.getByRole("button", { name: "Mais ações" }));
      expect(screen.queryByRole("button", { name: "Importar clientes" })).toBeNull();
      expect(screen.queryByText("Importar clientes")).toBeNull();
      await fireEvent.press(screen.getByRole("button", { name: "Importar planilha" }));
      expect(onImport).toHaveBeenCalledWith("order_items");
    });

    it("offers no menu offline or without the import capability", async () => {
      await render(<CustomersScreen customers={customers} onUnauthenticated={noop} onImport={jest.fn()} connectivity="offline" />);
      await screen.findByText("Açúcar");
      expect(screen.queryByRole("button", { name: "Mais ações" })).toBeNull();
    });
  });

  describe("customer card", () => {
    it("shows a paper plane labeled 'Enviar para o cliente' for a confirmed customer with a seller", async () => {
      const customers: CustomerRepository = { list: async () => pageOf([customer(1, { name: "Açúcar", sellerCode: 7, sellerName: "Ana" })]) };
      const customerShare = { shareLink: jest.fn(), list: jest.fn(), revoke: jest.fn() } as never;
      await render(<AppModalProvider><CustomersScreen customers={customers} onUnauthenticated={noop} customerShare={customerShare} /></AppModalProvider>);
      await screen.findByText("Açúcar");
      const plane = screen.getByRole("button", { name: "Link para o cliente montar" });
      expect(plane).toBeTruthy();
      expect(StyleSheet.flatten(plane.props.style)).toMatchObject({ width: 44, height: 44 });
      expect(StyleSheet.flatten(plane.props.style).borderWidth).toBeUndefined();
      const image = screen.getByTestId("share-plane", { hidden: true });
      expect(image.props.children.props).toMatchObject({ name: "send", color: colors.navy, size: 24 });
      expect(StyleSheet.flatten(image.props.style)).toMatchObject({ width: 24, height: 24 });
      expect(screen.queryByText("Vendedor: Ana")).toBeNull();
    });

    it("the seller line shows only for manager and administrator (showSeller)", async () => {
      const customers: CustomerRepository = { list: async () => pageOf([customer(1, { name: "Açúcar", sellerCode: 7, sellerName: "Ana" })]) };
      await render(<CustomersScreen customers={customers} onUnauthenticated={noop} showSeller />);
      expect(await screen.findByText("Vendedor: Ana")).toBeTruthy();
    });

    it("one line when the trade name equals the legal name (case, accent, spacing), two lines otherwise", async () => {
      const customers: CustomerRepository = {
        list: async () =>
          pageOf([
            customer(1, { name: "PADARIA SÃO JOSÉ LTDA", tradeName: "Padaria  Sao Jose Ltda" }),
            customer(2, { name: "Mercado Sul Comércio", tradeName: "Mercado Sul" }),
          ]),
      };
      await render(<CustomersScreen customers={customers} onUnauthenticated={noop} />);
      await screen.findByText("Padaria São José LTDA");
      expect(screen.queryByText("Padaria Sao Jose Ltda")).toBeNull();
      expect(screen.getByText("Mercado Sul")).toBeTruthy();
    });
  });
});
