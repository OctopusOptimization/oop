"use client";

import { downloadText } from "../../lib/download-text";
import { useEffect, useRef, useState, type ClipboardEvent, type FormEvent } from "react";
import {
  AlignCenter, AlignLeft, AlignRight, ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Bold,
  ClipboardPaste, Combine, Copy, Download, Grid2X2, Italic, PanelBottom, PanelLeft,
  PanelRight, PanelTop, Redo2, Split, Trash2, Undo2, type LucideIcon,
} from "lucide-react";
import { z } from "zod";
import {
  cellAlignment, cellKey, contains, defaultRuleStyle, editBorders, editPartialRule, editTableAxis, exampleTable, generateLatex, headerRowCount, intersects,
  maxImportBytes, maxTableColumns, maxTableRows, mergeIndex, pasteTableData, readTableData, selectionRange,
  partialRuleRow, tableRowStretch, validTableLabel, type BorderAction, type CellFormat, type Position, type RuleSide, type TableDraft, type TableStyle, type TableWidth,
} from "./table-latex";
import { alignText, TablePreview } from "./table-preview";
import styles from "./table-editor.module.css";

const draftKey = "research-tools.table-draft.v1";
const alignmentSchema = z.enum(["l", "c", "r"]);
const savedDraft = z.object({
  rows: z.array(z.array(z.string()).min(1).max(maxTableColumns)).min(1).max(maxTableRows),
  alignments: z.array(alignmentSchema).min(1).max(maxTableColumns),
  style: z.enum(["booktabs", "grid", "plain"]),
  header: z.boolean(), floating: z.boolean(), caption: z.string(), label: z.string(),
  headerRows: z.number().int().min(1).max(maxTableRows).default(1),
  merges: z.array(z.object({
    row: z.number().int().min(0), column: z.number().int().min(0),
    rowSpan: z.number().int().min(1), colSpan: z.number().int().min(1),
  })).max(maxTableRows * maxTableColumns).default([]),
  cellFormats: z.record(z.object({ bold: z.boolean().optional(), italic: z.boolean().optional(), alignment: alignmentSchema.optional() })).default({}),
  borders: z.record(z.boolean()).default({}),
  groupRules: z.array(z.object({
    row: z.number().int().min(0), from: z.number().int().min(0), to: z.number().int().min(1),
    left: z.number().min(0).max(10).default(defaultRuleStyle.left),
    right: z.number().min(0).max(10).default(defaultRuleStyle.right),
    thickness: z.number().positive().max(10).optional(),
  })).default([]),
  width: z.enum(["natural", "linewidth", "textwidth"]).default("natural"),
  rowStretch: z.string().default("1"),
}).refine(draft => draft.rows.every(row => row.length === draft.alignments.length)
  && draft.merges.every((merge, i) => merge.row + merge.rowSpan <= draft.rows.length
    && merge.column + merge.colSpan <= draft.alignments.length
    && (merge.rowSpan > 1 || merge.colSpan > 1)
    && !draft.merges.slice(0, i).some(previous => intersects(previous, merge)))
  && draft.groupRules.every(rule => rule.row <= draft.rows.length && rule.from < rule.to && rule.to <= draft.alignments.length));

const tableStyles = { booktabs: "三线表", grid: "全边框", plain: "无线框" };
const sides = [
  { action: "top", name: "上框线", icon: PanelTop },
  { action: "bottom", name: "下框线", icon: PanelBottom },
  { action: "left", name: "左框线", icon: PanelLeft },
  { action: "right", name: "右框线", icon: PanelRight },
  { action: "all", name: "全部框线", icon: Grid2X2 },
] as const;
const alignments = [
  { value: "l", label: "左对齐", icon: AlignLeft },
  { value: "c", label: "居中", icon: AlignCenter },
  { value: "r", label: "右对齐", icon: AlignRight },
] as const;

function ToolButton({ icon: Icon, label, disabled, pressed, onClick }: {
  icon: LucideIcon; label: string; disabled?: boolean; pressed?: boolean; onClick: () => void;
}) {
  return <button className={styles.toolButton} type="button" title={label} aria-label={label}
    disabled={disabled} aria-pressed={pressed} onClick={onClick}><Icon size={16} aria-hidden="true" /></button>;
}

export function TableEditor() {
  const [restored, setRestored] = useState(false);
  const [draft, setDraft] = useState(exampleTable);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [importText, setImportText] = useState("");
  const [separator, setSeparator] = useState("");
  const [reading, setReading] = useState(false);
  const [selection, setSelection] = useState<{ anchor: Position; focus: Position }>();
  const [past, setPast] = useState<TableDraft[]>([]);
  const [future, setFuture] = useState<TableDraft[]>([]);
  const drag = useRef<{ anchor: Position; editor: HTMLTextAreaElement; moved: boolean } | null>(null);
  const partialDialog = useRef<HTMLDialogElement>(null);
  const [partialSide, setPartialSide] = useState<RuleSide>("bottom");
  const [partialValues, setPartialValues] = useState({ left: "0.5", right: "0.5", thickness: "" });
  const importer = useRef<HTMLDialogElement>(null);
  const clipboardBox = useRef<HTMLTextAreaElement>(null);
  const badLabel = draft.floating && !!draft.caption.trim() && !validTableLabel(draft.label);
  const badStretch = tableRowStretch(draft.rowStretch) === undefined;
  const exportDisabled = badLabel || badStretch || !restored;
  const code = generateLatex(draft);
  const headers = headerRowCount(draft);
  const merges = mergeIndex(draft.merges);
  const range = selection && selectionRange(selection.anchor, selection.focus, draft.merges);
  const selectedMerges = range ? draft.merges.filter(merge => intersects(merge, range)) : [];
  const mergeable = range && range.rowSpan * range.colSpan > 1
    && !selectedMerges.some(merge => merge.row === range.row && merge.column === range.column
      && merge.rowSpan === range.rowSpan && merge.colSpan === range.colSpan);
  const visibleRows = draft.rows.map((row, i) => row.flatMap((value, column) => {
    const key = cellKey(i, column);
    const merge = merges.get(key);
    if (merge && (merge.row !== i || merge.column !== column)) return [];
    const format = draft.cellFormats[key];
    return [{ key, value, column, merge, bold: format?.bold ?? i < headers, italic: !!format?.italic,
      alignment: cellAlignment(draft, i, column, merge) }];
  }));
  const selectedCells = range ? visibleRows.flatMap((row, i) => row.filter(cell => contains(range, i, cell.column))) : [];
  const allBold = selectedCells.length > 0 && selectedCells.every(cell => cell.bold);
  const allItalic = selectedCells.length > 0 && selectedCells.every(cell => cell.italic);
  const packages = [
    ...(draft.style === "booktabs" ? ["booktabs"] : []),
    ...(draft.merges.some(merge => merge.rowSpan > 1) ? ["multirow"] : []),
    ...(draft.width === "natural" ? [] : ["graphicx"]),
  ];

  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      try {
        const parsed = savedDraft.safeParse(JSON.parse(localStorage.getItem(draftKey) ?? "null"));
        if (parsed.success) setDraft(parsed.data);
      } catch {
        // Local storage may be unavailable.
      }
      setRestored(true);
    });
    return () => cancelAnimationFrame(frame);
  }, []);

  useEffect(() => {
    function finishSelection() {
      const current = drag.current;
      drag.current = null;
      if (current?.moved) current.editor.setSelectionRange(current.editor.selectionEnd, current.editor.selectionEnd);
    }
    window.addEventListener("pointerup", finishSelection);
    window.addEventListener("pointercancel", finishSelection);
    return () => {
      window.removeEventListener("pointerup", finishSelection);
      window.removeEventListener("pointercancel", finishSelection);
    };
  }, []);

  function saveDraft(next: TableDraft) {
    setDraft(next);
    setNotice("");
    try {
      localStorage.setItem(draftKey, JSON.stringify(next));
    } catch {
      // Editing and export still work when local storage is unavailable.
    }
  }

  function update(next: TableDraft) {
    setPast(previous => [...previous.slice(-39), draft]);
    setFuture([]);
    saveDraft(next);
  }

  function restore(direction: "undo" | "redo") {
    const next = (direction === "undo" ? past : future).at(-1);
    if (!next) return;
    if (direction === "undo") {
      setPast(previous => previous.slice(0, -1));
      setFuture(previous => [...previous, draft]);
    } else {
      setFuture(previous => previous.slice(0, -1));
      setPast(previous => [...previous, draft]);
    }
    setSelection(current => {
      if (!current) return undefined;
      const clamp = ({ row, column }: Position) => ({
        row: Math.min(row, next.rows.length - 1), column: Math.min(column, next.alignments.length - 1),
      });
      return { anchor: clamp(current.anchor), focus: clamp(current.focus) };
    });
    saveDraft(next);
  }

  function editAxis(axis: "row" | "column", operation: "before" | "after" | "delete") {
    const count = axis === "row" ? rowCount : columnCount;
    const span = range ? (axis === "row" ? range.rowSpan : range.colSpan) : 0;
    if (operation === "delete") {
      if (!range || span >= count) return;
      const first = range[axis];
      update(editTableAxis(draft, axis, first, span, 0));
      selectCell(axis === "row" ? { row: Math.min(first, count - span - 1), column: range.column }
        : { row: range.row, column: Math.min(first, count - span - 1) });
      return;
    }
    if (count >= (axis === "row" ? maxTableRows : maxTableColumns)) return;
    const first = range ? range[axis] + (operation === "after" ? span : 0) : count;
    update(editTableAxis(draft, axis, first, 0, 1));
    selectCell(axis === "row" ? { row: first, column: range?.column ?? 0 } : { row: range?.row ?? 0, column: first });
  }

  function selectCell(position: Position, extend = false) {
    setSelection(current => ({ anchor: extend && current ? current.anchor : position, focus: position }));
  }

  function mergeCells() {
    if (!mergeable || !range) return;
    update({ ...draft, merges: [...draft.merges.filter(merge => !intersects(merge, range)), range] });
    selectCell({ row: range.row, column: range.column });
    setNotice("合并后显示左上角内容，拆分可恢复其他单元格的内容。");
  }

  function splitCells() {
    if (!range || !selectedMerges.length) return;
    update({ ...draft, merges: draft.merges.filter(merge => !intersects(merge, range)) });
    setNotice("已拆分所选单元格。");
  }

  function formatCells(format: CellFormat) {
    const cellFormats = { ...draft.cellFormats };
    const alignment = format.alignment;
    if (alignment && range && range.rowSpan === rowCount && range.colSpan === 1) {
      const alignments = draft.alignments.map((value, column) => column === range.column ? alignment : value);
      for (const [row] of draft.rows.entries()) {
        const key = cellKey(row, range.column);
        if (cellFormats[key]?.alignment) cellFormats[key] = { ...cellFormats[key], alignment: undefined };
      }
      update({ ...draft, alignments, cellFormats });
      return;
    }
    for (const { key } of selectedCells) cellFormats[key] = { ...cellFormats[key], ...format };
    update({ ...draft, cellFormats });
  }

  function applyBorder(action: BorderAction) {
    if (!range || (action === "group" && draft.style !== "booktabs")) return;
    update(editBorders(draft, range, action));
    if (action === "group") setNotice("已添加分组下横线，两端留白。");
  }

  function existingPartial(side: RuleSide) {
    if (!range) return undefined;
    const row = partialRuleRow(range, side);
    return draft.groupRules.find(rule => rule.row === row && rule.from === range.column && rule.to === range.column + range.colSpan);
  }

  function choosePartialSide(side: RuleSide) {
    const style = existingPartial(side) ?? defaultRuleStyle;
    setPartialSide(side);
    setPartialValues({ left: String(style.left), right: String(style.right), thickness: style.thickness?.toString() ?? "" });
  }

  function openPartialDialog() {
    if (!range || draft.style !== "booktabs") return;
    choosePartialSide(!existingPartial("bottom") && existingPartial("top") ? "top" : "bottom");
    partialDialog.current?.showModal();
  }

  function savePartialRule(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!range || draft.style !== "booktabs") return;
    update(editPartialRule(draft, range, partialSide, {
      left: Number(partialValues.left),
      right: Number(partialValues.right),
      thickness: partialValues.thickness ? Number(partialValues.thickness) : undefined,
    }));
    setNotice("已应用局部横线。");
    partialDialog.current?.close();
  }

  function onCellPaste(event: ClipboardEvent<HTMLTextAreaElement>, row: number, column: number) {
    const text = event.clipboardData.getData("text/plain");
    if (!text.includes("\t") && !/\r|\n/.test(text)) return;
    event.preventDefault();
    try {
      const data = readTableData(text, text.includes("\t") ? "\t" : "");
      update(pasteTableData(draft, data, row, column));
      setNotice("已粘贴 " + data.length + " 行、" + data[0].length + " 列。");
    } catch (problem) {
      setNotice(problem instanceof Error ? problem.message : "无法粘贴表格。");
    }
  }

  function openImporter() {
    setError("");
    setImportText("");
    setSeparator("");
    importer.current?.showModal();
    clipboardBox.current?.focus();
  }

  function importData(event: FormEvent) {
    event.preventDefault();
    try {
      const data = readTableData(importText, separator);
      setSelection(undefined);
      update(pasteTableData({ ...draft, headerRows: Math.min(draft.headerRows, data.length),
        rows: [], alignments: [], merges: [], cellFormats: {}, borders: {}, groupRules: [] }, data, 0, 0));
      setNotice("已导入 " + data.length + " 行、" + data[0].length + " 列。");
      importer.current?.close();
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "无法导入表格。");
    }
  }

  async function readFile(file: File) {
    if (file.size > maxImportBytes) {
      setError("导入文件不得超过 1 MB。");
      return;
    }
    setReading(true);
    setError("");
    try {
      setImportText(new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer()));
      setSeparator(file.name.toLowerCase().endsWith(".tsv") ? "\t" : "");
    } catch {
      setError("请将文件保存为 UTF-8 CSV 或 TSV 后再导入。");
    } finally {
      setReading(false);
    }
  }

  async function copyLatex() {
    try {
      await navigator.clipboard.writeText(code);
      setNotice("已复制 LaTeX 源码。");
    } catch {
      setNotice("无法访问剪贴板，可手动选中源码复制。");
    }
  }

  async function downloadLatex() {
    setNotice(await downloadText(code, "table.tex"));
  }

  const rowCount = draft.rows.length;
  const columnCount = draft.alignments.length;

  return (
    <div className={styles.workspace}>
      <section className={styles.panel} aria-labelledby="table-data">
        <div className={styles.panelHead}>
          <h2 id="table-data">表格数据</h2>
          <div className={styles.actions}>
            <button type="button" className="quiet" disabled={!restored} onClick={() => { setSelection(undefined); update(exampleTable); }}>载入示例</button>
            <button type="button" className="button secondary" disabled={!restored} onClick={openImporter}>
              <ClipboardPaste size={16} aria-hidden="true" /> 导入数据
            </button>
          </div>
        </div>
        <fieldset className={styles.fields} disabled={!restored} aria-label="编辑表格">
          <div className={styles.cellToolbar} aria-label="表格编辑工具">
            <div className={styles.toolGroup} role="group" aria-label="行操作">
              <span>行</span>
              <ToolButton icon={ArrowUp} label="在上方插入行" disabled={rowCount >= maxTableRows} onClick={() => editAxis("row", "before")} />
              <ToolButton icon={ArrowDown} label="在下方插入行" disabled={rowCount >= maxTableRows} onClick={() => editAxis("row", "after")} />
              <ToolButton icon={Trash2} label="删除所选行" disabled={!range || range.rowSpan >= rowCount} onClick={() => editAxis("row", "delete")} />
            </div>
            <div className={styles.toolGroup} role="group" aria-label="列操作">
              <span>列</span>
              <ToolButton icon={ArrowLeft} label="在左侧插入列" disabled={columnCount >= maxTableColumns} onClick={() => editAxis("column", "before")} />
              <ToolButton icon={ArrowRight} label="在右侧插入列" disabled={columnCount >= maxTableColumns} onClick={() => editAxis("column", "after")} />
              <ToolButton icon={Trash2} label="删除所选列" disabled={!range || range.colSpan >= columnCount} onClick={() => editAxis("column", "delete")} />
            </div>
            <div className={styles.toolGroup} role="group" aria-label="合并与拆分">
              <span>合并</span>
              <ToolButton icon={Combine} label="合并单元格" disabled={!mergeable} onClick={mergeCells} />
              <ToolButton icon={Split} label="拆分单元格" disabled={!selectedMerges.length} onClick={splitCells} />
            </div>
            <div className={styles.toolGroup} role="group" aria-label="单元格框线">
              <span>框线</span>
              {sides.map(({ action, name, icon }) => <ToolButton key={action} icon={icon} label={name} disabled={!range} onClick={() => applyBorder(action)} />)}
              <select aria-label="更多框线操作" disabled={!range} value="" onChange={event => {
                const action = event.target.value;
                if (action === "custom") openPartialDialog();
                else applyBorder(action as BorderAction);
              }}>
                <option value="" disabled>更多</option>
                <option value="custom" disabled={draft.style !== "booktabs"}>局部横线设置…</option>
                <option value="group" disabled={draft.style !== "booktabs"}>分组下横线（两端留白）</option>
                <option value="outer">外框线</option><option value="none">清除框线</option><option value="preset">恢复样式框线</option>
              </select>
            </div>
            <div className={styles.toolGroup} role="group" aria-label="对齐与字形">
              <span>对齐</span>
              {alignments.map(({ value, label, icon }) => <ToolButton key={value} icon={icon} label={label}
                disabled={!range} pressed={selectedCells.length > 0 && selectedCells.every(cell => cell.alignment === value)}
                onClick={() => formatCells({ alignment: value })} />)}
              <ToolButton icon={Bold} label="加粗单元格" pressed={allBold} disabled={!range} onClick={() => formatCells({ bold: !allBold })} />
              <ToolButton icon={Italic} label="斜体单元格" pressed={allItalic} disabled={!range} onClick={() => formatCells({ italic: !allItalic })} />
            </div>
            <div className={styles.toolGroup} role="group" aria-label="编辑历史">
              <ToolButton icon={Undo2} label="撤销" disabled={!past.length} onClick={() => restore("undo")} />
              <ToolButton icon={Redo2} label="重做" disabled={!future.length} onClick={() => restore("redo")} />
            </div>
          </div>
          <div className={styles.gridScroll}>
            <table className={styles.editor} aria-label="表格单元格">
              <thead><tr><th scope="col">
                <button className={styles.indexButton} type="button" title="选择整张表" aria-label="选择整张表"
                  onClick={() => setSelection({ anchor: { row: 0, column: 0 }, focus: { row: rowCount - 1, column: columnCount - 1 } })}>#</button>
              </th>
                {draft.alignments.map((_, column) => (
                  <th key={column} scope="col">
                    <button className={styles.indexButton} type="button" aria-label={"选择第 " + (column + 1) + " 列"}
                      onClick={() => setSelection({ anchor: { row: 0, column }, focus: { row: rowCount - 1, column } })}>{String.fromCharCode(65 + column)}</button>
                  </th>
                ))}
              </tr></thead>
              <tbody>{visibleRows.map((row, rowIndex) => <tr key={rowIndex} data-header={rowIndex < headers}>
                <th scope="row">
                  <button className={styles.indexButton} type="button" aria-label={"选择第 " + (rowIndex + 1) + " 行"}
                    onClick={() => setSelection({ anchor: { row: rowIndex, column: 0 }, focus: { row: rowIndex, column: columnCount - 1 } })}>{rowIndex + 1}</button>
                </th>
                {row.map(({ value, column, merge, bold, italic, alignment }) => <td key={column}
                  rowSpan={merge?.rowSpan} colSpan={merge?.colSpan}
                  data-selected={!!range && contains(range, rowIndex, column)}
                  onPointerEnter={event => {
                    const current = drag.current;
                    if (current && event.pointerType === "mouse" && event.buttons === 1) {
                      current.moved ||= current.anchor.row !== rowIndex || current.anchor.column !== column;
                      setSelection({ anchor: current.anchor, focus: { row: rowIndex, column } });
                    }
                  }}>
                  <textarea rows={1} aria-label={"第 " + (rowIndex + 1) + " 行第 " + (column + 1) + " 列"}
                    style={{ textAlign: alignText[alignment], fontWeight: bold ? 650 : 400, fontStyle: italic ? "italic" : undefined,
                      minHeight: merge && merge.rowSpan > 1 ? merge.rowSpan * 40 : undefined }}
                    onFocus={() => selectCell({ row: rowIndex, column })}
                    onPointerDown={event => {
                      if (event.button !== 0) return;
                      if (event.shiftKey) event.preventDefault();
                      drag.current = event.pointerType === "mouse" && !event.shiftKey
                        ? { anchor: { row: rowIndex, column }, editor: event.currentTarget, moved: false } : null;
                      selectCell({ row: rowIndex, column }, event.shiftKey);
                    }}
                    onKeyDown={event => {
                      if (!event.ctrlKey || !event.shiftKey || !event.key.startsWith("Arrow")) return;
                      event.preventDefault();
                      const focus = selection?.focus ?? { row: rowIndex, column };
                      selectCell({
                        row: Math.max(0, Math.min(rowCount - 1, focus.row + (event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0))),
                        column: Math.max(0, Math.min(columnCount - 1, focus.column + (event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0))),
                      }, true);
                    }}
                    value={value} onChange={event => {
                      const next = draft.rows.map((previous, index) => index === rowIndex ? [...previous] : previous);
                      next[rowIndex][column] = event.target.value;
                      update({ ...draft, rows: next });
                    }} onPaste={event => onCellPaste(event, rowIndex, column)} />
                </td>)}
              </tr>)}</tbody>
            </table>
          </div>
          <div className={styles.gridFooter}>
            <p className={styles.selectionHint}>拖动或按住 Shift 点击选区。点击行号、列标可选中整行或整列。</p>
            <span>{rowCount} 行 × {columnCount} 列</span>
          </div>
        </fieldset>
      </section>

      <section className={styles.panel} aria-labelledby="table-preview">
        <div className={styles.panelHead}><h2 id="table-preview">排版预览</h2></div>
        <fieldset className={styles.settings} disabled={!restored} aria-label="排版设置">
          <label className={styles.select}>样式
            <select value={draft.style} onChange={event => update({ ...draft, style: event.target.value as TableStyle })}>
              {Object.entries(tableStyles).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
          <label className={styles.check}><input type="checkbox" checked={draft.header} onChange={event => update({ ...draft, header: event.target.checked })} /> 表头</label>
          {draft.header && <label className={styles.select}>表头行数
            <select aria-label="表头行数" value={headers} onChange={event => update({ ...draft, headerRows: Number(event.target.value) })}>
              {draft.rows.map((_, i) => <option key={i} value={i + 1}>{i + 1}</option>)}
            </select>
          </label>}
          <label className={styles.check}><input type="checkbox" checked={draft.floating} onChange={event => update({ ...draft, floating: event.target.checked })} /> 使用 table 环境</label>
          <label className={styles.select}>表格宽度
            <select aria-label="表格宽度" value={draft.width} onChange={event => update({ ...draft, width: event.target.value as TableWidth })}>
              <option value="natural">原始宽度</option>
              <option value="linewidth">当前行宽</option>
              <option value="textwidth">正文总宽</option>
            </select>
          </label>
          <label className={styles.select}>行高倍率
            <input aria-label="行高倍率" type="text" inputMode="decimal" maxLength={12} className={styles.rowStretch}
              value={draft.rowStretch} aria-invalid={badStretch}
              aria-describedby={badStretch ? "table-stretch-error" : undefined}
              onChange={event => update({ ...draft, rowStretch: event.target.value })} />
          </label>
          {badStretch && <p id="table-stretch-error" className={styles.settingsError}>行高倍率须大于 0，例如 1.1。</p>}
          {draft.floating && <div className={styles.captionFields}>
            <label>表题<input value={draft.caption} maxLength={200} onChange={event => update({ ...draft, caption: event.target.value })} /></label>
            <label>交叉引用标签<input value={draft.label} maxLength={80} spellCheck={false} disabled={!draft.caption.trim()} aria-invalid={badLabel} aria-describedby={badLabel ? "table-label-error" : undefined} onChange={event => update({ ...draft, label: event.target.value })} /></label>
            {badLabel && <p id="table-label-error" className={styles.error}>标签仅支持英文字母、数字、冒号、句点、连字符和下划线。</p>}
          </div>}
        </fieldset>
        <TablePreview draft={draft} rows={visibleRows} headers={headers} />
      </section>

      <section className={styles.panel + " " + styles.sourcePanel} aria-labelledby="table-output">
        <div className={styles.panelHead}>
          <h2 id="table-output">LaTeX 源码</h2>
          <div className={styles.actions}>
            <button className="button secondary" type="button" disabled={exportDisabled} onClick={downloadLatex}><Download size={16} aria-hidden="true" /> 下载 .tex</button>
            <button className="button primary" type="button" disabled={exportDisabled} onClick={() => void copyLatex()}><Copy size={16} aria-hidden="true" /> 复制源码</button>
          </div>
        </div>
        {packages.length > 0 && <p className={styles.preamble}>在论文导言区添加 <code>{"\\usepackage{" + packages.join(",") + "}"}</code>。</p>}
        <textarea className={styles.code} readOnly spellCheck={false} value={code} aria-label="生成的 LaTeX 源码" wrap="off" />
      </section>
      <p className={styles.notice} role="status">{notice}</p>

      <dialog ref={partialDialog} className={styles.dialog} aria-labelledby="partial-rule-title">
        <form onSubmit={savePartialRule}>
          <h2 id="partial-rule-title">局部横线</h2>
          <label className={styles.select}>位置
            <select aria-label="横线位置" value={partialSide} onChange={event => choosePartialSide(event.target.value as RuleSide)}>
              <option value="top">选区上方</option>
              <option value="bottom">选区下方</option>
            </select>
          </label>
          <div className={styles.partialFields}>
            <label>左端留白（em）
              <input type="number" min="0" max="10" step="0.01" required value={partialValues.left}
                onChange={event => setPartialValues(values => ({ ...values, left: event.target.value }))} />
            </label>
            <label>右端留白（em）
              <input type="number" min="0" max="10" step="0.01" required value={partialValues.right}
                onChange={event => setPartialValues(values => ({ ...values, right: event.target.value }))} />
            </label>
            <label>线宽（pt）
              <input type="number" min="0.01" max="10" step="0.01" placeholder="随三线表样式" value={partialValues.thickness}
                onChange={event => setPartialValues(values => ({ ...values, thickness: event.target.value }))} />
            </label>
          </div>
          <p>留白设为 0 时，线端会延伸到选区边缘。</p>
          <div className={styles.actions}>
            <button className="quiet" type="button" disabled={!existingPartial(partialSide)} onClick={() => {
              if (!range) return;
              update(editPartialRule(draft, range, partialSide));
              partialDialog.current?.close();
            }}>删除局部横线</button>
            <button className="button secondary" type="button" onClick={() => partialDialog.current?.close()}>取消</button>
            <button className="button primary" type="submit">应用横线</button>
          </div>
        </form>
      </dialog>

      <dialog ref={importer} className={styles.dialog} aria-labelledby="table-import-title">
        <form onSubmit={importData}>
          <h2 id="table-import-title">导入表格数据</h2>
          <p>从 Excel 或 WPS 复制单元格，或选择 UTF-8 CSV、TSV 文件。导入会替换当前表格的数据。</p>
          <input type="file" aria-label="选择 CSV 或 TSV 文件" accept=".csv,.tsv,text/csv,text/tab-separated-values" disabled={reading}
            onChange={event => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = "";
              if (file) void readFile(file);
            }} />
          <label>表格内容<textarea ref={clipboardBox} rows={7} value={importText} onChange={event => setImportText(event.target.value)} /></label>
          <label className={styles.select}>分隔符
            <select value={separator} onChange={event => setSeparator(event.target.value)}>
              <option value="">自动识别</option><option value={"\t"}>制表符</option><option value=",">逗号</option><option value=";">分号</option>
            </select>
          </label>
          {error && <p className={styles.error} role="alert">{error}</p>}
          <div className={styles.actions}>
            <button className="button secondary" type="button" disabled={reading} onClick={() => importer.current?.close()}>取消</button>
            <button className="button primary" type="submit" disabled={reading || !importText.trim()}>导入表格</button>
          </div>
        </form>
      </dialog>
    </div>
  );
}
