import { useCallback, useState } from "react";
import { Linking, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import type { LearnTracks } from "@salesforce/contracts";
import { youtubeWatchUrl, type LearnPort } from "../data/learn";
import { describeDataError } from "../data/errors";
import { colors, control, fontSize, radius, spacing } from "../theme";
import { useAppModal } from "./app-modal";
import { BackLink } from "./back-link";
import { Icon } from "./icons";
import { RemoteView, Toggle, useBackStep } from "./management-parts";
import { useRemote } from "./use-remote";

type Track = LearnTracks["tracks"][number];
type Lesson = Track["modules"][number]["lessons"][number];

const TRACK_LABEL = { seller: "Vendedor", manager: "Gerencial" } as const;
const OFFLINE_MESSAGE = "Precisa de internet para assistir";

interface LearnScreenProps {
  readonly learn: LearnPort;
  readonly offline: boolean;
  readonly onBack: () => void;
  readonly onUnauthenticated: () => void;
}

/** "Aprender", over the Perfil tab. Online only; what was read lives in this component and is gone when it closes. */
export function LearnScreen({ learn, offline, onBack, onUnauthenticated }: LearnScreenProps) {
  const load = useCallback(() => learn.tracks(), [learn]);
  const remote = useRemote(load, onUnauthenticated);
  const [openId, setOpenId] = useState<string | null>(null);
  const [chosen, setChosen] = useState<Track["track"]>("seller");
  /** Marks made here, over the answer already read. */
  const [marks, setMarks] = useState<Readonly<Record<string, boolean>>>({});
  const [busy, setBusy] = useState(false);
  const modal = useAppModal();
  useBackStep(openId === null ? null : () => setOpenId(null));

  const watched = (lesson: Lesson) => marks[lesson.id] ?? lesson.watched;

  const warnOffline = () => modal.show({ variant: "info", title: "Sem conexão", message: OFFLINE_MESSAGE });

  function watch(lesson: Lesson) {
    if (offline) return warnOffline();
    void Linking.openURL(youtubeWatchUrl(lesson.videoId)).catch(() =>
      modal.show({ variant: "error", title: "Vídeo não abriu", message: "Confira se o YouTube ou um navegador está instalado e tente de novo." }),
    );
  }

  function toggle(lesson: Lesson) {
    if (busy) return;
    if (offline) return warnOffline();
    const next = !watched(lesson);
    setBusy(true);
    learn
      .setWatched(lesson.id, next)
      .then(() => setMarks((current) => ({ ...current, [lesson.id]: next })))
      .catch((failure: unknown) => {
        const info = describeDataError(failure);
        if (info.kind === "unauthenticated") onUnauthenticated();
        else modal.show({ variant: "error", title: "Não foi possível marcar a aula", message: info.message });
      })
      .finally(() => setBusy(false));
  }

  return (
    <View style={styles.screen}>
      {openId === null ? (
        <BackLink label="Perfil" accessibilityLabel="Voltar para Perfil" onPress={onBack} />
      ) : (
        <BackLink label="Sumário" accessibilityLabel="Voltar para o sumário" onPress={() => setOpenId(null)} />
      )}
      {offline && remote.data === null ? (
        <Text style={styles.offline} accessibilityRole="alert">
          {OFFLINE_MESSAGE}
        </Text>
      ) : (
        <View style={styles.body}>
          <RemoteView remote={remote}>
            {(data) => {
              const track = data.tracks.find((item) => item.track === chosen) ?? data.tracks[0];
              if (track === undefined) return <Text style={styles.offline}>Nenhuma aula disponível</Text>;
              const lessons = track.modules.flatMap((module) => module.lessons);
              const index = lessons.findIndex((lesson) => lesson.id === openId);
              const lesson = lessons[index];
              if (lesson !== undefined) {
                const next = lessons[index + 1];
                return (
                  <ScrollView contentContainerStyle={styles.content}>
                    <Text style={styles.title} accessibilityRole="header">
                      {lesson.title}
                    </Text>
                    {lesson.summary === "" ? null : <Text style={styles.summary}>{lesson.summary}</Text>}
                    <Pressable style={[styles.button, styles.primary]} onPress={() => watch(lesson)} accessibilityRole="button" accessibilityLabel="Assistir">
                      <Text style={styles.primaryText}>Assistir</Text>
                    </Pressable>
                    <Pressable style={styles.button} onPress={() => toggle(lesson)} disabled={busy} accessibilityRole="button" accessibilityState={{ selected: watched(lesson), busy }}>
                      {watched(lesson) ? <Icon name="reached" color={colors.ok} size={22} /> : null}
                      <Text style={styles.buttonText}>{watched(lesson) ? "Assistida" : "Marcar como assistida"}</Text>
                    </Pressable>
                    {next === undefined ? null : (
                      <Pressable style={styles.button} onPress={() => setOpenId(next.id)} accessibilityRole="button">
                        <Text style={styles.buttonText}>Próxima aula</Text>
                        <Icon name="arrow" color={colors.navy} size={20} />
                      </Pressable>
                    )}
                  </ScrollView>
                );
              }
              return (
                <ScrollView contentContainerStyle={styles.content}>
                  <Text style={styles.title} accessibilityRole="header">
                    Aprender
                  </Text>
                  {data.tracks.length > 1 ? (
                    <Toggle value={track.track} onChange={setChosen} options={data.tracks.map((item) => ({ key: item.track, label: TRACK_LABEL[item.track], count: item.modules.reduce((sum, module) => sum + module.lessons.length, 0) }))} />
                  ) : null}
                  {track.modules.map((module) => {
                    const done = module.lessons.filter(watched).length;
                    const percent = Math.round((done / module.lessons.length) * 100);
                    const total = module.lessons.reduce((sum, item) => sum + (item.durationMinutes ?? 0), 0);
                    return (
                      <View key={module.id} style={styles.card}>
                        <Text style={styles.module} accessibilityRole="header">
                          {module.title}
                        </Text>
                        <Text style={styles.meta}>{`${done}/${module.lessons.length}${total > 0 ? ` · ${total} min` : ""}`}</Text>
                        <View
                          style={styles.track}
                          accessibilityRole="progressbar"
                          accessibilityLabel={`Progresso de ${module.title}`}
                          accessibilityValue={{ min: 0, max: 100, now: percent }}
                        >
                          <View style={[styles.fill, { width: `${percent}%` }]} />
                        </View>
                        {module.lessons.map((item) => (
                          <Pressable key={item.id} style={styles.lesson} onPress={() => setOpenId(item.id)} accessibilityRole="button" accessibilityLabel={`${item.title}${watched(item) ? ", assistida" : ""}`}>
                            <Icon name={watched(item) ? "reached" : "chevronRight"} color={watched(item) ? colors.ok : colors.textMuted} size={24} />
                            <View style={styles.lessonText}>
                              <Text style={styles.lessonTitle}>{item.title}</Text>
                              {item.summary === "" ? null : <Text style={styles.meta}>{item.summary}</Text>}
                              {item.durationMinutes === null ? null : <Text style={styles.meta}>{`${item.durationMinutes} min`}</Text>}
                            </View>
                          </Pressable>
                        ))}
                      </View>
                    );
                  })}
                </ScrollView>
              );
            }}
          </RemoteView>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  body: { flex: 1 },
  offline: { textAlign: "center", fontSize: fontSize.title, color: colors.textMuted, padding: spacing.xl },
  content: { padding: spacing.lg, gap: spacing.md },
  title: { fontSize: fontSize.title, fontWeight: "800", color: colors.navy },
  summary: { fontSize: 18, color: colors.navy },
  card: { backgroundColor: colors.surface, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, padding: spacing.md, gap: spacing.xs },
  module: { fontSize: 20, fontWeight: "800", color: colors.navy },
  meta: { fontSize: fontSize.body, color: colors.textMuted },
  track: { height: 8, borderRadius: radius.pill, backgroundColor: colors.background, overflow: "hidden" },
  fill: { height: 8, backgroundColor: colors.ok },
  lesson: { flexDirection: "row", alignItems: "center", gap: spacing.md, minHeight: 56, paddingVertical: spacing.sm, borderTopWidth: 1, borderTopColor: colors.border },
  lessonText: { flex: 1, minWidth: 0 },
  lessonTitle: { fontSize: 18, fontWeight: "700", color: colors.navy },
  button: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: spacing.sm, minHeight: control.height, borderRadius: radius.md, borderWidth: 1, borderColor: colors.navy },
  primary: { backgroundColor: colors.navy },
  primaryText: { fontSize: 18, fontWeight: "800", color: colors.surface },
  buttonText: { fontSize: 18, fontWeight: "700", color: colors.navy },
});
