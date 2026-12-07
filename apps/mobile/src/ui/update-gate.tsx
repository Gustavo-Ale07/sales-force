import { useEffect, useRef, useState, type ReactNode } from "react";
import { Modal, Pressable, StyleSheet, Text, View } from "react-native";
import type { StartupCheck } from "../update/startup-check";
import { RequiredUpdateScreen } from "./required-update-screen";

export interface UpdateGateProps {
  /** Absent when this build has no update channel (development, non-Android): the gate is transparent. */
  readonly check?: () => Promise<StartupCheck>;
  readonly install: (onStatus: (text: string) => void, cancelled?: () => boolean) => Promise<string>;
  /** Stops what a dismissed update left pending (the installer must not come back). */
  readonly onDismiss?: () => void;
  readonly children: ReactNode;
}

/** Renders the app immediately; "required" replaces it with the blocking screen, "available" shows a dismissible notice over it. */
export function UpdateGate({ check, install, onDismiss, children }: UpdateGateProps) {
  const [required, setRequired] = useState<string | null>(null);
  const [available, setAvailable] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const dismissed = useRef(false);
  // "Agora não" always closes, in any step: what is running notices it and never opens the installer.
  const later = () => {
    dismissed.current = true;
    setAvailable(null);
    onDismiss?.();
  };
  const start = () => {
    if (busy) return;
    setBusy(true);
    void install((text) => { if (!dismissed.current) setStatus(text); }, () => dismissed.current)
      .then(setStatus, () => setStatus("Não foi possível baixar. Tente de novo em Perfil."))
      .finally(() => setBusy(false));
  };
  useEffect(() => {
    if (!check) return undefined;
    let active = true;
    check().then(
      (result) => {
        if (!active) return;
        if (result.kind === "required") setRequired(result.release.versionName);
        else if (result.kind === "available") setAvailable(result.release.versionName);
      },
      () => undefined,
    );
    return () => {
      active = false;
    };
  }, [check]);
  if (required !== null) return <RequiredUpdateScreen versionName={required} onInstall={install} />;
  return (
    <>
      {children}
      <Modal visible={available !== null} transparent animationType="fade" onRequestClose={later}>
        <View style={styles.backdrop}>
          <View style={styles.card}>
            <Text style={styles.title}>Nova versão do aplicativo</Text>
            <Text style={styles.body}>{status ?? `A versão ${available ?? ""} está disponível. Baixe e instale para usar a mais recente.`}</Text>
            <Pressable accessibilityRole="button" accessibilityLabel="Baixar e instalar" disabled={busy} style={styles.primary} onPress={start}>
              <Text style={styles.primaryText}>{busy ? "Aguarde…" : "Baixar e instalar"}</Text>
            </Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel="Agora não" style={styles.secondary} onPress={later}>
              <Text style={styles.secondaryText}>Agora não</Text>
            </Pressable>
          </View>
        </View>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.4)", justifyContent: "center", padding: 24 },
  card: { backgroundColor: "#fff", borderRadius: 12, padding: 20, gap: 12 },
  title: { fontSize: 18, fontWeight: "700", color: "#0f172a" },
  body: { fontSize: 15, color: "#334155" },
  primary: { backgroundColor: "#1d4ed8", borderRadius: 8, paddingVertical: 12, alignItems: "center" },
  primaryText: { color: "#fff", fontWeight: "600" },
  secondary: { paddingVertical: 10, alignItems: "center" },
  secondaryText: { color: "#475569" },
});
