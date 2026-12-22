/**
 * Attribute name as stored on nodes and compared by filters (spec 003): whitespace, `global::`,
 * namespace and `Attribute` suffix removed (`global::Microsoft.AspNetCore.Mvc.HttpGetAttribute`
 * → `HttpGet`).
 *
 * @param name Attribute name as written in source or in a filter/option.
 * @returns The bare attribute name; empty when `name` has no identifier.
 */
export function normalizeAttributeName(name: string): string {
  return name.replace(/\s+/g, "").replace(/^global::/, "").split(".").pop()!.replace(/Attribute$/, "");
}
