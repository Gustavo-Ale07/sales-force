import { useCallback, useEffect, useRef, useState } from "react";
import type { ModalOptions } from "../ui/app-modal";
import type { PushPermission, PushPort } from "./push-registration";

/**
 * Push set-up of the signed-in account (owner 2026-12-03: notification with the app closed for order stages).
 *
 * - System permission already granted: the device token is registered without asking anything.
 * - Not decided yet: the Force's own dialog explains first; "Ativar" opens the system dialog, "Agora não" is remembered and the
 *   question is NOT repeated in this session. It is offered again at the next sign-in, or any time from Perfil ("Ativar avisos").
 * - Blocked in the system settings: nothing is asked; Perfil explains where to turn it on.
 */
export interface PushSetupOptions {
  readonly push: PushPort | undefined;
  /** The signed-in account id with its services ready; `null` while signed out. */
  readonly accountId: string | null;
  readonly online: boolean;
  readonly show: (options: ModalOptions) => void;
}

export interface PushSetup {
  /** Perfil shows "Ativar avisos" while push is off and could be turned on. */
  readonly canOffer: boolean;
  /** Opens the Force dialog now (Perfil); a blocked permission explains the device settings instead. */
  readonly offer: () => void;
}

export function usePushSetup({ push, accountId, online, show }: PushSetupOptions): PushSetup {
  const [permission, setPermission] = useState<PushPermission>("unavailable");
  /** "Agora não" in this session. Cleared on sign-out, so the next sign-in asks again. */
  const dismissed = useRef(false);
  const prompting = useRef(false);

  useEffect(() => {
    if (accountId === null) {
      dismissed.current = false;
      prompting.current = false;
    }
  }, [accountId]);

  const ask = useCallback(() => {
    if (push === undefined || prompting.current) return;
    prompting.current = true;
    show({
      variant: "confirm",
      title: "Avisos de pedido",
      message: "Quer ser avisado quando um pedido mudar de etapa, mesmo com o aplicativo fechado?",
      buttons: [
        {
          label: "Ativar",
          role: "primary",
          onPress: () => {
            prompting.current = false;
            void push.enable().then((on) => setPermission(on ? "granted" : "blocked"));
          },
        },
        {
          label: "Agora não",
          role: "cancel",
          onPress: () => {
            prompting.current = false;
            dismissed.current = true;
          },
        },
      ],
    });
  }, [push, show]);

  useEffect(() => {
    if (push === undefined || accountId === null || !online) return undefined;
    let current = true;
    void push.permission().then(async (state) => {
      if (!current) return;
      setPermission(state);
      if (state === "granted") await push.register();
      else if (state === "ask" && !dismissed.current) ask();
    });
    return () => {
      current = false;
    };
  }, [push, accountId, online, ask]);

  const offer = useCallback(() => {
    if (push === undefined) return;
    if (permission === "blocked") {
      show({ title: "Avisos desativados", message: "Ative as notificações do Force nas configurações do aparelho para receber os avisos de pedido." });
      return;
    }
    dismissed.current = false;
    ask();
  }, [push, permission, show, ask]);

  return { canOffer: push !== undefined && (permission === "ask" || permission === "blocked"), offer };
}
