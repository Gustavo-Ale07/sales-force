import { useEffect, useRef, useState } from "react";
import { ScrollView, Text, View } from "react-native";
import { formatCount } from "../data/display-format";
import { ApiRequestError } from "../data/api";
import type { SellerChoice } from "../data/customer-form";
import { followBatch, undoableCodes, type SellerChangeBatch, type SellerChangePort } from "../data/seller-change";
import { newClientRequestId } from "../lib/uuid";
import { Banner, FormButton, FormFrame, formStyles } from "./customer-form-parts";
import { SellerPicker } from "./seller-picker";

export interface SellerChangeScreenProps {
  /** One customer (the ficha) or the selection of the list. */
  readonly customers: readonly { readonly code: number; readonly name: string }[];
  readonly port: SellerChangePort;
  readonly loadSellers: () => Promise<readonly SellerChoice[]>;
  readonly onClose: () => void;
  /** The ERP confirmed at least one customer: the lists and the ficha reload. */
  readonly onChanged?: () => void;
  readonly newId?: () => string;
  readonly wait?: (ms: number) => Promise<void>;
}

/** Text of a failure: network and server answers, never a raw error. */
export function describeSellerChangeError(error: unknown): string {
  if (error instanceof ApiRequestError) {
    if (error.status === 0) return "Sem conexão com o servidor. Nada foi alterado.";
    if (error.status === 403) return "Sem permissão para trocar o vendedor.";
  }
  return "Não foi possível trocar o vendedor. Tente novamente.";
}

export function SellerChangeScreen({ customers, port, loadSellers, onClose, onChanged, newId = newClientRequestId, wait }: SellerChangeScreenProps) {
  const [sellers, setSellers] = useState<readonly SellerChoice[]>([]);
  const [sellerCode, setSellerCode] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [batch, setBatch] = useState<SellerChangeBatch | null>(null);
  const requestId = useRef<string | null>(null);

  useEffect(() => {
    let current = true;
    void loadSellers().then((found) => current && setSellers(found)).catch((error) => current && setFailure(describeSellerChangeError(error)));
    return () => {
      current = false;
    };
  }, [loadSellers]);

  const run = async (start: () => Promise<SellerChangeBatch>) => {
    setBusy(true);
    setFailure(null);
    try {
      const first = await start();
      setBatch(first);
      const settled = await followBatch(port, first, { onUpdate: setBatch, ...(wait === undefined ? {} : { wait }) });
      setBatch(settled);
      if (settled.sent > 0) onChanged?.();
    } catch (error) {
      setFailure(describeSellerChangeError(error));
    } finally {
      setBusy(false);
    }
  };

  const submit = () => {
    if (sellerCode === null || busy) return;
    requestId.current ??= newId();
    void run(() => port.change(requestId.current as string, customers.map((customer) => customer.code), sellerCode));
  };

  const undo = () => {
    if (batch === null || busy) return;
    const codes = undoableCodes(batch);
    if (codes.length === 0) return;
    void run(() => port.undo(newId(), batch.batchId, codes));
  };

  if (batch !== null) {
    const nameOf = (code: number) => customers.find((customer) => customer.code === code)?.name ?? String(code);
    const problems = batch.items.filter((item) => item.state === "refused" || item.state === "skipped");
    const canUndo = undoableCodes(batch).length > 0;
    return (
      <FormFrame
        title="Trocar vendedor"
        backLabel="Clientes"
        onCancel={onClose}
        footer={
          <>
            {canUndo && <FormButton label="Desfazer" disabled={busy} onPress={undo} />}
            <FormButton label="Fechar" primary onPress={onClose} />
          </>
        }
      >
        <ScrollView contentContainerStyle={formStyles.content}>
          {failure !== null && <Banner text={failure} />}
          <View style={formStyles.group}>
            <Text style={formStyles.resultTitle}>{batch.kind === "undo" ? "Desfeito" : "Vendedor trocado"}</Text>
            <Text style={formStyles.resultText}>{`Confirmados: ${formatCount(batch.sent)} de ${formatCount(batch.total)}`}</Text>
            {batch.pending > 0 && <Text style={formStyles.resultText}>{`Aguardando: ${batch.pending}`}</Text>}
            {batch.refused > 0 && <Text style={formStyles.resultText}>{`Recusados: ${batch.refused}`}</Text>}
            {batch.skipped > 0 && <Text style={formStyles.resultText}>{`Ignorados: ${batch.skipped}`}</Text>}
          </View>
          {problems.map((item) => (
            <Banner key={item.customerCode} tone="warning" text={`${nameOf(item.customerCode)}: ${item.reasonMessage ?? "Não alterado."}`} />
          ))}
        </ScrollView>
      </FormFrame>
    );
  }

  return (
    <FormFrame
      title="Trocar vendedor"
      backLabel="Clientes"
      onCancel={onClose}
      footer={
        <>
          <FormButton label="Cancelar" onPress={onClose} />
          <FormButton label={busy ? "Enviando..." : "Trocar"} primary disabled={busy || sellerCode === null || customers.length === 0} onPress={submit} />
        </>
      }
    >
      <ScrollView contentContainerStyle={formStyles.content} keyboardShouldPersistTaps="handled">
        <Text style={formStyles.groupTitle}>{customers.length === 1 ? (customers[0]?.name ?? "") : `${customers.length} clientes`}</Text>
        {failure !== null && <Banner text={failure} />}
        <SellerPicker sellers={sellers} selectedCode={sellerCode} onSelect={setSellerCode} />
      </ScrollView>
    </FormFrame>
  );
}
