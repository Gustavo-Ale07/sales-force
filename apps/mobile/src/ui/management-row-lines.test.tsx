import { render, screen } from "@testing-library/react-native";
import { Row } from "./management-parts";

const LONG = "FITA ADESIVA TRANSPARENTE REFORCADA 48MM X 100M - COR AZUL ROYAL";

describe("management Row (card detail, Produtos tab)", () => {
  it("lets a long product or customer name break in two lines instead of cutting before the color", async () => {
    await render(<Row title={LONG} subtitle={`${LONG} - cliente`} value="R$ 10,00" />);
    expect(screen.getByTestId("management-row-title").props.numberOfLines).toBe(2);
    expect(screen.getByTestId("management-row-subtitle").props.numberOfLines).toBe(2);
    expect(screen.getByText(LONG)).toBeTruthy();
  });
});
