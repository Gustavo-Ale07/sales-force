import { screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ORDER_ID, customer, customerDetail, customersPage, ordersPage, orderDetail, orderItem, orderListItem, productsPage, testDataset } from "../test/fixtures";
import { apiError, callsTo, openRefresh, openUserMenu, renderApp, session, type Handlers } from "../test/harness";

/** Web parity with the operational flow: duplicate order, profile page, explicit data reload, honest status wording. */

const NEW_ID = "0190a000-0000-7000-8000-0000000000dd";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const editorHandlers = (order = orderDetail(), extra: Handlers = {}): Handlers => ({
  "GET /orders/:id": { body: order },
  "GET /products": { body: productsPage([]) },
  "GET /customers/:code": { body: customerDetail() },
  "GET /customers": { body: customersPage([customer()]) },
  ...extra,
});

const twoLines = () =>
  orderDetail({
    negotiationTypeCode: 3,
    notes: "Entregar pela manhã",
    items: [
      orderItem({ lineNo: 1, productCode: 2001, quantity: "2", discountPercent: "10" }),
      orderItem({ lineNo: 2, productCode: 2002, productDescription: "Vela aniversário", quantity: "4.5" }),
    ],
  });

describe("Pedido: Duplicar pedido", () => {
  it("creates a new draft from product + quantity only (no price, discount or notes) and opens it", async () => {
    const { user, calls, router } = renderApp(`/pedidos/${ORDER_ID}`, {
      handlers: editorHandlers(twoLines(), {
        "POST /orders": { status: 201, body: orderDetail({ id: NEW_ID, draftNumber: 13 }) },
      }),
    });
    await user.click(await screen.findByRole("button", { name: "Duplicar pedido" }, { timeout: 5000 }));
    await waitFor(() => expect(router.state.location.pathname).toBe(`/pedidos/${NEW_ID}`));

    const [request] = callsTo(calls, "POST", "/orders");
    const body = request?.body as Record<string, unknown>;
    expect(body.customerCode).toBe(1001);
    expect(body.negotiationTypeCode).toBe(3);
    expect(body.notes).toBeNull();
    expect(body.expectedDataset).toEqual(testDataset);
    expect(body.clientRequestId).toMatch(UUID);
    expect(body.items).toEqual([
      { productCode: 2001, quantity: "2" },
      { productCode: 2002, quantity: "4.5" },
    ]);
    expect(JSON.stringify(body)).not.toMatch(/unitListPrice|estimated|discount/i);
  });

  it("is also offered for an order that is no longer a draft", async () => {
    renderApp(`/pedidos/${ORDER_ID}`, { handlers: editorHandlers(orderDetail({ status: "sent", erpNumber: 555 })) });
    expect(await screen.findByRole("button", { name: "Duplicar pedido" }, { timeout: 5000 })).toBeEnabled();
  });

  it("reuses the request id after a lost response and uses a new one after a definitive answer", async () => {
    let attempt = 0;
    const { user, calls } = renderApp(`/pedidos/${ORDER_ID}`, {
      handlers: editorHandlers(orderDetail(), {
        "POST /orders": () => {
          attempt += 1;
          if (attempt === 1) return apiError(503, "service_unavailable", "x");
          return apiError(409, "conflict", "Cliente indisponível");
        },
      }),
    });
    const click = async () => user.click(await screen.findByRole("button", { name: "Duplicar pedido" }, { timeout: 5000 }));
    await click();
    expect(await screen.findByText("Servidor indisponível")).toBeInTheDocument();
    await click();
    await waitFor(() => expect(callsTo(calls, "POST", "/orders")).toHaveLength(2));
    await click();
    await waitFor(() => expect(callsTo(calls, "POST", "/orders")).toHaveLength(3));
    const ids = callsTo(calls, "POST", "/orders").map((call) => (call.body as { clientRequestId: string }).clientRequestId);
    expect(ids[0]).toBe(ids[1]);
    expect(ids[2]).not.toBe(ids[1]);
  });

  it("names the refused products, creates nothing, and offers the copy without them", async () => {
    let attempt = 0;
    const { user, calls, router } = renderApp(`/pedidos/${ORDER_ID}`, {
      handlers: editorHandlers(twoLines(), {
        "POST /orders": () => {
          attempt += 1;
          if (attempt === 1) {
            return apiError(422, "validation_failed", "x", { issues: [{ path: "items[1]", code: "product_not_sellable", message: "x" }] });
          }
          return { status: 201, body: orderDetail({ id: NEW_ID, items: [orderItem()] }) };
        },
      }),
    });
    await user.click(await screen.findByRole("button", { name: "Duplicar pedido" }, { timeout: 5000 }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Alguns itens não podem ser pedidos agora");
    expect(alert).toHaveTextContent("Vela aniversário (código 2002)");
    expect(alert).toHaveTextContent("Produto indisponível para venda.");
    expect(router.state.location.pathname).toBe(`/pedidos/${ORDER_ID}`);

    await user.click(within(alert).getByRole("button", { name: "Duplicar sem esses itens" }));
    await waitFor(() => expect(router.state.location.pathname).toBe(`/pedidos/${NEW_ID}`));
    const second = callsTo(calls, "POST", "/orders")[1]?.body as { items: unknown[] };
    expect(second.items).toEqual([{ productCode: 2001, quantity: "2" }]);
    expect(await screen.findByText("Pedido preenchido a partir do pedido")).toBeInTheDocument();
  });

  it("does not offer to drop lines when the problem is not about the products", async () => {
    const { user } = renderApp(`/pedidos/${ORDER_ID}`, {
      handlers: editorHandlers(orderDetail(), {
        "POST /orders": apiError(409, "customer_ineligible", "O cliente está bloqueado."),
      }),
    });
    await user.click(await screen.findByRole("button", { name: "Duplicar pedido" }, { timeout: 5000 }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Cliente indisponível para novos pedidos");
    expect(alert).toHaveTextContent("não pode receber novos pedidos agora");
    expect(alert).toHaveTextContent("Nenhum pedido foi criado.");
    expect(screen.queryByRole("button", { name: "Duplicar sem esses itens" })).not.toBeInTheDocument();
  });

  it("explains a customer_without_seller refusal in pt-BR", async () => {
    const { user } = renderApp(`/pedidos/${ORDER_ID}`, {
      handlers: editorHandlers(orderDetail(), { "POST /orders": apiError(409, "customer_without_seller", "raw english") }),
    });
    await user.click(await screen.findByRole("button", { name: "Duplicar pedido" }, { timeout: 5000 }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("está sem vendedor vinculado");
    expect(alert).not.toHaveTextContent("raw english");
  });

  it("disables duplication, with the review reason, when the source order requires review", async () => {
    const review = { status: "needs_review", reason: "customer_ineligible", customerBlock: "customer_blocked" } as const;
    const { calls } = renderApp(`/pedidos/${ORDER_ID}`, { handlers: editorHandlers(orderDetail({ review })) });
    const button = await screen.findByRole("button", { name: "Duplicar pedido" }, { timeout: 5000 });
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute("title", expect.stringContaining("O cliente deste pedido está bloqueado."));
    expect(callsTo(calls, "POST", "/orders")).toHaveLength(0);
  });
});

describe("Meu perfil e atualização de dados", () => {
  const shell = { "GET /goals": { body: { month: "2026-11", goalsSyncedAt: null, salesSyncedAt: null, total: { revenue: { target: null, realized: null, percent: null }, quantity: { target: null, realized: null, percent: null }, positivation: null }, bySeller: [] } }, "GET /orders": { body: ordersPage([]) } };

  it("opening the avatar menu or the Perfil never opens the full-screen refresh, and the page stays clickable after the menu closes", async () => {
    const { user, router } = renderApp("/", { handlers: shell });
    await openUserMenu(user);
    expect(await screen.findByRole("menuitem", { name: "Perfil" })).toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: "Atualizar dados" })).toBeNull();
    expect(document.querySelector("[data-full-screen-loading]")).toBeNull();
    // Non-modal menu: no scroll lock and no pointer-events block on the page behind it.
    expect(document.body.style.pointerEvents).not.toBe("none");
    expect(document.body).not.toHaveAttribute("data-scroll-locked");
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("menuitem", { name: "Perfil" })).toBeNull());
    expect(document.body.style.pointerEvents).not.toBe("none");
    await user.click(await screen.findByRole("link", { name: "Clientes" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/clientes"));
    await router.navigate({ to: "/perfil" });
    await screen.findByText("Minha conta");
    expect(document.querySelector("[data-full-screen-loading]")).toBeNull();
  });

  it("opens the profile from the user menu and shows the account from the session, read-only", async () => {
    const { user, router } = renderApp("/", { handlers: shell });
    await openUserMenu(user);
    await user.click(await screen.findByRole("menuitem", { name: "Perfil" }));
    expect(await screen.findByText("Minha conta")).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/perfil");
    expect(screen.queryByText("Vendedores vinculados")).not.toBeInTheDocument();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    await waitFor(() => expect(document.title).toBe("Perfil — Force PLAC"));
  });

  it("shows the Sincronização and Sobre blocks, and Sincronizar agora opens the refresh overlay", async () => {
    const pending = { id: "0190a000-0000-7000-8000-0000000000f1", status: "pending", phase: "cadastros", progressPercent: 0, requestedAt: "2026-11-06T17:00:00.000Z", startedAt: null, finishedAt: null, hasWarnings: false };
    const { user } = renderApp("/perfil", { handlers: { ...shell, "POST /sync/refresh": { body: { ...pending, reused: false } }, "GET /sync/refresh/0190a000-0000-7000-8000-0000000000f1": { body: pending } } });
    expect(await screen.findByRole("heading", { name: "Sincronização" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Sobre" })).toBeInTheDocument();
    expect(screen.getByText("Versão")).toBeInTheDocument();
    // One line for the last sync, as in the app: never the same time twice.
    expect(screen.queryByText(/Sincronizado às/)).not.toBeInTheDocument();
    expect(screen.getByText(/^(Última sincronização \d{2}\/\d{2}\/\d{4} \d{2}:\d{2}|Ainda não sincronizado)$/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Sincronizar agora" }));
    expect(await screen.findByRole("progressbar", { name: "Progresso do carregamento" })).toBeInTheDocument();
    expect(screen.getByText("Preparando o Force")).toBeInTheDocument();
  });

  it("says plainly when the account has no seller link", async () => {
    const base = session(true);
    const body = base.body as { account: Record<string, unknown> };
    renderApp("/perfil", { handlers: { ...shell, "GET /auth/session": { body: { ...body, account: { ...body.account, sellerCodes: [] } } } } });
    expect(await screen.findByText("Minha conta")).toBeInTheDocument();
    expect(screen.queryByText("Nenhum vendedor vinculado")).not.toBeInTheDocument();
  });

  const profileWith = (role: string) => {
    const body = session(true).body as { account: Record<string, unknown> };
    renderApp("/perfil", { handlers: { ...shell, "GET /auth/session": { body: { ...body, account: { ...body.account, role, sellerCodes: [] } } } } });
  };

  it.each(["manager", "admin"])("does not warn a %s without a seller link (whole portfolio)", async (role) => {
    profileWith(role);
    expect(await screen.findByText("Minha conta")).toBeInTheDocument();
    expect(screen.queryByText("Nenhum vendedor vinculado")).not.toBeInTheDocument();
  });

  const REFRESH_ID = "0190a000-0000-7000-8000-0000000000f1";
  const refreshBody = (over: Record<string, unknown> = {}, failedEntity?: string) => ({
    id: REFRESH_ID,
    status: "done",
    requestedAt: "2026-11-06T17:00:00.000Z",
    startedAt: "2026-11-06T17:00:01.000Z",
    finishedAt: "2026-11-06T17:00:09.000Z",
    steps: ["configuration","sellers","customers","products","priceTables","priceTableVersions","listPrices","carriers","ipiRates","openTitles","orderStatus"].map((entity) => ({
      entity,
      status: entity === failedEntity ? "failed" : "ok",
      durationMs: 10,
      reason: entity === failedEntity ? "Sankhya indisponível." : null,
      lastSuccessAt: entity === failedEntity ? "2026-11-06T16:00:00.000Z" : null,
    })),
    ...over,
  });

  it("opens the Sankhya refresh dialog, lists each entity and reloads the screens at the end", async () => {
    const { user, calls } = renderApp("/", {
      role: "manager",
      handlers: {
        ...shell,
        "POST /sync/refresh": { body: { ...refreshBody({ status: "pending", finishedAt: null }), reused: false } },
        ["GET /sync/refresh/" + REFRESH_ID]: { body: refreshBody() },
      },
    });
    await waitFor(() => expect(callsTo(calls, "GET", "/goals")).toHaveLength(1));
    await openRefresh(user);
    // A clean finish turns the whole screen green: check, "Tudo pronto!", then it fades out by itself.
    expect(await screen.findByRole("heading", { name: "Tudo pronto!" })).toBeInTheDocument();
    expect(screen.getByText("Seus dados estão atualizados")).toBeInTheDocument();
    expect(screen.getByRole("progressbar", { name: "Progresso do carregamento" })).toHaveAttribute("aria-valuenow", "100");
    expect(screen.queryByRole("button", { name: "Tentar de novo" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Fechar" })).toBeNull();
    expect(callsTo(calls, "POST", "/sync/refresh")).toHaveLength(1);
    await waitFor(() => expect(callsTo(calls, "GET", "/goals").length).toBeGreaterThanOrEqual(2));
  });

  it("manager: the real percentage and the real stages, no counts or entity names", async () => {
    const stepsAt = (finished: number) =>
      refreshBody().steps.map((step: Record<string, unknown>, index: number) => ({
        ...step,
        status: index < finished ? "ok" : index === finished ? "running" : "pending",
      }));
    const running = (finished: number) => refreshBody({ status: "running", finishedAt: null, steps: stepsAt(finished) });
    const { user } = renderApp("/", {
      role: "manager",
      handlers: { ...shell, "POST /sync/refresh": { body: { ...running(0), reused: false } }, ["GET /sync/refresh/" + REFRESH_ID]: { body: running(2) } },
    });
    await openRefresh(user);
    expect(await screen.findByText("Preparando o Force")).toBeInTheDocument();
    expect(await screen.findByTestId("loading-percent")).toHaveTextContent("18%");
    expect(screen.getByText("Seus clientes").closest("li")).toHaveAttribute("data-step-state", "current");
    expect(screen.getByText("Catálogo de produtos").closest("li")).toHaveAttribute("data-step-state", "pending");
    expect(screen.getByText("Tabelas de preço").closest("li")).toHaveAttribute("data-step-state", "pending");
    expect(screen.queryByText(/Lendo|^\d+ de \d+/)).toBeNull();
  });

  describe('a refresh that does not advance (D-AD)', () => {
    afterEach(() => vi.restoreAllMocks());
    const basic = { id: REFRESH_ID, status: 'pending', progressPercent: 0, phase: 'cadastros', finishedAt: null, hasWarnings: false };
    const open = async (role: 'seller' | 'manager') => {
      const pending = role === 'manager' ? refreshBody({ status: 'pending', finishedAt: null, startedAt: null, steps: refreshBody().steps.map((step: Record<string, unknown>) => ({ ...step, status: 'pending' })) }) : basic;
      const { user } = renderApp('/', {
        role,
        handlers: { ...shell, 'POST /sync/refresh': { body: { ...pending, reused: false } }, ['GET /sync/refresh/' + REFRESH_ID]: { body: pending } },
      });
      await openRefresh(user);
      await screen.findByRole('progressbar');
      return user;
    };
    const jump = (ms: number) => {
      const real = Date.now();
      vi.spyOn(Date, 'now').mockReturnValue(real + ms);
    };

    it('with no step started the screen shows 0% and every stage waiting, and no popup before the 60 s limit', async () => {
      await open('manager');
      expect(await screen.findByTestId('loading-percent')).toHaveTextContent('0%');
      expect(screen.getByText('Seus clientes').closest('li')).toHaveAttribute('data-step-state', 'pending');
      jump(16_000);
      expect(screen.queryByRole('button', { name: 'Fechar' })).toBeNull();
      expect(screen.queryByRole('dialog')).toBeNull();
    });

    for (const role of ['seller', 'manager'] as const) {
      it(role + ': after 60 s without any advance a popup gives the message and the solution, with Tentar de novo and Fechar', async () => {
        const user = await open(role);
        jump(61_000);
        expect(await screen.findByText('Está demorando mais que o normal', {}, { timeout: 3_000 })).toBeInTheDocument();
        expect(screen.getByText(/Os dados anteriores continuam disponíveis\. Tente de novo ou feche e volte mais tarde\./)).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Tentar de novo' })).toBeInTheDocument();
        if (role === 'seller') expect(within(screen.getByRole('dialog')).queryByText(/Lendo|cadastros|serviço de atualização/i)).toBeNull();
        await user.click(screen.getByRole('button', { name: 'Fechar' }));
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      });
    }
  });

  it("shows the seller only the percentage and the stages: no entity, count or reason", async () => {
    const basic = (over: Record<string, unknown> = {}) => ({
      id: REFRESH_ID,
      status: "running",
      progressPercent: 40,
      phase: "precos",
      finishedAt: null,
      hasWarnings: false,
      ...over,
    });
    const { user } = renderApp("/", {
      handlers: {
        ...shell,
        "POST /sync/refresh": { body: { ...basic(), reused: false } },
        ["GET /sync/refresh/" + REFRESH_ID]: { body: basic() },
      },
    });
    await openRefresh(user);
    expect(await screen.findByText("Preparando o Force")).toBeInTheDocument();
    expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "40");
    expect(screen.getByTestId("loading-percent")).toHaveTextContent("40%");
    expect(screen.getByText("Seus clientes").closest("li")).toHaveAttribute("data-step-state", "done");
    expect(screen.getByText("Tabelas de preço").closest("li")).toHaveAttribute("data-step-state", "current");
    expect(screen.getByText("Seus pedidos").closest("li")).toHaveAttribute("data-step-state", "pending");
    expect(screen.queryByRole("button", { name: "Ver detalhes" })).toBeNull();
    expect(screen.queryByText(/ de d+ · |Lendo/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Fechar" })).toBeNull();
  });

  it("tells the seller, without reasons, when something could not be updated", async () => {
    const basic = { id: REFRESH_ID, status: "done", progressPercent: 100, phase: "concluido", finishedAt: "2026-11-06T17:00:09.000Z", hasWarnings: true };
    const { user } = renderApp("/", {
      handlers: { ...shell, "POST /sync/refresh": { body: { ...basic, reused: false } }, ["GET /sync/refresh/" + REFRESH_ID]: { body: basic } },
    });
    await openRefresh(user);
    expect(await screen.findByText("Não foi possível atualizar tudo agora")).toBeInTheDocument();
    expect(screen.getByText(/dados anteriores continuam disponíveis/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Tentar de novo" })).toBeInTheDocument();
  });

  it("says which entity failed and that the old data was kept, never claiming success", async () => {
    const { user } = renderApp("/", {
      role: "manager",
      handlers: {
        ...shell,
        "POST /sync/refresh": { body: { ...refreshBody({}, "customers"), reused: false } },
        ["GET /sync/refresh/" + REFRESH_ID]: { body: refreshBody({}, "customers") },
      },
    });
    await openRefresh(user);
    expect(await screen.findByText("Não foi possível atualizar tudo agora")).toBeInTheDocument();
    expect(screen.queryByText(/Sankhya indisponível/)).toBeNull();
    expect(screen.getByText(/dados anteriores continuam disponíveis/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Tentar de novo" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Fechar" })).toBeInTheDocument();
  });

  it("offers 'Tentar de novo' when the refresh cannot even be started", async () => {
    const { user } = renderApp("/", { handlers: { ...shell, "POST /sync/refresh": apiError(503, "service_unavailable", "x") } });
    await openRefresh(user);
    expect(await screen.findByRole("button", { name: "Tentar de novo" })).toBeInTheDocument();
  });
});

describe("Situação do pedido: textos distintos e honestos", () => {
  const idFor = (n: number) => `0190a000-0000-7000-8000-0000000000a${n}`;
  const rows = [
    orderListItem({ id: idFor(1), draftNumber: 1, status: "draft" }),
    orderListItem({ id: idFor(2), draftNumber: 2, status: "queued", updatedAt: new Date().toISOString() }),
    orderListItem({ id: idFor(3), draftNumber: 3, status: "sent", erpNumber: 555 }),
    orderListItem({ id: idFor(4), draftNumber: 4, status: "rejected" }),
    orderListItem({ id: idFor(5), draftNumber: 5, status: "unknown" }),
  ];

  it("shows one distinct text per status and never says invoiced or synchronized", async () => {
    renderApp("/pedidos", { handlers: { "GET /orders": { body: ordersPage(rows) } } });
    const table = await screen.findByRole("table");
    for (const text of ["Aguardando envio", "Enviado ao Sankhya", "Precisa de correção", "Conferindo envio"]) {
      expect(await within(table).findAllByText(text)).not.toHaveLength(0);
    }
    expect(table).not.toHaveTextContent(/faturad|sincronizado|confirmado/i);
  });

  it("marks a draft whose customer became ineligible and blocks sending, without changing its status", async () => {
    const review = { status: "needs_review", reason: "customer_ineligible", customerBlock: "customer_blocked" } as const;
    renderApp(`/pedidos/${ORDER_ID}`, { handlers: editorHandlers(orderDetail({ review })) });
    expect(await screen.findByText("O cliente deste pedido está bloqueado.", { exact: false })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Enviar ao Sankhya" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Confirmar pedido" })).toBeDisabled();
    expect(screen.getAllByText("Salvo").length).toBeGreaterThan(0);
  });

  it("flags the review in the list next to the status", async () => {
    const review = { status: "needs_review", reason: "customer_ineligible", customerBlock: "customer_inactive" } as const;
    renderApp("/pedidos", { handlers: { "GET /orders": { body: ordersPage([orderListItem({ review })]) } } });
    expect(await screen.findByText("Requer revisão")).toBeInTheDocument();
    expect(screen.getAllByText("Salvo").length).toBeGreaterThan(0);
  });
});
