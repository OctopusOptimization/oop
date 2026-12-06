"use client";

import { type FormEvent, type PointerEvent, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { Popover } from "@base-ui/react/popover";
import { Check, ChevronDown, Copy, Keyboard, Minus, Pencil, Plus, Star, Trash2, WrapText } from "lucide-react";
import katex from "katex";
import type { MathfieldElement } from "mathlive";
import { categories, formats, templates, type FormulaItem } from "./formula-library";
import { FormulaOcrPanel } from "./formula-ocr-panel";
import { repairRecognizedFormula } from "./formula-ocr-repair";
import { formatLatexFragment } from "../../lib/latex-format";
import styles from "./equation-editor.module.css";

type View = "visual" | "source";
type MathMode = "display" | "inline";
type LibraryTab = "symbols" | "templates" | "favorites" | "ocr";
type Favorite = { name: string; latex: string };
type FavoriteName = { latex: string; previousName?: string };

const sourceLimit = 12000;
const legacyFavoritesKey = "research-tools.formula-favorites.v1";
const favoritesKey = "research-tools.formula-favorites.v2";
const favoriteLimit = 30;
const favoriteNameLimit = 60;
const unnamedFavorite = "未命名公式";
const delimiters = [["$$", "$$"], ["\\[", "\\]"], ["\\(", "\\)"], ["$", "$"]] as const;
const displayEnvironment = /^\\begin\{(equation\*?|align\*?|alignat\*?|flalign\*?|gather\*?|multline\*?|displaymath)\}[\s\S]*\\end\{\1\}$/;
const libraryTabs: { id: LibraryTab; label: string }[] = [
  { id: "symbols", label: "快捷工具" }, { id: "templates", label: "公式模板" },
  { id: "ocr", label: "截图识别" }, { id: "favorites", label: "收藏夹" },
];

function readFavorites(): Favorite[] {
  const raw = localStorage.getItem(favoritesKey) ?? localStorage.getItem(legacyFavoritesKey);
  if (!raw) return [];
  let saved: unknown;
  try {
    saved = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(saved)) return [];
  const favorites = new Map<string, Favorite>();
  for (const item of saved) {
    const latex = typeof item === "string" ? item : item?.latex;
    if (typeof latex !== "string" || !latex.trim() || latex.length > sourceLimit || favorites.has(latex)) continue;
    const name = typeof item?.name === "string" ? item.name.trim().slice(0, favoriteNameLimit) : "";
    favorites.set(latex, { latex, name: name || unnamedFavorite });
    if (favorites.size === favoriteLimit) break;
  }
  return [...favorites.values()];
}

function formulaBody(source: string) {
  const value = source.trim();
  const pair = delimiters.find(([open, close]) =>
    value.length >= open.length + close.length && value.startsWith(open) && value.endsWith(close),
  );
  return pair ? value.slice(pair[0].length, -pair[1].length).trim() : value;
}

function renderFormula(source: string, mode: MathMode, output: "html" | "htmlAndMathml" = "htmlAndMathml") {
  const body = formulaBody(source);
  const hasSlots = /\\placeholder(?:\[|\{)/.test(body);
  const preview = body.replace(/\\placeholder(?:\[[^\]]*\])?\{\}/g, "\\square ");
  if (!body) return { body, html: "", error: "", hasSlots };
  try {
    const html = katex.renderToString(preview, {
      displayMode: mode === "display", output, throwOnError: true, trust: false,
      strict: "ignore", maxExpand: 1000, maxSize: 20,
    });
    return { body, html, error: "", hasSlots };
  } catch (error) {
    const message = error instanceof katex.ParseError
      ? error.message.replace(/^KaTeX parse error:\s*/, "")
      : "公式无法渲染，请检查输入。";
    return { body, html: "", error: message, hasSlots };
  }
}

function materialize(pattern: string, selected: string) {
  let text = "";
  let cursor: number | undefined;
  for (const piece of pattern.split(/(#0|#\?)/)) {
    if (piece === "#0" && selected) text += selected;
    else if (piece === "#0" || piece === "#?") cursor ??= text.length;
    else text += piece;
  }
  return { text, cursor: cursor ?? text.length };
}

function MathFace({ latex }: { latex: string }) {
  const { html } = useMemo(() => renderFormula(latex, "display", "html"), [latex]);
  return <span className={styles.face} aria-hidden="true">
    {html ? <span dangerouslySetInnerHTML={{ __html: html }} /> : "预览不可用"}
  </span>;
}

function FavoriteNameDialog({ favorite, onSave, onClose }: {
  favorite: FavoriteName;
  onSave: (name: string) => string | undefined;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState("");
  const title = favorite.previousName === undefined ? "收藏公式" : "重命名公式";

  useEffect(() => {
    dialog.current?.showModal();
    input.current?.select();
  }, []);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = input.current?.value.trim();
    if (!name) {
      setError("请输入公式名称。");
      input.current?.focus();
      return;
    }
    const message = onSave(name);
    if (message) setError(message);
  }

  return (
    <dialog ref={dialog} className={styles.favoriteDialog} aria-labelledby="favorite-dialog-title" onCancel={onClose}>
      <form onSubmit={submit}>
        <h2 id="favorite-dialog-title">{title}</h2>
        <div className={styles.favoritePreview}><MathFace latex={favorite.latex} /></div>
        <label htmlFor="favorite-name">公式名称</label>
        <input ref={input} id="favorite-name" required maxLength={favoriteNameLimit}
          defaultValue={favorite.previousName === unnamedFavorite ? "" : favorite.previousName}
          placeholder="例如 样本方差" onChange={() => setError("")} />
        {error && <p className={styles.nameError} role="alert">{error}</p>}
        <div className={styles.dialogActions}>
          <button className="button secondary" type="button" onClick={onClose}>取消</button>
          <button className="button primary" type="submit">{favorite.previousName === undefined ? "保存收藏" : "保存名称"}</button>
        </div>
      </form>
    </dialog>
  );
}

function SymbolPalette({ disabled, onInsert }: { disabled: boolean; onInsert: (latex: string) => void }) {
  const actions = useRef<Popover.Root.Actions | null>(null);
  const closeTimer = useRef<number | undefined>(undefined);

  useEffect(() => () => window.clearTimeout(closeTimer.current), []);

  function cancelClose() {
    window.clearTimeout(closeTimer.current);
  }

  function closeAfterMouseLeave(event: PointerEvent<HTMLElement>) {
    if (event.pointerType !== "mouse") return;
    cancelClose();
    // Leave room to cross the short gap between a clicked trigger and the panel.
    closeTimer.current = window.setTimeout(() => actions.current?.close(), 160);
  }

  function renderItem([label, latex, pattern]: FormulaItem, compact = false) {
    return (
      <Popover.Close key={label} disabled={disabled} aria-label={"插入" + label}
        title={compact ? label + " · " + latex : undefined}
        onClick={() => requestAnimationFrame(() => onInsert(pattern ?? latex + " "))}>
        <MathFace latex={latex} />
        {!compact && <span>{label}</span>}
      </Popover.Close>
    );
  }

  return (
    <Popover.Root<(typeof categories)[number]> actionsRef={actions} onOpenChange={cancelClose}>
      {({ payload }) => <>
        <div className={styles.categories} role="group" aria-label="符号分类">
          {categories.map(category => (
            <Popover.Trigger key={category.name} payload={category} openOnHover delay={90} closeDelay={100}
              onPointerEnter={cancelClose}
              onPointerLeave={event => {
                if (event.currentTarget.getAttribute("aria-expanded") === "true") closeAfterMouseLeave(event);
              }}>
              <MathFace latex={category.sample} />
              <span className={styles.categoryLabel}>{category.name}<ChevronDown size={12} aria-hidden="true" /></span>
            </Popover.Trigger>
          ))}
        </div>
        {payload && <Popover.Portal>
          <Popover.Positioner sideOffset={5} collisionPadding={10} align="start" positionMethod="fixed"
            className={payload.groups ? styles.groupedPositioner : styles.symbolPositioner}>
            <Popover.Popup aria-label={payload.name} className={styles.symbolPopup}
              initialFocus={type => type === "keyboard"}
              onPointerEnter={cancelClose} onPointerLeave={closeAfterMouseLeave}>
              {payload.groups ? payload.groups.map(group => (
                <section key={group.name} className={styles.symbolGroup} aria-label={group.name}>
                  <h3>{group.name}<span lang="en">{group.english}</span></h3>
                  <div className={payload.compact ? styles.compactSymbols : `${styles.symbols} ${styles.structureSymbols}`}>
                    {group.items.map(item => renderItem(item, payload.compact))}
                  </div>
                </section>
              )) : <div className={styles.symbols}>{payload.items.map(item => renderItem(item))}</div>}
            </Popover.Popup>
          </Popover.Positioner>
        </Popover.Portal>}
      </>}
    </Popover.Root>
  );
}

export function EquationEditor() {
  const [source, setSource] = useState(templates[0][1]);
  const [view, setView] = useState<View>("source");
  const [mode, setMode] = useState<MathMode>("display");
  const [tab, setTab] = useState<LibraryTab>("symbols");
  const [query, setQuery] = useState("");
  const [favorites, setFavorites] = useState<Favorite[]>([]);
  const [favoriteName, setFavoriteName] = useState<FavoriteName | null>(null);
  const [zoom, setZoom] = useState(100);
  const [notice, setNotice] = useState("");
  const [formatUndo, setFormatUndo] = useState<{ before: string; after: string }>();
  const [fieldStatus, setFieldStatus] = useState<"loading" | "ready" | "failed">("loading");
  const sourceRef = useRef<HTMLTextAreaElement>(null);
  const visualHost = useRef<HTMLDivElement>(null);
  const fieldRef = useRef<MathfieldElement | null>(null);
  const visualSource = useRef<string | null>(null);
  const deferredSource = useDeferredValue(source);
  const preview = useMemo(() => renderFormula(deferredSource, mode), [deferredSource, mode]);
  const pending = deferredSource !== source;
  const canExport = !pending && Boolean(preview.html) && !preview.hasSlots;
  const isFavorite = favorites.some(favorite => favorite.latex === preview.body);
  const visibleTemplates = templates.filter(([label, latex]) => (label + " " + latex).toLowerCase().includes(query.trim().toLowerCase()));

  useEffect(() => {
    function refreshFavorites() {
      try {
        setFavorites(readFavorites());
      } catch {
        // The editor still works when local storage is unavailable.
      }
    }
    function onStorage(event: StorageEvent) {
      if (event.key === null || event.key === favoritesKey || event.key === legacyFavoritesKey) refreshFavorites();
    }
    const frame = requestAnimationFrame(refreshFavorites);
    window.addEventListener("storage", onStorage);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  useEffect(() => {
    let active = true;
    let field: MathfieldElement | undefined;
    Promise.all([import("mathlive"), import("dompurify")]).then(([mathlive, sanitizer]) => {
      if (!active || !visualHost.current) return;
      const Mathfield = mathlive.MathfieldElement;
      // The route already serves the compatible KaTeX font faces from the app.
      Mathfield.fontsDirectory = null;
      Mathfield.soundsDirectory = null;
      Mathfield.locale = "zh-CN";
      Mathfield.createHTML = html => sanitizer.default.sanitize(html);
      const editor = new Mathfield();
      field = editor;
      editor.setAttribute("aria-label", "可视化公式");
      editor.setAttribute("placeholder", "\\text{输入公式，或从上方插入结构}");
      editor.mathVirtualKeyboardPolicy = "manual";
      editor.addEventListener("input", () => {
        const next = editor.getValue();
        if (next.length > sourceLimit) {
          editor.setValue(formulaBody(visualSource.current ?? ""), { silenceNotifications: true });
          setNotice("公式最多可输入 " + sourceLimit + " 个字符。");
          return;
        }
        visualSource.current = next;
        setSource(next);
        setNotice("");
      });
      visualHost.current.replaceChildren(editor);
      fieldRef.current = editor;
      setFieldStatus("ready");
    }).catch(() => {
      if (active) setFieldStatus("failed");
    });
    return () => {
      active = false;
      field?.remove();
      fieldRef.current = null;
      visualSource.current = null;
    };
  }, []);

  useEffect(() => {
    const field = fieldRef.current;
    if (view !== "visual" || fieldStatus !== "ready" || !field || visualSource.current === source) return;
    field.setValue(formulaBody(source), { silenceNotifications: true });
    visualSource.current = source;
  }, [source, view, fieldStatus]);

  function changeSource(next: string) {
    setSource(next);
    setNotice("");
    setFormatUndo(undefined);
  }

  function focusSource(position?: number) {
    requestAnimationFrame(() => {
      const editor = sourceRef.current;
      if (!editor) return;
      editor.focus({ preventScroll: true });
      if (position !== undefined) editor.setSelectionRange(position, position);
    });
  }

  function focusCurrent() {
    if (view === "source") focusSource();
    else requestAnimationFrame(() => fieldRef.current?.focus());
  }

  function chooseView(next: View) {
    setView(next);
    setNotice("");
    if (next === "source") focusSource();
    else requestAnimationFrame(() => fieldRef.current?.focus());
  }

  function formatSource() {
    const formatted = formatLatexFragment(source);
    if (formatted === source) { setNotice("没有可应用的排版调整。"); return; }
    if (formatted.length > sourceLimit) { setNotice("格式化结果超出公式长度上限。"); return; }
    const before = renderFormula(source, mode, "html");
    const after = renderFormula(formatted, mode, "html");
    if (before.html && before.html !== after.html) {
      setNotice("此公式使用特殊排版，已保留原源码。");
      return;
    }
    chooseView("source");
    setFormatUndo({ before: source, after: formatted });
    setSource(formatted);
    setNotice("已格式化公式源码。");
  }

  function insert(pattern: string) {
    if (view === "visual") {
      const field = fieldRef.current;
      if (!field) return;
      field.focus();
      field.insert(pattern, { format: "latex", selectionMode: "placeholder" });
      return;
    }
    const editor = sourceRef.current;
    if (!editor) return;
    const start = editor.selectionStart;
    const end = editor.selectionEnd;
    const before = source.slice(0, start);
    const line = before.slice(before.lastIndexOf("\n") + 1);
    const indent = /^[ \t]*/.exec(line)?.[0] ?? "";
    const snippet = indent ? pattern.replaceAll("\n", "\n" + indent) : pattern;
    const { text, cursor } = materialize(snippet, source.slice(start, end));
    const next = before + text + source.slice(end);
    if (next.length > sourceLimit) {
      setNotice("公式最多可输入 " + sourceLimit + " 个字符。");
      return;
    }
    changeSource(next);
    focusSource(start + cursor);
  }

  function loadFormula(latex: string) {
    changeSource(latex);
    setMode("display");
    if (view === "source") focusSource(latex.length);
    else focusCurrent();
  }

  function writeFavorites(next: Favorite[], message: string) {
    localStorage.setItem(favoritesKey, JSON.stringify(next));
    setFavorites(next);
    setNotice(message);
  }

  function addFavorite() {
    if (isFavorite) {
      setTab("favorites");
    } else if (favorites.length >= favoriteLimit) {
      setNotice("收藏夹最多保存 " + favoriteLimit + " 条公式，可先移除一条。");
    } else {
      setFavoriteName({ latex: preview.body });
    }
  }

  function saveFavoriteName(name: string) {
    if (!favoriteName) return;
    try {
      const current = readFavorites();
      const existing = current.find(item => item.latex === favoriteName.latex);
      if (!existing && favoriteName.previousName !== undefined) return "这条公式已被取消收藏。";
      if (!existing && current.length >= favoriteLimit) return "收藏夹已满，可先移除一条公式。";
      const entry = { latex: favoriteName.latex, name };
      const next = existing
        ? current.map(item => item.latex === entry.latex ? entry : item)
        : [entry, ...current];
      writeFavorites(next, existing ? "已保存公式名称。" : "已收藏当前公式。");
      setFavoriteName(null);
    } catch {
      return "浏览器无法保存收藏。";
    }
  }

  function removeFavorite(latex: string) {
    try {
      writeFavorites(readFavorites().filter(item => item.latex !== latex), "已取消收藏。");
    } catch {
      setNotice("浏览器无法取消收藏。");
    }
  }

  async function copy(value: string, message: string) {
    try {
      await navigator.clipboard.writeText(value);
      setNotice(message);
    } catch {
      setNotice("无法访问剪贴板。可切换到源码并手动复制。");
    }
  }

  function copyFormula() {
    const { body } = preview;
    const wrapped = mode === "inline" ? "\\(" + body + "\\)" : "\\[\n" + body + "\n\\]";
    void copy(displayEnvironment.test(body) ? body : wrapped, "已复制带定界符的 LaTeX。");
  }

  const insertionUnavailable = view === "visual" && fieldStatus !== "ready";

  return (
    <div className={styles.workspace}>
      <section className={styles.library} aria-label="公式工具">
        <div className={styles.tabs} role="group" aria-label="公式库">
          {libraryTabs.map(item => <button key={item.id} type="button" aria-pressed={tab === item.id} onClick={() => setTab(item.id)}>
            {item.label}{item.id === "favorites" && favorites.length > 0 && <span className={styles.count}> {favorites.length}</span>}
          </button>)}
        </div>
        {tab === "symbols" && <SymbolPalette disabled={insertionUnavailable} onInsert={insert} />}
        {tab === "ocr" && <FormulaOcrPanel onRecognized={latex => {
          const candidates = [repairRecognizedFormula(latex, true), repairRecognizedFormula(latex), latex];
          const previewable = candidates.find(candidate => renderFormula(candidate, "display").html);
          const next = previewable ?? latex;
          changeSource(next);
          setView("source");
          setMode("display");
          focusSource(next.length);
          return !!previewable;
        }} />}
        {tab === "templates" && <div className={styles.collection}>
          <input type="search" aria-label="搜索公式模板" placeholder="按名称或 LaTeX 搜索" value={query} onChange={event => setQuery(event.target.value)} />
          <div className={styles.cards}>
            {visibleTemplates.map(([label, latex]) => <button key={label} type="button" onClick={() => loadFormula(latex)}>
              <MathFace latex={latex} /><span>{label}</span>
            </button>)}
          </div>
          {!visibleTemplates.length && <p className={styles.empty}>没有匹配的模板。</p>}
        </div>}
        {tab === "favorites" && <div className={styles.collection}>
          {!favorites.length && <p className={styles.empty}>收藏当前公式后，可在这里重新载入。</p>}
          {favorites.length > 0 && <ul className={styles.saved}>
            {favorites.map(favorite => <li key={favorite.latex} className={styles.savedCard}>
              <button type="button" className={styles.savedFormula} aria-label={"载入收藏 " + favorite.name} onClick={() => loadFormula(favorite.latex)}>
                <MathFace latex={favorite.latex} /><span className={styles.savedName}>{favorite.name}</span>
              </button>
              <div className={styles.favoriteActions}>
                <button className="quiet icon-only" type="button" aria-label={"重命名 " + favorite.name} title="重命名"
                  onClick={() => setFavoriteName({ latex: favorite.latex, previousName: favorite.name })}><Pencil size={16} aria-hidden="true" /></button>
                <button className="quiet icon-only" type="button" aria-label={"取消收藏 " + favorite.name} title="取消收藏"
                  onClick={() => removeFavorite(favorite.latex)}><Trash2 size={16} aria-hidden="true" /></button>
              </div>
            </li>)}
          </ul>}
        </div>}
      </section>

      <section className={styles.editor} aria-labelledby="formula-input-title">
        <div className={styles.editorBar}>
          <h2 id="formula-input-title">公式编辑</h2>
          <div className={styles.formatting} role="group" aria-label="公式格式">
            {formats.map(group => <select key={group.label} aria-label={group.label} value="" disabled={insertionUnavailable}
              onChange={event => insert(event.target.value)}>
              <option value="" disabled>{group.label}</option>
              {group.items.map(([label, latex]) => <option key={label} value={latex}>{label}</option>)}
            </select>)}
            <button className="quiet" type="button" disabled={!source.trim()} onClick={formatSource}>
              <WrapText size={15} aria-hidden="true" />格式化源码
            </button>
            <button className="quiet" type="button" disabled={!source} onClick={() => { changeSource(""); focusCurrent(); }}>
              <Trash2 size={15} aria-hidden="true" />清空
            </button>
          </div>
          <div className={styles.editorActions}>
            <div className={styles.segment} role="group" aria-label="编辑方式">
              <button type="button" aria-pressed={view === "source"} onClick={() => chooseView("source")}>源码</button>
              <button type="button" aria-pressed={view === "visual"} onClick={() => chooseView("visual")}>可视化</button>
            </div>
            <div className={styles.zoom} role="group" aria-label="显示缩放">
              <button type="button" aria-label="缩小公式" disabled={zoom <= 70} onClick={() => setZoom(value => value - 10)}><Minus size={16} aria-hidden="true" /></button>
              <output aria-label="当前缩放">{zoom}%</output>
              <button type="button" aria-label="放大公式" disabled={zoom >= 160} onClick={() => setZoom(value => value + 10)}><Plus size={16} aria-hidden="true" /></button>
            </div>
          </div>
        </div>
        <div className={styles.editorSurface} style={{ fontSize: zoom + "%" }}>
          <div className={styles.visual} hidden={view !== "visual"}>
            <div ref={visualHost} />
            {fieldStatus === "loading" && <p className={styles.empty} role="status">正在载入可视化编辑器…</p>}
            {fieldStatus === "failed" && <p className={styles.empty} role="status">可视化编辑器未能加载。仍可切换到源码编辑。</p>}
          </div>
          <textarea ref={sourceRef} className={styles.source} aria-label="LaTeX 源码" spellCheck={false} autoCapitalize="off" autoCorrect="off"
            hidden={view !== "source"} maxLength={sourceLimit} value={source} placeholder={"例如 \\frac{a}{b}"}
            onChange={event => changeSource(event.target.value)} />
        </div>
        <div className={styles.editorFooter}>
          {view === "visual" && fieldStatus === "ready" && <button className="quiet" type="button" onClick={() => {
            fieldRef.current?.focus();
            window.mathVirtualKeyboard?.show();
          }}><Keyboard size={17} aria-hidden="true" />公式键盘</button>}
          <p className={styles.notice} role="status">{notice}</p>
          {formatUndo?.after === source && <button className="quiet" type="button" onClick={() => {
            changeSource(formatUndo.before);
            chooseView("source");
            setNotice("已撤销格式化。");
          }}>撤销格式化</button>}
        </div>
      </section>

      <section className={styles.output} aria-labelledby="formula-preview-title">
        <div className={styles.outputHead}>
          <h2 id="formula-preview-title">公式预览</h2>
          <div className={styles.segment} role="group" aria-label="排版方式">
            <button type="button" aria-pressed={mode === "display"} onClick={() => { setMode("display"); setNotice(""); }}>独立公式</button>
            <button type="button" aria-pressed={mode === "inline"} onClick={() => { setMode("inline"); setNotice(""); }}>行内公式</button>
          </div>
        </div>
        <div className={styles.preview} role="region" aria-label="渲染结果" tabIndex={0} aria-busy={pending}>
          {preview.error
            ? <div className={styles.error} role="status"><strong>公式语法有误或命令暂不支持</strong><p>{preview.error}</p></div>
            : preview.html
              ? <div className={styles.rendered} data-mode={mode} style={{ fontSize: zoom * .0122 + "rem" }} dangerouslySetInnerHTML={{ __html: preview.html }} />
              : <p className={styles.empty}>输入公式后在这里预览。</p>}
        </div>
        <div className={styles.outputFooter}>
          <span className={styles.hint}>{preview.hasSlots ? "填完公式里的空位后可复制或收藏。" : ""}</span>
          <button className="button secondary" type="button" disabled={!canExport} onClick={addFavorite}>
            {isFavorite ? <Check size={16} aria-hidden="true" /> : <Star size={16} aria-hidden="true" />}{isFavorite ? "已收藏" : "收藏公式"}
          </button>
          <button className="button secondary" type="button" disabled={!source.trim()} onClick={() => void copy(source, "已复制 LaTeX 源码。")}>
            <Copy size={16} aria-hidden="true" />复制源码
          </button>
          <button className="button primary" type="button" disabled={!canExport} onClick={copyFormula}>
            <Copy size={16} aria-hidden="true" />复制带定界符
          </button>
        </div>
      </section>
      {favoriteName && <FavoriteNameDialog favorite={favoriteName} onSave={saveFavoriteName} onClose={() => setFavoriteName(null)} />}
    </div>
  );
}
