import { Fragment, useEffect, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Check, ChevronDown, ChevronRight, ListChecks, PanelRight, Pencil, Plus, Trash2, X } from "lucide-react";
import { displayTaskDue, displayTaskTimestamp, isTaskOverdue, normalizeTaskDue, type Project, type Status, type Task, type TaskOption, type TaskPlacement } from "./project-data";
import { TaskOptionItems, taskOptionStyle } from "./task-options";
import { checklistLimit, QuickTaskStep } from "./task-checklist";

export const taskColumns = [
  { id: "status", label: "状态", width: 91, minWidth: 85 },
  { id: "start", label: "开始时间", width: 144, minWidth: 88 },
  { id: "due", label: "截止时间", width: 144, minWidth: 88 },
  { id: "priority", label: "优先级", width: 76, minWidth: 64 },
  { id: "source", label: "来源", width: 104, minWidth: 64 },
  { id: "list", label: "清单", width: 104, minWidth: 64 },
  { id: "created", label: "创建时间", width: 144, minWidth: 98 },
] as const;
export type TaskColumn = typeof taskColumns[number]["id"];
const titleColumn = { id: "title", label: "待办标题", width: 270, minWidth: 184 } as const;
const maxColumnWidth = 1600;
type TaskWidthColumn = TaskColumn | typeof titleColumn.id;
export type ColumnWidths = Partial<Record<TaskWidthColumn, number>>;
type TableColumn = { id: TaskWidthColumn; label: string; minWidth: number; maxWidth: number; pixels: number };
type ColumnBoundary = { column: TableColumn; right: TableColumn[]; minimum: number; maximum: number };
export type TaskGroup = { id: string; title: string; tasks: Task[]; name?: string; placement?: TaskPlacement };
export type TaskTableOptions = {
  groupBy: "due" | "source" | "status" | "list" | "none" | "custom";
  sort: "due" | "created" | "priority";
  columns: TaskColumn[];
  widths: ColumnWidths;
};

const tableOptionsKey = "oop.task-table-options";
const defaults: TaskTableOptions = { groupBy: "due", sort: "due", columns: ["status", "start", "due", "priority", "source"], widths: {} };

function clampWidth(width: number, minimum: number, maximum = maxColumnWidth) {
  return Math.min(maximum, Math.max(minimum, Math.round(width)));
}

function resizeColumns(original: TableColumn[], boundary: ColumnBoundary, position: number): ColumnWidths {
  const { column, right, minimum, maximum } = boundary;
  const resized: ColumnWidths = Object.fromEntries(original.map(({ id, pixels }) => [id, pixels]));
  const nextWidth = clampWidth(position, minimum, maximum);
  resized[column.id] = nextWidth;
  let remaining = nextWidth - column.pixels;
  for (const neighbor of right) {
    if (!remaining) break;
    const adjusted = clampWidth(neighbor.pixels - remaining, neighbor.minWidth, neighbor.maxWidth);
    resized[neighbor.id] = adjusted;
    remaining -= neighbor.pixels - adjusted;
  }
  return resized;
}

export function readTaskTableOptions(): TaskTableOptions {
  try {
    const options = JSON.parse(localStorage.getItem(tableOptionsKey) ?? "null") as Partial<TaskTableOptions> | null;
    if (!options) return defaults;
    const widths: ColumnWidths = {};
    for (const { id, minWidth } of [titleColumn, ...taskColumns]) {
      const width = options.widths?.[id];
      if (typeof width === "number" && Number.isFinite(width)) widths[id] = clampWidth(width, minWidth);
    }
    return {
      groupBy: options.groupBy === "source" || options.groupBy === "status" || options.groupBy === "list" ||
        options.groupBy === "none" || options.groupBy === "custom" ? options.groupBy : defaults.groupBy,
      sort: options.sort === "created" || options.sort === "priority" ? options.sort : defaults.sort,
      columns: Array.isArray(options.columns) ? taskColumns.filter(column => options.columns?.includes(column.id)).map(column => column.id) : defaults.columns,
      widths,
    };
  } catch {}
  return defaults;
}

export function saveTaskTableOptions(options: TaskTableOptions) {
  try { localStorage.setItem(tableOptionsKey, JSON.stringify(options)); } catch {}
}

const batchSize = 60;

function GroupNameEditor({ name, onSave, onClose }: { name: string; onSave: (name: string) => Promise<void>; onClose: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const submitted = useRef(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => { input.current?.focus(); input.current?.select(); }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitted.current) return;
    const nextName = input.current?.value.trim();
    if (!nextName) return setError("请输入分组名称。");
    if (nextName === name) return onClose();
    submitted.current = true;
    setSaving(true);
    setError("");
    try {
      await onSave(nextName);
      onClose();
    } catch (reason) {
      submitted.current = false;
      setSaving(false);
      setError(typeof reason === "string" ? reason : "保存分组名称失败，请重试。");
      input.current?.focus();
    }
  }

  return <form className="task-group-rename" onSubmit={event => void submit(event)} onKeyDown={event => {
    if (event.key === "Escape" && !saving && !event.nativeEvent.isComposing) {
      event.preventDefault();
      event.stopPropagation();
      onClose();
    }
  }}>
    <input ref={input} aria-label="分组名称" defaultValue={name} maxLength={60} required readOnly={saving} />
    <button type="submit" disabled={saving} aria-label="保存分组名称" title="保存分组名称"><Check size={15} aria-hidden="true" /></button>
    <button type="button" disabled={saving} aria-label="取消修改分组名称" title="取消修改分组名称" onClick={onClose}><X size={15} aria-hidden="true" /></button>
    {error && <span className="task-group-rename-error" role="alert">{error}</span>}
  </form>;
}

export function TaskTable({ groups, columns, widths, onResize, projects, listNames, defaultListId, now, selected, working, openTask, setStatus, setStep, addStep,
  groupFooter, renameGroup, removeTask, statusOptions, priorityOptions, groupedByStatus }: {
  groups: TaskGroup[]; columns: TaskColumn[]; projects: Map<string, Project>; now: string; selected?: string; working: boolean;
  statusOptions: TaskOption[]; priorityOptions: TaskOption[]; groupedByStatus: boolean;
  widths: ColumnWidths;
  onResize: (widths: ColumnWidths) => void;
  listNames: Map<string, string>;
  defaultListId?: string;
  openTask: (task: Task) => void; setStatus: (task: Task, status: Status) => void; setStep: (task: Task, index: number) => void;
  removeTask: (task: Task) => void;
  addStep: (task: Task, text: string) => Promise<void>;
  groupFooter: (group: TaskGroup) => ReactNode;
  renameGroup: (group: TaskGroup, name: string) => Promise<void>;
}) {
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [collapsedSteps, setCollapsedSteps] = useState<Record<string, boolean>>({});
  const [limits, setLimits] = useState<Record<string, number>>({});
  const [editingGroup, setEditingGroup] = useState<string>();
  const [addingStep, setAddingStep] = useState<string>();
  const [viewportWidth, setViewportWidth] = useState(0);
  const [dragWidths, setDragWidths] = useState<ColumnWidths>();
  const viewport = useRef<HTMLDivElement>(null);
  const drag = useRef<{ pointer: number; startX: number; columns: TableColumn[]; boundary: ColumnBoundary }>(null);
  const visible = taskColumns.filter(column => columns.includes(column.id));
  const tableColumns: TableColumn[] = [titleColumn, ...visible].map(({ id, label, width, minWidth }) => {
    const maxWidth = id === "title" && viewportWidth && visible.length ? Math.max(minWidth, viewportWidth - 54)
      : Math.max(maxColumnWidth, viewportWidth);
    const pixels = clampWidth(dragWidths?.[id] ?? widths[id] ?? width, minWidth, maxWidth);
    return { id, label, minWidth, maxWidth, pixels };
  });
  const preferredWidth = tableColumns.reduce((sum, column) => sum + column.pixels, 0);
  let overflow = viewportWidth ? preferredWidth - viewportWidth : 0;
  // Use the flexible title column first so metadata stays readable in a narrower window.
  for (const column of [tableColumns[0], ...tableColumns.slice(1).reverse()]) {
    if (overflow <= 0) break;
    const reduction = Math.min(overflow, column.pixels - column.minWidth);
    column.pixels -= reduction;
    overflow -= reduction;
  }
  if (overflow < 0) {
    const fillColumn = widths.title === undefined && !dragWidths ? tableColumns[0] : tableColumns[tableColumns.length - 1];
    fillColumn.pixels -= overflow;
  }
  const tableWidth = viewportWidth ? viewportWidth + Math.max(0, overflow) : preferredWidth;
  const scrollable = overflow > 0;
  const statusById = new Map(statusOptions.map(option => [option.id, option]));
  const priorityById = new Map(priorityOptions.map(option => [option.id, option]));

  useLayoutEffect(() => {
    const element = viewport.current;
    if (!element) return;
    const update = () => setViewportWidth(element.clientWidth);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  function cell(column: TaskColumn, task: Task, project: Project | undefined, disabled: boolean) {
    switch (column) {
      case "status": return <select className="task-status task-option" value={task.status} disabled={disabled}
        style={taskOptionStyle(statusById.get(task.status))}
        aria-label={task.title + " 的状态"} onChange={event => setStatus(task, event.target.value)}>
        <TaskOptionItems options={statusOptions} />
      </select>;
      case "start": return task.start ? <time dateTime={task.start} title={displayTaskDue(task.start)}>{displayTaskDue(task.start)}</time> : "—";
      case "due": return task.due ? <time dateTime={normalizeTaskDue(task.due)} title={displayTaskDue(task.due)}
        data-overdue={isTaskOverdue(task, now)}>{displayTaskDue(task.due)}</time> : "—";
      case "priority": {
        const option = priorityById.get(task.priority);
        return option && <span className="task-priority task-option" style={taskOptionStyle(option)} title={option.name}>{option.name}</span>;
      }
      case "source": return project ? <span title={project.name}>{project.name}</span> : "独立待办";
      case "list": return listNames.get(task.listId ?? defaultListId ?? "") ?? "—";
      case "created": {
        const date = new Date(task.createdAt.replace(" ", "T") + "Z");
        if (Number.isNaN(date.getTime())) return "—";
        const timestamp = displayTaskTimestamp(date);
        return <time dateTime={date.toISOString()} title={timestamp}>{timestamp}</time>;
      }
    }
  }

  return <div ref={viewport} className="task-table-scroll" data-resizing={dragWidths !== undefined} data-overflow={scrollable}
    tabIndex={scrollable ? 0 : undefined} role="region" aria-label={scrollable ? "任务列表，可横向滚动" : "任务列表"}>
    <table className="task-table" aria-label="任务列表" style={{ width: scrollable ? tableWidth : "100%" }}>
      <colgroup>{tableColumns.map((column, index) => <col key={column.id} style={{
        // Let the last column take the fractional remainder when the table fits.
        width: scrollable || index < tableColumns.length - 1 ? column.pixels : undefined,
      }} />)}</colgroup>
      <thead><tr>{tableColumns.map((column, index) => {
        const { id, label, minWidth, maxWidth, pixels } = column;
        const right = tableColumns.slice(index + 1);
        const minimum = Math.max(minWidth, pixels - right.reduce((sum, next) => sum + Math.max(0, next.maxWidth - next.pixels), 0));
        const maximum = Math.min(Math.max(maxWidth, pixels), pixels + right.reduce((sum, next) => sum + next.pixels - next.minWidth, 0));
        const boundary = { column, right, minimum, maximum };
        return <th key={id} scope="col">
          <span>{label}</span>
          {right.length > 0 && <span className="task-column-resize" role="separator" tabIndex={0} aria-orientation="vertical"
            aria-label={`调整${label}列宽`} aria-valuemin={minimum} aria-valuenow={pixels}
            aria-valuemax={maximum} title="拖动调整列宽"
            onPointerDown={event => {
              if (event.button !== 0 || drag.current) return;
              event.preventDefault();
              event.currentTarget.setPointerCapture(event.pointerId);
              drag.current = { pointer: event.pointerId, startX: event.clientX, columns: tableColumns, boundary };
              setDragWidths(resizeColumns(tableColumns, boundary, pixels));
            }}
            onPointerMove={event => {
              const active = drag.current;
              if (active?.boundary.column.id !== id || active.pointer !== event.pointerId) return;
              setDragWidths(resizeColumns(active.columns, active.boundary, active.boundary.column.pixels + event.clientX - active.startX));
            }}
            onPointerUp={event => {
              const active = drag.current;
              if (active?.boundary.column.id !== id || active.pointer !== event.pointerId) return;
              const startWidth = active.boundary.column.pixels;
              const next = resizeColumns(active.columns, active.boundary, startWidth + event.clientX - active.startX);
              if (next[id] !== startWidth) onResize(next);
              drag.current = null;
              setDragWidths(undefined);
            }}
            onLostPointerCapture={() => { drag.current = null; setDragWidths(undefined); }}
            onKeyDown={event => {
              if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
              event.preventDefault();
              const amount = event.shiftKey ? 32 : 8;
              const next = resizeColumns(tableColumns, boundary, pixels + (event.key === "ArrowLeft" ? -amount : amount));
              if (next[id] !== pixels) onResize(next);
            }} />}
        </th>;
      })}</tr></thead>
      {groups.map(group => {
        const closed = !!collapsed[group.id];
        const limit = limits[group.id] ?? batchSize;
        const editName = () => { if (!working) setEditingGroup(group.id); };
        return <tbody key={group.id}>
          <tr className="task-table-group"><th scope="rowgroup" colSpan={visible.length + 1}>
            <div className="task-group-heading" style={groupedByStatus ? taskOptionStyle(statusById.get(group.id)) : undefined}>
              <button className="task-group-toggle" type="button" aria-expanded={!closed} aria-label={`${closed ? "展开" : "折叠"}分组 ${group.title}`}
                onClick={() => setCollapsed(current => ({ ...current, [group.id]: !closed }))}>
                {closed ? <ChevronRight size={15} aria-hidden="true" /> : <ChevronDown size={15} aria-hidden="true" />}
              </button>
              {group.name !== undefined && editingGroup === group.id
                ? <GroupNameEditor key={group.id} name={group.name} onSave={name => renameGroup(group, name)}
                    onClose={() => setEditingGroup(current => current === group.id ? undefined : current)} />
                : <>
                    <span className="task-group-title" data-editable={group.name !== undefined} onDoubleClick={group.name === undefined ? undefined : editName}
                      title={group.name === undefined ? group.title : "双击修改分组名称"}>{group.title}</span>
                    {group.tasks.length > 0 && <span className="task-group-count">{group.tasks.length}</span>}
                    {group.name !== undefined && <button className="task-group-edit" type="button" disabled={working}
                      aria-label={`修改分组 ${group.title}`} title="修改分组名称" onClick={editName}><Pencil size={14} aria-hidden="true" /></button>}
                  </>}
            </div>
          </th></tr>
          {!closed && group.tasks.slice(0, limit).map(task => {
            const project = task.projectId ? projects.get(task.projectId) : undefined;
            const done = task.status === "done";
            const active = task.id === selected;
            const disabled = working || active;
            const stepsVisible = task.checklist.length > 0 && !collapsedSteps[task.id];
            const adding = addingStep === task.id;
            const atLimit = task.checklist.length >= checklistLimit;
            const addLabel = `为 ${task.title} 新增检查项`;
            const startStep = () => {
              setCollapsedSteps(current => ({ ...current, [task.id]: false }));
              setAddingStep(task.id);
            };
            return <Fragment key={task.id}>
              <tr className="task-table-row" data-selected={active} data-complete={done} onClick={event => {
                if (working || !(event.target instanceof Element) || event.target.closest("button,a,input,select,label")) return;
                if (!window.getSelection()?.toString()) openTask(task);
              }}>
                <td className="task-table-name">
                  <div>
                    <button className="research-task-check" type="button" aria-pressed={done} disabled={disabled}
                      aria-label={(done ? "重新打开 " : "完成 ") + task.title} onClick={() => setStatus(task, done ? "todo" : "done")}>
                      <Check size={13} aria-hidden="true" />
                    </button>
                    <button className="task-table-title" type="button" disabled={working} aria-current={active || undefined}
                      aria-label={"查看任务 " + task.title} title={task.title} onClick={() => openTask(task)}>{task.title}</button>
                    {task.checklist.length > 0 ? <button className="task-table-steps" type="button" aria-expanded={stepsVisible}
                      aria-label={(stepsVisible ? "折叠检查项 " : "展开检查项 ") + task.title}
                      onClick={() => {
                        setCollapsedSteps(current => ({ ...current, [task.id]: stepsVisible }));
                        if (stepsVisible && adding) setAddingStep(undefined);
                      }}>
                      {stepsVisible ? <ChevronDown size={13} /> : <ListChecks size={14} />}
                      <span>{task.checklist.filter(step => step.done).length}/{task.checklist.length}</span>
                    </button> : <button className="task-table-steps" type="button" disabled={disabled || adding}
                      aria-label={addLabel} title="新增检查项" onClick={startStep}><Plus size={14} aria-hidden="true" /></button>}
                    <button className="task-table-open" type="button" disabled={working} aria-label={"打开详情 " + task.title}
                      title="打开详情" onClick={() => openTask(task)}><PanelRight size={15} aria-hidden="true" /></button>
                    <button className="task-table-open task-delete" type="button" disabled={working} aria-label={`删除 ${task.title}`}
                      title="删除待办" onClick={() => removeTask(task)}><Trash2 size={15} aria-hidden="true" /></button>
                  </div>
                </td>
                {visible.map(column => <td key={column.id} data-field={column.id}>{cell(column.id, task, project, disabled)}</td>)}
              </tr>
              {(stepsVisible || adding) && <tr className="task-table-step-row"><td className="task-table-step-cell" colSpan={tableColumns.length}>
                <div className="task-table-step-content">
                  {stepsVisible && <ul>{task.checklist.map((step, index) => <li key={index}>
                    <label data-complete={step.done}><input type="checkbox" checked={step.done} disabled={disabled}
                      onChange={() => setStep(task, index)} /> <span>{step.text}</span></label>
                  </li>)}</ul>}
                  {adding ? <QuickTaskStep disabled={disabled || atLimit} onSave={value => addStep(task, value)}
                    onClose={() => setAddingStep(current => current === task.id ? undefined : current)} />
                    : <button className="task-table-step-add" type="button" disabled={disabled || atLimit}
                      title={atLimit ? `每个任务最多 ${checklistLimit} 个检查项` : undefined} aria-label={addLabel} onClick={startStep}>
                      <Plus size={14} aria-hidden="true" /> 新增检查项
                    </button>}
                </div>
              </td></tr>}
            </Fragment>;
          })}
          {!closed && group.tasks.length > limit && <tr className="task-table-more"><td colSpan={visible.length + 1}>
            <button type="button" className="quiet" onClick={() => setLimits(current => ({ ...current, [group.id]: limit + batchSize }))}>
              显示更多任务（剩余 {group.tasks.length - limit} 项）
            </button>
          </td></tr>}
          {!closed && group.placement && <tr className="task-table-group-add"><td colSpan={visible.length + 1}>{groupFooter(group)}</td></tr>}
        </tbody>;
      })}
    </table>
  </div>;
}
