import { Fragment, useState, type ReactNode } from "react";
import { Check, ChevronDown, ChevronRight, ListChecks, PanelRight } from "lucide-react";
import { displayTaskDue, isTaskOverdue, normalizeTaskDue, priorities, statuses, type Project, type Status, type Task, type TaskPlacement } from "./project-data";

export const taskColumns = [
  { id: "status", label: "状态", width: 91 },
  { id: "due", label: "截止时间", width: 144 },
  { id: "priority", label: "优先级", width: 76 },
  { id: "source", label: "来源", width: 104 },
  { id: "list", label: "清单", width: 104 },
  { id: "created", label: "创建时间", width: 105 },
] as const;
export type TaskColumn = typeof taskColumns[number]["id"];
export type TaskGroup = { id: string; title: string; tasks: Task[]; placement?: TaskPlacement };
export type TaskTableOptions = {
  groupBy: "due" | "source" | "status" | "list" | "none" | "custom";
  sort: "due" | "created" | "priority";
  columns: TaskColumn[];
};

const tableOptionsKey = "oop.task-table-options";
const defaults: TaskTableOptions = { groupBy: "due", sort: "due", columns: ["status", "due", "priority", "source"] };

export function readTaskTableOptions(): TaskTableOptions {
  try {
    const options = JSON.parse(localStorage.getItem(tableOptionsKey) ?? "null") as Partial<TaskTableOptions> | null;
    if (options) return {
      groupBy: options.groupBy === "source" || options.groupBy === "status" || options.groupBy === "list" ||
        options.groupBy === "none" || options.groupBy === "custom" ? options.groupBy : defaults.groupBy,
      sort: options.sort === "created" || options.sort === "priority" ? options.sort : defaults.sort,
      columns: Array.isArray(options.columns) ? taskColumns.filter(column => options.columns?.includes(column.id)).map(column => column.id) : defaults.columns,
    };
  } catch {}
  return defaults;
}

export function saveTaskTableOptions(options: TaskTableOptions) {
  try { localStorage.setItem(tableOptionsKey, JSON.stringify(options)); } catch {}
}

const batchSize = 60;
const createdFormat = new Intl.DateTimeFormat("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

export function TaskTable({ groups, columns, projects, listNames, defaultListId, now, selected, working, openTask, setStatus, setStep, groupFooter }: {
  groups: TaskGroup[]; columns: TaskColumn[]; projects: Map<string, Project>; now: string; selected?: string; working: boolean;
  listNames: Map<string, string>;
  defaultListId?: string;
  openTask: (task: Task) => void; setStatus: (task: Task, status: Status) => void; setStep: (task: Task, index: number) => void;
  groupFooter: (group: TaskGroup) => ReactNode;
}) {
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [limits, setLimits] = useState<Record<string, number>>({});
  const visible = taskColumns.filter(column => columns.includes(column.id));
  const width = 252 + visible.reduce((total, column) => total + column.width, 0);

  function cell(column: TaskColumn, task: Task, project: Project | undefined, disabled: boolean) {
    switch (column) {
      case "status": return <select value={task.status} disabled={disabled} data-state={task.status}
        aria-label={task.title + " 的状态"} onChange={event => setStatus(task, event.target.value as Status)}>
        {Object.entries(statuses).map(([id, title]) => <option value={id} key={id}>{title}</option>)}
      </select>;
      case "due": return task.due ? <time dateTime={normalizeTaskDue(task.due)} data-overdue={isTaskOverdue(task, now)}>{displayTaskDue(task.due)}</time> : "—";
      case "priority": return <span data-high={task.priority === "high"}>{priorities[task.priority]}</span>;
      case "source": return project ? <span title={project.name}>{project.name}</span> : "独立任务";
      case "list": return listNames.get(task.listId ?? defaultListId ?? "") ?? "—";
      case "created": {
        const date = new Date(task.createdAt.replace(" ", "T") + "Z");
        return Number.isNaN(date.getTime()) ? "—" : <time dateTime={date.toISOString()}>{createdFormat.format(date)}</time>;
      }
    }
  }

  return <div className="task-table-scroll" tabIndex={0} role="region" aria-label="任务列表，可横向滚动">
    <table className="task-table" aria-label="任务列表" style={{ minWidth: width }}>
      <colgroup><col />{visible.map(column => <col key={column.id} style={{ width: column.width }} />)}</colgroup>
      <thead><tr><th scope="col">任务标题</th>{visible.map(column => <th key={column.id} scope="col">{column.label}</th>)}</tr></thead>
      {groups.map(group => {
        const closed = !!collapsed[group.id];
        const limit = limits[group.id] ?? batchSize;
        return <tbody key={group.id}>
          <tr className="task-table-group" data-overdue={group.id === "overdue"}><th scope="rowgroup" colSpan={visible.length + 1}>
            <button type="button" aria-expanded={!closed}
              onClick={() => setCollapsed(current => ({ ...current, [group.id]: !closed }))}>
              {closed ? <ChevronRight size={14} /> : <ChevronDown size={14} />} {group.title}<span>{group.tasks.length}</span>
            </button>
          </th></tr>
          {!closed && group.tasks.slice(0, limit).map(task => {
            const project = task.projectId ? projects.get(task.projectId) : undefined;
            const done = task.status === "done";
            const active = task.id === selected;
            const disabled = working || active;
            const stepsVisible = !!expanded[task.id];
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
                    {task.checklist.length > 0 && <button className="task-table-steps" type="button" aria-expanded={stepsVisible}
                      aria-label={(stepsVisible ? "折叠检查项 " : "展开检查项 ") + task.title}
                      onClick={() => setExpanded(current => ({ ...current, [task.id]: !stepsVisible }))}>
                      {stepsVisible ? <ChevronDown size={13} /> : <ListChecks size={14} />}
                      <span>{task.checklist.filter(step => step.done).length}/{task.checklist.length}</span>
                    </button>}
                    <button className="task-table-open" type="button" disabled={working} aria-label={"打开详情 " + task.title}
                      title="打开详情" onClick={() => openTask(task)}><PanelRight size={15} aria-hidden="true" /></button>
                  </div>
                </td>
                {visible.map(column => <td key={column.id} data-field={column.id}>{cell(column.id, task, project, disabled)}</td>)}
              </tr>
              {stepsVisible && <tr className="task-table-step-row"><td colSpan={visible.length + 1}>
                <ul>{task.checklist.map((step, index) => <li key={index}>
                  <label data-complete={step.done}><input type="checkbox" checked={step.done} disabled={disabled}
                    onChange={() => setStep(task, index)} /> <span>{step.text}</span></label>
                </li>)}</ul>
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
