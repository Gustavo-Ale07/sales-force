import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { DEV_AUTH_NOTICE } from "./components/dev-auth-banner";
import { customersPage, customerDetail, dashboard, ordersPage } from "./test/fixtures";
import { apiError, callsTo, openUserMenu, renderApp, session } from "./test/harness";

const shellData = {
  "GET /dashboard": { body: dashboard() },
  "GET /customers": { body: customersPage([]) },
  "GET /customers/:code": { body: customerDetail() },
  "GET /orders": { body: ordersPage([]) },
};

describe("session guard", () => {
  it("redirects an anonymous visitor to /login keeping the target", async () => {
    const { router } = renderApp("/clientes", { signedIn: false });
    expect(await screen.findByRole("heading", { name: "Bem-vindo(a)!" })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/login");
    expect(router.state.location.search).toEqual({ redirect: "/clientes" });
  });

  it("renders the shell with active navigation for a signed-in user, without a breadcrumb that only repeats the title", async () => {
    renderApp("/clientes", { handlers: shellData });
    expect(await screen.findByRole("heading", { name: "Clientes", level: 1 })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Clientes" })).toHaveAttribute("aria-current", "page");
    expect(screen.queryByRole("navigation", { name: /Trilha/i })).not.toBeInTheDocument();
    await waitFor(() => expect(document.title).toBe("Clientes — Force PLAC"));
  });

  it("the header brand takes the user to the Início from any screen", async () => {
    const { router, user } = renderApp("/clientes", { handlers: shellData });
    expect(await screen.findByRole("heading", { name: "Clientes", level: 1 })).toBeInTheDocument();
    await user.click(screen.getByRole("link", { name: "Ir para o Início" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/"));
  });

  it("uses the installation name from the runtime configuration, never a built-in brand", async () => {
    renderApp("/clientes", { handlers: shellData, config: { installationName: "Instalação Teste" } });
    expect(await screen.findByRole("heading", { name: "Clientes", level: 1 })).toBeInTheDocument();
    expect(screen.getAllByText("Instalação Teste").length).toBeGreaterThan(0);
    await waitFor(() => expect(document.title).toBe("Clientes — Instalação Teste"));
  });

  it("shows the not-found state inside the shell", async () => {
    renderApp("/nao-existe", { handlers: shellData });
    expect(await screen.findByText("Página não encontrada")).toBeInTheDocument();
  });

  it("shows the detail route inside the shell", async () => {
    renderApp("/clientes/1001", { handlers: shellData });
    expect(await screen.findByRole("heading", { name: /Comercial Alfa Ltda/ })).toBeInTheDocument();
  });

  it("sends an expired session (401 on the session probe) to the login page", async () => {
    const { router } = renderApp("/pedidos", { handlers: { "GET /auth/session": apiError(401, "unauthenticated", "Sessão expirada.") } });
    expect(await screen.findByRole("heading", { name: "Bem-vindo(a)!" })).toBeInTheDocument();
    expect(router.state.location.search).toEqual({ redirect: "/pedidos" });
  });

  it("leaves a signed-in visitor of /login on the home page", async () => {
    const { router } = renderApp("/login", { handlers: shellData });
    expect(await screen.findByRole("heading", { name: "Início" })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/");
  });
});

describe("logout", () => {
  it("calls the API, clears the cache and returns to the login page", async () => {
    let signedIn = true;
    const { user, calls, router } = renderApp("/", {
      handlers: {
        ...shellData,
        "GET /auth/session": () => session(signedIn),
        "POST /auth/logout": () => {
          signedIn = false;
          return { status: 204 };
        },
      },
    });
    await openUserMenu(user);
    await user.click(await screen.findByRole("menuitem", { name: "Sair" }));
    await waitFor(() => expect(callsTo(calls, "POST", "/auth/logout")).toHaveLength(1));
    await waitFor(() => expect(router.state.location.pathname).toBe("/login"));
  });

  it("stays signed in and says so when the logout request fails", async () => {
    const { user, router } = renderApp("/", {
      handlers: { ...shellData, "POST /auth/logout": apiError(503, "service_unavailable", "Indisponível.") },
    });
    await openUserMenu(user);
    await user.click(await screen.findByRole("menuitem", { name: "Sair" }));
    expect(await screen.findByText("Não foi possível encerrar a sessão")).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/");
  });
});

describe("login page", () => {
  const typeCredentials = async (user: ReturnType<typeof renderApp>["user"], password = "segredo") => {
    await user.type(await screen.findByLabelText("Usuário"), "  ana.teste  ");
    await user.type(screen.getByLabelText(/Senha/), password);
    await user.click(screen.getByRole("button", { name: "Entrar" }));
  };

  it("shows the dev-auth banner and validates before calling the API", async () => {
    const { user, calls } = renderApp("/login", { signedIn: false });
    expect(await screen.findByText(DEV_AUTH_NOTICE)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Entrar" }));
    expect(await screen.findByText("Informe o usuário.")).toBeInTheDocument();
    expect(screen.getByLabelText("Usuário")).toHaveFocus();
    expect(callsTo(calls, "POST", "/auth/login")).toHaveLength(0);
  });

  it("hides the dev-auth banner outside the dev auth mode", async () => {
    renderApp("/login", { signedIn: false, config: { authMode: "standard" } });
    expect(await screen.findByRole("heading", { name: "Bem-vindo(a)!" })).toBeInTheDocument();
    expect(screen.queryByText(DEV_AUTH_NOTICE)).not.toBeInTheDocument();
  });

  it("in local auth mode shows no dev banner and offers only the username/password form", async () => {
    renderApp("/login", { signedIn: false, config: { authMode: "local" } });
    expect(await screen.findByRole("heading", { name: "Bem-vindo(a)!" })).toBeInTheDocument();
    expect(screen.queryByText(DEV_AUTH_NOTICE)).not.toBeInTheDocument();
    const username = screen.getByLabelText("Usuário");
    expect(username).toHaveAttribute("type", "text");
    expect(username).toHaveAttribute("autocomplete", "username");
    expect(username).toHaveAttribute("placeholder", "Digite seu usuário");
    expect(screen.getByLabelText(/Senha/)).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /Entrar/ })).toHaveLength(1);
  });

  it("reports wrong credentials with an alert and clears the password", async () => {
    const { user, calls } = renderApp("/login", {
      signedIn: false,
      handlers: { "POST /auth/login": apiError(401, "invalid_credentials", "Credenciais inválidas.") },
    });
    await typeCredentials(user, "senha-errada");
    expect(await screen.findByRole("alert")).toHaveTextContent("Usuário ou senha inválidos.");
    expect(screen.getByLabelText(/Senha/)).toHaveValue("");
    expect(callsTo(calls, "POST", "/auth/login")[0]?.body).toEqual({ username: "ana.teste", password: "senha-errada" });
  });

  it("shows the Retry-After wait when rate limited", async () => {
    const { user } = renderApp("/login", {
      signedIn: false,
      handlers: { "POST /auth/login": apiError(429, "rate_limited", "Muitas tentativas.", { headers: { "retry-after": "120" } }) },
    });
    await typeCredentials(user);
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Muitas tentativas em pouco tempo.");
    expect(alert).toHaveTextContent("2 minutos");
  });

  it("never shows the mobile-only channel message for a CORS/origin rejection (403)", async () => {
    const { user } = renderApp("/login", {
      signedIn: false,
      handlers: { "POST /auth/login": apiError(403, "forbidden", "Origem não permitida.") },
    });
    await typeCredentials(user);
    const alert = await screen.findByRole("alert");
    expect(alert).not.toHaveTextContent("Este perfil acessa somente pelo aplicativo móvel.");
    expect(alert).toHaveTextContent("Não foi possível realizar a autenticação no momento. Tente novamente.");
  });

  it("shows the unavailable state on a server failure", async () => {
    const { user } = renderApp("/login", {
      signedIn: false,
      handlers: { "POST /auth/login": apiError(503, "service_unavailable", "Indisponível.", { requestId: "req-login-1" }) },
    });
    await typeCredentials(user);
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Não foi possível realizar a autenticação no momento. Tente novamente.");
    expect(alert).toHaveTextContent("req-login-1");
    // AUTH-6: an outage is told apart from wrong credentials, with what to do and what keeps working.
    expect(alert).toHaveTextContent("serviço de autenticação está indisponível");
    expect(alert).toHaveTextContent("quem já está conectado continua trabalhando");
    expect(alert).not.toHaveTextContent("Usuário ou senha inválidos");
  });

  it("signs in and goes to the safe redirect target", async () => {
    let signedIn = false;
    const { user, router } = renderApp("/login?redirect=/pedidos", {
      signedIn: false,
      handlers: {
        ...shellData,
        "GET /auth/session": () => session(signedIn),
        "POST /auth/login": () => {
          signedIn = true;
          return session(true);
        },
      },
    });
    await typeCredentials(user);
    expect(await screen.findByRole("heading", { name: "Vendas" })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/pedidos");
  });

  it("ignores an external redirect target", async () => {
    let signedIn = false;
    const { user, router } = renderApp("/login?redirect=https://evil.example", {
      signedIn: false,
      handlers: {
        ...shellData,
        "GET /auth/session": () => session(signedIn),
        "POST /auth/login": () => {
          signedIn = true;
          return session(true);
        },
      },
    });
    await typeCredentials(user);
    expect(await screen.findByRole("heading", { name: "Início" })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/");
  });

  it("toggles password visibility", async () => {
    const { user } = renderApp("/login", { signedIn: false });
    const password = await screen.findByLabelText(/Senha/);
    expect(password).toHaveAttribute("type", "password");
    await user.click(screen.getByRole("button", { name: "Mostrar senha" }));
    expect(password).toHaveAttribute("type", "text");
  });
});

describe("Integração é só do administrador", () => {
  it("hides the menu entry, the state pill and the /ready poll from a seller", async () => {
    const { calls } = renderApp("/", { handlers: shellData, role: "seller" });
    expect(await screen.findByRole("heading", { name: "Início" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Integração" })).not.toBeInTheDocument();
    expect(screen.queryByText(/Integração:/)).not.toBeInTheDocument();
    expect(callsTo(calls, "GET", "/ready")).toHaveLength(0);
  });

  it("hides them from a manager too (the server policy is admin-only)", async () => {
    renderApp("/", { handlers: shellData, role: "manager" });
    expect(await screen.findByRole("heading", { name: "Início" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Integração" })).not.toBeInTheDocument();
    expect(screen.queryByText(/Integração:/)).not.toBeInTheDocument();
  });

  it("sends a seller who types /integracao back to the start page without asking for the configuration", async () => {
    const { router, calls } = renderApp("/integracao", { handlers: shellData, role: "seller" });
    expect(await screen.findByRole("heading", { name: "Início" })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/");
    expect(callsTo(calls, "GET", "/configuration")).toHaveLength(0);
  });

  it("Phase 1: sends an administrator who types /integracao to the Início, with no pill and no menu entry", async () => {
    const { router, user } = renderApp("/integracao", { handlers: shellData, role: "admin" });
    expect(await screen.findByRole("heading", { name: "Início" })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/");
    expect(screen.queryByText(/Integração:/)).not.toBeInTheDocument();
    await openUserMenu(user);
    expect(screen.queryByRole("menuitem", { name: "Integração" })).not.toBeInTheDocument();
  });

  it("Phase 1: the technical profile lands on the Início with no text, no commercial request and no redirect loop", async () => {
    const { router, calls } = renderApp("/aprovacoes", { handlers: shellData, role: "technical" });
    expect(await screen.findByRole("heading", { name: "Início" })).toBeInTheDocument();
    expect(screen.queryByText("Sem área comercial")).not.toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/");
    expect(callsTo(calls, "GET", "/goals")).toHaveLength(0);
  });
});

describe("dev banner in the shell", () => {
  it("shows the dev banner and no integration pill (Phase 1)", async () => {
    renderApp("/", { handlers: shellData, role: "admin" });
    expect(await screen.findByText(DEV_AUTH_NOTICE)).toBeInTheDocument();
    expect(screen.queryByText(/Integração:/)).not.toBeInTheDocument();
  });

  it("does not render the dev banner outside the dev auth mode", async () => {
    renderApp("/", { handlers: shellData, config: { authMode: "standard" } });
    expect(await screen.findByRole("heading", { name: "Início" })).toBeInTheDocument();
    expect(screen.queryByText(DEV_AUTH_NOTICE)).not.toBeInTheDocument();
    expect(within(document.body).queryByText(/Ambiente de desenvolvimento/)).not.toBeInTheDocument();
  });
});
