import { useState, type ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { TextInput } from "./text-input";
import { foldText } from "../data/seller-search";
import { colors, fontSize, spacing } from "../theme";
import { Icon } from "./icons";
import { parts } from "./management-parts";

/** True when every word typed is inside one of the texts (accents and case ignored); an empty query matches everything. */
export function matchesQuery(query: string, ...texts: ReadonlyArray<string | null | undefined>): boolean {
  const words = foldText(query).split(" ").filter((word) => word !== "");
  if (words.length === 0) return true;
  const haystack = foldText(texts.filter((text): text is string => typeof text === "string").join(" "));
  return words.every((word) => haystack.includes(word));
}

/** A list title with a magnifier: tapping it turns the title into a search field (focused, filters while typing); the X brings the title back and clears. */
export function SearchableTitle({ title, query, onQuery }: { title: string; query: string; onQuery: (value: string) => void }) {
  const [open, setOpen] = useState(false);
  if (!open) {
    return (
      <View style={styles.head}>
        <Text style={parts.title} accessibilityRole="header">
          {title}
        </Text>
        <Pressable style={styles.button} onPress={() => setOpen(true)} accessibilityRole="button" accessibilityLabel={`Buscar em ${title}`} testID="searchable-title-open">
          <Icon name="search" color={colors.textMuted} size={20} />
        </Pressable>
      </View>
    );
  }
  return (
    <View style={styles.head}>
      <TextInput
        autoFocus
        value={query}
        onChangeText={onQuery}
        style={styles.input}
        placeholder="Buscar"
        placeholderTextColor={colors.textMuted}
        autoCapitalize="none"
        autoCorrect={false}
        returnKeyType="search"
        accessibilityLabel={`Buscar em ${title}`}
        testID="searchable-title-input"
      />
      <Pressable
        style={styles.button}
        onPress={() => {
          onQuery("");
          setOpen(false);
        }}
        accessibilityRole="button"
        accessibilityLabel="Fechar busca"
        testID="searchable-title-close"
      >
        <Icon name="close" color={colors.textMuted} size={20} />
      </Pressable>
    </View>
  );
}

/** List card whose title searches: `children` receives `match(...texts)` to filter the rows. */
export function SearchableListCard({ title, aside, children }: { title: string; aside?: string; children: (match: (...texts: ReadonlyArray<string | null | undefined>) => boolean) => ReactNode }) {
  const [query, setQuery] = useState("");
  return (
    <View style={[parts.card, parts.list]}>
      <View style={parts.listHead}>
        <SearchableTitle title={title} query={query} onQuery={setQuery} />
        {aside !== undefined && <Text style={parts.column}>{aside}</Text>}
      </View>
      {children((...texts) => matchesQuery(query, ...texts))}
    </View>
  );
}

const styles = StyleSheet.create({
  head: { flex: 1, flexDirection: "row", alignItems: "center", gap: spacing.sm, minHeight: 44 },
  button: { minWidth: 44, minHeight: 44, alignItems: "center", justifyContent: "center" },
  input: { flex: 1, minHeight: 44, fontSize: fontSize.body, color: colors.text, borderBottomWidth: 1, borderBottomColor: colors.border, paddingVertical: 0 },
});
