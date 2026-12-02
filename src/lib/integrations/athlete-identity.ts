/** Existing branch member numbers are separate from an athlete's legal document. */
export function athleteDocument(value: unknown): string {
  if (typeof value !== 'string') return '';
  const document = value.trim();
  const normalized = document.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!normalized || normalized === 'NA' || /^TMP-/i.test(document)) return '';
  return document;
}
