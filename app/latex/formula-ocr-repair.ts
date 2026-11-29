const multiline = /^(\\left\\\{\s*)?(\\begin\{(cases|aligned|gathered|[pbBvV]?matrix)\})([\s\S]*)(\\end\{\3\})(\s*\\right\.)?$/;
const separators = /\\(?:begin\{[^{}]+\}|end\{[^{}]+\}|[a-zA-Z]+|[\s\S])|&/g;
const braces = /\\(?:[a-zA-Z]+|[\s\S])|[{}]/g;
const duplicateScript = /\\(?:[a-zA-Z]+|[\s\S])|([_^])(?:\s*\1)+/g;

function repairCell(cell: string) {
  const groups: number[] = [];
  const extras = new Set<number>();
  for (const { 0: value, index } of cell.matchAll(braces)) {
    if (value === "{") groups.push(index);
    else if (value === "}") {
      if (groups.length) groups.pop();
      else if (/^[}\s]*$/.test(cell.slice(index))) extras.add(index);
    }
  }
  for (const index of groups) {
    if (/^[{\s]*$/.test(cell.slice(0, index))) extras.add(index);
  }
  return cell.split("").filter((_, index) => !extras.has(index)).join("").trim()
    .replace(duplicateScript, (token, script: string | undefined) => script ?? token);
}

/** Repairs surplus cell-boundary braces in OCR output for common multiline environments. */
export function repairRecognizedFormula(source: string) {
  const match = source.trim().match(multiline);
  if (!match) return source;
  const [, left, begin, environment, content, end, right] = match;
  const rows: string[][] = [[]];
  let start = 0;
  let nested = 0;
  for (const { 0: value, index } of content.matchAll(separators)) {
    if (value.startsWith("\\begin{")) nested++;
    else if (value.startsWith("\\end{")) nested--;
    else if (nested === 0 && (value === "&" || value === "\\\\")) {
      rows.at(-1)!.push(repairCell(content.slice(start, index)));
      start = index + value.length;
      if (value === "\\\\") rows.push([]);
    }
  }
  if (nested !== 0) return source;
  rows.at(-1)!.push(repairCell(content.slice(start)));
  if (rows.at(-1)?.length === 1 && !rows.at(-1)?.[0]) rows.pop();
  const body = rows.map(row => "  " + row.join(" & ")).join(" \\\\\n");
  const redundantBrace = environment === "cases" && left && right;
  return (redundantBrace ? "" : left ?? "") + begin + "\n" + body + "\n" + end + (redundantBrace ? "" : right ?? "");
}
