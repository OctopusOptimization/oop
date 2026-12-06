import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type FormEvent, type ReactNode } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { Archive, ArrowLeft, ArrowUpRight, Check, Columns3, FileText, FolderOpen, LayoutGrid, List, ListChecks, PanelTop, Pencil, Plus, RotateCcw, Search, Trash2, X } from "lucide-react";
import Link from "next/link";
import { toast } from "sonner";
import { StudioHeader } from "../components/studio-header";
import { Toaster } from "../components/ui/sonner";
import {
  changeProjects, defaultDueTime, displayTaskDue, dueGroups, dueRange, getProjects, groupForTask, isTaskOverdue,
  normalizeTaskDue, readProjects, subscribeProjects,
  type Change, type DueGroup, type Project, type Status, type Task, type TaskInput, type TaskOption,
  type TaskList, type TaskListGroup, type TaskPlacement, type Workspace,
} from "./project-data";
import { DocumentList, ProjectDocumentEditor } from "./documents";
import { documentLink } from "./document-data";
import { readTaskChecklist, TaskChecklist } from "./task-checklist";
import { readTaskTableOptions, saveTaskTableOptions, taskColumns, TaskTable, type TaskGroup, type TaskTableOptions } from "./task-table";
import { defaultTaskGroupName, defaultTaskPlacement, TaskListDialog, TaskPlacementFields } from "./task-lists";
import { TaskOptionItems, taskOptionsFor, taskOptionStyle } from "./task-options";
import "./projects.css";

type Editor = { kind: "project"; project?: Project } | {
  kind: "task"; projectId: string | null; projectName?: string; task?: Task;
  origin?: { id: string; excerpt: string }; placement?: TaskPlacement;
};
const blankTask: TaskInput = { title: "", description: "", status: "todo", priority: "normal", start: null, due: null };
const emptyTasks: Task[] = [];

function indexWorkspace() {
  const workspace = getProjects();
  const projectsById = new Map(workspace?.projects.map(project => [project.id, project]));
  const tasksByProject = new Map<string, Task[]>();
  for (const task of workspace?.tasks ?? []) {
    if (task.projectId === null) continue;
    const list = tasksByProject.get(task.projectId);
    if (list) list.push(task);
    else tasksByProject.set(task.projectId, [task]);
  }
  return { workspace, projectsById, tasksByProject };
}

let workspaceIndex = indexWorkspace();
function getWorkspaceIndex() {
  if (getProjects() !== workspaceIndex.workspace) workspaceIndex = indexWorkspace();
  return workspaceIndex;
}

function errorMessage(error: unknown) {
  return typeof error === "string" ? error : "项目数据暂时不可用，请重试。";
}

function showTaskSaveError(error: unknown, toasterId?: string) {
  toast.error("待办保存失败。", {
    description: typeof error === "string" ? error : "请稍后重试。",
    duration: 5000,
    toasterId,
  });
}

const timestampFormat = new Intl.DateTimeFormat("zh-CN", { dateStyle: "medium", timeStyle: "short", hourCycle: "h23" });
function TaskTimestamp({ label, value }: { label: string; value: string }) {
  const date = new Date(value.replace(" ", "T") + "Z");
  if (Number.isNaN(date.getTime())) return null;
  return <div><dt>{label}</dt><dd><time dateTime={date.toISOString()}>{timestampFormat.format(date)}</time></dd></div>;
}

const dockedTaskView = "(min-width: 960px)";

function EditDialog({ form, close, save, removeTask, docked = false, cancel = close, onChange, catalog, taskDefaultDueTime = defaultDueTime }: {
  form: Editor;
  close: () => void;
  cancel?: () => void;
  save: (change: Change) => Promise<void>;
  removeTask?: (task: Task, toasterId?: string) => Promise<void>;
  docked?: boolean;
  onChange?: () => void;
  catalog?: Workspace;
  taskDefaultDueTime?: string;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const taskName = useRef<HTMLInputElement>(null);
  const toastId = useId();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const task = form.kind === "task" ? form.task ?? blankTask : undefined;
  const statusOptions = taskOptionsFor(catalog, "status");
  const priorityOptions = taskOptionsFor(catalog, "priority");
  const [taskStatus, setTaskStatus] = useState(task?.status ?? "todo");
  const [taskPriority, setTaskPriority] = useState(task?.priority ?? "normal");
  const statusOption = statusOptions.find(option => option.id === taskStatus) ?? statusOptions.find(option => option.id === "inProgress");
  const priorityOption = priorityOptions.find(option => option.id === taskPriority) ?? priorityOptions.find(option => option.id === "normal");
  const [initialDue] = useState(() => form.kind === "task" && !form.task
    ? `${dueRange(new Date()).today}T${taskDefaultDueTime}` : task?.due ? normalizeTaskDue(task.due) : "");
  const project = form.kind === "project" ? form.project : undefined;
  const label = form.kind === "project" ? (project ? "编辑项目" : "新建项目") : (form.task ? "待办详情" : "新建待办");
  const focusTaskName = form.kind === "task" && !form.task;

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (!docked) {
      element.showModal();
      if (focusTaskName) taskName.current?.focus();
      return;
    }
    const media = window.matchMedia(dockedTaskView);
    const position = () => {
      if (element.open) element.close();
      if (media.matches) element.show();
      else element.showModal();
    };
    position();
    media.addEventListener("change", position);
    return () => media.removeEventListener("change", position);
  }, [docked, focusTaskName]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    const fields = new FormData(event.currentTarget);
    const field = (key: string) => String(fields.get(key) ?? "").trim();
    const description = field("description");
    let change: Change;
    if (form.kind === "project") {
      const name = field("name");
      if (!name) return setError("请输入项目名称。");
      change = form.project ? { type: "editProject", id: form.project.id, name, description }
        : { type: "createProject", name, description };
    } else {
      const title = field("name");
      if (!title) return setError("请输入待办标题。");
      const start = field("start") || null;
      const due = field("due") || null;
      if (start && due && start > due) return setError("开始时间不能晚于截止时间。");
      const input: TaskInput = {
        title, description, start, due,
        status: field("status"), priority: field("priority"),
        checklist: readTaskChecklist(fields),
      };
      const destination = fields.has("taskList") ? { listId: field("taskList") || null, groupId: field("taskGroup") || null }
        : form.placement;
      const placement = form.task && destination?.listId === form.task.listId && destination?.groupId === form.task.groupId
        ? undefined : destination;
      change = form.task ? { type: "editTask", id: form.task.id, task: input, placement }
        : { type: "createTask", projectId: form.projectId, task: input, documentId: form.origin?.id, excerpt: form.origin?.excerpt, placement };
    }
    setError("");
    setSaving(true);
    try {
      await save(change);
      close();
    } catch (problem) {
      if (form.kind === "task") showTaskSaveError(problem, toastId);
      else setError(errorMessage(problem));
      setSaving(false);
    }
  }

  return <dialog ref={dialog} className="dialog research-dialog" data-task-detail={form.kind === "task"} data-docked={docked}
    aria-labelledby="research-dialog-heading"
    onCancel={event => { event.preventDefault(); if (!saving) close(); }}
    onKeyDown={event => {
      if (event.key === "Escape" && !saving && docked && window.matchMedia(dockedTaskView).matches) {
        event.preventDefault();
        close();
      }
    }}>
    <header className="research-dialog-heading">
      <h2 id="research-dialog-heading">{label}</h2>
      <button type="button" className="quiet" aria-label="关闭" onClick={close} disabled={saving}><X size={18} /></button>
    </header>
    <form onInput={onChange} onSubmit={event => void submit(event)}>
      <fieldset disabled={saving}>
        <label>{task ? "待办标题" : "项目名称"}
          <input ref={taskName} name="name" defaultValue={task?.title || (form.kind === "task" && form.origin ? Array.from(form.origin.excerpt.split("\n")[0]).slice(0, 110).join("") : project?.name ?? "")} required
            maxLength={task ? 160 : 100} />
        </label>
        {form.kind === "task" && form.projectName && <dl className="task-detail-context">
          <div><dt>来源</dt><dd>{form.projectName}</dd></div>
        </dl>}
        {form.kind === "task" && catalog && catalog.taskLists.length > 0 && <TaskPlacementFields lists={catalog.taskLists}
          groups={catalog.taskGroups} initial={form.task ?? form.placement ?? defaultTaskPlacement} />}
        {task && <div className="research-edit-fields">
          <label>状态<select name="status" className="task-option" style={taskOptionStyle(statusOption)} value={statusOption?.id ?? "todo"}
            onChange={event => setTaskStatus(event.target.value)}><TaskOptionItems options={statusOptions} /></select></label>
          <label>优先级<select name="priority" className="task-option" style={taskOptionStyle(priorityOption)} value={priorityOption?.id ?? "normal"}
            onChange={event => setTaskPriority(event.target.value)}><TaskOptionItems options={priorityOptions} /></select></label>
          <div className="research-deadline-fields">
            <label>开始时间<input name="start" type="datetime-local" max="9999-12-31T23:59" step="60" defaultValue={task.start ?? ""} /></label>
            <label>截止时间<input name="due" type="datetime-local" max="9999-12-31T23:59" step="60" defaultValue={initialDue} /></label>
          </div>
        </div>}
        <label>{task ? "待办说明" : "描述"}<textarea name="description" rows={task ? 3 : 4} maxLength={4000}
          defaultValue={task?.description ?? project?.description ?? ""} /></label>
        {form.kind === "task" && <TaskChecklist initial={form.task?.checklist} onChange={onChange} />}
        {form.kind === "task" && (form.origin?.excerpt || form.task?.excerpt) &&
          <details open><summary>原文摘录</summary><blockquote className="research-dialog-excerpt">
            {form.origin?.excerpt || form.task?.excerpt}
          </blockquote></details>}
      </fieldset>
      {form.kind === "task" && form.task && <dl className="task-detail-context task-detail-timestamps">
        <TaskTimestamp label="创建于" value={form.task.createdAt} />
        <TaskTimestamp label="最后更新" value={form.task.updatedAt} />
      </dl>}
      {error && <p role="alert" className="research-error">{error}</p>}
      <footer className="research-actions">
        {form.kind === "task" && form.task && removeTask && <button type="button" className="quiet task-delete task-detail-delete" disabled={saving}
          onClick={async () => {
            if (!form.task) return;
            setSaving(true);
            try { await removeTask(form.task, toastId); }
            finally { setSaving(false); }
          }}><Trash2 size={15} aria-hidden="true" /> 删除待办</button>}
        <button type="button" className="button secondary" onClick={cancel} disabled={saving}>取消</button>
        <button type="submit" className="button primary" disabled={saving || (form.kind === "task" && !catalog)}>{saving ? "保存中…" : "保存"}</button>
      </footer>
    </form>
    {form.kind === "task" && <Toaster id={toastId} />}
  </dialog>;
}

function TaskRow({ task, project, disabled, now, showProject, statusOptions, priority, setStatus, edit, remove }: {
  task: Task; project?: Project; disabled: boolean; now: string; showProject: boolean;
  statusOptions: TaskOption[]; priority?: TaskOption;
  setStatus: (status: Status) => void; edit: () => void; remove: () => void;
}) {
  const done = task.status === "done";
  const completedSteps = task.checklist.filter(step => step.done).length;
  return <li className="research-task" data-complete={done} data-openable={showProject && !disabled} onClick={event => {
    if (!showProject || disabled || !(event.target instanceof Element) || event.target.closest("button,a,input,select,label")) return;
    if (!window.getSelection()?.toString()) edit();
  }}>
    <button className="research-task-check" type="button" aria-pressed={done}
      aria-label={(done ? "重新打开 " : "完成 ") + task.title} disabled={disabled || project?.archived}
      onClick={() => setStatus(done ? "todo" : "done")}><Check size={13} aria-hidden="true" /></button>
    <div className="research-task-name">
      {project?.archived ? <strong>{task.title}</strong> :
        <button type="button" className="research-name-button" aria-label={"编辑任务 " + task.title}
          onClick={edit} disabled={disabled}>{task.title}</button>}
      {(showProject || (project && task.documentId)) && <div className="research-task-links">
        {showProject && <span>{project?.name ?? "独立任务"}</span>}
        {!showProject && project && task.documentId && <Link href={documentLink(project.id, task.documentId)}>
          <FileText size={13} aria-hidden="true" /> 打开关联文档
        </Link>}
      </div>}
      {task.excerpt && <p className="research-task-excerpt">{task.excerpt}</p>}
      {task.description && <p>{task.description}</p>}
      {task.checklist.length > 0 && <div className="research-task-progress">
        <ListChecks size={14} aria-hidden="true" />
        <progress value={completedSteps} max={task.checklist.length} aria-label={`${task.title}的检查项进度`} />
        <span>{completedSteps}/{task.checklist.length} 项</span>
      </div>}
    </div>
    <div className="research-task-meta">
      {priority && <span className="task-priority task-option" style={taskOptionStyle(priority)}>{priority.name}</span>}
      {task.start && <time dateTime={task.start}>开始 {displayTaskDue(task.start)}</time>}
      {task.due && <time dateTime={normalizeTaskDue(task.due)} data-overdue={isTaskOverdue(task, now)}>截止 {displayTaskDue(task.due)}</time>}
      <select className="task-status task-option" style={taskOptionStyle(statusOptions.find(option => option.id === task.status))}
        aria-label={task.title + " 的状态"} value={task.status} disabled={disabled || project?.archived}
        onChange={event => setStatus(event.target.value)}>
        <TaskOptionItems options={statusOptions} />
      </select>
      <button type="button" className="quiet icon-only task-delete" disabled={disabled}
        aria-label={`删除 ${task.title}`} title="删除待办" onClick={remove}><Trash2 size={15} aria-hidden="true" /></button>
    </div>
  </li>;
}

const taskBatchSize = 60;

function TaskSection({ title, tasks, renderTask, empty, option }: {
  title: string; tasks: Task[]; renderTask: (task: Task) => ReactNode; empty: string;
  option?: TaskOption;
}) {
  const [limit, setLimit] = useState(taskBatchSize);
  const remaining = tasks.length - limit;
  return <section className="research-panel research-task-section" aria-label={title}>
    <h2 style={taskOptionStyle(option)}>{title}{tasks.length > 0 && <span>{tasks.length}</span>}</h2>
    {tasks.length ? <ul className="research-list">{tasks.slice(0, limit).map(renderTask)}</ul>
      : <p className="research-empty">{empty}</p>}
    {remaining > 0 && <div className="research-list-more">
      <button type="button" className="button secondary" onClick={() => setLimit(value => value + taskBatchSize)}>
        显示更多任务（剩余 {remaining} 项）
      </button>
    </div>}
  </section>;
}

function TaskWorkspace({ tasks, projectsById, projects, lists, listGroups, dates, working, newTask, createCollection, renameList, renameTaskGroup,
  renderTask, selected, openTask, removeTask, updateStatus, setStep, addStep, statusOptions, priorityOptions }: {
  tasks: Task[]; projectsById: Map<string, Project>; projects: Project[]; dates: ReturnType<typeof dueRange>;
  lists: TaskList[]; listGroups: TaskListGroup[];
  statusOptions: TaskOption[]; priorityOptions: TaskOption[];
  working: boolean;
  newTask: (placement: TaskPlacement) => void;
  createCollection: (name: string, listId?: string) => Promise<string | undefined>;
  renameList: (id: string, name: string) => Promise<void>;
  renameTaskGroup: (listId: string, groupId: string | null, name: string) => Promise<void>;
  renderTask: (task: Task) => ReactNode;
  selected?: string;
  openTask: (task: Task) => void;
  removeTask: (task: Task) => void;
  updateStatus: (task: Task, status: Status) => void;
  setStep: (task: Task, index: number) => void;
  addStep: (task: Task, text: string) => Promise<void>;
}) {
  const [listSelection, setListSelection] = useState("all");
  const [listGrouping, setListGrouping] = useState<TaskTableOptions["groupBy"]>("custom");
  const [collectionAction, setCollectionAction] = useState<"list" | "group" | "rename">();
  const [scope, setScope] = useState("all");
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<DueGroup | "all">("all");
  const [view, setView] = useState<"list" | "board">("list");
  const [statusFilter, setStatus] = useState("all");
  const [priorityFilter, setPriority] = useState("all");
  const status = statusOptions.some(option => option.id === statusFilter) ? statusFilter : "all";
  const priority = priorityOptions.some(option => option.id === priorityFilter) ? priorityFilter : "all";
  const [tableOptions, setTableOptions] = useState(readTaskTableOptions);
  const { sort, columns, widths } = tableOptions;
  useEffect(() => { saveTaskTableOptions(tableOptions); }, [tableOptions]);
  const activeList = lists.find(list => list.id === listSelection);
  const defaultListId = lists.find(list => list.isDefault)?.id;
  const groupBy = activeList ? listGrouping : tableOptions.groupBy;
  const listNames = useMemo(() => new Map(lists.map(list => [list.id, list.name])), [lists]);
  const projectId = projectsById.has(scope) ? scope : null;
  const grouped = useMemo(() => {
    const groups = new Map<DueGroup, Task[]>(dueGroups.map(([id]) => [id, []]));
    const matching: Task[] = [];
    const search = query.trim().toLocaleLowerCase();
    let total = 0;
    for (const task of tasks) {
      if (task.projectId !== null && projectsById.get(task.projectId)?.archived !== false) continue;
      if (activeList && (task.listId ?? defaultListId) !== activeList.id) continue;
      if (scope === "independent" ? task.projectId !== null : projectId !== null && task.projectId !== projectId) continue;
      if (status !== "all" && task.status !== status) continue;
      if (priority !== "all" && task.priority !== priority) continue;
      if (search && ![task.title, task.description, task.excerpt].some(value => value.toLocaleLowerCase().includes(search)) &&
        !task.checklist.some(step => step.text.toLocaleLowerCase().includes(search))) continue;
      total++;
      const group = groupForTask(task, dates);
      groups.get(group)?.push(task);
      if (filter === "all" || filter === group) matching.push(task);
    }
    return { groups, matching, total };
  }, [tasks, projectsById, scope, projectId, query, dates, filter, status, priority, activeList, defaultListId]);

  const tableGroups = useMemo(() => {
    const groups = new Map<string, TaskGroup>();
    if (groupBy === "custom") {
      const shownLists = activeList ? [activeList] : lists;
      const defaultKey = (listId: string) => listId + ":default";
      const groupsByList = new Map(shownLists.map(list => [list.id, [] as TaskListGroup[]]));
      for (const group of listGroups) groupsByList.get(group.listId)?.push(group);
      for (const list of shownLists) {
        const prefix = activeList || lists.length === 1 ? "" : list.name + " · ";
        const id = defaultKey(list.id);
        const defaultName = list.defaultGroupName ?? defaultTaskGroupName;
        groups.set(id, { id, title: prefix + defaultName, name: defaultName, tasks: [], placement: { listId: list.id, groupId: null } });
        for (const group of groupsByList.get(list.id) ?? []) {
          groups.set(group.id, { id: group.id, title: prefix + group.name, name: group.name, tasks: [], placement: { listId: list.id, groupId: group.id } });
        }
      }
    } else {
      const labels: ReadonlyArray<readonly [string, string]> = groupBy === "due" ? dueGroups : groupBy === "status" ? statusOptions.map(option => [option.id, option.name] as const) :
        groupBy === "list" ? lists.map(list => [list.id, list.name] as const) :
        groupBy === "source" ? [["independent", "独立待办"], ...projects.map(project => [project.id, project.name] as const)] : [["all", "全部待办"]];
      for (const [id, title] of labels) groups.set(id, { id, title, name: groupBy === "list" ? title : undefined, tasks: [] });
    }
    for (const task of grouped.matching) {
      const listId = task.listId ?? defaultListId ?? "";
      const key = groupBy === "due" ? groupForTask(task, dates) : groupBy === "status" ? task.status :
        groupBy === "source" ? task.projectId ?? "independent" : groupBy === "list" ? listId :
        groupBy === "custom" ? task.groupId ?? listId + ":default" : "all";
      groups.get(key)?.tasks.push(task);
    }
    const priorityRank = new Map(priorityOptions.map((option, rank) => [option.id, rank]));
    const populated = Array.from(groups.values()).filter(group => group.tasks.length > 0 ||
      (group.placement && (activeList || group.placement.groupId !== null)));
    for (const group of populated) {
      if (sort === "created") group.tasks.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      if (sort === "priority") group.tasks.sort((a, b) =>
        (priorityRank.get(a.priority) ?? priorityOptions.length) - (priorityRank.get(b.priority) ?? priorityOptions.length));
    }
    return populated;
  }, [groupBy, grouped.matching, projects, dates, sort, activeList, listGroups, lists, defaultListId, statusOptions, priorityOptions]);

  const placement = { listId: activeList?.id ?? defaultListId ?? null, groupId: null };
  const groupCreationListId = activeList?.id ?? defaultListId;
  function selectList(id: string) {
    setListSelection(id);
    setListGrouping("custom");
  }

  return <>
    <div className="task-controls">
      <div className="task-list-strip">
        <div className="task-list-tabs" role="group" aria-label="待办清单">
          <button type="button" aria-pressed={listSelection === "all"} onClick={() => selectList("all")}>全部待办</button>
          {lists.map(list => <button type="button" key={list.id} aria-pressed={listSelection === list.id}
            onClick={() => selectList(list.id)}>{list.name}</button>)}
          <button type="button" disabled={working} onClick={() => setCollectionAction("list")}>
            <Plus size={15} aria-hidden="true" /> 新建清单
          </button>
          {activeList && <button type="button" disabled={working} onClick={() => setCollectionAction("rename")}>
            <Pencil size={14} aria-hidden="true" /> 重命名清单
          </button>}
        </div>
        <button className="button primary research-full-add" type="button" disabled={working}
          onClick={() => { newTask(placement); if (projectId) setScope("all"); }}>
          <Plus size={16} aria-hidden="true" /> 新建待办
        </button>
      </div>
      <div className="task-date-filters" role="group" aria-label="按截止日期筛选">
        {([["all", "全部"], ...dueGroups] as const).map(([id, title]) => {
          const count = id === "all" ? grouped.total : grouped.groups.get(id)?.length ?? 0;
          return <button type="button" key={id} aria-pressed={filter === id} data-tone={id} onClick={() => setFilter(id)}>
            {title}{count > 0 && <span className="task-filter-count">{count}</span>}
          </button>;
        })}
      </div>
      <div className="research-workspace-tools">
        <label className="research-search"><Search size={16} aria-hidden="true" />
          <input type="search" aria-label="搜索待办" placeholder="搜索待办" value={query} onChange={event => setQuery(event.target.value)} />
        </label>
        <select className="research-scope" aria-label="任务来源" value={scope} onChange={event => setScope(event.target.value)}>
          <option value="all">全部来源</option>
          <option value="independent">独立待办</option>
          {projects.map(project => <option key={project.id} value={project.id}>{project.name}</option>)}
        </select>
        <select className="research-scope" aria-label="任务状态" value={status} onChange={event => setStatus(event.target.value)}>
          <option value="all">全部状态</option><TaskOptionItems options={statusOptions} />
        </select>
        <select className="research-scope" aria-label="任务优先级" value={priority}
          onChange={event => setPriority(event.target.value)}>
          <option value="all">全部优先级</option><TaskOptionItems options={priorityOptions} />
        </select>
        <div className="research-view-switch" role="group" aria-label="任务视图">
          <button type="button" aria-pressed={view === "list"} onClick={() => setView("list")}><List size={16} /> 列表</button>
          <button type="button" aria-pressed={view === "board"} onClick={() => setView("board")}><LayoutGrid size={16} /> 看板</button>
        </div>
      </div>
    </div>
    {view === "board" ? <div className="research-board" aria-label="任务看板">
      {statusOptions.map(option => <TaskSection key={option.id} title={option.name} option={option}
        tasks={grouped.matching.filter(task => task.status === option.id)} renderTask={renderTask} empty="暂无任务。" />)}
    </div> : <div className="task-list-panel">
      <div className="task-table-options" role="group" aria-label="列表显示设置">
        <label>分组<select aria-label="列表分组" value={groupBy} onChange={event => {
          const grouping = event.target.value as typeof groupBy;
          if (activeList) setListGrouping(grouping);
          else setTableOptions({ ...tableOptions, groupBy: grouping });
        }}>
          <option value="custom">自定义分组</option>
          {!activeList && <option value="list">清单</option>}
            <option value="due">截止时间</option><option value="source">来源</option><option value="status">状态</option><option value="none">无</option>
        </select></label>
        <label>排序<select aria-label="列表排序" value={sort} onChange={event => setTableOptions({ ...tableOptions, sort: event.target.value as typeof sort })}>
          <option value="due">截止时间</option><option value="created">最新创建</option><option value="priority">优先级</option>
        </select></label>
        <details className="task-table-fields"><summary><Columns3 size={15} aria-hidden="true" /> 显示字段</summary>
          <div>{taskColumns.map(column => <label key={column.id}>
            <input type="checkbox" checked={columns.includes(column.id)} onChange={event => {
              const checked = event.target.checked;
              setTableOptions({ ...tableOptions, columns: checked ? [...columns, column.id] : columns.filter(id => id !== column.id) });
            }} /> {column.label}
          </label>)}</div>
        </details>
        {groupCreationListId && <button className="task-group-create" type="button" disabled={working} onClick={() => setCollectionAction("group")}>
          <Plus size={14} aria-hidden="true" /> 新建分组
        </button>}
      </div>
      {tableGroups.length > 0 ? <TaskTable key={listSelection} groups={tableGroups} columns={columns} now={dates.now} projects={projectsById}
        statusOptions={statusOptions} priorityOptions={priorityOptions} groupedByStatus={groupBy === "status"}
        widths={widths} onResize={next => setTableOptions(current => ({
          ...current, widths: { ...current.widths, ...next },
        }))}
        listNames={listNames} defaultListId={defaultListId} selected={selected} working={working} openTask={openTask} setStatus={updateStatus}
        setStep={setStep} addStep={addStep} removeTask={removeTask}
        renameGroup={(group, name) => group.placement?.listId
          ? renameTaskGroup(group.placement.listId, group.placement.groupId, name) : renameList(group.id, name)}
        groupFooter={group => <button className="task-group-add" type="button" disabled={working} aria-label={`在${group.title}新建待办`}
          onClick={() => { newTask(group.placement ?? defaultTaskPlacement); if (projectId) setScope("all"); }}>
          <Plus size={15} aria-hidden="true" /> 新建待办
        </button>} /> :
        <p className="research-empty">{query.trim() || scope !== "all" || status !== "all" || priority !== "all" || filter !== "all"
          ? "没有匹配的待办。" : "暂无待办。"} </p>}
    </div>}
    {collectionAction && <TaskListDialog
      group={collectionAction === "group" && groupCreationListId ? { lists, listId: groupCreationListId } : undefined}
      initialName={collectionAction === "rename" ? activeList?.name : undefined}
      cancel={() => setCollectionAction(undefined)} save={async (name, listId) => {
      if (collectionAction === "rename" && activeList) { await renameList(activeList.id, name); return; }
      const id = await createCollection(name, listId);
      if (id) { selectList(id); setView("list"); }
    }} />}
  </>;
}

function ProjectDirectory({ projects, tasksByProject }: { projects: Project[]; tasksByProject: Map<string, Task[]> }) {
  const [archived, setArchived] = useState(false);
  const [query, setQuery] = useState("");
  const archivedCount = projects.filter(project => project.archived).length;
  const search = query.trim().toLocaleLowerCase();
  const shown = projects.filter(item => item.archived === archived &&
    (!search || [item.name, item.description].some(value => value.toLocaleLowerCase().includes(search))));

  return <>
    <div className="research-directory-tools">
      <div className="research-view-switch" role="group" aria-label="项目状态">
        <button type="button" aria-pressed={!archived} onClick={() => setArchived(false)}>进行中<span>{projects.length - archivedCount}</span></button>
        <button type="button" aria-pressed={archived} onClick={() => setArchived(true)}>已归档<span>{archivedCount}</span></button>
      </div>
      <label className="research-search"><Search size={16} aria-hidden="true" />
        <input type="search" aria-label="搜索项目" placeholder="搜索项目" value={query} onChange={event => setQuery(event.target.value)} />
      </label>
    </div>
    {shown.length > 0 ? <ul className="research-project-grid" aria-label="项目列表">
      {shown.map(project => {
        const tasks = tasksByProject.get(project.id) ?? emptyTasks;
        const done = tasks.filter(task => task.status === "done").length;
        return <li className="research-project-card" key={project.id}>
          <Link className="research-project-link" href={"/projects/" + project.id}>
            <FolderOpen size={20} aria-hidden="true" /><strong>{project.name}</strong><ArrowUpRight size={16} aria-hidden="true" />
          </Link>
          {project.description && <p>{project.description}</p>}
          <div className="research-project-progress">
            <progress value={done} max={Math.max(tasks.length, 1)} aria-label={project.name + "的任务进度"} />
            <span>{tasks.length ? `${done}/${tasks.length} 项完成` : "暂无任务"}</span>
          </div>
          <div className="research-project-links">
            <Link href={"/projects/" + project.id + "/tasks"}><List size={15} aria-hidden="true" /> 任务</Link>
            <Link href={documentLink(project.id)}><FileText size={15} aria-hidden="true" /> 文档</Link>
          </div>
        </li>;
      })}
    </ul> : <p className="research-empty research-panel">
      {search ? "没有匹配的项目。" : archived ? "暂无归档项目。" : "暂无项目。新建一个项目来记录论文、课题或实验。"}
    </p>}
  </>;
}

export function ResearchProjects({ projectId, allTasks, documents, documentId, projectTasksView, taskDefaultDueTime }: {
  projectId?: string; allTasks: boolean; documents?: boolean; documentId?: string; projectTasksView?: boolean;
  taskDefaultDueTime?: string;
}) {
  const { workspace: data, projectsById, tasksByProject } = useSyncExternalStore(subscribeProjects, getWorkspaceIndex);
  const statusOptions = useMemo(() => taskOptionsFor(data, "status"), [data]);
  const priorityOptions = useMemo(() => taskOptionsFor(data, "priority"), [data]);
  const [problem, setProblem] = useState("");
  const [notice, setNotice] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [working, setWorking] = useState(false);
  const locked = useRef(false);
  const dirtyTask = useRef(false);
  const [editor, setEditor] = useState<Editor>();
  const [showDeleted, setShowDeleted] = useState(false);
  const [dates, setDates] = useState(() => dueRange(new Date()));

  useEffect(() => {
    let current = true;
    void readProjects().catch(error => { if (current) setProblem(errorMessage(error)); });
    return () => { current = false; };
  }, [refresh]);

  useEffect(() => {
    if (documentId || documents) return;
    let timer: number;
    const update = () => {
      window.clearTimeout(timer);
      const now = new Date();
      const dates = dueRange(now);
      setDates(previous => previous.now === dates.now ? previous : dates);
      timer = window.setTimeout(update, 60_000 - now.getTime() % 60_000);
    };
    timer = window.setTimeout(update, 60_000 - Date.now() % 60_000);
    window.addEventListener("focus", update);
    return () => { window.clearTimeout(timer); window.removeEventListener("focus", update); };
  }, [documentId, documents]);

  const project = projectId ? projectsById.get(projectId) : undefined;
  const projectTasks = projectId ? tasksByProject.get(projectId) ?? emptyTasks : emptyTasks;
  const activeProjects = useMemo(() => data?.projects.filter(project => !project.archived) ?? [], [data]);
  const dockedEditor = allTasks && editor?.kind === "task" && editor.task ? editor : undefined;
  const selected = dockedEditor?.task?.id;

  useEffect(() => {
    if (!selected) return;
    const onLink = (event: MouseEvent) => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || !(event.target instanceof Element)) return;
      const link = event.target.closest<HTMLAnchorElement>("a[href]");
      if (!link || link.origin !== location.origin || link.pathname === location.pathname || link.target === "_blank") return;
      if (locked.current || (dirtyTask.current && !window.confirm("放弃当前任务的未保存更改？"))) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    document.addEventListener("click", onLink, true);
    return () => document.removeEventListener("click", onLink, true);
  }, [selected]);

  async function save(change: Change) {
    if (locked.current) throw "正在保存，请稍后重试。";
    locked.current = true;
    setWorking(true);
    setProblem("");
    setNotice("");
    try {
      await changeProjects(change);
      if (change.type === "createTask" || change.type === "editTask" || change.type === "setTaskStatus") {
        toast.success("待办已保存。");
      } else if (change.type === "archiveProject") {
        setNotice(change.archived ? "项目已归档。" : "项目已恢复。");
      }
    } finally {
      locked.current = false;
      setWorking(false);
    }
  }

  function perform(change: Change) {
    void save(change).catch(error => setProblem(errorMessage(error)));
  }

  function openEditor(next: Editor) {
    if (locked.current || (dirtyTask.current && !window.confirm("放弃当前任务的未保存更改？"))) return;
    dirtyTask.current = false;
    setEditor(next);
  }

  function closeDetail() {
    dirtyTask.current = false;
    setEditor(undefined);
  }

  async function restoreTask(id: string) {
    try {
      await save({ type: "setTaskDeleted", id, deleted: false });
      toast.success("已恢复待办。");
    } catch (error) {
      toast.error("无法恢复待办。", { description: errorMessage(error), duration: 5000 });
    }
  }

  async function removeTask(task: Task, toasterId?: string) {
    const isEditing = editor?.kind === "task" && editor.task?.id === task.id;
    if (isEditing && dirtyTask.current && !window.confirm("删除此待办并放弃未保存的更改？")) return;
    try {
      await save({ type: "setTaskDeleted", id: task.id, deleted: true });
      if (isEditing) closeDetail();
      toast.success("待办已移到最近删除。", { duration: 6500,
        action: { label: "撤销", onClick: () => void restoreTask(task.id) } });
    } catch (error) {
      toast.error("无法删除待办。", { description: errorMessage(error), duration: 5000, toasterId });
    }
  }

  function openTask(task: Task, groupProject?: Project) {
    if (task.id === selected) return;
    openEditor({ kind: "task", projectId: task.projectId, projectName: groupProject?.name, task });
  }

  function setTaskStatus(task: Task, status: Status) {
    void save({ type: "setTaskStatus", id: task.id, status }).catch(showTaskSaveError);
  }

  function saveChecklist(task: Task, checklist: Task["checklist"]) {
    const { title, description, start, due, status, priority } = task;
    return save({ type: "editTask", id: task.id, task: { title, description, start, due, status, priority, checklist } });
  }

  function setStep(task: Task, index: number) {
    const checklist = task.checklist.map((step, position) => position === index ? { ...step, done: !step.done } : step);
    void saveChecklist(task, checklist).catch(showTaskSaveError);
  }

  function addStep(task: Task, text: string) {
    return saveChecklist(task, [...task.checklist, { text, done: false }]);
  }

  async function createCollection(name: string, listId?: string) {
    if (listId) {
      await save({ type: "createTaskGroup", listId, name });
      return listId;
    }
    await save({ type: "createTaskList", name });
    return getProjects()?.taskLists.find(list => list.name === name)?.id;
  }

  function taskRow(task: Task, groupProject?: Project, showProject = false) {
    return <TaskRow key={task.id} task={task} project={groupProject} showProject={showProject}
      statusOptions={statusOptions} priority={priorityOptions.find(option => option.id === task.priority)}
      disabled={working || task.id === selected} now={dates.now}
      setStatus={status => setTaskStatus(task, status)} edit={() => openTask(task, groupProject)} remove={() => void removeTask(task)} />;
  }

  if (projectId && documentId) return <>
    <StudioHeader active="projects" />
    <main className="frame main research-main">
      <ProjectDocumentEditor projectId={projectId} documentId={documentId} onSelection={excerpt =>
        setEditor({ kind: "task", projectId, origin: { id: documentId, excerpt: Array.from(excerpt).slice(0, 4000).join("") } })} />
      {problem && <p className="research-error" role="alert">{problem} <button type="button" className="quiet"
        onClick={() => { setProblem(""); setRefresh(count => count + 1); }}>重试</button></p>}
      {notice && <p className="research-notice" role="status">{notice}</p>}
      {editor && <EditDialog form={editor} catalog={data} close={() => setEditor(undefined)} save={save} removeTask={removeTask} />}
    </main>
  </>;

  const upcoming = projectTasks.filter(task => task.status !== "done" && task.due && task.due.slice(0, 10) <= dates.weekEnds).slice(0, 5);
  const title = allTasks ? "待办" : project?.name ?? (projectId ? "项目详情" : "科研项目");

  return <>
    <StudioHeader active={allTasks ? "tasks" : "projects"} />
    <main className="frame main research-main" data-page={allTasks ? "tasks" : projectId ? "project" : "projects"}>
      {projectId && <Link className="research-back" href="/projects"><ArrowLeft size={16} /> 科研项目</Link>}
      <header className={allTasks ? "research-page-heading tool-intro desktop-section-heading" : "research-page-heading tool-intro"}>
        <div>
          <h1>{title}</h1>
          {project?.description && <p className="research-description">{project.description}</p>}
        </div>
        {allTasks && <div className="research-actions">
          <button type="button" className="button secondary" aria-expanded={showDeleted} aria-controls="task-trash"
            onClick={() => setShowDeleted(value => !value)}><Trash2 size={16} aria-hidden="true" /> 最近删除</button>
          {isTauri() && <button type="button" className="button secondary"
            onClick={() => void invoke("open_todo_widget").catch(() => toast.error("无法打开待办桌面组件。", { duration: 5000 }))}>
            <PanelTop size={16} aria-hidden="true" /> 桌面组件
          </button>}
        </div>}
        {data && !allTasks && !projectId && <button type="button" className="button primary" disabled={working}
          onClick={() => setEditor({ kind: "project" })}><Plus size={17} /> 新建项目</button>}
        {project && <div className="research-actions">
          {!project.archived && <button type="button" className="button primary" disabled={working}
            onClick={() => setEditor({ kind: "task", projectId: project.id, projectName: project.name })}><Plus size={17} /> 新建任务</button>}
          <button type="button" className="button secondary" disabled={working}
            onClick={() => setEditor({ kind: "project", project })}>编辑项目</button>
          <button type="button" className="button secondary" disabled={working}
            onClick={() => perform({ type: "archiveProject", id: project.id, archived: !project.archived })}>
            {project.archived ? <RotateCcw size={16} /> : <Archive size={16} />}
            {project.archived ? "恢复项目" : "归档项目"}
          </button>
        </div>}
      </header>

      {problem && <p className="research-error" role="alert">{problem} {!data && <button type="button"
        className="quiet" onClick={() => { setProblem(""); setRefresh(count => count + 1); }}>重试</button>}</p>}
      {notice && <p className="research-notice" role="status">{notice}</p>}
      {!data && !problem && <p className="research-empty" role="status">正在读取项目…</p>}

      {data && allTasks && showDeleted && <section id="task-trash" className="research-panel task-trash" aria-label="最近删除">
        <h2>最近删除</h2>
        {data.deletedTasks?.length ? <ul>{data.deletedTasks.map(task => <li key={task.id}>
          <span>{task.title}</span>
          <button className="quiet accent" type="button" disabled={working} aria-label={`恢复 ${task.title}`}
            onClick={() => void restoreTask(task.id)}><RotateCcw size={14} aria-hidden="true" /> 恢复</button>
        </li>)}</ul> : <p>没有已删除的待办。</p>}
      </section>}
      {data && allTasks && <div className="task-workspace-layout">
        <div className="task-workspace-list">
          <TaskWorkspace tasks={data.tasks} projects={activeProjects} projectsById={projectsById} lists={data.taskLists} listGroups={data.taskGroups}
            statusOptions={statusOptions} priorityOptions={priorityOptions}
            dates={dates} working={working} selected={selected}
            newTask={placement => openEditor({ kind: "task", projectId: null, placement })}
            createCollection={createCollection} renameList={(id, name) => save({ type: "renameTaskList", id, name })}
            renameTaskGroup={(listId, groupId, name) => save({ type: "renameTaskGroup", listId, groupId, name })}
            renderTask={task => taskRow(task, task.projectId ? projectsById.get(task.projectId) : undefined, true)}
            openTask={task => openTask(task, task.projectId ? projectsById.get(task.projectId) : undefined)}
            updateStatus={setTaskStatus} setStep={setStep} addStep={addStep} removeTask={task => void removeTask(task)} />
        </div>
        {dockedEditor && <EditDialog key={selected} form={dockedEditor} catalog={data} docked removeTask={removeTask}
          onChange={() => { dirtyTask.current = true; }}
          close={() => { if (!dirtyTask.current || window.confirm("放弃当前任务的未保存更改？")) closeDetail(); }}
          cancel={closeDetail} save={async change => { await save(change); dirtyTask.current = false; }} />}
      </div>}

      {data && !allTasks && !projectId && <ProjectDirectory projects={data.projects} tasksByProject={tasksByProject} />}

      {data && projectId && !project && <p className="research-empty research-panel">找不到这个项目。</p>}
      {project && <>
        {project.archived && <p className="research-notice" role="status">项目已归档。恢复后可继续编辑任务。</p>}
        <div className="research-filters" aria-label="项目详情视图">
          <Link href={"/projects/" + project.id} aria-current={!documents && !projectTasksView ? "page" : undefined}>概览</Link>
          <Link href={"/projects/" + project.id + "/tasks"} aria-current={projectTasksView ? "page" : undefined}>任务</Link>
          <Link href={documentLink(project.id)} aria-current={documents ? "page" : undefined}>文档</Link>
        </div>
        {documents ? <DocumentList projectId={project.id} archived={project.archived} /> : !projectTasksView ? <>
          <dl className="research-counts" aria-label="项目任务进度">
            {statusOptions.map(option =>
              <div key={option.id}><dt>{option.name}</dt><dd>{projectTasks.filter(task => task.status === option.id).length}</dd></div>)}
          </dl>
          <div className="research-overview">
            <section className="research-panel research-task-section" aria-label="近期截止">
              <h2>近期截止</h2>
              {upcoming.length > 0 ? <ul className="research-list">{upcoming.map(task => taskRow(task, project))}</ul>
                : <p className="research-empty">没有逾期或近期截止的任务。</p>}
            </section>
            <DocumentList projectId={project.id} archived={project.archived} recent />
          </div>
        </> : <div className="research-sections">
          {statusOptions.map(option => <TaskSection key={option.id} title={option.name} empty="暂无任务。"
            tasks={projectTasks.filter(task => task.status === option.id)} renderTask={task => taskRow(task, project)} />)}
        </div>}
      </>}
      {editor && !dockedEditor && <EditDialog form={editor} catalog={data} taskDefaultDueTime={taskDefaultDueTime}
        close={() => setEditor(undefined)} save={save} removeTask={removeTask} />}
    </main>
  </>;
}
