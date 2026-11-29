const multiline = /^(\\left\\\{\s*)?(\\begin\{(cases|aligned|gathered|[pbBvV]?matrix)\})([\s\S]*)(\\end\{\3\})(\s*\\right\.)?$/;
const separators = /\\(?:begin\{[^{}]+\}|end\{[^{}]+\}|[a-zA-Z]+|[\s\S])|&/g;
const braces = /\\(?:[a-zA-Z]+|[\s\S])|[{}]/g;
const duplicateScript = /\\(?:[a-zA-Z]+|[\s\S])|([_^])(?:\s*\1)+/g;

const mathTokens = /\\(?:[a-zA-Z]+|[^])|[^]/gu;
const literalCommands = new Set([
  "\\text", "\\textbf", "\\textit", "\\textrm", "\\texttt", "\\mbox", "\\hbox",
  "\\operatorname", "\\tag", "\\label", "\\begin", "\\end", "\\color", "\\textcolor",
]);
const spacedOperators = /^(?:[=+\-<>]|\\(?:times|cdot|div|pm|mp|le|leq|leqslant|ge|geq|geqslant|ne|neq|approx|equiv|sim|in|notin|to|rightarrow))$/;
const controlWord = /^\\[a-zA-Z]+$/;

function endOfGroup(tokens: string[], start: number) {
  let depth = 0;
  for (let index = start; index < tokens.length; index++) {
    if (tokens[index] === "{") depth++;
    if (tokens[index] === "}" && --depth === 0) return index;
  }
  return -1;
}

function formatMath(input: string) {
  const tokens = input.match(mathTokens) ?? [];
  let result = "";
  let previous = "";
  let previousOperator = false;
  for (let index = 0; index < tokens.length; index++) {
    let token = tokens[index];
    if (/^\s$/u.test(token)) continue;
    if (literalCommands.has(token)) {
      let start = index + 1;
      while (/^\s$/u.test(tokens[start] ?? "")) start++;
      let star = "";
      if (tokens[start] === "*" && (token === "\\operatorname" || token === "\\tag")) {
        star = "*";
        start++;
        while (/^\s$/u.test(tokens[start] ?? "")) start++;
      }
      if (tokens[start] === "{") {
        const end = endOfGroup(tokens, start);
        if (end > start) {
          let body = tokens.slice(start + 1, end).join("");
          if (token === "\\operatorname" && /^(?:m\s+i\s+n|m\s+a\s+x|s\s+u\s+p|i\s+n\s+f|a\s+r\s+g\s+m\s+(?:i\s+n|a\s+x))$/.test(body.trim())) {
            body = body.replace(/\s/g, "");
          }
          token += star + "{" + body + "}";
          index = end;
        }
      }
    }
    const unary: boolean = (token === "+" || token === "-")
      && (!previous || previousOperator || /^(?:[({\[]|_|\^|&|\\\\)$/.test(previous));
    const operator: boolean = !unary && spacedOperators.test(token);
    if (result && (operator || previousOperator || token === "&" || previous === "&"
      || (controlWord.test(previous) && /^[a-zA-Z]/.test(token)))) result += " ";
    result += token;
    previous = token;
    previousOperator = operator;
  }
  return result;
}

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

/** Repairs common OCR syntax errors and optionally formats the underlying math tokens. */
export function repairRecognizedFormula(source: string, compact = false) {
  const match = source.trim().match(multiline);
  if (!match) return compact ? formatMath(source) : source;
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
  const formatted = compact ? rows.map(row => row.map(cell => {
    const tokens = cell.match(mathTokens) ?? [];
    const unwrapped = tokens[0] === "{" && endOfGroup(tokens, 0) === tokens.length - 1
      ? tokens.slice(1, -1).join("") : cell;
    return formatMath(unwrapped);
  })) : rows;
  const body = formatted.map(row => "  " + row.join(" & ").trimEnd()).join(" \\\\\n");
  const redundantBrace = environment === "cases" && left && right;
  return (redundantBrace ? "" : left ?? "") + begin + "\n" + body + "\n" + end + (redundantBrace ? "" : right ?? "");
}
