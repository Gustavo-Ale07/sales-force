import { useEffect, useMemo, useState } from "react";
import { Text, View } from "react-native";
import type { CustomerPriceVersion } from "@salesforce/contracts";
import { ApiRequestError } from "../data/api";
import type { PriceVersionPort } from "../data/customer-write";
import { brDateToIso, isoToBrDate } from "../offline/sales";
import { Banner, FormButton, FormField, formStyles } from "./customer-form-parts";
import { SearchSelectField } from "./search-field";

/** Code of the "Vigente" option (no version pinned); real version ids are positive. */
const CURRENT = -1;

/** Failure text: 409 version_conflict and 422 keep the server's own words. */
export function priceVersionErrorText(error: unknown): string {
  if (error instanceof ApiRequestError) {
    if (error.status === 409 && error.code === "version_conflict") return error.message;
    if (error.status === 422 || error.status === 400) return Object.values(error.fields)[0] ?? error.message;
    if (error.status === 0) return "Sem conexão com o servidor. Nada foi alterado.";
    return error.message;
  }
  return "Não foi possível concluir. Tente de novo.";
}

/**
 * "Versão da tabela de preço" and "Válido até" of a customer (PRICEVER-1). Only mounted for manager and administrator; the server
 * enforces it anyway. Absent when the customer has no price table or the read fails (nothing to choose).
 */
export function CustomerPriceVersionBlock({ code, port }: { readonly code: number; readonly port: PriceVersionPort }) {
  const [data, setData] = useState<CustomerPriceVersion | null>(null);
  const [versionCode, setVersionCode] = useState(CURRENT);
  const [dateText, setDateText] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showProblems, setShowProblems] = useState(false);

  const apply = (view: CustomerPriceVersion) => {
    setData(view);
    const active = view.selection !== null && view.selection.active ? view.selection : null;
    setVersionCode(active === null ? CURRENT : active.versionId);
    setDateText(active === null ? "" : isoToBrDate(active.validUntil));
  };

  useEffect(() => {
    let current = true;
    port.get(code).then(
      (view) => {
        if (current) apply(view);
      },
      () => undefined,
    );
    return () => {
      current = false;
    };
  }, [code, port]);

  const options = useMemo(() => [{ code: CURRENT, label: "Vigente" }, ...(data?.options ?? []).map((option) => ({ code: option.versionId, label: option.label }))], [data]);

  if (data === null || data.tableCode === null) return null;

  const choosing = versionCode !== CURRENT;
  const validUntil = brDateToIso(dateText);
  const dateProblem = showProblems && choosing && validUntil === null ? "Informe a data no formato dd/mm/aaaa." : null;

  const save = async () => {
    if (saving) return;
    setShowProblems(true);
    setError(null);
    if (choosing && validUntil === null) return;
    setSaving(true);
    try {
      apply(await port.save(code, { versionId: choosing ? versionCode : null, validUntil: choosing ? validUntil : null, expectedVersion: data.selection?.version ?? null }));
      setShowProblems(false);
    } catch (failure) {
      setError(priceVersionErrorText(failure));
    } finally {
      setSaving(false);
    }
  };

  return (
    <View style={formStyles.group}>
      {error !== null && <Banner text={error} />}
      <Text style={formStyles.groupTitle}>Versão da tabela de preço</Text>
      <SearchSelectField
        emptyLabel="Versão da tabela de preço"
        options={options}
        selectedCode={versionCode}
        onSelect={(next) => {
          setVersionCode(next);
          if (next === CURRENT) setDateText("");
        }}
        plainUpTo={12}
        searchLabel="Pesquisar versão"
        optionPrefix="Versão"
      />
      {choosing && <FormField label="Válido até" value={dateText} onChangeText={setDateText} error={dateProblem} keyboardType="numbers-and-punctuation" maxLength={10} />}
      <FormButton label={saving ? "Salvando..." : "Salvar versão"} disabled={saving} onPress={() => void save()} />
    </View>
  );
}
