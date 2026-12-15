import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { colors, control, radius, spacing } from "../theme";
import { Sheet } from "./customer-filters";
import { Icon } from "./icons";
import { civilDateInSaoPaulo, formatCivilBr } from "../lib/sao-paulo-time";

/** Pure JavaScript calendar (no native module: the app is delivered by OTA). Dates travel as `YYYY-MM-DD`, civil days. */

export const MONTH_NAMES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"] as const;
export const WEEKDAY_NAMES = ["domingo", "segunda-feira", "terça-feira", "quarta-feira", "quinta-feira", "sexta-feira", "sábado"] as const;
const WEEKDAY_INITIALS = ["D", "S", "T", "Q", "Q", "S", "S"] as const;

const pad = (n: number, size = 2) => String(n).padStart(size, "0");

export function toIso(year: number, month0: number, day: number): string {
  return `${pad(year, 4)}-${pad(month0 + 1)}-${pad(day)}`;
}

/** Today's civil day in São Paulo (not the device zone), as `YYYY-MM-DD`. */
export function todayIso(now: Date = new Date()): string {
  return civilDateInSaoPaulo(now);
}

function parseIso(iso: string | null): { year: number; month0: number; day: number } | null {
  const match = iso === null ? null : /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  return match === null ? null : { year: Number(match[1]), month0: Number(match[2]) - 1, day: Number(match[3]) };
}

/** `YYYY-MM-DD` → `dd/mm/aaaa` (empty when unreadable). */
export function formatBr(iso: string | null): string {
  return formatCivilBr(iso);
}

/** The calendar cells of a month: `null` pads before day 1 (weeks start on Sunday), then 1..N. Pure civil arithmetic (UTC), independent of the device zone. */
export function monthCells(year: number, month0: number): (number | null)[] {
  const lead = new Date(Date.UTC(year, month0, 1)).getUTCDay();
  const days = new Date(Date.UTC(year, month0 + 1, 0)).getUTCDate();
  return [...Array.from({ length: lead }, () => null), ...Array.from({ length: days }, (_, index) => index + 1)];
}

export interface CalendarProps {
  readonly value: string | null;
  /** Days before this one (`YYYY-MM-DD`) are disabled. */
  readonly min?: string | null;
  readonly today?: string;
  readonly onPick: (iso: string) => void;
}

export function Calendar({ value, min = null, today = todayIso(), onPick }: CalendarProps) {
  const start = parseIso(value) ?? parseIso(min) ?? parseIso(today) ?? { year: 1970, month0: 0, day: 1 };
  const [view, setView] = useState({ year: start.year, month0: start.month0 });
  const move = (delta: number) =>
    setView((current) => {
      const next = new Date(Date.UTC(current.year, current.month0 + delta, 1));
      return { year: next.getUTCFullYear(), month0: next.getUTCMonth() };
    });
  const cells = monthCells(view.year, view.month0);
  const rows: (number | null)[][] = [];
  for (let index = 0; index < cells.length; index += 7) {
    const row = cells.slice(index, index + 7);
    while (row.length < 7) row.push(null);
    rows.push(row);
  }
  return (
    <View style={styles.calendar}>
      <View style={styles.monthRow}>
        <Pressable style={styles.nav} onPress={() => move(-1)} accessibilityRole="button" accessibilityLabel="Mês anterior">
          <Icon name="back" color={colors.navy} size={22} />
        </Pressable>
        <Text style={styles.monthTitle} accessibilityRole="header" accessibilityLiveRegion="polite">{`${MONTH_NAMES[view.month0]} de ${view.year}`}</Text>
        <Pressable style={styles.nav} onPress={() => move(1)} accessibilityRole="button" accessibilityLabel="Próximo mês">
          <View style={styles.flip}>
            <Icon name="back" color={colors.navy} size={22} />
          </View>
        </Pressable>
      </View>
      <View style={styles.week}>
        {WEEKDAY_INITIALS.map((initial, index) => (
          <View key={index} style={styles.cell} accessible accessibilityLabel={WEEKDAY_NAMES[index]}>
            <Text style={styles.weekday}>{initial}</Text>
          </View>
        ))}
      </View>
      {rows.map((row, rowIndex) => (
        <View key={rowIndex} style={styles.week}>
          {row.map((day, cellIndex) => {
            if (day === null) return <View key={cellIndex} style={styles.cell} />;
            const iso = toIso(view.year, view.month0, day);
            const disabled = min !== null && iso < min;
            const selected = iso === value;
            const isToday = iso === today;
            return (
              <Pressable
                key={cellIndex}
                style={styles.cell}
                disabled={disabled}
                onPress={() => onPick(iso)}
                accessibilityRole="button"
                accessibilityLabel={`${day} de ${MONTH_NAMES[view.month0]} de ${view.year}${isToday ? ", hoje" : ""}`}
                accessibilityState={{ selected, disabled }}
              >
                <View style={[styles.day, isToday && styles.dayToday, selected && styles.daySelected]}>
                  <Text style={[styles.dayText, disabled && styles.dayTextOff, selected && styles.dayTextSelected]}>{day}</Text>
                </View>
              </Pressable>
            );
          })}
        </View>
      ))}
    </View>
  );
}

export interface DateFieldProps {
  /** Short label above the field ("De", "Até"). */
  readonly label: string;
  /** Spoken name of the field and title of the calendar ("Data inicial"). */
  readonly accessibilityName: string;
  readonly value: string | null;
  readonly min?: string | null;
  readonly onChange: (iso: string) => void;
}

/** A tappable field that shows `dd/mm/aaaa` and opens the calendar sheet. */
export function DateField({ label, accessibilityName, value, min = null, onChange }: DateFieldProps) {
  const [open, setOpen] = useState(false);
  const shown = formatBr(value);
  return (
    <View style={styles.fieldBox}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <Pressable style={styles.field} onPress={() => setOpen(true)} accessibilityRole="button" accessibilityLabel={`${accessibilityName}: ${shown === "" ? "não escolhida" : shown}`}>
        <Text style={[styles.fieldText, shown === "" && styles.fieldPlaceholder]}>{shown === "" ? "dd/mm/aaaa" : shown}</Text>
      </Pressable>
      <Sheet visible={open} onClose={() => setOpen(false)} title={accessibilityName}>
        {open && (
          <Calendar
            value={value}
            min={min}
            onPick={(iso) => {
              onChange(iso);
              setOpen(false);
            }}
          />
        )}
      </Sheet>
    </View>
  );
}

const styles = StyleSheet.create({
  calendar: { gap: spacing.xs },
  monthRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  monthTitle: { flex: 1, textAlign: "center", fontSize: 16, fontWeight: "800", color: colors.text, textTransform: "capitalize" },
  nav: { width: control.height, height: control.height, alignItems: "center", justifyContent: "center" },
  flip: { transform: [{ rotate: "180deg" }] },
  week: { flexDirection: "row" },
  cell: { width: `${100 / 7}%`, minHeight: control.height, alignItems: "center", justifyContent: "center" },
  weekday: { fontSize: 12, fontWeight: "700", color: colors.textMuted },
  day: { width: 40, height: 40, borderRadius: radius.pill, alignItems: "center", justifyContent: "center" },
  dayToday: { borderWidth: 1.5, borderColor: colors.navy },
  daySelected: { backgroundColor: colors.navy, borderColor: colors.navy },
  dayText: { fontSize: 15, fontWeight: "600", color: colors.text },
  dayTextOff: { color: colors.border },
  dayTextSelected: { color: colors.onNavy, fontWeight: "800" },
  fieldBox: { flex: 1, gap: 2 },
  fieldLabel: { fontSize: 14, fontWeight: "700", color: colors.textMuted },
  field: { minHeight: control.heightLarge, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, paddingHorizontal: spacing.md, justifyContent: "center", backgroundColor: colors.surface },
  fieldText: { fontSize: 15, color: colors.text, fontWeight: "600" },
  fieldPlaceholder: { color: colors.textMuted, fontWeight: "400" },
});
