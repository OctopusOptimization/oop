import Papa from "papaparse";

export const maxTableRows = 100;
export const maxTableColumns = 20;
export const maxImportBytes = 1_000_000;

export type Alignment = "l" | "c" | "r";
export type TableStyle = "booktabs" | "grid" | "plain";
export type TableWidth = "natural" | "linewidth" | "textwidth";
export type Position = { row: number; column: number };
export type CellRange = Position & { rowSpan: number; colSpan: number };
export type CellFormat = { bold?: boolean; italic?: boolean; alignment?: Alignment };
export type BorderAction = "top" | "bottom" | "left" | "right" | "outer" | "all" | "none" | "preset" | "group";
export type Borders = Record<string, boolean>;
export type RuleStyle = { left: number; right: number; thickness?: number };
export type RuleSide = "top" | "bottom";
type GroupRule = RuleStyle & { row: number; from: number; to: number };
export const defaultRuleStyle: RuleStyle = { left: 0.5, right: 0.5 };
export type TableDraft = {
  rows: string[][];
  alignments: Alignment[];
  style: TableStyle;
  header: boolean;
  headerRows: number;
  merges: CellRange[];
  cellFormats: Record<string, CellFormat>;
  borders: Borders;
  groupRules: GroupRule[];
  width: TableWidth;
  rowStretch: string;
  floating: boolean;
  caption: string;
  label: string;
};

export const exampleTable: TableDraft = {
  rows: [
    ["方法", "准确率 (%)", "耗时 (s)"],
    ["基线", "91.2", "12.4"],
    ["改进模型", "94.8", "10.7"],
  ],
  alignments: ["l", "r", "r"],
  style: "booktabs",
  header: true,
  headerRows: 1,
  merges: [],
  cellFormats: {},
  borders: {},
  groupRules: [],
  width: "natural",
  rowStretch: "1",
  floating: true,
  caption: "不同方法的性能比较",
  label: "tab:results",
};

const escapes: Record<string, string> = {
  "\\": "\\textbackslash{}", "&": "\\&", "%": "\\%", "$": "\\$", "#": "\\#",
  "_": "\\_", "{": "\\{", "}": "\\}", "~": "\\textasciitilde{}", "^": "\\textasciicircum{}",
  "<": "\\textless{}", ">": "\\textgreater{}", "|": "\\textbar{}",
};

function escapeLatex(text: string) {
  return text.replace(/[\\&%$#_{}~^<>|]/g, character => escapes[character]);
}

export function validTableLabel(label: string) {
  return /^[a-zA-Z0-9:_.-]*$/.test(label.trim());
}

export function tableRowStretch(value: string) {
  const text = value.trim();
  const factor = Number(text);
  if (/^(?:[0-9]+(?:\.[0-9]+)?|\.[0-9]+)$/.test(text) && Number.isFinite(factor) && factor > 0) return factor;
}

export function contains(range: CellRange, row: number, column: number) {
  return row >= range.row && row < range.row + range.rowSpan
    && column >= range.column && column < range.column + range.colSpan;
}

export function intersects(a: CellRange, b: CellRange) {
  return a.row < b.row + b.rowSpan && b.row < a.row + a.rowSpan
    && a.column < b.column + b.colSpan && b.column < a.column + a.colSpan;
}

export function selectionRange(anchor: Position, focus: Position, merges: CellRange[]) {
  let top = Math.min(anchor.row, focus.row);
  let left = Math.min(anchor.column, focus.column);
  let bottom = Math.max(anchor.row, focus.row) + 1;
  let right = Math.max(anchor.column, focus.column) + 1;
  let expanded: boolean;
  do {
    expanded = false;
    for (const merge of merges) {
      if (!intersects({ row: top, column: left, rowSpan: bottom - top, colSpan: right - left }, merge)
          || (top <= merge.row && left <= merge.column && bottom >= merge.row + merge.rowSpan && right >= merge.column + merge.colSpan)) continue;
      top = Math.min(top, merge.row);
      left = Math.min(left, merge.column);
      bottom = Math.max(bottom, merge.row + merge.rowSpan);
      right = Math.max(right, merge.column + merge.colSpan);
      expanded = true;
    }
  } while (expanded);
  return { row: top, column: left, rowSpan: bottom - top, colSpan: right - left };
}

export function cellKey(row: number, column: number) {
  return row + ":" + column;
}

export function mergeIndex(merges: CellRange[]) {
  const index = new Map<string, CellRange>();
  for (const merge of merges) {
    for (let row = merge.row; row < merge.row + merge.rowSpan; row++) {
      for (let column = merge.column; column < merge.column + merge.colSpan; column++) {
        index.set(cellKey(row, column), merge);
      }
    }
  }
  return index;
}

export function headerRowCount(draft: TableDraft) {
  return draft.header ? Math.min(draft.headerRows, draft.rows.length) : 0;
}

export function cellAlignment(draft: TableDraft, row: number, column: number, merge?: CellRange) {
  return draft.cellFormats[cellKey(row, column)]?.alignment ?? ((merge?.colSpan ?? 1) > 1 ? "c" : draft.alignments[column]);
}

const edgeKey = (direction: "h" | "v", row: number, column: number) => direction + ":" + cellKey(row, column);

function removeOverlappingRules(rules: GroupRule[], left: number, right: number, editsRow: (row: number) => boolean) {
  return rules.flatMap(rule => {
    if (!editsRow(rule.row) || rule.to <= left || rule.from >= right) return [rule];
    const remaining: GroupRule[] = [];
    if (rule.from < left) remaining.push({ ...rule, to: left });
    if (rule.to > right) remaining.push({ ...rule, from: right });
    return remaining;
  });
}

export function partialRuleRow(range: CellRange, side: RuleSide) {
  return side === "top" ? range.row : range.row + range.rowSpan;
}

export function editPartialRule(draft: TableDraft, range: CellRange, side: RuleSide, style?: RuleStyle): TableDraft {
  const row = partialRuleRow(range, side);
  const to = range.column + range.colSpan;
  const groupRules = removeOverlappingRules(draft.groupRules, range.column, to, boundary => boundary === row);
  if (style) groupRules.push({ row, from: range.column, to, ...style });
  return { ...draft, groupRules };
}

export function editBorders(draft: TableDraft, range: CellRange, action: BorderAction): TableDraft {
  if (action === "group") return editPartialRule(draft, range, "bottom", defaultRuleStyle);
  const borders = { ...draft.borders };
  const bottom = range.row + range.rowSpan;
  const right = range.column + range.colSpan;
  const all = ["all", "none", "preset"].includes(action);
  const editsHorizontal = (row: number) => row >= range.row && row <= bottom && (all
    || (row === range.row && (action === "top" || action === "outer"))
    || (row === bottom && (action === "bottom" || action === "outer")));
  const groupRules = removeOverlappingRules(draft.groupRules, range.column, right, editsHorizontal);
  const apply = (key: string) => {
    if (action === "preset") delete borders[key];
    else borders[key] = action !== "none";
  };
  for (let row = range.row; row <= bottom; row++) {
    if (!editsHorizontal(row)) continue;
    for (let column = range.column; column < right; column++) apply(edgeKey("h", row, column));
  }
  for (let column = range.column; column <= right; column++) {
    if (!all && !(column === range.column && (action === "left" || action === "outer"))
      && !(column === right && (action === "right" || action === "outer"))) continue;
    for (let row = range.row; row < bottom; row++) apply(edgeKey("v", row, column));
  }
  return { ...draft, borders, groupRules };
}

export function editTableAxis(draft: TableDraft, axis: "row" | "column", start: number, removed: number, inserted: number): TableDraft {
  const end = start + removed;
  const shift = inserted - removed;
  const position = (value: number) => value < start ? value : value < end ? undefined : value + shift;
  const boundary = (value: number) => value < start ? value : value < end ? (value === start ? start : undefined) : value + shift;
  const resize = <T,>(values: T[], blank: () => T) => [
    ...values.slice(0, start), ...Array.from({ length: inserted }, blank), ...values.slice(end),
  ];
  const rows = axis === "row" ? resize(draft.rows, () => draft.alignments.map(() => "")) : draft.rows.map(row => resize(row, () => ""));
  const alignments = axis === "column" ? resize(draft.alignments, () => "l" as const) : draft.alignments;
  const spanKey = axis === "row" ? "rowSpan" : "colSpan";
  const spanStart = (first: number) => first < start ? first : first < end ? start : first + shift;
  const spanEnd = (last: number) => last <= start ? last : last < end ? start : last + shift;
  const merges = draft.merges.flatMap(merge => {
    const last = merge[axis] + merge[spanKey];
    const first = spanStart(merge[axis]);
    const limit = spanEnd(last);
    if (limit <= first) return [];
    const next = { ...merge, [axis]: first, [spanKey]: limit - first };
    return next.rowSpan > 1 || next.colSpan > 1 ? [next] : [];
  });
  const cellFormats: TableDraft["cellFormats"] = {};
  for (const [key, format] of Object.entries(draft.cellFormats)) {
    const [row, column] = key.split(":").map(Number);
    const mapped = position(axis === "row" ? row : column);
    if (mapped !== undefined) cellFormats[cellKey(axis === "row" ? mapped : row, axis === "column" ? mapped : column)] = format;
  }
  const borders: Borders = {};
  for (const [key, value] of Object.entries(draft.borders)) {
    const [kind, rowText, columnText] = key.split(":");
    const row = Number(rowText), column = Number(columnText);
    const onBoundary = kind === (axis === "row" ? "h" : "v");
    const mapped = (onBoundary ? boundary : position)(axis === "row" ? row : column);
    if (mapped !== undefined && (kind === "h" || kind === "v")) {
      borders[edgeKey(kind, axis === "row" ? mapped : row, axis === "column" ? mapped : column)] = value;
    }
  }
  const removedHeaders = axis === "row" ? Math.max(0, Math.min(draft.headerRows, end) - start) : 0;
  const addedHeaders = axis === "row" && start < draft.headerRows ? inserted : 0;
  const groupRules = draft.groupRules.flatMap(rule => {
    if (axis === "row") {
      const row = spanEnd(rule.row);
      return row > 0 || rule.row === 0 ? [{ ...rule, row }] : [];
    }
    const from = spanStart(rule.from);
    const to = spanEnd(rule.to);
    return from < to ? [{ ...rule, from, to }] : [];
  });
  return { ...draft, rows, alignments, merges, cellFormats, borders, groupRules,
    headerRows: Math.max(1, Math.min(rows.length, draft.headerRows - removedHeaders + addedHeaders)) };
}

export function createTableRules(draft: TableDraft, index = mergeIndex(draft.merges)) {
  const headers = headerRowCount(draft);
  const height = draft.rows.length;
  const crossesMerge = (row: number, column: number) => {
    const merge = row > 0 ? index.get(cellKey(row - 1, column)) : undefined;
    return !!merge && row < merge.row + merge.rowSpan;
  };
  const groups = new Map<number, { from: number; to: number; weight: number; partial: RuleStyle }[]>();
  if (draft.style === "booktabs") {
    // Keep adjacent ranges separate, even when they have the same line weight.
    for (const { row, from, to, ...partial } of draft.groupRules) {
      const list = groups.get(row) ?? [];
      for (const part of ruleSegments(to - from, offset => crossesMerge(row, from + offset) ? 0 : 1)) {
        list.push({ from: from + part.from, to: from + part.to, weight: 1, partial });
      }
      groups.set(row, list);
    }
    for (const [row, list] of groups) {
      const distinct: typeof list = [];
      for (const segment of list.sort((a, b) => a.from - b.from)) {
        const previous = distinct.at(-1);
        if (previous && previous.to > segment.from) previous.to = Math.max(previous.to, segment.to);
        else distinct.push(segment);
      }
      groups.set(row, distinct);
    }
  }
  const horizontal = (row: number, column: number) => {
    if (crossesMerge(row, column) || groups.get(row)?.some(rule => column >= rule.from && column < rule.to)) return 0;
    const preset = draft.style === "grid" ? 1 : draft.style === "booktabs" ?
      (row === 0 || row === height ? 2 : row === headers ? 1 : 0) : 0;
    const value = draft.borders?.[edgeKey("h", row, column)];
    return value === undefined ? preset : value ? preset || 1 : 0;
  };
  const vertical = (row: number, column: number) => {
    const merge = column > 0 ? index.get(cellKey(row, column - 1)) : undefined;
    if (merge && column < merge.column + merge.colSpan) return 0;
    return (draft.borders?.[edgeKey("v", row, column)] ?? draft.style === "grid") ? 1 : 0;
  };
  function rowRules(row: number) {
    const ordinary = ruleSegments(draft.alignments.length, column => horizontal(row, column))
      .map(rule => ({ ...rule, partial: undefined }));
    return [...ordinary, ...(groups.get(row) ?? [])].sort((a, b) => a.from - b.from);
  }
  return { rowRules, vertical };
}

export function ruleSegments(length: number, valueAt: (index: number) => number) {
  const segments: { from: number; to: number; weight: number }[] = [];
  for (let from = 0; from < length;) {
    const weight = valueAt(from);
    let to = from + 1;
    while (to < length && valueAt(to) === weight) to++;
    if (weight) segments.push({ from, to, weight });
    from = to;
  }
  return segments;
}

export function generateLatex(draft: TableDraft) {
  const { rows, alignments, style, floating, caption, label, width, rowStretch } = draft;
  const headers = headerRowCount(draft);
  const merges = mergeIndex(draft.merges);
  const rules = createTableRules(draft, merges);
  const customizedVertical = Object.keys(draft.borders ?? {}).some(key => key.startsWith("v:"));
  const grid = style === "grid" && !customizedVertical;
  const columns = grid ? "|" + alignments.join("|") + "|" : alignments.join("");
  const code: string[] = [];
  const stretch = tableRowStretch(rowStretch ?? "1");
  const hasStretch = stretch !== undefined && stretch !== 1;
  const scaled = width === "linewidth" || width === "textwidth";
  const localGroup = !floating && hasStretch;
  const outerIndent = floating || localGroup ? "  " : "";
  const indent = outerIndent + (scaled ? "  " : "");
  if (floating) {
    code.push("\\begin{table}[htbp]", "  \\centering");
    if (caption.trim()) code.push("  \\caption{" + escapeLatex(caption.trim()) + "}");
    if (caption.trim() && label.trim() && validTableLabel(label)) code.push("  \\label{" + label.trim() + "}");
  }
  if (localGroup) code.push("\\begingroup");
  if (hasStretch) code.push(outerIndent + "\\renewcommand{\\arraystretch}{" + rowStretch.trim() + "}");
  if (scaled) code.push(outerIndent + "\\resizebox{\\" + width + "}{!}{%");
  code.push(indent + "\\begin{tabular}{" + columns + "}");
  function addHorizontalRule(row: number) {
    const segments = rules.rowRules(row);
    if (!segments.length) return;
    const rule = segments.map(({ from, to, weight, partial }) => {
      const full = from === 0 && to === alignments.length;
      if (style === "booktabs") {
        if (partial) {
          const end = (side: "l" | "r", value: number) => value === 0 ? "" :
            side + (value === 0.5 ? "" : "{" + value + "em}");
          const trim = end("l", partial.left) + end("r", partial.right);
          const thickness = partial.thickness === undefined ? "" : "[" + partial.thickness + "pt]";
          return "\\cmidrule" + thickness + (trim ? "(" + trim + ")" : "") + "{" + (from + 1) + "-" + to + "}";
        }
        if (full) return weight === 2 ? (row === 0 ? "\\toprule" : "\\bottomrule") : "\\midrule";
        return "\\cmidrule" + (weight === 2 ? "[\\heavyrulewidth]" : "") + "{" + (from + 1) + "-" + to + "}";
      }
      return full ? "\\hline" : "\\cline{" + (from + 1) + "-" + to + "}";
    });
    const separator = segments.some(segment => segment.partial) ? "\n" + indent + "  " : " ";
    code.push(indent + "  " + rule.join(separator));
  }
  addHorizontalRule(0);

  for (const [rowIndex, row] of rows.entries()) {
    const cells: string[] = [];
    for (const [column, value] of row.entries()) {
      const key = cellKey(rowIndex, column);
      const merge = merges.get(key);
      if (merge && merge.column !== column) continue;
      const colSpan = merge?.colSpan ?? 1;
      const alignment = cellAlignment(draft, merge?.row ?? rowIndex, column, merge);
      let cell = "";
      if (!merge || merge.row === rowIndex) {
        const format = draft.cellFormats[key];
        const lines = value.split(/\r\n?|\n/).map(line => {
          let text = escapeLatex(line);
          if (text && format?.italic) text = "\\textit{" + text + "}";
          if (text && (format?.bold ?? rowIndex < headers)) text = "\\textbf{" + text + "}";
          return text;
        });
        cell = lines.length === 1 ? lines[0] :
          "\\begin{tabular}{@{}" + alignment + "@{}}" + lines.join(" \\\\ ") + "\\end{tabular}";
        if (merge && merge.rowSpan > 1) cell = "\\multirow{" + merge.rowSpan + "}{*}{" + cell + "}";
      }
      const leftBorder = column === 0 && rules.vertical(rowIndex, 0) > 0;
      const rightBorder = rules.vertical(rowIndex, column + colSpan) > 0;
      if (colSpan > 1 || alignment !== alignments[column] || (customizedVertical && (leftBorder || rightBorder))) {
        const spec = (leftBorder ? "|" : "") + alignment + (rightBorder ? "|" : "");
        cell = "\\multicolumn{" + colSpan + "}{" + spec + "}{" + cell + "}";
      }
      cells.push(cell);
    }
    code.push(indent + "  " + cells.join(" & ") + " \\\\");
    addHorizontalRule(rowIndex + 1);
  }

  code.push(indent + "\\end{tabular}" + (scaled ? "%" : ""));
  if (scaled) code.push(outerIndent + "}");
  if (localGroup) code.push("\\endgroup");
  if (floating) code.push("\\end{table}");
  return code.join("\n");
}

export function readTableData(input: string, delimiter = "") {
  if (new TextEncoder().encode(input).length > maxImportBytes) throw new Error("导入内容不得超过 1 MB。");
  const text = input.replace(/^\uFEFF/, "").replace(/(?:\r\n|\r|\n)$/, "");
  const parsed = Papa.parse<string[]>(text, {
    delimiter,
    delimitersToGuess: [",", "\t", ";"],
    dynamicTyping: false,
    preview: maxTableRows + 1,
  });
  if (parsed.errors.some(error => error.code !== "UndetectableDelimiter")) {
    throw new Error("表格格式有误，请检查分隔符和引号是否成对。");
  }
  const columns = Math.max(0, ...parsed.data.map(row => row.length));
  if (!columns || !parsed.data.some(row => row.some(cell => cell.trim()))) throw new Error("请输入表格数据。");
  if (parsed.data.length > maxTableRows || columns > maxTableColumns) {
    throw new Error("表格最多支持 100 行、20 列。");
  }
  return parsed.data.map(row => Array.from({ length: columns }, (_, index) => row[index] ?? ""));
}

export function pasteTableData(draft: TableDraft, data: string[][], startRow: number, startColumn: number) {
  const height = Math.max(draft.rows.length, startRow + data.length);
  const width = Math.max(draft.alignments.length, startColumn + data[0].length);
  if (height > maxTableRows || width > maxTableColumns) throw new Error("粘贴后表格超过 100 行或 20 列。");
  if (draft.merges.some(merge => intersects(merge, { row: startRow, column: startColumn, rowSpan: data.length, colSpan: data[0].length }))) {
    throw new Error("粘贴区域含有合并单元格，请先拆分。");
  }
  return {
    ...draft,
    rows: Array.from({ length: height }, (_, row) => Array.from({ length: width }, (_, column) =>
      data[row - startRow]?.[column - startColumn] ?? draft.rows[row]?.[column] ?? "")),
    alignments: Array.from({ length: width }, (_, column) => draft.alignments[column] ?? "l"),
  };
}
