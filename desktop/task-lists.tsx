import { useEffect, useRef, useState, type FormEvent } from "react";
import { X } from "lucide-react";
import type { TaskList, TaskListGroup, TaskPlacement } from "./project-data";

export const defaultTaskGroupName = "默认分组";
export const defaultTaskPlacement: TaskPlacement = { listId: null, groupId: null };

export function TaskPlacementFields({ lists, groups, initial }: {
  lists: TaskList[]; groups: TaskListGroup[]; initial: TaskPlacement;
}) {
  const [listId, setListId] = useState(initial.listId ?? lists.find(list => list.isDefault)?.id ?? "");
  const [groupId, setGroupId] = useState(initial.groupId ?? "");
  const defaultGroup = lists.find(list => list.id === listId)?.defaultGroupName ?? defaultTaskGroupName;
  const availableGroups = groups.filter(group => group.listId === listId);
  return <div className="task-placement-fields">
    <label>所属清单<select name="taskList" value={listId} onChange={event => { setListId(event.target.value); setGroupId(""); }}>
      {lists.map(list => <option key={list.id} value={list.id}>{list.name}</option>)}
    </select></label>
    <label>所属分组<select name="taskGroup" value={groupId}
      onChange={event => setGroupId(event.target.value)}>
      <option value="">{defaultGroup}</option>
      {availableGroups.map(group => <option key={group.id} value={group.id}>{group.name}</option>)}
    </select></label>
  </div>;
}

export function TaskListDialog({ group, initialName, cancel, save }: {
  group?: { lists: TaskList[]; listId: string };
  initialName?: string;
  cancel: () => void; save: (name: string, listId?: string) => Promise<void>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  const [listId, setListId] = useState(group?.listId ?? "");
  const label = group ? "分组" : "清单";
  const renaming = initialName !== undefined;
  useEffect(() => { dialog.current?.showModal(); nameInput.current?.focus(); if (renaming) nameInput.current?.select(); }, [renaming]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = nameInput.current?.value.trim();
    if (!name || working) return;
    setError("");
    setWorking(true);
    try { await save(name, group ? listId : undefined); cancel(); }
    catch (reason) { setError(typeof reason === "string" ? reason : "保存失败，请重试。"); setWorking(false); }
  }

  return <dialog ref={dialog} className="dialog research-dialog task-list-dialog" aria-labelledby="task-list-heading"
    onCancel={event => { event.preventDefault(); if (!working) cancel(); }}>
    <header className="research-dialog-heading">
      <h2 id="task-list-heading">{renaming ? "重命名" : "新建"}{label}</h2>
      <button type="button" className="quiet" aria-label="关闭" disabled={working} onClick={cancel}><X size={18} /></button>
    </header>
    <form onSubmit={event => void submit(event)}>
      {group && <label>所属清单<select name="listId" value={listId} disabled={working} onChange={event => setListId(event.target.value)}>
        {group.lists.map(list => <option key={list.id} value={list.id}>{list.name}</option>)}
      </select></label>}
      <label>{label}名称<input name="name" required maxLength={60} ref={nameInput} readOnly={working} defaultValue={initialName}
        placeholder={group ? "例如：本周安排" : "例如：工作、生活"} /></label>
      {error && <p className="research-error" role="alert">{error}</p>}
      <footer className="research-actions">
        <button type="button" className="button secondary" disabled={working} onClick={cancel}>取消</button>
        <button type="submit" className="button primary" disabled={working}>{renaming ? "保存" : "创建"}</button>
      </footer>
    </form>
  </dialog>;
}
