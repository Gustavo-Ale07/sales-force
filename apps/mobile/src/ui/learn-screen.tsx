import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { ActivityIndicator, Image, Linking, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { youtubeWatchUrl } from "../data/learn";
import type { LearnLessonData, LearnLibrary, LearnTrackData } from "../data/learn-library";
import { describeDataError } from "../data/errors";
import { colors, control, fontSize, radius, spacing } from "../theme";
import { useAppModal } from "./app-modal";
import { BackLink } from "./back-link";
import { Icon } from "./icons";
import { LearnPlayer } from "./learn-player";
import { inAppVideo, openInPhonePlayer } from "./learn-video";
import { Toggle, useBackStep } from "./management-parts";

const TRACK_LABEL = { seller: "Vendedor", manager: "Gerencial" } as const;
const OFFLINE_MESSAGE = "Precisa de internet para assistir";

interface LearnScreenProps {
  readonly learn: LearnLibrary;
  readonly offline: boolean;
  readonly onBack: () => void;
  readonly onUnauthenticated: () => void;
}

/** "Aprender", over the Perfil tab. Reads the phone's copy, so it works without internet; the server updates it when it can. */
export function LearnScreen({ learn, offline, onBack, onUnauthenticated }: LearnScreenProps) {
  const { tracks, files, downloading } = useSyncExternalStore(learn.subscribe, learn.snapshot);
  const [openId, setOpenId] = useState<string | null>(null);
  const [chosen, setChosen] = useState<LearnTrackData["track"]>("seller");
  const [playing, setPlaying] = useState<{ uri: string; captions: string | null } | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const modal = useAppModal();
  useBackStep(openId === null ? null : () => setOpenId(null));
  useBackStep(playing === null ? null : () => setPlaying(null));

  // The shell passes a new function on every render; it must not restart the read.
  const expired = useRef(onUnauthenticated);
  useEffect(() => {
    expired.current = onUnauthenticated;
  }, [onUnauthenticated]);

  const read = useCallback(() => {
    learn.refresh().catch((error: unknown) => {
      const info = describeDataError(error);
      if (info.kind === "unauthenticated") expired.current();
      else setFailure(info.message);
    });
  }, [learn]);
  useEffect(() => {
    if (!offline) read();
  }, [offline, read]);

  async function download(firstLessonId?: string) {
    if (offline) return modal.show({ variant: "info", title: "Sem conexão", message: "Ligue a internet e toque em Baixar aulas de novo." });
    if (!(await learn.download(firstLessonId))) {
      modal.show({ variant: "error", title: "Aulas não baixadas", message: "Confira a internet e o espaço livre do celular e toque em Baixar aulas de novo." });
    }
  }

  async function play(lesson: LearnLessonData) {
    const uri = files[lesson.id]?.video;
    if (uri) {
      try {
        if (inAppVideo() === null) await openInPhonePlayer(uri);
        else setPlaying({ uri, captions: await learn.captions(lesson.id).catch(() => null) });
      } catch {
        modal.show({ variant: "error", title: "Vídeo não abriu", message: "Instale um aplicativo de vídeo no celular e tente de novo." });
      }
      return;
    }
    if (offline) return modal.show({ variant: "info", title: "Sem conexão", message: OFFLINE_MESSAGE });
    if (lesson.videoId === null) return;
    void Linking.openURL(youtubeWatchUrl(lesson.videoId)).catch(() =>
      modal.show({ variant: "error", title: "Vídeo não abriu", message: "Confira se o YouTube ou um navegador está instalado e tente de novo." }),
    );
  }

  function toggle(lesson: LearnLessonData) {
    if (busy) return;
    setBusy(true);
    learn
      .setWatched(lesson.id, !lesson.watched)
      .catch((error: unknown) => {
        const info = describeDataError(error);
        if (info.kind === "unauthenticated") onUnauthenticated();
        else modal.show({ variant: "error", title: "Não foi possível marcar a aula", message: "Libere espaço no celular e tente de novo." });
      })
      .finally(() => setBusy(false));
  }

  const downloadButton = (primary: boolean, firstLessonId?: string) => (
    <Pressable
      style={[styles.button, primary && styles.primary]}
      onPress={() => void download(firstLessonId)}
      disabled={downloading !== null}
      accessibilityRole="button"
      accessibilityState={{ busy: downloading !== null }}
    >
      {downloading !== null ? <ActivityIndicator color={primary ? colors.surface : colors.navy} /> : null}
      <Text style={primary ? styles.primaryText : styles.buttonText}>{downloading !== null ? `Baixando ${downloading.done + 1}/${downloading.total}` : "Baixar aulas"}</Text>
    </Pressable>
  );

  function content() {
    if (tracks === null) {
      if (offline) {
        return (
          <Text style={styles.offline} accessibilityRole="alert">
            {OFFLINE_MESSAGE}
          </Text>
        );
      }
      if (failure === null) return <ActivityIndicator style={styles.spinner} color={colors.navy} accessibilityLabel="Carregando" />;
      return (
        <View accessibilityRole="alert">
          <Text style={styles.offline}>{failure}</Text>
          <Pressable
            style={styles.button}
            onPress={() => {
              setFailure(null);
              read();
            }}
            accessibilityRole="button"
          >
            <Text style={styles.buttonText}>Tentar novamente</Text>
          </Pressable>
        </View>
      );
    }
    const track = tracks.find((item) => item.track === chosen) ?? tracks[0];
    if (track === undefined) return <Text style={styles.offline}>Nenhuma aula disponível</Text>;
    const lessons = track.modules.flatMap((module) => module.lessons);
    const index = lessons.findIndex((lesson) => lesson.id === openId);
    const lesson = lessons[index];
    if (lesson !== undefined) {
      const next = lessons[index + 1];
      const local = files[lesson.id];
      const downloadable = lesson.video !== null && !local?.video;
      return (
        <ScrollView contentContainerStyle={styles.content}>
          {local?.thumbnail ? <Image source={{ uri: local.thumbnail }} style={styles.cover} accessibilityLabel={`Capa de ${lesson.title}`} /> : null}
          <Text style={styles.title} accessibilityRole="header">
            {lesson.title}
          </Text>
          {lesson.summary === "" ? null : <Text style={styles.summary}>{lesson.summary}</Text>}
          {downloadable ? (
            downloadButton(true, lesson.id)
          ) : lesson.video === null && lesson.videoId === null ? null : (
            <Pressable style={[styles.button, styles.primary]} onPress={() => void play(lesson)} accessibilityRole="button" accessibilityLabel="Assistir">
              <Text style={styles.primaryText}>Assistir</Text>
            </Pressable>
          )}
          <Pressable style={styles.button} onPress={() => toggle(lesson)} disabled={busy} accessibilityRole="button" accessibilityState={{ selected: lesson.watched, busy }}>
            {lesson.watched ? <Icon name="reached" color={colors.ok} size={22} /> : null}
            <Text style={styles.buttonText}>{lesson.watched ? "Assistida" : "Marcar como assistida"}</Text>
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
    const missing = tracks.some((item) => item.modules.some((module) => module.lessons.some((entry) => entry.video !== null && !files[entry.id]?.video)));
    return (
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.title} accessibilityRole="header">
          Aprender
        </Text>
        {missing ? downloadButton(false) : null}
        {tracks.length > 1 ? (
          <Toggle value={track.track} onChange={setChosen} options={tracks.map((item) => ({ key: item.track, label: TRACK_LABEL[item.track], count: item.modules.reduce((sum, module) => sum + module.lessons.length, 0) }))} />
        ) : null}
        {track.modules.map((module) => {
          const done = module.lessons.filter((item) => item.watched).length;
          const percent = Math.round((done / module.lessons.length) * 100);
          const total = module.lessons.reduce((sum, item) => sum + (item.durationMinutes ?? 0), 0);
          return (
            <View key={module.id} style={styles.card}>
              <Text style={styles.module} accessibilityRole="header">
                {module.title}
              </Text>
              <Text style={styles.meta}>{`${done}/${module.lessons.length}${total > 0 ? ` · ${total} min` : ""}`}</Text>
              <View style={styles.track} accessibilityRole="progressbar" accessibilityLabel={`Progresso de ${module.title}`} accessibilityValue={{ min: 0, max: 100, now: percent }}>
                <View style={[styles.fill, { width: `${percent}%` }]} />
              </View>
              {module.lessons.map((item) => {
                const local = files[item.id];
                return (
                  <Pressable
                    key={item.id}
                    style={styles.lesson}
                    onPress={() => setOpenId(item.id)}
                    accessibilityRole="button"
                    accessibilityLabel={`${item.title}${item.watched ? ", assistida" : ""}${local?.video ? ", baixada" : ""}`}
                  >
                    <Icon name={item.watched ? "reached" : "chevronRight"} color={item.watched ? colors.ok : colors.textMuted} size={24} />
                    {local?.thumbnail ? <Image source={{ uri: local.thumbnail }} style={styles.thumb} /> : null}
                    <View style={styles.lessonText}>
                      <Text style={styles.lessonTitle}>{item.title}</Text>
                      {item.summary === "" ? null : <Text style={styles.meta}>{item.summary}</Text>}
                      {item.durationMinutes === null ? null : <Text style={styles.meta}>{`${item.durationMinutes} min`}</Text>}
                    </View>
                    {local?.video ? <Icon name="downloaded" color={colors.ok} size={22} /> : null}
                  </Pressable>
                );
              })}
            </View>
          );
        })}
      </ScrollView>
    );
  }

  const video = playing === null ? null : inAppVideo();
  return (
    <View style={styles.screen}>
      {playing !== null ? (
        <BackLink label="Aula" accessibilityLabel="Voltar para a aula" onPress={() => setPlaying(null)} />
      ) : openId === null ? (
        <BackLink label="Perfil" accessibilityLabel="Voltar para Perfil" onPress={onBack} />
      ) : (
        <BackLink label="Sumário" accessibilityLabel="Voltar para o sumário" onPress={() => setOpenId(null)} />
      )}
      <View style={styles.body}>{playing !== null && video !== null ? <LearnPlayer video={video} uri={playing.uri} captions={playing.captions} /> : content()}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  body: { flex: 1 },
  spinner: { padding: spacing.xl },
  offline: { textAlign: "center", fontSize: fontSize.title, color: colors.textMuted, padding: spacing.xl },
  content: { padding: spacing.lg, gap: spacing.md },
  title: { fontSize: fontSize.title, fontWeight: "800", color: colors.navy },
  summary: { fontSize: 18, color: colors.navy },
  cover: { width: "100%", aspectRatio: 16 / 9, borderRadius: radius.md },
  thumb: { width: 72, height: 40, borderRadius: radius.md },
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
