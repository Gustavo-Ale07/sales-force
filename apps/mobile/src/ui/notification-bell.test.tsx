import { fireEvent, render, screen } from "@testing-library/react-native";
import { NotificationBell, unreadBadgeText } from "./notification-bell";

describe("NotificationBell", () => {
  it("shows the unread count as a badge and opens the notifications", async () => {
    const onPress = jest.fn();
    await render(<NotificationBell unread={3} onPress={onPress} />);
    expect(screen.getByText("3")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Abrir notificações, 3 não lidas" }));
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it("has no badge when everything was read", async () => {
    await render(<NotificationBell unread={0} onPress={jest.fn()} />);
    expect(screen.queryByTestId("header-notifications-badge")).toBeNull();
    expect(screen.getByRole("button", { name: "Abrir notificações" })).toBeTruthy();
  });

  it("caps the badge at 99+", () => {
    expect(unreadBadgeText(7)).toBe("7");
    expect(unreadBadgeText(100)).toBe("99+");
  });
});
