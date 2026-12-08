import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { BackHandler } from "react-native";
import type { Account } from "../auth/auth-port";
import { ApiRequestError, createMobileApiClient } from "../data/api";
import { createManagementPort } from "../data/management";
import type { AppDependencies } from "../dependencies";
import { account, fakeAuth, fakeDependencies } from "../test-doubles";
import { Shell } from "./shell";

const manager: Account = { ...account, id: "0190a0c0-0000-7000-8000-0000000000aa", displayName: "Marta Gerente", role: "manager", sellerCodes: [], managementPanel: true };

/** The real port over the generated client, with the network recorded (and refusing). */
function recordedManagement() {
  const urls: string[] = [];
  const port = createManagementPort(
    createMobileApiClient("https://force.test/api/v1", {
      fetch: async (request: Request) => {
        urls.push(request.url);
        throw new TypeError("network down");
      },
    }),
  );
  return { urls, port };
}

const mount = (signedIn: Account, overrides: Partial<AppDependencies> = {}) =>
  render(<Shell dependencies={fakeDependencies({ auth: fakeAuth({ getSession: async () => signedIn }), ...overrides })} />);

describe("shell: the Gestão tab", () => {
  it.each([
    ["a seller", account],
    ["a seller even with the flag", { ...account, managementPanel: true }],
    ["a manager without the panel", { ...manager, managementPanel: false }],
    ["an account where the field is absent", { ...manager, managementPanel: undefined }],
  ])("does not exist for %s, and /management is never requested", async (_label, signedIn) => {
    const { urls, port } = recordedManagement();
    await mount(signedIn, { management: port });
    await screen.findByRole("tab", { name: "Início" });

    for (const label of ["Clientes", "Vendas", "Catálogo", "Perfil", "Início"]) {
      await fireEvent.press(screen.getByRole("tab", { name: label }));
    }

    expect(screen.queryByRole("tab", { name: "Gestão" })).toBeNull();
    // Neither the panel nor a card detail (/management/detail).
    expect(urls.filter((url) => url.includes("/management/"))).toEqual([]);
    expect(urls).toEqual([]);
  });

  it("requests the panel only when the manager opens the tab, and Android Back returns to the Início", async () => {
    let back: (() => void) | undefined;
    const spy = jest.spyOn(BackHandler, "addEventListener").mockImplementation((_event, handler) => {
      back = () => void handler({} as never);
      return { remove: () => undefined };
    });
    const { urls, port } = recordedManagement();
    await mount(manager, { management: port });
    await screen.findByRole("tab", { name: "Gestão" });
    expect(urls).toEqual([]);

    await fireEvent.press(screen.getByRole("tab", { name: "Gestão" }));
    expect(await screen.findByRole("button", { name: "Tentar novamente" })).toBeTruthy();
    expect(urls).toEqual(["https://force.test/api/v1/management/month"]);

    await act(async () => {
      back?.();
    });
    await waitFor(() => expect(screen.getByRole("tab", { name: "Início" }).props.accessibilityState.selected).toBe(true));
    // Left: unmounted, nothing kept and nothing read in the background.
    expect(screen.queryByRole("button", { name: "Tentar novamente" })).toBeNull();
    expect(urls).toHaveLength(1);
    spy.mockRestore();
  });

  it("after an expired session on Gestão, a seller signing in lands on the Início", async () => {
    const load = jest.fn(async () => Promise.reject(new ApiRequestError({ status: 401, message: "expired" })));
    await mount(manager, { auth: fakeAuth({ getSession: async () => manager, login: async () => ({ ok: true, account }) }), management: { month: load } as never });
    await fireEvent.press(await screen.findByRole("tab", { name: "Gestão" }));

    await fireEvent.changeText(await screen.findByLabelText("Usuário"), "ana");
    await fireEvent.changeText(screen.getByLabelText("Senha"), "segredo-123");
    await fireEvent.press(screen.getByRole("button", { name: "Entrar" }));

    await waitFor(() => expect(screen.getByRole("tab", { name: "Início" }).props.accessibilityState.selected).toBe(true));
    expect(screen.queryByRole("tab", { name: "Gestão" })).toBeNull();
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("a restored offline session keeps the tab (the field is part of the remembered account)", async () => {
    const { port } = recordedManagement();
    const offline = {
      session: { load: async () => ({ account: manager, lastOnlineAt: new Date().toISOString() }), remember: async () => undefined, rememberOfflineMaxDays: async () => undefined, forget: async () => undefined },
      forAccount: () => null,
    } as unknown as NonNullable<AppDependencies["offline"]>;
    await mount(manager, { auth: fakeAuth({ getSession: async () => Promise.reject(new Error("offline")) }), offline, management: port });

    expect(await screen.findByRole("tab", { name: "Gestão" })).toBeTruthy();
  });
});
