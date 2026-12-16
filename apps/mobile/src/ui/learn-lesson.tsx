import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Image, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import type * as ExpoVideo from "expo-video";
import type { LearnLessonData, LearnLibrary, LearnTrackData } from "../data/learn-library";
import { colors, control, fontSize, radius, spacing } from "../theme";
import { Icon } from "./icons";
import { LearnPlayer } from "./learn-player";

type Module = LearnTrackData["modules"][number];

interface LearnLessonProps {
  readonly learn: LearnLibrary;
  readonly lesson: LearnLessonData;
  readonly module: Module;
  /** Next of the track, the first of the next module after the last of one; `undefined` at the end of the track. */
  readonly next: LearnLessonData | undefined;
  /** `null` = no player inside the app for this lesson (not downloaded, or an APK without `expo-video`). */
  readonly video: typeof ExpoVideo | null;
  readonly uri: string | null;
  readonly thumbnail: string | null;
  readonly autoPlay: boolean;
  readonly busy: boolean;
  /** The button that plays or downloads when there is no player here. */
  readonly play: ReactNode;
  readonly onToggle: () => void;
  readonly onFinished: () => void;
  readonly onOpen: (id: string, auto: boolean) => void;
  readonly onSummary: () => void;
}

/** One lesson: the video, its text and buttons, and the list of its module below. */
export function LearnLesson({ learn, lesson, module, next, video, uri, thumbnail, autoPlay, busy, play, onToggle, onFinished, onOpen, onSummary }: LearnLessonProps) {
  const [captions, setCaptions] = useState<{ text: string | null } | null>(null);
  const [ended, setEnded] = useState(false);
  const inApp = video !== null && uri !== null;
  useEffect(() => {
    if (!inApp) return;
    let alive = true;
    learn
      .captions(lesson.id)
      .catch(() => null)
      .then((text) => {
        if (alive) setCaptions({ text });
      });
    return () => {
      alive = false;
    };
  }, [learn, lesson.id, inApp]);

  // The player listeners and the countdown must not restart when the screen is drawn again.
  const latest = useRef({ onFinished, onOpen, onSummary, next });
  useEffect(() => {
    latest.current = { onFinished, onOpen, onSummary, next };
  });
  const finish = useCallback(() => {
    latest.current.onFinished();
    setEnded(true);
  }, []);
  const resume = useCallback(() => setEnded(false), []);
  const goOn = useCallback(() => {
    const { next: following, onOpen: open, onSummary: summary } = latest.current;
    if (following === undefined) summary();
    else open(following.id, true);
  }, []);

  const done = module.lessons.filter((item) => item.watched).length;
  const percent = Math.round((done / module.lessons.length) * 100);
  return (
    <ScrollView contentContainerStyle={styles.content}>
      {inApp ? (
        captions === null ? (
          <View style={styles.cover} />
        ) : (
          <LearnPlayer
            video={video}
            uri={uri}
            captions={captions.text}
            autoPlay={autoPlay}
            onEnd={finish}
            onPlay={resume}
            overlay={ended ? <EndOverlay last={next === undefined} onDone={goOn} onCancel={resume} /> : null}
          />
        )
      ) : thumbnail ? (
        <Image source={{ uri: thumbnail }} style={styles.cover} accessibilityLabel={`Capa de ${lesson.title}`} />
      ) : null}
      <Text style={styles.title} accessibilityRole="header">
        {lesson.title}
      </Text>
      {lesson.summary === "" ? null : <Text style={styles.summary}>{lesson.summary}</Text>}
      {play}
      <Pressable style={styles.button} onPress={onToggle} disabled={busy} accessibilityRole="button" accessibilityState={{ selected: lesson.watched, busy }}>
        {lesson.watched ? <Icon name="reached" color={colors.ok} size={22} /> : null}
        <Text style={styles.buttonText}>{lesson.watched ? "Assistida" : "Marcar como assistida"}</Text>
      </Pressable>
      {next === undefined ? null : (
        <Pressable style={styles.button} onPress={() => onOpen(next.id, false)} accessibilityRole="button">
          <Text style={styles.buttonText}>Próxima aula</Text>
          <Icon name="arrow" color={colors.navy} size={20} />
        </Pressable>
      )}
      <View style={styles.card}>
        <Text style={styles.module} accessibilityRole="header">
          {module.title}
        </Text>
        <Text style={styles.meta}>{`${done} de ${module.lessons.length}`}</Text>
        <View style={styles.track} accessibilityRole="progressbar" accessibilityLabel={`Progresso de ${module.title}`} accessibilityValue={{ min: 0, max: 100, now: percent }}>
          <View style={[styles.fill, { width: `${percent}%` }]} />
        </View>
        {module.lessons.map((item) => {
          const current = item.id === lesson.id;
          return (
            <Pressable
              key={item.id}
              style={[styles.row, current && styles.current]}
              onPress={() => onOpen(item.id, false)}
              accessibilityRole="button"
              accessibilityState={{ selected: current }}
              accessibilityLabel={`Aula ${item.title}${item.watched ? ", assistida" : ""}`}
            >
              <Icon name={item.watched ? "reached" : "chevronRight"} color={item.watched ? colors.ok : colors.textMuted} size={22} />
              <Text style={[styles.rowTitle, current && styles.rowTitleCurrent]}>{item.title}</Text>
              {item.durationMinutes === null ? null : <Text style={styles.meta}>{`${item.durationMinutes} min`}</Text>}
            </Pressable>
          );
        })}
      </View>
    </ScrollView>
  );
}

/** Over the video when it ends: 3, 2, 1 and the next lesson, or the end of the track and back to the summary. */
function EndOverlay({ last, onDone, onCancel }: { last: boolean; onDone: () => void; onCancel: () => void }) {
  const [seconds, setSeconds] = useState(3);
  useEffect(() => {
    const timer = setTimeout(() => (seconds === 1 ? onDone() : setSeconds(seconds - 1)), 1000);
    return () => clearTimeout(timer);
  }, [seconds, onDone]);
  return (
    <View style={styles.overlay} accessibilityLiveRegion="polite">
      <Text style={styles.overlayText}>{last ? "Trilha concluída" : `Próxima aula em ${seconds}`}</Text>
      {last ? null : (
        <Pressable style={styles.cancel} onPress={onCancel} accessibilityRole="button">
          <Text style={styles.buttonText}>Cancelar</Text>
        </Pressable>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  content: { padding: spacing.lg, gap: spacing.md },
  cover: { width: "100%", aspectRatio: 16 / 9, borderRadius: radius.md },
  title: { fontSize: fontSize.title, fontWeight: "800", color: colors.navy },
  summary: { fontSize: 18, color: colors.navy },
  button: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: spacing.sm, minHeight: control.height, borderRadius: radius.md, borderWidth: 1, borderColor: colors.navy },
  buttonText: { fontSize: 18, fontWeight: "700", color: colors.navy },
  card: { backgroundColor: colors.surface, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, padding: spacing.md, gap: spacing.xs },
  module: { fontSize: 20, fontWeight: "800", color: colors.navy },
  meta: { fontSize: fontSize.body, color: colors.textMuted },
  track: { height: 8, borderRadius: radius.pill, backgroundColor: colors.background, overflow: "hidden" },
  fill: { height: 8, backgroundColor: colors.ok },
  row: { flexDirection: "row", alignItems: "center", gap: spacing.md, minHeight: 56, paddingVertical: spacing.sm, paddingHorizontal: spacing.xs, borderTopWidth: 1, borderTopColor: colors.border },
  current: { backgroundColor: colors.background },
  rowTitle: { flex: 1, minWidth: 0, fontSize: 18, color: colors.navy },
  rowTitleCurrent: { fontWeight: "800" },
  overlay: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0, alignItems: "center", justifyContent: "center", gap: spacing.md, backgroundColor: "rgba(0,0,0,0.75)" },
  overlayText: { color: "#FFFFFF", fontSize: fontSize.title, fontWeight: "800" },
  cancel: { alignItems: "center", justifyContent: "center", minHeight: control.height, paddingHorizontal: spacing.xl, borderRadius: radius.md, backgroundColor: colors.surface },
});
