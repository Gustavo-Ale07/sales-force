import { useRef, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Switch, Text, View } from "react-native";
import { useErrorPopup } from "./use-error-popup";
import type { Account } from "../auth/auth-port";
import { APP_ENVIRONMENT_LABEL, APP_VERSION, PRODUCT_NAME } from "../app-info";
import { colors, radius, spacing } from "../theme";
import { roleLabel } from "./account-labels";
import { Avatar } from "./avatar";
import { Icon } from "./icons";
import { PHOTO_OFFLINE_MESSAGE, type PhotoSource, type ProfilePhotoService } from "../photo/profile-photo";
import type { AppUpdateFlow } from "../update/device-update";
import { AppModalView, useAppModal, type ModalOptions } from "./app-modal";
import { SyncPanel, type SyncViewProps } from "./sync-status";

export interface ProfileScreenProps extends SyncViewProps {
  readonly account: Account;
  /** Opens "Aprender". Absent = no such row. */
  readonly onOpenLearn?: () => void;
  /** Opens "Parâmetros" (manager with the management panel only). Absent = no such row. */
  readonly onOpenParameters?: () => void;
  /** Manual update flow (check, then download on request). Absent = no update section. */
  readonly updateFlow?: AppUpdateFlow;
  readonly onSignOut: () => void;
  /** Push is off and could be turned on: shows "Ativar avisos de pedido". Absent = no such row. */
  readonly onEnableNotifications?: () => void;
  /** "Resumo do dia às 7h", only for who sees the owner view. */
  readonly ownerDigest?: { readonly enabled: boolean; readonly save: (enabled: boolean) => Promise<void> };
  /** Orders and customers of this account not yet sent (outbox + queue). Absent = falls back to the sync counters. */
  readonly loadUnsent?: () => Promise<number>;
  /** Profile photo: the file to show and the service behind "Trocar foto" / "Remover foto". Absent = initials only. */
  readonly photo?: { readonly service: ProfilePhotoService; readonly uri: string | null; readonly onChanged: (version: string | null) => void };
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <View style={styles.section}>
      <Text style={styles.sectionTitle} accessibilityRole="header">{title}</Text>
      <View style={styles.card}>{children}</View>
    </View>
  );
}

function InfoRow({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.row}>
      <Text style={styles.rowLabel}>{label}</Text>
      <Text style={styles.rowValue}>{value}</Text>
    </View>
  );
}

export function ProfileScreen({ account, onOpenLearn, onOpenParameters, updateFlow, onSignOut, onEnableNotifications, ownerDigest, loadUnsent, photo, ...sync }: ProfileScreenProps) {
  const modal = useAppModal();
  const errors = useErrorPopup();
  /** The value being saved; null when nothing is. */
  const [digestSaving, setDigestSaving] = useState<boolean | null>(null);
  function saveDigest(enabled: boolean) {
    if (ownerDigest === undefined) return;
    setDigestSaving(enabled);
    void ownerDigest
      .save(enabled)
      .catch((error: unknown) => errors.report(error, { retry: () => saveDigest(enabled) }, { title: "Não foi possível mudar o aviso" }))
      .finally(() => setDigestSaving(null));
  }
  const [photoBusy, setPhotoBusy] = useState(false);
  const offline = sync.connectivity === "offline";

  function runPhoto(work: () => ReturnType<ProfilePhotoService["change"]>) {
    if (photo === undefined || photoBusy) return;
    setPhotoBusy(true);
    void work()
      .then((result) => {
        if (result.ok) photo.onChanged(result.version);
        else if (result.cancelled !== true) modal.show({ variant: "error", title: "Foto não alterada", message: result.message });
      })
      .finally(() => setPhotoBusy(false));
  }

  function changePhoto() {
    if (photo === undefined || photoBusy) return;
    if (offline) {
      modal.show({ variant: "info", title: "Sem conexão", message: PHOTO_OFFLINE_MESSAGE });
      return;
    }
    const choose = (source: PhotoSource) => runPhoto(() => photo.service.change(source));
    modal.show({
      variant: "confirm",
      title: "Trocar foto",
      buttons: [
        { label: "Tirar foto", role: "primary", onPress: () => choose("camera") },
        { label: "Escolher da galeria", role: "secondary", onPress: () => choose("gallery") },
        { label: "Cancelar", role: "cancel" },
      ],
    });
  }

  async function removePhoto() {
    if (photo === undefined || photoBusy) return;
    if (offline) {
      modal.show({ variant: "info", title: "Sem conexão", message: PHOTO_OFFLINE_MESSAGE });
      return;
    }
    const confirmed = await modal.confirm({ title: "Remover foto", confirmLabel: "Remover", destructive: true });
    if (confirmed) runPhoto(() => photo.service.remove());
  }
  const [updating, setUpdating] = useState(false);
  const [updateDialog, setUpdateDialog] = useState<{ readonly key: number; readonly options: ModalOptions } | null>(null);
  const dialogKey = useRef(0);
  const openDialog = (options: ModalOptions) => {
    dialogKey.current += 1;
    setUpdateDialog({ key: dialogKey.current, options });
  };

  async function checkUpdate() {
    if (!updateFlow || updating) return;
    setUpdating(true);
    setUpdateDialog(null);
    try {
      const result = await updateFlow.check();
      if (result === "available") {
        openDialog({
          variant: "confirm",
          title: "Nova versão disponível",
          message: "Baixe agora para usar a versão mais recente.",
          buttons: [
            { label: "Baixar", role: "primary", onPress: () => void downloadUpdate() },
            { label: "Agora não", role: "cancel" },
          ],
        });
      } else if (result === "apk") {
        openDialog({
          variant: "confirm",
          title: "Nova versão do aplicativo disponível",
          message: "Há um novo instalador (APK). Baixe e instale para continuar com a versão mais recente.",
          buttons: [
            { label: "Baixar APK", role: "primary", onPress: () => void downloadApk() },
            { label: "Agora não", role: "cancel" },
          ],
        });
      } else if (result === "none") {
        openDialog({ variant: "info", title: "O app está na versão mais recente", buttons: [{ label: "Ok", role: "primary" }] });
      } else {
        openDialog({
          variant: "error",
          title: "Não foi possível verificar",
          message: result === "offline" ? "Sem conexão com a internet." : "Tente de novo em instantes.",
          buttons: [
            { label: "Tentar de novo", role: "primary", onPress: () => void checkUpdate() },
            { label: "Fechar", role: "cancel" },
          ],
        });
      }
    } finally {
      setUpdating(false);
    }
  }

  async function downloadApk() {
    if (!updateFlow) return;
    setUpdating(true);
    openDialog({ variant: "info", title: "Baixando…", message: "Ao terminar, o Android abre o instalador.", busy: true, buttons: [] });
    try {
      const result = await updateFlow.downloadApk();
      if (result === "installer") {
        setUpdateDialog(null);
        return;
      }
      openDialog({
        variant: "error",
        title: "Não foi possível baixar",
        message: result === "offline" ? "Sem conexão com a internet." : "Tente de novo em instantes.",
        buttons: [
          { label: "Tentar de novo", role: "primary", onPress: () => void downloadApk() },
          { label: "Fechar", role: "cancel" },
        ],
      });
    } finally {
      setUpdating(false);
    }
  }

  async function downloadUpdate() {
    if (!updateFlow) return;
    setUpdating(true);
    openDialog({ variant: "info", title: "Baixando…", message: "O app reinicia sozinho ao terminar.", busy: true, buttons: [] });
    try {
      const result = await updateFlow.download();
      if (result === "reloading") return;
      openDialog({
        variant: "error",
        title: "Não foi possível baixar",
        message: result === "offline" ? "Sem conexão com a internet." : "Tente de novo em instantes.",
        buttons: [
          { label: "Tentar de novo", role: "primary", onPress: () => void downloadUpdate() },
          { label: "Fechar", role: "cancel" },
        ],
      });
    } finally {
      setUpdating(false);
    }
  }

  async function confirmSignOut() {
    let unsent = sync.status.pending + sync.status.needsAttention;
    if (loadUnsent !== undefined) {
      try {
        unsent = await loadUnsent();
      } catch {
        // Unknown count: keep the counters, which only err on the side of warning.
      }
    }
    const confirmed = await modal.confirm({
      title: "Sair do Force",
      message:
        unsent > 0
          ? `Há ${unsent} ${unsent === 1 ? "item ainda não enviado" : "itens ainda não enviados"} neste aparelho. Eles continuam salvos, só para esta conta, e serão enviados quando você entrar de novo e sincronizar.`
          : "Os dados baixados (clientes, produtos e preços) serão apagados deste aparelho. Entre de novo para baixá-los.",
      confirmLabel: "Sair",
      destructive: true,
    });
    if (confirmed) onSignOut();
  }

  return (
    <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <View style={styles.identity}>
        {photo !== undefined && photo.service.canChange ? (
          <Pressable onPress={changePhoto} disabled={photoBusy} accessible={false} testID="profile-avatar" style={photoBusy ? styles.avatarBusy : undefined}>
            <Avatar name={account.displayName} size={72} uri={photo.uri} />
          </Pressable>
        ) : (
          <Avatar name={account.displayName} size={72} uri={photo?.uri ?? null} />
        )}
        {photo !== undefined && (
          <View style={styles.photoActions}>
            {photo.service.canChange && (
              <Pressable style={styles.photoButton} onPress={changePhoto} disabled={photoBusy} accessibilityRole="button" accessibilityLabel="Trocar foto">
                <Text style={styles.linkText}>Trocar foto</Text>
              </Pressable>
            )}
            {account.photoVersion != null && (
              <Pressable style={styles.photoButton} onPress={() => void removePhoto()} disabled={photoBusy} accessibilityRole="button" accessibilityLabel="Remover foto">
                <Text style={styles.removeText}>Remover foto</Text>
              </Pressable>
            )}
          </View>
        )}
        <Text style={styles.name}>{account.displayName}</Text>
        <Text style={styles.role}>{roleLabel(account)}</Text>
      </View>

      {onOpenLearn === undefined ? null : (
        <Pressable style={styles.learnRow} onPress={onOpenLearn} accessibilityRole="button" accessibilityLabel="Aprender">
          <Icon name="learn" color={colors.navy} size={24} />
          <Text style={styles.learnText}>Aprender</Text>
          <Icon name="chevronRight" color={colors.navy} size={20} />
        </Pressable>
      )}

      {onOpenParameters === undefined ? null : (
        <Pressable style={styles.learnRow} onPress={onOpenParameters} accessibilityRole="button" accessibilityLabel="Parâmetros">
          <Icon name="filter" color={colors.navy} size={24} />
          <Text style={styles.learnText}>Parâmetros</Text>
          <Icon name="chevronRight" color={colors.navy} size={20} />
        </Pressable>
      )}

      <Section title="Minha conta">
        <InfoRow label="Usuário" value={account.username} />
      </Section>

      <Section title="Sincronização">
        <SyncPanel {...sync} />
      </Section>

      {(onEnableNotifications !== undefined || ownerDigest !== undefined) && (
        <Section title="Avisos">
          {onEnableNotifications !== undefined && (
            <Pressable style={styles.link} onPress={onEnableNotifications} accessibilityRole="button" accessibilityLabel="Ativar avisos de pedido">
              <Text style={styles.linkText}>Ativar avisos de pedido</Text>
            </Pressable>
          )}
          {ownerDigest !== undefined && (
            <View style={styles.link}>
              <Text style={styles.linkText}>Resumo do dia às 7h</Text>
              <Switch
                value={digestSaving ?? ownerDigest.enabled}
                onValueChange={saveDigest}
                disabled={digestSaving !== null}
                trackColor={{ true: colors.navy }}
                accessibilityLabel="Resumo do dia às 7h"
              />
            </View>
          )}
        </Section>
      )}
      {updateFlow !== undefined && (
        <Section title="Atualização">
          <Pressable style={styles.link} onPress={() => void checkUpdate()} disabled={updating} accessibilityRole="button" accessibilityLabel="Verificar atualização do aplicativo">
            <Text style={styles.linkText}>{updating ? "Verificando…" : "Verificar atualização"}</Text>
          </Pressable>
        </Section>
      )}
      {updateDialog !== null && <AppModalView key={updateDialog.key} options={updateDialog.options} onClose={() => setUpdateDialog((current) => (current?.key === updateDialog.key ? null : current))} />}

      <Section title="Sobre">
        <InfoRow label="Aplicativo" value={PRODUCT_NAME} />
        <InfoRow label="Versão" value={APP_VERSION} />
        {APP_ENVIRONMENT_LABEL !== null && <InfoRow label="Ambiente" value={APP_ENVIRONMENT_LABEL} />}
      </Section>

      <Pressable style={styles.signOut} onPress={() => void confirmSignOut()} accessibilityRole="button" accessibilityLabel="Sair">
        <Text style={styles.signOutText}>Sair</Text>
      </Pressable>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  learnRow: { flexDirection: "row", alignItems: "center", gap: spacing.md, minHeight: 56, paddingHorizontal: spacing.lg, borderRadius: radius.md, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
  learnText: { flex: 1, fontSize: 18, fontWeight: "700", color: colors.navy },
  content: { padding: spacing.lg, gap: spacing.lg },
  identity: { alignItems: "center", gap: spacing.xs },
  avatarBusy: { opacity: 0.5 },
  photoActions: { flexDirection: "row", gap: spacing.lg, marginBottom: spacing.xs },
  photoButton: { minHeight: 44, justifyContent: "center", paddingHorizontal: spacing.sm },
  removeText: { fontSize: 15, fontWeight: "600", color: colors.red },
  name: { fontSize: 20, fontWeight: "800", color: colors.text },
  role: { fontSize: 14, color: colors.textMuted },
  section: { gap: spacing.sm },
  sectionTitle: { fontSize: 13, fontWeight: "800", color: colors.textMuted, textTransform: "uppercase", letterSpacing: 0.5 },
  card: { backgroundColor: colors.surface, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, padding: spacing.lg, gap: spacing.sm },
  row: { flexDirection: "row", justifyContent: "space-between", gap: spacing.md },
  rowLabel: { fontSize: 14, color: colors.textMuted },
  rowValue: { fontSize: 14, fontWeight: "700", color: colors.text, flexShrink: 1, textAlign: "right" },
  muted: { fontSize: 14, color: colors.textMuted },
  link: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", minHeight: 44 },
  linkText: { fontSize: 15, fontWeight: "600", color: colors.navy },
  linkHint: { fontSize: 14, color: colors.textMuted },
  signOut: { borderWidth: 1, borderColor: colors.red, borderRadius: radius.md, minHeight: 48, alignItems: "center", justifyContent: "center", marginBottom: spacing.lg },
  signOutText: { color: colors.red, fontSize: 15, fontWeight: "800" },
});
