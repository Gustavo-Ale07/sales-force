/** ?aula= of /aprender: the open lesson. */
export function parseLearnSearch(search: Record<string, unknown>): { aula?: string } {
  return typeof search.aula === "string" && search.aula !== "" ? { aula: search.aula } : {};
}
