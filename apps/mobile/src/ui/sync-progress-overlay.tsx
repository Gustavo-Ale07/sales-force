import { useCallback, useEffect, useRef, useState } from "react";
import { AccessibilityInfo, Modal, Pressable, StatusBar, StyleSheet, Text, View } from "react-native";
import type { SyncStatus, SyncStep } from "@salesforce/mobile-db";
import { failureCode, overallFraction, sellerSteps } from "../offline/sync-steps-text";
import { loadingColors, spacing } from "../theme";
import { LoadingScreen } from "./loading-screen";
import { useReduceMotion } from "./sync-icon";
import { useErrorPopup } from "./use-error-popup";
import { useInsets } from "./use-insets";

export interface SyncProgressOverlayProps {
  readonly status: SyncStatus;
  /** Runs the full sync again (the popup's "Tentar de novo"). */
  readonly onRetry: () => void;
  /** Stops the run before the local base is swapped (the previous base stays). Absent = no cancel button. */
  readonly onCancel?: () => void;
}

/**
 * Full-screen loading of the FULL sync (login and "Sincronizar agora"): navy with the real percentage while it runs, green "Tudo pronto!"
 * at the end, then a fade that reveals the home. Every value comes from the sync pipeline's own step events; nothing here is a timer
 * except the 1 s hold of the finished screen. On failure it closes and the app's error popup explains the cause and offers "Tentar de
 * novo" (the previous base stays on the device, which the popup says).
 */
export function SyncProgressOverlay({ status, onRetry, onCancel }: SyncProgressOverlayProps) {
  const reduceMotion = useReduceMotion();
  const errors = useErrorPopup();
  const insets = useInsets();
  // A run already finished when this screen mounted is not shown again.
  const [dismissed, setDismissed] = useState<readonly SyncStep[] | null>(() => status.steps ?? null);
  const ran = useRef(false);
  const handled = useRef<readonly SyncStep[] | null>(null);
  const shown = status.steps ?? null;
  const running = status.phase === "syncing" && shown !== null;
  const failed = !running && status.failure !== null && status.failure !== undefined;
  const failedPhase = status.phase === "error" || status.phase === "offline" || status.phase === "auth_required";
  const visible = shown !== null && shown !== dismissed && (running || !(failed || failedPhase));
  const done = visible && !running;

  const retry = useCallback(() => onRetry(), [onRetry]);
  const finish = useCallback(() => {
    if (shown !== null) setDismissed(shown);
  }, [shown]);

  useEffect(() => {
    if (running) ran.current = true;
  }, [running]);

  // The run ended: announce it; a failure closes the screen and the app's popup explains the cause.
  useEffect(() => {
    if (running || shown === null || !ran.current || handled.current === shown) return;
    handled.current = shown;
    ran.current = false;
    if (!failed && !failedPhase) {
      AccessibilityInfo.announceForAccessibility?.("Sincronização concluída.");
      return;
    }
    AccessibilityInfo.announceForAccessibility?.("A sincronização não terminou.");
    errors.reportCode(failureCode(status.failure), { retry }, status.lastError ?? undefined);
  }, [running, shown, failed, failedPhase, status.failure, status.lastError, errors, retry]);

  if (!visible || shown === null) return null;
  const list = done ? sellerSteps(shown).map((step) => ({ ...step, state: "done" as const })) : sellerSteps(shown);
  const percent = done ? 100 : Math.round(overallFraction(shown) * 100);
  return (
    <Modal visible transparent={false} animationType={reduceMotion ? "none" : "fade"} statusBarTranslucent navigationBarTranslucent onRequestClose={() => undefined}>
      <StatusBar barStyle="light-content" backgroundColor={done ? loadingColors.done : loadingColors.navy} />
      <View style={styles.host} testID="sync-screen">
        <LoadingScreen percent={percent} steps={list} done={done} onDone={finish} />
        {/* Only when a previous base exists: cancelling the very first download would leave the app empty. */}
        {running && onCancel !== undefined && status.lastSyncedAt !== null && (
          <Pressable
            style={[styles.cancel, { bottom: insets.bottom + spacing.xl }]}
            onPress={onCancel}
            accessibilityRole="button"
            accessibilityLabel="Cancelar sincronização"
            testID="sync-cancel"
          >
            <Text style={styles.cancelText}>Cancelar sincronização</Text>
          </Pressable>
        )}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  host: { flex: 1, backgroundColor: loadingColors.navy },
  cancel: {
    position: "absolute",
    left: spacing.xl,
    right: spacing.xl,
    minHeight: 48,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 24,
    borderWidth: 1.5,
    borderColor: "rgba(255,255,255,0.6)",
  },
  cancelText: { color: loadingColors.onColor, fontSize: 15, fontWeight: "700" },
});
