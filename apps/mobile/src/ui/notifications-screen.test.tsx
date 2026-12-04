import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import type { LocalNotification } from "@salesforce/mobile-db";
import type { NotificationsPort } from "../offline/tasks-service";
import { NotificationsScreen } from "./notifications-screen";

function note(id: string, title: string, readAt: string | null): LocalNotification {
  return { id, title, body: "Corpo", refType: "order", refId: id, createdAt: "2026-11-20T10:00:00.000Z", readAt } as LocalNotification;
}

function port(items: LocalNotification[]): NotificationsPort {
  return { list: async () => items, refresh: async () => undefined, markRead: async () => undefined } as unknown as NotificationsPort;
}

describe("NotificationsScreen — Filtro", () => {
  it("has no chips; a single 'Filtro' button opens the sheet, 'Limpar' only empties the draft and 'Aplicar' confirms", async () => {
    await render(<NotificationsScreen notifications={port([note("1", "Lida", "2026-11-21T10:00:00.000Z"), note("2", "Nova", null)])} onBack={() => undefined} onOpenTarget={() => undefined} />);
    expect(await screen.findByText("Nova")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Não lidas" })).toBeNull();
    await fireEvent.press(screen.getByRole("button", { name: "Filtro" }));
    await fireEvent.press(await screen.findByRole("radio", { name: "Exibir: Não lidas" }));
    expect(screen.getByText("Lida")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Limpar" }));
    expect(screen.getByRole("radio", { name: "Exibir: Todas" }).props.accessibilityState.checked).toBe(true);
    await fireEvent.press(screen.getByRole("radio", { name: "Exibir: Não lidas" }));
    await fireEvent.press(screen.getByRole("button", { name: "Aplicar" }));
    await waitFor(() => expect(screen.queryByText("Lida")).toBeNull());
    expect(screen.getByText("Nova")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Filtro · 1" })).toBeTruthy();
  });
});

describe("NotificationsScreen - Marcar todas como lidas", () => {
  it("shows the full label and marks every notification (no ids) as read", async () => {
    const markRead = jest.fn(async () => undefined);
    const notifications = { ...port([note("1", "Nova", null)]), markRead } as unknown as NotificationsPort;
    await render(<NotificationsScreen notifications={notifications} onBack={() => undefined} onOpenTarget={() => undefined} />);
    expect(await screen.findByText("Marcar todas como lidas")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Marcar todas como lidas" }));
    expect(markRead).toHaveBeenCalledWith();
  });
});
