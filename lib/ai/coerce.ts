/**
 * Lenient coercion for LLM output.
 *
 * Models routinely return a single string where the contract says `string[]`, or a
 * markdown bullet list inside one field. These are *shape* errors, not *meaning* errors —
 * rejecting the whole run over them wastes a good generation. Every helper here
 * normalises shape only; it never invents content. Empty input stays empty.
 */

/** Coerce anything into a trimmed string. Objects are JSON-encoded so nothing is lost. */
export function toStringValue(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (Array.isArray(value)) {
    return value.map(toStringValue).filter(Boolean).join("\n");
  }
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

/**
 * Coerce anything into a clean `string[]`.
 *
 * Handles: an array of strings, an array of objects with a text-ish field, a newline or
 * bullet separated string, and a single sentence. Never fabricates entries.
 */
export function toStringArray(value: unknown): string[] {
  if (value === null || value === undefined) return [];

  if (Array.isArray(value)) {
    const flattened: string[] = [];
    for (const entry of value) {
      if (entry === null || entry === undefined) continue;
      if (typeof entry === "string") {
        const trimmed = entry.trim();
        if (trimmed) flattened.push(trimmed);
        continue;
      }
      if (typeof entry === "object") {
        // Models often return [{text: "..."}] or [{fact: "..."}] when asked for strings.
        const record = entry as Record<string, unknown>;
        const candidate =
          record.text ?? record.fact ?? record.value ?? record.content ?? record.statement ?? record.item;
        const asText = toStringValue(candidate);
        if (asText) {
          flattened.push(asText);
          continue;
        }
        const encoded = JSON.stringify(entry);
        if (encoded && encoded !== "{}") flattened.push(encoded);
        continue;
      }
      flattened.push(toStringValue(entry));
    }
    return flattened.filter(Boolean);
  }

  const text = toStringValue(value);
  if (!text) return [];

  // Split on bullets, numbering, or newlines first.
  const byLine = text
    .split(/\r?\n+/)
    .map((line) => line.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, "").trim())
    .filter(Boolean);

  if (byLine.length > 1) return byLine;

  // A single line containing several bullets inline, e.g. "- a - b - c".
  const inlineBullets = text
    .split(/\s+[-•]\s+/)
    .map((part) => part.replace(/^\s*[-•]\s*/, "").trim())
    .filter(Boolean);

  if (inlineBullets.length > 1) return inlineBullets;

  return [text];
}

/**
 * Coerce a value into a string array, then split any entry that contains several
 * sentences onto separate lines when the contract expects short items.
 * Used for `practicalQuestions` and similar list fields.
 */
export function toSentenceArray(value: unknown): string[] {
  return toStringArray(value)
    .flatMap((entry) =>
      // Only split when the entry clearly holds multiple questions/statements.
      entry.split(/(?<=\?)\s+(?=\S)/).map((part) => part.trim()),
    )
    .filter(Boolean);
}
