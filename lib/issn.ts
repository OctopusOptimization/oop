export function parseIssn(value?: string): string | undefined {
  if (typeof value !== "string") return;
  const match = /^(?:ISSN\s*:?\s*)?(\d{4})-?(\d{3}[\dX])$/i.exec(value.trim());
  if (match) return `${match[1]}-${match[2].toUpperCase()}`;
}
