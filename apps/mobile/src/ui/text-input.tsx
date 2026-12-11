import type { Ref } from "react";
import { Platform, TextInput as NativeTextInput, type TextInputProps } from "react-native";
import { colors } from "../theme";

export type TextInput = NativeTextInput;

/**
 * The one text field of the app: brand navy for the selection, the cursor and the handles. iOS draws the highlight
 * translucent by itself and uses the same color for the cursor.
 */
export function TextInput(props: TextInputProps & { readonly ref?: Ref<NativeTextInput> }) {
  return (
    <NativeTextInput
      selectionColor={Platform.OS === "ios" ? colors.navy : colors.selection}
      selectionHandleColor={colors.navy}
      cursorColor={colors.navy}
      {...props}
    />
  );
}
