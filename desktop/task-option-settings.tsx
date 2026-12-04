import { useEffect, useState, useSyncExternalStore, type FormEvent } from "react";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { changeProjects, getProjects, readProjects, refreshProjects, subscribeProjects, type Change, type TaskField, type TaskOption } from "./project-data";
import { taskOptionsFor, taskOptionStyle } from "./task-options";

const fieldLabels = { status: "状态", priority: "优先级" };
const defaultOptionColor = "#537cda";
const hexColor = /^#[0-9a-f]{6}$/i;
type Draft = Pick<TaskOption, "field" | "name" | "color"> & { id?: string };

export function TaskOptionSettings() {
  const workspace = useSyncExternalStore(subscribeProjects, getProjects);
  const [draft, setDraft] = useState<Draft>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [loadError, setLoadError] = useState(false);
  const [removing, setRemoving] = useState<TaskOption>();

  useEffect(() => {
    void readProjects().catch(() => setLoadError(true));
  }, []);

  async function save(change: Change) {
    setBusy(true);
    setError("");
    try {
      await changeProjects(change);
      setDraft(undefined);
      setRemoving(undefined);
    } catch (reason) {
      setError(typeof reason === "string" ? reason : "保存待办选项失败，请重试。");
    } finally {
      setBusy(false);
    }
  }

  function edit(field: TaskField, option?: TaskOption) {
    setRemoving(undefined);
    setError("");
    setDraft(option ?? { field, name: "", color: defaultOptionColor });
  }

  function editor(field: TaskField) {
    if (!draft) return null;
    const validColor = hexColor.test(draft.color);
    function submit(event: FormEvent<HTMLFormElement>) {
      event.preventDefault();
      if (busy || !draft?.name.trim() || !validColor) return;
      void save({ type: "saveTaskOption", field, id: draft.id, name: draft.name.trim(), color: draft.color });
    }
    return <form className="oop-task-option-editor" onSubmit={submit}>
      <label>名称<input type="text" value={draft.name} required maxLength={24} disabled={busy}
        onChange={event => setDraft({ ...draft, name: event.target.value })} /></label>
      <div className="oop-task-option-color">
        <input type="color" aria-label="选择颜色" value={validColor ? draft.color : defaultOptionColor} disabled={busy}
          onInput={event => setDraft({ ...draft, color: event.currentTarget.value })} />
        <input type="text" aria-label="颜色值" title="十六进制颜色，例如 #537cda" spellCheck={false} required
          maxLength={7} pattern="#[0-9a-fA-F]{6}" value={draft.color}
          aria-invalid={!validColor} disabled={busy} onChange={event => setDraft({ ...draft, color: event.target.value })} />
      </div>
      <button type="submit" className="button primary" disabled={busy || !draft.name.trim() || !validColor}>保存</button>
      <button type="button" className="quiet" disabled={busy} onClick={() => { setDraft(undefined); setError(""); }}>取消</button>
    </form>;
  }

  if (!workspace) return <section className="oop-settings-panel">
    <p className="oop-settings-feedback" role="status">{loadError ? "无法读取待办选项。" : "正在读取待办选项…"}</p>
    {loadError && <button type="button" className="quiet accent" onClick={() => {
      setLoadError(false);
      void refreshProjects().catch(() => setLoadError(true));
    }}>重试</button>}
  </section>;

  return <>
    {(["status", "priority"] as const).map(field => {
      const label = fieldLabels[field];
      const options = taskOptionsFor(workspace, field);
      const fallback = options.find(option => option.id === (field === "status" ? "inProgress" : "normal"))?.name;
      return <section key={field} className="oop-settings-panel oop-task-option-panel" aria-labelledby={`oop-task-${field}-title`}>
        <header className="oop-task-option-header">
          <h3 id={`oop-task-${field}-title`}>{label}选项</h3>
          <button type="button" className="quiet accent" disabled={busy} onClick={() => edit(field)}>
            <Plus size={16} aria-hidden="true" /> 添加{label}
          </button>
        </header>
        {field === "status" && <p className="oop-settings-note oop-task-option-note">勾选完成时使用「{options.find(option => option.id === "done")?.name}」状态。</p>}
        <ul>
          {options.map(option => <li key={option.id}>
            {draft?.id === option.id ? editor(field) : <div className="oop-task-option-row">
              <span className="task-option oop-task-option-tag" style={taskOptionStyle(option)}>{option.name}</span>
              <button type="button" className="quiet icon-only" title="修改名称和颜色" aria-label={`编辑${label} ${option.name}`}
                disabled={busy} onClick={() => edit(field, option)}><Pencil size={15} aria-hidden="true" /></button>
              {!option.builtin && <button type="button" className="quiet icon-only" title={`删除${label}`} aria-label={`删除${label} ${option.name}`}
                disabled={busy} onClick={() => { setDraft(undefined); setRemoving(option); setError(""); }}><Trash2 size={15} aria-hidden="true" /></button>}
            </div>}
            {removing?.id === option.id && <div className="oop-task-option-confirm">
              <p>删除「{option.name}」后，使用它的待办会改为「{fallback}」。</p>
              <button type="button" className="button secondary" disabled={busy}
                onClick={() => void save({ type: "deleteTaskOption", field, id: option.id })}>确认删除</button>
              <button type="button" className="quiet" disabled={busy} onClick={() => { setRemoving(undefined); setError(""); }}>取消</button>
            </div>}
          </li>)}
        </ul>
        {draft?.field === field && !draft.id && editor(field)}
        {error && (draft?.field === field || removing?.field === field) &&
          <p className="oop-settings-feedback" role="alert">{error}</p>}
      </section>;
    })}
  </>;
}
