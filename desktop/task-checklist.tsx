import { useRef, useState } from "react";
import { ListChecks, Plus, X } from "lucide-react";
import type { TaskStep } from "./project-data";

const checklistLimit = 50;

export function readTaskChecklist(fields: FormData): TaskStep[] {
  return fields.getAll("checklistId").map(id => ({
    text: String(fields.get("checklistText." + id) ?? "").trim(),
    done: fields.has("checklistDone." + id),
  }));
}

export function TaskChecklist({ initial, onChange }: { initial?: TaskStep[]; onChange?: () => void }) {
  const [steps, setSteps] = useState(() => (initial ?? []).map((step, key) => ({ ...step, key })));
  const nextKey = useRef(steps.length);
  const focusKey = useRef<number | null>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const done = steps.filter(step => step.done).length;

  function add() {
    if (steps.length >= checklistLimit) return;
    onChange?.();
    const key = nextKey.current++;
    focusKey.current = key;
    setSteps(current => [...current, { key, text: "", done: false }]);
  }

  return <section className="task-checklist" aria-labelledby="task-checklist-heading">
    <div className="task-checklist-heading">
      <h3 id="task-checklist-heading"><ListChecks size={16} aria-hidden="true" /> 检查项</h3>
      {steps.length > 0 && <span>{done}/{steps.length} 已完成</span>}
    </div>
    {steps.length > 0 && <ol className="task-checklist-items">
      {steps.map((step, index) => <li key={step.key} data-done={step.done}>
        <input type="hidden" name="checklistId" value={step.key} />
        <input type="checkbox" name={"checklistDone." + step.key} checked={step.done} aria-label={`第 ${index + 1} 项已完成`}
          onChange={event => {
            const done = event.target.checked;
            setSteps(current => current.map(item => item.key === step.key ? { ...item, done } : item));
          }} />
        <input name={"checklistText." + step.key} defaultValue={step.text} maxLength={160} required
          aria-label={`第 ${index + 1} 项内容`} placeholder="输入要完成的步骤" ref={input => {
            if (!input || focusKey.current !== step.key) return;
            focusKey.current = null;
            input.focus();
          }} onKeyDown={event => {
            if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
            event.preventDefault();
            if (event.currentTarget.value.trim()) add();
          }} />
        <button className="quiet" type="button" aria-label={`移除第 ${index + 1} 项`} onClick={() => {
          onChange?.();
          setSteps(current => current.filter(item => item.key !== step.key));
          requestAnimationFrame(() => addButton.current?.focus());
        }}><X size={15} aria-hidden="true" /></button>
      </li>)}
    </ol>}
    <button className="task-checklist-add" type="button" ref={addButton} disabled={steps.length >= checklistLimit} onClick={add}>
      <Plus size={15} aria-hidden="true" /> 添加检查项
    </button>
  </section>;
}
