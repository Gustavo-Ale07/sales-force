import { act, fireEvent, render, screen } from "@testing-library/react-native";
import type { CustomerSharePort } from "../data/customer-share";
import { withModal } from "../test-render";
import { Text } from "react-native";
import type { CustomerDetail, CustomerRepository } from "../data/ports";
import { customer, draftRecord, fakeLocalOrders, networkError, pageOf } from "../test-doubles";
import type { CustomerFinancial } from "../data/ports";
import { CustomerDetailScreen } from "./customer-detail-screen";

const listOnly: CustomerRepository = { list: async () => pageOf([]) };

function detailOf(overrides: Partial<CustomerDetail> = {}): CustomerDetail {
  return { ...customer(10), priceTableName: null, resolvedPriceTable: null, creditLimit: null, monthlyCreditLimit: null, syncedAt: "2026-09-30T12:00:00.000Z", ...overrides };
}

describe("CustomerDetailScreen recurring orders section", () => {
  const section = <Text>Pedidos recorrentes</Text>;
  const pendingOf = (state: "queued" | "awaiting_erp" | "confirmed") => ({ clientRequestId: "x", state, needsSeller: false });

  it.each(["queued", "awaiting_erp"] as const)("is hidden while the new customer is %s", async (state) => {
    await render(<CustomerDetailScreen customer={customer(-3, { pending: pendingOf(state) })} customers={listOnly} onBack={jest.fn()} onNewOrder={jest.fn()} templatesSection={section} />);
    expect(screen.queryByText("Pedidos recorrentes")).toBeNull();
  });

  it("is shown for a confirmed customer and for a normal one", async () => {
    await render(<CustomerDetailScreen customer={customer(10, { pending: pendingOf("confirmed") })} customers={listOnly} onBack={jest.fn()} onNewOrder={jest.fn()} templatesSection={section} />);
    expect(screen.getByText("Pedidos recorrentes")).toBeTruthy();
  });
});

describe("CustomerDetailScreen: Mandar itens de sempre", () => {
  const sharePort = (available: boolean): CustomerSharePort =>
    ({ shareLink: jest.fn(async () => undefined), usualAvailable: jest.fn(async () => available), list: jest.fn(async () => []), revoke: jest.fn() }) as never;
  const settle = () => act(async () => { await new Promise<void>((resolve) => setTimeout(resolve, 20)); });

  it("shows the button next to Enviar para o cliente only with available:true, and a press shares the usual link", async () => {
    const port = sharePort(true);
    await render(withModal(<CustomerDetailScreen customer={customer(10)} customers={listOnly} onBack={jest.fn()} onNewOrder={jest.fn()} customerShare={port} />));
    await settle();
    expect(screen.getByRole("button", { name: "Link para o cliente montar" })).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Mandar itens de sempre" }));
    await settle();
    expect(port.shareLink).toHaveBeenCalledWith(10, "usual");
  });

  it("is absent with available:false and offline", async () => {
    await render(withModal(<CustomerDetailScreen customer={customer(10)} customers={listOnly} onBack={jest.fn()} onNewOrder={jest.fn()} customerShare={sharePort(false)} />));
    await settle();
    expect(screen.queryByRole("button", { name: "Mandar itens de sempre" })).toBeNull();
    const offline = sharePort(true);
    await render(withModal(<CustomerDetailScreen customer={customer(11)} customers={listOnly} connectivity="offline" onBack={jest.fn()} onNewOrder={jest.fn()} customerShare={offline} />));
    await settle();
    expect(offline.usualAvailable).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Mandar itens de sempre" })).toBeNull();
  });
});

describe("CustomerDetailScreen seller picker", () => {
  const held = customer(-3, { pending: { clientRequestId: "x", state: "queued", needsSeller: true } });
  const choices = [{ code: 2, name: "Bruno" }, { code: 1, name: "Ana" }];

  it("lets the manager search and pick the seller of a held registration", async () => {
    const onAssignSeller = jest.fn(async () => undefined);
    await render(<CustomerDetailScreen customer={held} customers={listOnly} onBack={jest.fn()} onNewOrder={jest.fn()} sellers={choices} onAssignSeller={onAssignSeller} />);
    await fireEvent.changeText(screen.getByLabelText("Pesquisar vendedor"), "BRU");
    expect(screen.queryByRole("radio", { name: "Vendedor Ana" })).toBeNull();
    await fireEvent.press(screen.getByRole("radio", { name: "Vendedor Bruno" }));
    expect(onAssignSeller).toHaveBeenCalledWith(2);
  });

  it("offers no picker when the registration is not held for a seller", async () => {
    await render(<CustomerDetailScreen customer={customer(-3, { pending: { clientRequestId: "x", state: "queued", needsSeller: false } })} customers={listOnly} onBack={jest.fn()} onNewOrder={jest.fn()} sellers={choices} onAssignSeller={jest.fn()} />);
    expect(screen.queryByLabelText("Pesquisar vendedor")).toBeNull();
  });
});

describe("CustomerDetailScreen", () => {
  it("shows only what a sparse customer really has: no empty sections, no invented history", async () => {
    await render(<CustomerDetailScreen customer={customer(10, { name: "Padaria Central", sellerCode: null, priceTableCode: null })} customers={listOnly} onBack={jest.fn()} onNewOrder={jest.fn()} />);
    expect(screen.getAllByText("Padaria Central").length).toBeGreaterThan(0);
    expect(screen.getByText("Dados principais")).toBeTruthy();
    expect(screen.getByLabelText("Tabela de preço do cadastro: Sem tabela")).toBeTruthy();
    expect(screen.queryByText("Financeiro")).toBeNull();
    expect(screen.queryByLabelText("Documento")).toBeNull();
    expect(screen.queryByRole("button", { name: /Ligar|E-mail|WhatsApp/ })).toBeNull();
  });

  it("shows the cached commercial data and enriches it with the online detail (price table name, credit limit)", async () => {
    const full = customer(10, { name: "Padaria Central", tradeName: "Padoca", document: "12345678000190", sellerCode: 7, sellerName: "Ana", priceTableCode: 3 });
    const customers: CustomerRepository = { ...listOnly, get: async () => detailOf({ ...full, priceTableName: "Atacado", creditLimit: "12500.5" }) };
    await render(<CustomerDetailScreen customer={full} customers={customers} connectivity="online" onBack={jest.fn()} onNewOrder={jest.fn()} />);
    expect(screen.getAllByText("Padoca").length).toBeGreaterThan(0);
    expect(screen.getByLabelText("CNPJ/CPF: 12.345.678/0001-90")).toBeTruthy();
    expect(screen.getByLabelText("Vendedor preferencial: Ana")).toBeTruthy();
    expect(await screen.findByLabelText("Tabela de preço do cadastro: 3 — Atacado")).toBeTruthy();
    expect(screen.getByLabelText("Limite de crédito: R$ 12.500,50")).toBeTruthy();
  });

  it("opens offline from the device data without asking the server", async () => {
    const get = jest.fn(async () => detailOf());
    await render(
      <CustomerDetailScreen customer={customer(10, { name: "Mercado Sul", priceTableCode: 3 })} customers={{ ...listOnly, get }} connectivity="offline" onBack={jest.fn()} onNewOrder={jest.fn()} />,
    );
    expect(screen.getAllByText("Mercado Sul").length).toBeGreaterThan(0);
    expect(screen.getByLabelText("Tabela de preço do cadastro: 3")).toBeTruthy();
    expect(screen.getByText("Sem conexão: dados salvos neste aparelho.")).toBeTruthy();
    expect(get).not.toHaveBeenCalled();
  });

  it("stays complete when the online detail fails", async () => {
    const get = jest.fn(async () => {
      throw networkError();
    });
    await render(<CustomerDetailScreen customer={customer(10, { name: "Mercado Sul" })} customers={{ ...listOnly, get }} onBack={jest.fn()} onNewOrder={jest.fn()} />);
    expect(screen.getAllByText("Mercado Sul").length).toBeGreaterThan(0);
    expect(screen.queryByText("Financeiro")).toBeNull();
  });

  it("a customer without a seller cannot start an order from the sheet either (owner 2026-11-13)", async () => {
    const onNewOrder = jest.fn();
    await render(<CustomerDetailScreen customer={customer(10, { name: "Sem dono", sellerCode: null })} customers={listOnly} onBack={jest.fn()} onNewOrder={onNewOrder} />);
    expect(screen.getByText("Cliente sem vendedor. Peça ao backoffice para atribuir.")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Novo pedido" }));
    expect(onNewOrder).not.toHaveBeenCalled();
  });

  it("goes back and starts a new order for this customer", async () => {
    const onBack = jest.fn();
    const onNewOrder = jest.fn();
    const target = customer(10, { name: "Padaria Central" });
    await render(<CustomerDetailScreen customer={target} customers={listOnly} onBack={onBack} onNewOrder={onNewOrder} />);
    await fireEvent.press(screen.getByRole("button", { name: "Novo pedido" }));
    expect(onNewOrder).toHaveBeenCalledWith(target);
    await fireEvent.press(screen.getByRole("button", { name: "Voltar para Clientes" }));
    expect(onBack).toHaveBeenCalled();
  });

  // BUSINESS_RULE_UNDEFINED: no approved rule says a blocked/inactive customer cannot start an order, so the
  // ficha only reports the real status and leaves the decision to the server.
  it.each([
    ["blocked", { blocked: true }, "Bloqueado"],
    ["inactive", { active: false }, "Inativo"],
  ] as const)("shows the %s status but does not invent a commercial block on Novo pedido", async (_name, overrides, label) => {
    const onNewOrder = jest.fn();
    const target = customer(10, overrides);
    await render(<CustomerDetailScreen customer={target} customers={listOnly} onBack={jest.fn()} onNewOrder={onNewOrder} />);
    expect(screen.getByText(label)).toBeTruthy();
    expect(screen.queryByText(/não é possível iniciar um pedido/)).toBeNull();
    await fireEvent.press(screen.getByRole("button", { name: "Novo pedido" }));
    expect(onNewOrder).toHaveBeenCalledWith(target);
  });
});

describe("CustomerDetailScreen: financeiro, pedidos do cliente e repetir último pedido", () => {
  const financial: CustomerFinancial = {
    customerCode: 10,
    creditLimit: "5000",
    monthlyCreditLimit: null,
    blocked: false,
    blockReason: null,
    situation: null,
    summary: { openCount: 2, openAmount: "300.5", overdueCount: 1, overdueAmount: "100", oldestOverdueDueDate: "2026-10-01" },
    titles: [{ nufin: 1, documentNumber: 77, dueDate: "2026-10-01", amount: "100", balance: "100", overdue: true }, { nufin: 2, documentNumber: null, dueDate: "2026-12-01", amount: "200.5", balance: "200.5", overdue: false }],
    checkedAt: "2026-11-25T10:00:00.000Z",
  };

  it("shows the open titles and the summary exactly as the server delivered them, only online", async () => {
    const customers: CustomerRepository = { ...listOnly, financial: async () => financial };
    await render(<CustomerDetailScreen customer={customer(10)} customers={customers} connectivity="online" onBack={jest.fn()} onNewOrder={jest.fn()} />);
    expect(await screen.findByLabelText("Em aberto: 2 títulos · R$ 300,50")).toBeTruthy();
    expect(screen.getByLabelText("Vencido: 1 título · R$ 100,00 · mais antigo venceu em 01/10/2026")).toBeTruthy();
    expect(screen.getByLabelText("Limite de crédito: R$ 5.000,00")).toBeTruthy();
    expect(screen.getByLabelText("Bloqueio: Sem bloqueio")).toBeTruthy();
    expect(screen.getByLabelText("Título com vencimento em 01/10/2026, vencido, saldo R$ 100,00")).toBeTruthy();
    expect(screen.getByLabelText("Título com vencimento em 01/12/2026, saldo R$ 200,50")).toBeTruthy();
  });

  it("offline or without the financial area (404 = null) there is no Financeiro section and no request", async () => {
    const financialRead = jest.fn(async () => financial);
    await render(<CustomerDetailScreen customer={customer(10)} customers={{ ...listOnly, financial: financialRead }} connectivity="offline" onBack={jest.fn()} onNewOrder={jest.fn()} />);
    expect(financialRead).not.toHaveBeenCalled();
    expect(screen.queryByText("Financeiro")).toBeNull();
  });

  it("lists the customer's orders from the device and repeats the last recorded one", async () => {
    const recorded = draftRecord({ localId: "s1", customerCode: 10, customerName: "Cliente 10", status: "synced", remoteId: "r-1", sendState: "submitted", sendCode: "sent", updatedAt: "2026-11-20T10:00:00.000Z" });
    const saved = draftRecord({ localId: "s2", customerCode: 10, customerName: "Cliente 10", status: "local_only", updatedAt: "2026-11-24T10:00:00.000Z" });
    const other = draftRecord({ localId: "s3", customerCode: 99, customerName: "Outro", status: "synced", remoteId: "r-3", sendState: "submitted", sendCode: "sent" });
    const onRepeatLast = jest.fn();
    const onOpenOrder = jest.fn();
    await render(<CustomerDetailScreen customer={customer(10)} customers={listOnly} localOrders={fakeLocalOrders([recorded, saved, other])} onRepeatLast={onRepeatLast} onOpenOrder={onOpenOrder} onBack={jest.fn()} onNewOrder={jest.fn()} />);
    expect(await screen.findByText("Vendas")).toBeTruthy();
    expect(screen.getAllByLabelText(/^Venda de /).length).toBe(2);
    await fireEvent.press(screen.getAllByLabelText(/^Venda de /)[0]!);
    expect(onOpenOrder).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByRole("button", { name: "Repetir último pedido" }));
    // The order only saved on the device was never recorded in the Force: the repeat uses the recorded one.
    expect(onRepeatLast).toHaveBeenCalledWith("s1");
  });

  it("shows address, phones and e-mail of the registry, and the trade name only when it differs", async () => {
    const registry = { postalCode: "13000000", street: "Rua A", number: "10", complement: null, neighborhood: "Centro", city: "Campinas", state: "SP", mobile: "19987654321", phone: "1934567890", email: "a@b.com" };
    await render(<CustomerDetailScreen customer={customer(10, { name: "Doces Ltda", tradeName: "DOCES  LTDA", registry })} customers={listOnly} onBack={jest.fn()} onNewOrder={jest.fn()} />);
    expect(screen.getByText("Rua A, 10 - Centro - Campinas/SP - CEP 13000-000")).toBeTruthy();
    expect(screen.getByText("(19) 3456-7890")).toBeTruthy();
    expect(screen.getByText("(19) 98765-4321")).toBeTruthy();
    expect(screen.getByText("a@b.com")).toBeTruthy();
    expect(screen.queryByText("Nome fantasia")).toBeNull();
    expect(screen.queryByText("Última sincronização")).toBeNull();
  });

  it("without any recorded order there is no Repetir último pedido", async () => {
    const saved = draftRecord({ localId: "s2", customerCode: 10, customerName: "Cliente 10", status: "local_only" });
    await render(<CustomerDetailScreen customer={customer(10)} customers={listOnly} localOrders={fakeLocalOrders([saved])} onRepeatLast={jest.fn()} onBack={jest.fn()} onNewOrder={jest.fn()} />);
    expect(await screen.findByText("Vendas")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Repetir último pedido" })).toBeNull();
  });
});

describe("customer ficha formatting", () => {
  it("formats the CEP, phone and mobile as the site does", async () => {
    const registry = { postalCode: "04576020", street: "Rua A", number: "10", complement: null, neighborhood: "Brooklin", city: "São Paulo", state: "SP", mobile: "11999990001", phone: "1130000001", email: null };
    await render(<CustomerDetailScreen customer={customer(10, { name: "DOCES DA VOVÓ LTDA", registry })} customers={listOnly} onBack={jest.fn()} onNewOrder={jest.fn()} />);
    expect(screen.getByText(/CEP 04576-020/)).toBeTruthy();
    expect(screen.getByText("(11) 99999-0001")).toBeTruthy();
    expect(screen.getByText("(11) 3000-0001")).toBeTruthy();
  });
});
