const mathEnvironments = new Set([
  "equation", "align", "aligned", "alignat", "alignedat", "flalign", "gather", "gathered", "multline",
  "split", "cases", "dcases", "rcases", "array", "matrix", "pmatrix", "bmatrix", "Bmatrix", "vmatrix", "Vmatrix", "smallmatrix",
]);
const environment = /^\\(begin|end)\{([a-zA-Z]+\*?)\}$/;

/** Formats math outside braced arguments, leaving control sequences and literal text intact. */
export function formatLatexFragment(source: string) {
  if (/\\(?:verb\*?|lstinline|newcommand|renewcommand|def|catcode|begin\{(?:verbatim\*?|lstlisting|minted)\})(?![a-zA-Z])/.test(source)) return source;
  const newline = source.match(/\r\n|\r|\n/)?.[0] ?? "\n";
  const tokens = /%[^\r\n]*|\\(?:begin\{[a-zA-Z]+\*?\}|end\{[a-zA-Z]+\*?\}|[a-zA-Z]+|[\s\S])|[{}&=+<>-]/g;
  const frames: string[] = [];
  let result = "";
  let cursor = 0;
  let depth = 0;
  let pending: string | undefined;

  function append(text: string) {
    if (pending === undefined) result += text;
    else {
      result += pending.includes(newline) ? pending + text.trimStart()
        : /^[ \t]*[\r\n]/.test(text) ? text : pending + text.replace(/^[ \t]*/, "");
      pending = undefined;
    }
  }

  for (const { 0: token, index } of source.matchAll(tokens)) {
    if (index < cursor) continue;
    append(source.slice(cursor, index));
    cursor = index + token.length;
    if (token === "{") depth++;
    if (token === "}" && --depth < 0) return source;
    if (depth !== 0 || token.startsWith("%")) { result += token; continue; }

    const marker = token.match(environment);
    if (marker) {
      const [, action, name] = marker;
      if (!mathEnvironments.has(name.replace(/\*$/, ""))) return source;
      if (action === "end") {
        if (frames.pop() !== name) return source;
        result = result.trimEnd() + newline + "  ".repeat(frames.length) + token;
      } else {
        const suffix = source.slice(cursor).match(/^[ \t]*\[[^\]\r\n]*\]/)?.[0] ?? "";
        cursor += suffix.length;
        const columns = /^(?:array|align(?:ed)?at)\*?$/.test(name)
          ? source.slice(cursor).match(/^[ \t]*\{[^{}\r\n]+\}/)?.[0] ?? "" : "";
        if (/^(?:array|align(?:ed)?at)\*?$/.test(name) && !columns) return source;
        cursor += columns.length;
        result += token + suffix + columns;
        frames.push(name);
        pending = newline + "  ".repeat(frames.length);
      }
    } else if (frames.length && token === "\\\\") {
      const suffix = source.slice(cursor).match(/^\*?(?:[ \t]*\[[^\]\r\n]*\])?/)?.[0] ?? "";
      cursor += suffix.length;
      result = result.replace(/[ \t]+$/, "") + " " + token + suffix;
      pending = newline + "  ".repeat(frames.length);
    } else if (/^\\[a-zA-Z]+$/.test(token) && !/^\\(?:left|middle|right|[bB]igg?[lmr]?)$/.test(token)) {
      const following = source.slice(cursor);
      const option = following.match(/^[ \t]*\[[^\[\]\r\n]*\]/)?.[0];
      if (!option && /^\s*\[/.test(following)) return source;
      cursor += option?.length ?? 0;
      result += token + (option ?? "");
    } else {
      const previous = result.trimEnd().at(-1) ?? "";
      const binary = /^[+-]$/.test(token) && /[\p{L}\p{N})\]}]/u.test(previous);
      if ((token === "&" && frames.length) || /^[=<>]$/.test(token) || binary) {
        result = result.replace(/[ \t]+$/, "");
        if (result && !/[\r\n]$/.test(result)) result += " ";
        result += token;
        pending = " ";
      } else result += token;
    }
  }
  if (depth !== 0 || frames.length) return source;
  append(source.slice(cursor));
  return result;
}
