import { act, renderHook, waitFor } from "@testing-library/react-native";
import type { ModalOptions } from "../ui/app-modal";
import type { PushPermission, PushPort } from "./push-registration";
import { usePushSetup } from "./use-push-setup";

function fakePush(permission: PushPermission) {
  const state = { permission };
  const push: PushPort & { state: typeof state } = {
    state,
    permission: jest.fn(async () => state.permission),
    register: jest.fn(async () => true),
    enable: jest.fn(async () => true),
    unregister: jest.fn(async () => undefined),
    onOpen: () => () => undefined,
  };
  return push;
}

async function setup(push: PushPort, initial: { accountId: string | null; online: boolean } = { accountId: "a1", online: true }) {
  const shown: ModalOptions[] = [];
  const show = (options: ModalOptions) => shown.push(options);
  const hook = await renderHook((props: { accountId: string | null; online: boolean }) => usePushSetup({ push, ...props, show }), { initialProps: initial });
  return { shown, hook };
}

const press = (modal: ModalOptions | undefined, label: string) => act(async () => modal?.buttons?.find((b) => b.label === label)?.onPress?.());

describe("push set-up of the signed-in account", () => {
  it("system already granted: registers without asking anything", async () => {
    const push = fakePush("granted");
    const { shown } = await setup(push);
    await waitFor(() => expect(push.register).toHaveBeenCalledTimes(1));
    expect(shown).toHaveLength(0);
    expect(push.enable).not.toHaveBeenCalled();
  });

  it("not decided: the Force dialog comes first; Ativar opens the system request", async () => {
    const push = fakePush("ask");
    const { shown } = await setup(push);
    await waitFor(() => expect(shown).toHaveLength(1));
    expect(shown[0]?.title).toBe("Avisos de pedido");
    expect(shown[0]?.buttons?.map((b) => b.label)).toEqual(["Ativar", "Agora não"]);
    expect(push.enable).not.toHaveBeenCalled();
    await press(shown[0], "Ativar");
    expect(push.enable).toHaveBeenCalledTimes(1);
  });

  it("Agora não: no system dialog and no second question in the session; next sign-in asks again; Perfil can offer it", async () => {
    const push = fakePush("ask");
    const { shown, hook } = await setup(push);
    await waitFor(() => expect(shown).toHaveLength(1));
    await press(shown[0], "Agora não");
    expect(push.enable).not.toHaveBeenCalled();
    // Connectivity flaps in the same session: not asked again.
    await hook.rerender({ accountId: "a1", online: false });
    await hook.rerender({ accountId: "a1", online: true });
    await waitFor(() => expect(push.permission).toHaveBeenCalledTimes(2));
    expect(shown).toHaveLength(1);
    expect(hook.result.current.canOffer).toBe(true);
    // Perfil offers it again on demand.
    await act(async () => hook.result.current.offer());
    expect(shown).toHaveLength(2);
    await press(shown[1], "Agora não");
    // Sign-out and next sign-in: asks again.
    await hook.rerender({ accountId: null, online: true });
    await hook.rerender({ accountId: "a2", online: true });
    await waitFor(() => expect(shown).toHaveLength(3));
  });

  it("blocked in the system settings: no dialog; Perfil explains where to turn it on", async () => {
    const push = fakePush("blocked");
    const { shown, hook } = await setup(push);
    await waitFor(() => expect(hook.result.current.canOffer).toBe(true));
    expect(shown).toHaveLength(0);
    await act(async () => hook.result.current.offer());
    expect(shown[0]?.message).toContain("configurações do aparelho");
    expect(push.enable).not.toHaveBeenCalled();
  });

  it("does nothing while signed out or offline, and without push in the build", async () => {
    const push = fakePush("granted");
    await setup(push, { accountId: null, online: true });
    await setup(push, { accountId: "a1", online: false });
    await act(async () => undefined);
    expect(push.permission).not.toHaveBeenCalled();
    const { hook } = await setup(fakePush("unavailable"));
    await act(async () => undefined);
    expect(hook.result.current.canOffer).toBe(false);
  });
});
