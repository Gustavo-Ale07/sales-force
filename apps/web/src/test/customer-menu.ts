import { screen } from "@testing-library/react";
import type { UserEvent } from "@testing-library/user-event";

/** Opens the "Mais ações do cliente" menu of the customer page and picks one of its items. */
export async function openCustomerMenuItem(user: UserEvent, name: "Editar cliente" | "Trocar vendedor") {
  // Keyboard open: a pointer click on a Radix menu trigger stops opening it from the second test of a file on (jsdom only).
  (await screen.findByRole("button", { name: "Mais ações do cliente" })).focus();
  await user.keyboard("{Enter}");
  await user.click(await screen.findByRole("menuitem", { name }));
}
