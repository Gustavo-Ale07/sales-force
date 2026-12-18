import { useCallback, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import type { DaysOff } from "@salesforce/contracts";
import { describeDataError } from "../data/errors";
import type { ManagementPort } from "../data/management";
import { colors, control, radius, spacing } from "../theme";
import { useAppModal } from "./app-modal";
import { BackLink } from "./back-link";
import { DateField, WEEKDAY_NAMES } from "./date-picker";
import { Icon } from "./icons";
import { BlockView, parts } from "./management-parts";
import { useErrorPopup } from "./use-error-popup";
import { useRemote } from "./use-remote";

type Kind = DaysOff["days"][number]["kind"];

const KINDS: readonly (readonly [Kind, string])[] = [
  ["holiday", "Feriado"],
  ["vacation", "Férias"],
  ["half", "Meio período"],
];
const WORKED = "Trabalhamos neste dia";
const KIND_LABEL = { ...(Object.fromEntries(KINDS) as Record<Exclude<Kind, "worked">, string>), worked: WORKED } satisfies Record<Kind, string>;

type Entry = DaysOff["days"][number];

/** The holiday's name when there is one: on its own for an automatic holiday, with what the manager did to it otherwise. */
function entryLabel(entry: Entry): string {
  if (entry.automatic) return entry.name ?? KIND_LABEL.holiday;
  if (entry.name === null) return KIND_LABEL[entry.kind];
  return entry.kind === "worked" ? `${entry.name} · ${WORKED.toLowerCase()}` : `${KIND_LABEL[entry.kind]} · ${entry.name}`;
}
const MAX_PERIOD = 90;

/** "2026-12-25" -> "25/12/2026 · sex". */
function dayText(iso: string): string {
  const weekday = WEEKDAY_NAMES[new Date(`${iso}T00:00:00Z`).getUTCDay()]!.slice(0, 3);
  return `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)} · ${weekday}`;
}

/** Monday to Friday from `from` to `to`, inclusive; weekends are never worked. Null when the period is too long (same as the site). */
export function workDaysBetween(from: string, to: string): string[] | null {
  const days: string[] = [];
  const date = new Date(`${from}T00:00:00Z`);
  for (let length = 0; date.toISOString().slice(0, 10) <= to; length += 1) {
    if (length >= MAX_PERIOD) return null;
    const weekDay = date.getUTCDay();
    if (weekDay !== 0 && weekDay !== 6) days.push(date.toISOString().slice(0, 10));
    date.setUTCDate(date.getUTCDate() + 1);
  }
  return days;
}

/** Holidays, vacation and half days used by the management forecast. Online only; nothing is kept on the device. */
function DaysOffSection({ management, onUnauthenticated }: { management: ManagementPort; onUnauthenticated: () => void }) {
  const modal = useAppModal();
  const errors = useErrorPopup();
  const load = useCallback(() => management.daysOff(), [management]);
  const remote = useRemote(load, onUnauthenticated);
  // The answer of the last change, shown without reading again.
  const [written, setWritten] = useState<DaysOff | null>(null);
  const [kind, setKind] = useState<Kind>("holiday");
  const [from, setFrom] = useState<string | null>(null);
  const [to, setTo] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // One call per day: the server registers and audits each day on its own.
  async function save(days: readonly string[], value: Kind | null) {
    setSaving(true);
    try {
      for (const day of days) setWritten(await management.setDayOff(day, value));
      if (value !== null && value !== "worked") {
        setFrom(null);
        setTo(null);
      }
    } catch (error) {
      if (describeDataError(error).kind === "unauthenticated") onUnauthenticated();
      else {
        errors.report(error, { retry: () => void save(days, value) }, { title: "Não foi possível salvar" });
        // Part of a period may have been saved: read what the server has.
        setWritten(null);
        remote.retry();
      }
    } finally {
      setSaving(false);
    }
  }

  function register() {
    if (from === null) return;
    const days = workDaysBetween(from, to === null || to < from ? from : to);
    if (days === null) return void modal.show({ variant: "error", title: "Período muito longo", message: `Escolha até ${MAX_PERIOD} dias.` });
    if (days.length === 0) return void modal.show({ variant: "error", title: "Só há fim de semana", message: "Escolha um dia de segunda a sexta." });
    void save(days, kind);
  }

  return (
    <BlockView title="Dias sem trabalho" remote={remote}>
      {(data) => {
        // Newest first.
        const registered = [...(written ?? data).days].reverse();
        const disabled = saving || from === null;
        return (
          <View style={[parts.card, styles.card]}>
            <Text style={parts.title} accessibilityRole="header">Dias sem trabalho</Text>
            <View style={styles.kinds} accessibilityRole="radiogroup" accessibilityLabel="Tipo">
              {KINDS.map(([key, label]) => {
                const on = key === kind;
                return (
                  <Pressable key={key} style={[parts.toggleItem, on && parts.toggleOn]} onPress={() => setKind(key)} accessibilityRole="radio" accessibilityState={{ checked: on }} accessibilityLabel={label}>
                    <Text style={[parts.toggleText, on && parts.toggleTextOn]}>{label}</Text>
                  </Pressable>
                );
              })}
            </View>
            <View style={styles.dates}>
              <DateField label="De" accessibilityName="Data inicial" value={from} onChange={setFrom} />
              <DateField label="Até" accessibilityName="Data final" value={to} min={from} onChange={setTo} />
            </View>
            <Pressable style={[styles.register, disabled && styles.off]} disabled={disabled} onPress={register} accessibilityRole="button" accessibilityState={{ disabled }} accessibilityLabel="Registrar">
              <Icon name="plus" color={colors.onNavy} size={18} />
              <Text style={styles.registerText}>Registrar</Text>
            </Pressable>
            {registered.length === 0 && <Text style={parts.label}>Nenhum dia registrado</Text>}
            {registered.map((entry) => (
              <View key={entry.day} style={styles.day}>
                <Text style={styles.dayText}>{dayText(entry.day)}</Text>
                <Text style={parts.label}>{entryLabel(entry)}</Text>
                {entry.automatic ? <Text style={styles.auto}>automático</Text> : null}
                {entry.automatic ? (
                  <Pressable style={styles.act} disabled={saving} onPress={() => void save([entry.day], "worked")} accessibilityRole="button" accessibilityLabel={WORKED}>
                    <Text style={parts.label}>{WORKED}</Text>
                  </Pressable>
                ) : entry.kind === "worked" ? (
                  <Pressable style={styles.act} disabled={saving} onPress={() => void save([entry.day], null)} accessibilityRole="button" accessibilityLabel="Voltar ao feriado">
                    <Text style={parts.label}>Voltar ao feriado</Text>
                  </Pressable>
                ) : (
                  <Pressable style={styles.remove} disabled={saving} onPress={() => void save([entry.day], null)} accessibilityRole="button" accessibilityLabel={`Remover ${dayText(entry.day)}`}>
                    <Icon name="close" color={colors.textMuted} size={18} />
                  </Pressable>
                )}
              </View>
            ))}
          </View>
        );
      }}
    </BlockView>
  );
}

/** "Parâmetros" (manager with the management panel only): for now, the days without work. */
export function ManagementParametersScreen({ management, onBack, onUnauthenticated }: { management: ManagementPort; onBack: () => void; onUnauthenticated: () => void }) {
  return (
    <ScrollView contentContainerStyle={styles.content}>
      <BackLink label="Perfil" accessibilityLabel="Voltar para Perfil" onPress={onBack} />
      <Text style={styles.title} accessibilityRole="header">Parâmetros</Text>
      <DaysOffSection management={management} onUnauthenticated={onUnauthenticated} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { padding: spacing.lg, gap: spacing.md },
  title: { fontSize: 22, fontWeight: "800", color: colors.navy },
  card: { padding: spacing.lg, gap: spacing.md },
  kinds: { flexDirection: "row", gap: spacing.xs },
  dates: { flexDirection: "row", gap: spacing.sm },
  register: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: spacing.xs, minHeight: control.heightLarge, borderRadius: radius.md, backgroundColor: colors.navy },
  off: { opacity: 0.4 },
  registerText: { color: colors.onNavy, fontSize: 15, fontWeight: "800" },
  day: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: spacing.md, borderTopWidth: 1, borderTopColor: colors.border },
  dayText: { flex: 1, fontSize: 15, fontWeight: "700", color: colors.text },
  remove: { width: control.height, height: control.height, alignItems: "center", justifyContent: "center" },
  act: { minHeight: control.height, alignItems: "center", justifyContent: "center", paddingHorizontal: spacing.sm },
  auto: { fontSize: 11, textTransform: "uppercase", color: colors.textMuted, borderWidth: 1, borderColor: colors.border, borderRadius: 4, paddingHorizontal: 4 },
});
