import { act, fireEvent, screen } from "@testing-library/react-native";

async function press(element: unknown, delayMs = 60) {
  await act(async () => {
    fireEvent.press(element as never);
    await new Promise<void>((resolve) => setTimeout(() => resolve(), delayMs));
  });
}

/**
 * Test helper for the Negociação step: negotiation type, freight and carrier are mandatory (owner ruling 2026-11-12),
 * so a test that walks the wizard picks them before "Próximo". Touches only what is still empty.
 */
export async function fillMandatoryHeader(): Promise<void> {
  // The selection fields show their empty label while nothing is chosen; the sheet lists the options.
  await screen.findByLabelText("Escolher frete");
  if (screen.queryByText("Escolher tipo de negociação") !== null) {
    await press(screen.getByLabelText("Escolher tipo de negociação"));
    await press((await screen.findAllByLabelText(/^Negociação /))[0]);
  }
  if (screen.queryByText("Escolher frete") !== null) {
    await press(screen.getByLabelText("Escolher frete"));
    await press(await screen.findByLabelText("Frete CIF"));
  }
  if (screen.queryByText("Escolher transportadora") !== null) {
    await press(await screen.findByLabelText("Escolher transportadora"));
    await press((await screen.findAllByLabelText(/^Transportadora Transportes/))[0]);
  }
}
