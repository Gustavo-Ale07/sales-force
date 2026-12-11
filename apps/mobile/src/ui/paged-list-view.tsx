import { useEffect, useState, type ReactElement, type ReactNode } from "react";
import { ActivityIndicator, FlatList, Keyboard, Pressable, StyleSheet, Text, View } from "react-native";
import { TextInput } from "./text-input";
import type { Page, PageRequest } from "../data/ports";
import { usePagedList } from "../data/use-paged-list";
import { formatCount } from "../data/display-format";
import { colors, control, fontSize, radius, spacing } from "../theme";
import { Icon } from "./icons";

const SEARCH_DEBOUNCE_MS = 400;

export interface PagedListViewProps<T, R extends PageRequest = PageRequest> {
  readonly load: (request: R) => Promise<Page<T>>;
  /** Extra request fields (filters, jump offset); a change restarts the list. */
  readonly extra?: Omit<R, keyof PageRequest>;
  /** A change re-reads the loaded pages in the background, keeping rows, scroll and search (no spinner). */
  readonly quietKey?: string;
  /** Called with the applied (debounced) search text. */
  readonly onSearchChange?: (search: string) => void;
  /** Rendered between the search box and the list (filter button, chips). */
  readonly header?: ReactNode;
  /** Empty-state title while filters are active (and no search text). */
  readonly filteredEmptyText?: string;
  readonly keyOf: (item: T) => string;
  readonly renderItem: (item: T) => ReactElement;
  readonly searchLabel: string;
  /** Visible hint inside the empty search box; defaults to the label. */
  readonly searchPlaceholder?: string;
  /** Shown when the list is empty and there is no search text. */
  readonly emptyText: string;
  /** Second line of the empty state without a search (what to do about it). */
  readonly emptyHint?: string;
  /** Shown when a search text matched nothing. */
  readonly noResultText?: (search: string) => string;
  /** Second line under the no-result title; defaults to the customer wording. */
  readonly noResultHint?: string;
  /** When set, a compact header (title + count line) replaces the plain "N resultado(s)" line above the list. */
  readonly title?: string;
  /** Count line under the title; `searching` is true while a search text is applied. */
  readonly describeCount?: (total: number, searching: boolean) => string;
  readonly loadingText?: string;
  /** Drops the "N resultado(s)" line (the screen shows its own summary). */
  readonly hideCount?: boolean;
  /** Number of columns (grid mode); the list is remounted when it changes, the loaded items are kept. */
  readonly columns?: number;
  /** Re-renders the rows when something outside `renderItem`s items changes (a selection). */
  readonly extraData?: unknown;
  /** Inside the search field, at its right edge (filter icon). */
  readonly searchTrailing?: ReactNode;
  /** Beside the search field, at its right (filter button). */
  readonly searchAside?: ReactNode;
  /** Right end of the title row (three-dot menu). */
  readonly titleAction?: ReactNode;
  /** Search and header in one single card. */
  readonly singleCard?: boolean;
  readonly onUnauthenticated: () => void;
}

/** Search box + paged list with loading, empty and error states. Shared by the customers and product screens. */
export function PagedListView<T, R extends PageRequest = PageRequest>({
  load,
  extra,
  quietKey,
  onSearchChange,
  header,
  filteredEmptyText,
  keyOf,
  renderItem,
  searchLabel,
  searchPlaceholder,
  emptyText,
  emptyHint,
  noResultText,
  noResultHint = "Confira o nome, o código ou o documento.",
  title,
  describeCount,
  loadingText,
  hideCount = false,
  columns = 1,
  extraData,
  searchTrailing,
  searchAside,
  titleAction,
  singleCard = false,
  onUnauthenticated,
}: PagedListViewProps<T, R>) {
  const [text, setText] = useState("");
  const [search, setSearch] = useState("");

  useEffect(() => {
    const timer = setTimeout(() => setSearch(text.trim()), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [text]);

  useEffect(() => {
    onSearchChange?.(search);
  }, [search, onSearchChange]);

  const list = usePagedList<T, R>(load, search, onUnauthenticated, extra, quietKey);
  const searching = search !== "";

  return (
    <View style={styles.container}>
      {title !== undefined && (
        <View style={styles.titleRow}>
          <View style={styles.titleText}>
            <Text style={styles.title} accessibilityRole="header">{title}</Text>
            {describeCount !== undefined && list.status === "ready" && <Text style={styles.subtitle}>{describeCount(list.total, searching)}</Text>}
          </View>
          {titleAction}
        </View>
      )}
      <View style={[styles.topBlock, singleCard && styles.card]}>
      <View style={styles.searchRow}>
        <View style={styles.searchField}>
          <TextInput
            style={[styles.search, searchTrailing !== undefined && styles.searchWithTrailing]}
            value={text}
            onChangeText={setText}
            placeholder={searchPlaceholder ?? searchLabel}
            placeholderTextColor={colors.textMuted}
            accessibilityLabel={searchLabel}
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="search"
            {...(searchTrailing === undefined ? { clearButtonMode: "while-editing" as const } : {})}
            onSubmitEditing={() => Keyboard.dismiss()}
          />
          {/* After the input so it draws on top of it. No stacking order style here: it would escape and paint over the panels. */}
          <View style={styles.lens} pointerEvents="none" testID="search-lens">
            <Icon name="search" color={colors.textMuted} size={20} />
          </View>
          {searchTrailing !== undefined && <View style={styles.trailing}>{searchTrailing}</View>}
        </View>
        {searchAside}
      </View>

      {header}
      </View>

      {list.status === "loading" && (
        <View style={styles.centered}>
          <ActivityIndicator color={colors.navy} />
          {loadingText !== undefined && <Text style={styles.centeredText}>{loadingText}</Text>}
        </View>
      )}

      {list.status === "error" && list.error !== null && (
        <View style={styles.notice} accessibilityRole="alert">
          <Text style={styles.noticeText}>{list.error.message}</Text>
          <Pressable style={styles.retryTarget} onPress={list.reload} accessibilityRole="button" accessibilityLabel="Tentar novamente">
            <Text style={styles.retry}>Tentar novamente</Text>
          </Pressable>
        </View>
      )}

      {list.status === "ready" && (
        <FlatList
          key={`columns-${columns}`}
          numColumns={columns}
          data={list.items}
          extraData={extraData}
          keyExtractor={keyOf}
          renderItem={({ item }) => renderItem(item)}
          onEndReached={list.loadMore}
          onEndReachedThreshold={0.4}
          onRefresh={list.reload}
          refreshing={false}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          contentContainerStyle={styles.listContent}
          ListEmptyComponent={
            <View style={styles.centered}>
              <Text style={styles.emptyTitle}>{searching && noResultText !== undefined ? noResultText(search) : filteredEmptyText !== undefined ? filteredEmptyText : emptyText}</Text>
              {!searching && filteredEmptyText === undefined && emptyHint !== undefined && <Text style={styles.centeredText}>{emptyHint}</Text>}
              {searching && noResultText !== undefined && <Text style={styles.centeredText}>{noResultHint}</Text>}
            </View>
          }
          ListHeaderComponent={
            title === undefined && !hideCount && list.total > 0 ? <Text style={styles.count}>{`${formatCount(list.total)} ${list.total === 1 ? "resultado" : "resultados"}`}</Text> : null
          }
          ListFooterComponent={
            <View>
              {list.error !== null && <Text style={styles.footerError}>{list.error.message}</Text>}
              {list.loadingMore && <ActivityIndicator style={styles.spinner} color={colors.navy} />}
            </View>
          }
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, paddingHorizontal: spacing.lg, paddingTop: spacing.md, gap: spacing.sm },
  // Search and filters stay fixed over a solid background; the list scrolls under a subtle divider.
  topBlock: { gap: spacing.sm, backgroundColor: colors.background, paddingBottom: spacing.sm, borderBottomWidth: 1, borderBottomColor: colors.border },
  card: { backgroundColor: colors.surface, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, padding: spacing.md },
  titleRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.sm, minHeight: control.height },
  titleText: { flex: 1, minWidth: 0 },
  searchRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  searchField: { flex: 1, minWidth: 0, justifyContent: "center" },
  lens: { position: "absolute", left: spacing.md },
  searchWithTrailing: { paddingRight: 52 },
  trailing: { position: "absolute", right: 0, top: 0, bottom: 0, alignItems: "center", justifyContent: "center" },
  title: { fontSize: fontSize.title, fontWeight: "800", color: colors.navy },
  subtitle: { fontSize: 13, color: colors.textMuted, marginTop: 2 },
  search: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
    paddingLeft: spacing.md + 20 + spacing.sm,
    paddingRight: spacing.md,
    paddingVertical: 0,
    height: control.height,
    fontSize: 16,
    color: colors.text,
  },
  listContent: { paddingTop: spacing.sm, paddingBottom: spacing.lg },
  spinner: { marginVertical: spacing.lg },
  centered: { alignItems: "center", gap: spacing.xs, marginTop: spacing.xl, paddingHorizontal: spacing.lg },
  centeredText: { textAlign: "center", color: colors.textMuted, fontSize: 14 },
  emptyTitle: { textAlign: "center", color: colors.text, fontSize: 16, fontWeight: "700" },
  notice: { backgroundColor: colors.errorBackground, borderRadius: radius.md, padding: spacing.lg, gap: spacing.sm },
  noticeText: { color: colors.text, fontSize: 14 },
  retryTarget: { minHeight: 44, justifyContent: "center" },
  retry: { color: colors.red, fontWeight: "700", fontSize: 14 },
  count: { color: colors.textMuted, fontSize: 12, marginBottom: spacing.sm },
  footerError: { color: colors.red, fontSize: 13, paddingVertical: spacing.sm },
});
