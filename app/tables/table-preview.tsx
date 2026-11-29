import { createTableRules, ruleSegments, tableRowStretch, type Alignment, type CellRange, type TableDraft } from "./table-latex";
import styles from "./table-editor.module.css";

export const alignText = { l: "left", c: "center", r: "right" } as const;

type PreviewCell = {
  value: string;
  column: number;
  merge?: CellRange;
  bold: boolean;
  italic: boolean;
  alignment: Alignment;
};

export function TablePreview({ draft, rows, headers }: { draft: TableDraft; rows: PreviewCell[][]; headers: number }) {
  const { rowRules, vertical } = createTableRules(draft);
  const columns = draft.alignments.length;
  const rowHeight = 34 * (tableRowStretch(draft.rowStretch) ?? 1);
  return (
    <div className={styles.paper}>
      <div className={styles.gridScroll}>
        <div className={styles.previewSheet}>
          {draft.floating && draft.caption.trim() && <div className={styles.previewCaption}>{draft.caption}</div>}
          <div role="table" aria-label="表格预览" className={styles.preview}
            style={{ gridTemplateColumns: "repeat(" + columns + ", minmax(54px, max-content))",
              gridAutoRows: "minmax(" + rowHeight + "px, auto)" }}>
            {rows.map((cells, row) => <div role="row" className={styles.previewRow} key={row}>
              {cells.map(({ column, value, merge, bold, italic, alignment }) =>
                <div role={row < headers ? "columnheader" : "cell"} key={column}
                  aria-colspan={merge?.colSpan} aria-rowspan={merge?.rowSpan}
                  className={styles.previewCell}
                  style={{
                    gridRow: (row + 1) + " / span " + (merge?.rowSpan ?? 1),
                    gridColumn: (column + 1) + " / span " + (merge?.colSpan ?? 1),
                    textAlign: alignText[alignment], fontWeight: bold ? 700 : 400,
                    fontStyle: italic ? "italic" : undefined,
                  }}>{value}</div>,
              )}
            </div>)}
            {Array.from({ length: rows.length + 1 }, (_, row) =>
              rowRules(row).map(({ from, to, weight, partial }) =>
                <span aria-hidden="true" key={"h:" + row + ":" + from} className={styles.previewRule}
                  data-rule="horizontal" data-boundary={row} data-partial={!!partial}
                  style={{ gridRow: row || 1, gridColumn: (from + 1) + " / " + (to + 1),
                    alignSelf: row ? "end" : "start",
                    height: partial?.thickness === undefined ? weight : partial.thickness + "pt",
                    marginInlineStart: partial ? partial.left + "em" : undefined,
                    marginInlineEnd: partial ? partial.right + "em" : undefined }} />,
              ),
            )}
            {Array.from({ length: columns + 1 }, (_, column) =>
              ruleSegments(rows.length, row => vertical(row, column)).map(({ from, to, weight }) =>
                <span aria-hidden="true" key={"v:" + column + ":" + from} className={styles.previewRule}
                  data-rule="vertical" data-boundary={column}
                  style={{ gridColumn: column || 1, gridRow: (from + 1) + " / " + (to + 1),
                    justifySelf: column ? "end" : "start", width: weight }} />,
              ),
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
