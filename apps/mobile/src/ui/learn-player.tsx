import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import type * as ExpoVideo from "expo-video";
import { cueAt, parseVtt } from "../data/learn-captions";
import { colors, control, radius, spacing } from "../theme";

interface LearnPlayerProps {
  readonly video: typeof ExpoVideo;
  readonly uri: string;
  /** Downloaded .vtt text; `null` = no captions, no toggle. */
  readonly captions: string | null;
  /** Came from the previous lesson: starts by itself. */
  readonly autoPlay: boolean;
  readonly onEnd: () => void;
  readonly onPlay: () => void;
  /** Drawn over the video. */
  readonly overlay: ReactNode;
}

export function LearnPlayer({ video, uri, captions, autoPlay, onEnd, onPlay, overlay }: LearnPlayerProps) {
  const { useVideoPlayer, VideoView } = video;
  const player = useVideoPlayer(uri, (created) => {
    created.timeUpdateEventInterval = 0.25;
    if (autoPlay) created.play();
  });
  const [on, setOn] = useState(false);
  const [time, setTime] = useState(0);
  const cues = useMemo(() => (captions === null ? [] : parseVtt(captions)), [captions]);
  useEffect(() => {
    const subscription = player.addListener("timeUpdate", (event) => setTime(event.currentTime));
    return () => subscription.remove();
  }, [player]);
  useEffect(() => {
    const ended = player.addListener("playToEnd", onEnd);
    const playing = player.addListener("playingChange", (event) => {
      if (event.isPlaying) onPlay();
    });
    return () => {
      ended.remove();
      playing.remove();
    };
  }, [player, onEnd, onPlay]);
  const cue = on ? cueAt(cues, time) : null;
  return (
    <View style={styles.screen}>
      <View style={styles.stage}>
        {/* The native full screen would cover the captions drawn here. */}
        <VideoView player={player} style={styles.video} nativeControls contentFit="contain" fullscreenOptions={{ enable: false }} />
        {cue === null ? null : (
          <View style={styles.cueBox} pointerEvents="none">
            <Text style={styles.cue}>{cue}</Text>
          </View>
        )}
        {overlay}
      </View>
      {cues.length === 0 ? null : (
        <Pressable style={[styles.toggle, on && styles.toggleOn]} onPress={() => setOn(!on)} accessibilityRole="switch" accessibilityState={{ checked: on }}>
          <Text style={[styles.toggleText, on && styles.toggleTextOn]}>Legenda</Text>
        </Pressable>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { gap: spacing.md },
  stage: { width: "100%", aspectRatio: 16 / 9, backgroundColor: "#000000", borderRadius: radius.md, overflow: "hidden" },
  video: { flex: 1 },
  cueBox: { position: "absolute", left: spacing.sm, right: spacing.sm, bottom: 72, alignItems: "center" },
  cue: { color: "#FFFFFF", backgroundColor: "rgba(0,0,0,0.75)", fontSize: 18, textAlign: "center", paddingHorizontal: spacing.sm, paddingVertical: 2 },
  toggle: { alignItems: "center", justifyContent: "center", minHeight: control.height, borderRadius: radius.md, borderWidth: 1, borderColor: colors.navy },
  toggleOn: { backgroundColor: colors.navy },
  toggleText: { fontSize: 18, fontWeight: "700", color: colors.navy },
  toggleTextOn: { color: colors.surface },
});
