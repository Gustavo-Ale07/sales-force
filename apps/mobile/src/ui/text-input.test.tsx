import { render } from "@testing-library/react-native";
import { colors } from "../theme";
import { TextInput } from "./text-input";

describe("text field", () => {
  it("selects in the brand navy, with a navy cursor and handles", async () => {
    const view = await render(<TextInput accessibilityLabel="Campo" />);
    const field = view.getByLabelText("Campo");
    expect([field.props.selectionColor, field.props.cursorColor, field.props.selectionHandleColor]).toEqual([
      expect.stringMatching(/0, 19, 105|#001369/),
      colors.navy,
      colors.navy,
    ]);
  });
});
