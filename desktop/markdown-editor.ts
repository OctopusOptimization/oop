import DOMPurify from "dompurify";
import Vditor from "vditor";
import "vditor/dist/index.css";
import { markdownAssets } from "./markdown-assets";

const scripts = [
  ["vditorI18nScriptzh_CN", "i18n/zh_CN.js"],
  ["vditorLuteScript", "lute/lute.min.js"],
  ["oopVditorIcons", "icons/ant.js"],
] as const;
const loading = new Map<string, Promise<void>>();

export function prepareMarkdownEditor() {
  return Promise.all(scripts.map(([id, path]) => {
    if (document.getElementById(id)) return Promise.resolve();
    const pending = loading.get(id);
    if (pending) return pending;
    const script = document.createElement("script");
    const promise = new Promise<void>((resolve, reject) => {
      script.src = `${markdownAssets}/dist/js/${path}`;
      script.onload = () => { script.id = id; resolve(); };
      script.onerror = () => { script.remove(); reject(new Error("无法加载 Markdown 编辑器资源。")); };
      document.head.appendChild(script);
    }).finally(() => { loading.delete(id); });
    loading.set(id, promise);
    return promise;
  }));
}

function safePreview(html: string) {
  const fragment = DOMPurify.sanitize(html, { RETURN_DOM_FRAGMENT: true, FORBID_TAGS: ["style", "iframe", "video", "audio"] });
  // Render optional diagram formats as code. Those plugins are not included in the desktop bundle.
  const languages = ["abc", "echarts", "flowchart", "graphviz", "markmap", "mermaid", "mindmap", "plantuml", "smiles", "wavedrom"];
  for (const block of fragment.querySelectorAll(languages.map(name => ".language-" + name).join(","))) {
    const code = document.createElement("code");
    code.textContent = block.getAttribute("data-code") ?? block.textContent;
    if (block.parentElement?.tagName === "PRE") block.replaceWith(code);
    else {
      const pre = document.createElement("pre");
      pre.appendChild(code);
      block.replaceWith(pre);
    }
  }
  const template = document.createElement("template");
  template.content.append(fragment);
  return template.innerHTML;
}

const toolbar = ["headings", "bold", "italic", "strike", "link", "|", "list", "ordered-list", "check", "quote",
  "|", "table", "code", "inline-code", "line", "|", "undo", "redo", "|",
  { name: "edit-mode", tip: "编辑模式", icon: '<span class="document-editor-mode">编辑模式 ▾</span>' }];

export function mountMarkdownEditor(element: HTMLElement, value: string, archived: boolean, callbacks: {
  ready: (editor: Vditor) => void;
  input: (body: string) => void;
  select: (text: string) => void;
}) {
  const editor = new Vditor(element, {
    cdn: markdownAssets,
    icon: undefined,
    lang: "zh_CN",
    height: "clamp(360px, 64dvh, 760px)",
    mode: "ir",
    placeholder: "使用 Markdown 写笔记。行内公式用 $…$，独立公式用 $$…$$。",
    value,
    cache: { enable: false },
    hint: { emoji: {} },
    toolbar,
    undoDelay: 100,
    preview: {
      actions: [], delay: 150, render: { media: { enable: false } },
      markdown: { sanitize: true, codeBlockPreview: false }, transform: safePreview,
    },
    link: {
      click: link => {
        const href = link?.getAttribute("href") ?? link?.textContent?.trim();
        if (href && /^https?:\/\//i.test(href)) window.open(href, "_blank", "noopener,noreferrer");
      },
    },
    input: callbacks.input,
    after: () => {
      const fields = element.querySelectorAll<HTMLElement>(".vditor-sv, .vditor-ir > .vditor-reset, .vditor-wysiwyg > .vditor-reset");
      for (const field of fields) {
        field.setAttribute("aria-label", field.matches("textarea") ? "Markdown 源码" : "Markdown 正文");
        field.setAttribute("aria-multiline", "true");
        if (!field.matches("textarea")) field.setAttribute("role", "textbox");
      }
      element.querySelector(".vditor-preview")?.setAttribute("aria-label", "Markdown 预览");
      if (archived) editor.disabled();
      callbacks.ready(editor);
    },
  });

  const select = () => {
    const textSelection = window.getSelection();
    const source = element.querySelector<HTMLTextAreaElement>("textarea.vditor-sv");
    if (source && document.activeElement === source) {
      callbacks.select(source.value.slice(source.selectionStart, source.selectionEnd).trim());
    } else if (textSelection?.anchorNode && textSelection.focusNode &&
      element.contains(textSelection.anchorNode) && element.contains(textSelection.focusNode)) {
      callbacks.select(textSelection.toString().trim());
    }
  };
  if (!archived) document.addEventListener("selectionchange", select);
  return () => {
    document.removeEventListener("selectionchange", select);
    editor.destroy();
  };
}
