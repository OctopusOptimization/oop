import { invoke, isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Menu } from "@base-ui/react/menu";
import { ArrowUpRight, ChevronLeft, ChevronRight, Clock3, CornerDownLeft, Ellipsis, Flag, PanelRightClose, PanelRightOpen, Pencil, Pin, Plus, RotateCcw, Trash2, X } from "lucide-react";
import { type CSSProperties, type FormEvent, type PointerEvent, type ReactNode, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import { toast } from "sonner";
import { Toaster } from "../components/ui/sonner";
import { displayTaskDue, dueRange, editWidgetTodo, getProjects, isTaskOverdue, normalizeTaskDue, readProjects, refreshProjects, subscribeProjects, taskScheduledOn, useProjectUpdates, type Task, type TaskOption } from "./project-data";
import { observePreferences, readPreferences, writePreferences, type ColorMode } from "./settings";
import { ColorModeMenu } from "./color-mode-menu";
import { TaskOptionItems, taskOptionsFor, taskOptionStyle } from "./task-options";
import "../app/globals.css";
import "./desktop.css";
import "./todo-widget.css";

const weekdays = ["日", "一", "二", "三", "四", "五", "六"];
type Panel = "list" | "schedule";
type Draft = { title: string; panel: Panel; trigger: HTMLButtonElement; id?: string };
type ScheduleDraft = { task: Task; panel: Panel; trigger: HTMLButtonElement; start: string; due: string };
type WidgetLayout = { split: number; scheduleVisible: boolean; width?: number; scheduleWidth?: number };
const layoutKey = "oop.todo-widget.layout";
const defaultExpandedWidth = 742;
const defaultScheduleWidth = 350;
const defaultSplit = 0.52;
const dividerSize = 10;
const minListWidth = 262;
const minScheduleWidth = 272;

function readLayout(): WidgetLayout {
  try {
    const saved = JSON.parse(localStorage.getItem(layoutKey) ?? "null") as Partial<Record<keyof WidgetLayout, unknown>> | null;
    const value = saved?.split;
    return {
      split: typeof value === "number" && value > 0 && value < 1 ? value : defaultSplit,
      scheduleVisible: saved?.scheduleVisible === true,
      width: readWidth(saved?.width),
      scheduleWidth: readWidth(saved?.scheduleWidth),
    };
  } catch {
    return { split: defaultSplit, scheduleVisible: false };
  }
}

function readWidth(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : undefined;
}

function dateAt(date: string, offset: number) {
  const day = new Date(`${date}T12:00:00`);
  day.setDate(day.getDate() + offset);
  return day;
}

function scheduleLabel(task: Task, today: string, day?: string) {
  const [startDate, startTime] = task.start?.split("T") ?? [];
  const [dueDate, dueTime] = task.due ? normalizeTaskDue(task.due).split("T") : [];
  if (day) {
    if (startDate === day && dueDate === day) return `${startTime}–${dueTime}`;
    if (startDate === day) return `${startTime} 开始`;
    if (dueDate === day) return `${dueTime} 截止`;
    return "全天";
  }
  const shortDate = (date: string) => date === today ? "今天" : date.slice(0, 4) === today.slice(0, 4) ? date.slice(5) : date;
  if (startDate && dueDate) {
    if (startDate === dueDate) return `${shortDate(startDate)} ${startTime}–${dueTime}`;
    return `${shortDate(startDate)} 至 ${shortDate(dueDate)}`;
  }
  if (startDate) return `${shortDate(startDate)} ${startTime} 开始`;
  if (dueDate) return `${shortDate(dueDate)} ${dueTime} 截止`;
  return "未安排时间";
}

function TaskSummary({ tasks }: { tasks: Task[] }) {
  const done = tasks.filter(task => task.status === "done").length;
  return <span>{tasks.length - done} 项待完成{done > 0 && ` · ${done} 项已完成`}</span>;
}

function TaskActions({ title, disabled, onEdit, onSetDeadline, onRemove }: {
  title: string;
  disabled: boolean;
  onEdit: (trigger: HTMLButtonElement) => void;
  onSetDeadline: (trigger: HTMLButtonElement) => void;
  onRemove: () => void;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  return <Menu.Root modal={false}>
    <Menu.Trigger ref={trigger} className="quiet icon-only todo-widget-row-actions" disabled={disabled}
      aria-label={`${title} 的更多操作`} title="更多操作"><Ellipsis size={17} aria-hidden="true" /></Menu.Trigger>
    <Menu.Portal>
      <Menu.Positioner className="oop-dock-menu-positioner" side="bottom" sideOffset={4} align="end" collisionPadding={8} positionMethod="fixed">
        <Menu.Popup className="oop-dock-menu todo-widget-row-menu" aria-label="待办操作">
          <Menu.Item onClick={() => { if (trigger.current) onEdit(trigger.current); }}><Pencil size={14} aria-hidden="true" /> 修改标题</Menu.Item>
          <Menu.Item onClick={() => { if (trigger.current) onSetDeadline(trigger.current); }}><Clock3 size={14} aria-hidden="true" /> 设置截止</Menu.Item>
          <Menu.Item data-danger onClick={onRemove}><Trash2 size={14} aria-hidden="true" /> 删除待办</Menu.Item>
        </Menu.Popup>
      </Menu.Positioner>
    </Menu.Portal>
  </Menu.Root>;
}

function ScheduleEditor({ editor, busy, today, onChange, onSave, onClose }: {
  editor: ScheduleDraft;
  busy: boolean;
  today: string;
  onChange: (draft: ScheduleDraft) => void;
  onSave: () => void;
  onClose: () => void;
}) {
  const dateInput = useRef<HTMLInputElement>(null);
  const invalid = !!editor.start && !!editor.due && editor.start > editor.due;
  const deadlineAt = (date: string) => `${date}T${editor.due.slice(11) || readPreferences().taskDueTime}`;
  useLayoutEffect(() => {
    const focus = requestAnimationFrame(() => dateInput.current?.focus());
    return () => cancelAnimationFrame(focus);
  }, []);
  return <form id="widget-deadline-editor" className="todo-widget-schedule" aria-label={`设置 ${editor.task.title} 的开始和截止时间`}
    onSubmit={event => { event.preventDefault(); if (!invalid) onSave(); }}
    onKeyDown={event => {
      if (event.key === "Escape" && !event.nativeEvent.isComposing && !busy) onClose();
    }}>
    <div className="todo-widget-deadline-fields">
      <label>开始时间<input type="datetime-local" ref={dateInput} max="9999-12-31T23:59" step="60" value={editor.start} disabled={busy}
        onInput={event => onChange({ ...editor, start: event.currentTarget.value })} /></label>
      <label>截止时间<input type="datetime-local" max="9999-12-31T23:59" step="60" value={editor.due} disabled={busy}
        onInput={event => onChange({ ...editor, due: event.currentTarget.value })} /></label>
    </div>
    {invalid && <span className="todo-widget-validation" role="alert">开始时间不能晚于截止时间。</span>}
    <div className="todo-widget-schedule-shortcuts">
      <button className="quiet" type="button" disabled={busy} onClick={() => onChange({ ...editor, due: deadlineAt(today) })}>今天截止</button>
      <button className="quiet" type="button" disabled={busy} onClick={() =>
        onChange({ ...editor, due: deadlineAt(dueRange(dateAt(today, 1)).today) })}>明天截止</button>
      {(editor.start || editor.due) && <button className="quiet" type="button" disabled={busy}
        onClick={() => onChange({ ...editor, start: "", due: "" })}>清除时间</button>}
      <button className="quiet todo-widget-cancel-deadline" type="button" disabled={busy} onClick={onClose}>取消</button>
      <button className="button primary" type="submit" disabled={busy || invalid}>保存</button>
    </div>
  </form>;
}

function TaskRow({ task, context, titleEditor, deadlineEditor, statusOptions, priorityOptions, scheduleDay, dates, busy, completedStart,
  onEdit, onSetDeadline, onRemove, onSave }: {
  task: Task;
  context: string;
  titleEditor: ReactNode;
  deadlineEditor: ReactNode;
  statusOptions: TaskOption[];
  priorityOptions: TaskOption[];
  scheduleDay?: string;
  dates: ReturnType<typeof dueRange>;
  busy: boolean;
  completedStart: boolean;
  onEdit: (trigger: HTMLButtonElement) => void;
  onSetDeadline: (trigger: HTMLButtonElement) => void;
  onRemove: (task: Task) => void;
  onSave: (edit: Parameters<typeof editWidgetTodo>[0]) => void;
}) {
  const overdue = (!scheduleDay || task.due?.slice(0, 10) === scheduleDay) && isTaskOverdue(task, dates.now);
  const completed = task.status === "done";
  const timeDetails = [task.start && `开始 ${displayTaskDue(task.start)}`, task.due && `截止 ${displayTaskDue(task.due)}`].filter(Boolean).join(" · ");
  return <li className="todo-widget-task" data-completed={completed} data-completed-start={completedStart}>
    <input type="checkbox" className="todo-widget-complete" aria-label={`完成 ${task.title}`}
      title={completed ? "恢复为待办" : "标记完成"} checked={completed} disabled={busy}
      onChange={event => onSave({ kind: "setCompleted", id: task.id, completed: event.target.checked })} />
    <div className="todo-widget-title">
      <button className="todo-widget-name" type="button" title="双击修改标题"
        aria-label={`编辑 ${task.title}`} hidden={!!titleEditor} disabled={busy}
        onDoubleClick={event => onEdit(event.currentTarget)}
        onClick={event => { if (event.detail === 0) onEdit(event.currentTarget); }}>
        {task.title}
      </button>
      {titleEditor}
    </div>
    <TaskActions title={task.title} disabled={busy} onEdit={onEdit} onSetDeadline={onSetDeadline} onRemove={() => onRemove(task)} />
    <div className="todo-widget-meta">
      <div className="todo-widget-flags">
        <span className="todo-widget-option todo-widget-status" style={taskOptionStyle(statusOptions.find(option => option.id === task.status))}>
          <i aria-hidden="true" />
          <select aria-label={`${task.title} 的状态`} title="修改状态" value={task.status} disabled={busy}
            onChange={event => onSave({ kind: "setStatus", id: task.id, status: event.target.value })}>
            <TaskOptionItems options={statusOptions} />
          </select>
        </span>
        <span className="todo-widget-option todo-widget-priority" style={taskOptionStyle(priorityOptions.find(option => option.id === task.priority))}>
          <Flag size={13} strokeWidth={2} aria-hidden="true" />
          <select aria-label={`${task.title} 的优先级`} title="修改优先级" value={task.priority} disabled={busy}
            onChange={event => onSave({ kind: "setPriority", id: task.id, priority: event.target.value })}>
            <TaskOptionItems options={priorityOptions} />
          </select>
        </span>
      </div>
      <button type="button" className="todo-widget-due" data-overdue={overdue} data-scheduled={!!(task.start || task.due)}
        title={timeDetails || "设置开始和截止时间"} aria-label={`安排 ${task.title}`} aria-expanded={!!deadlineEditor}
        aria-controls={deadlineEditor ? "widget-deadline-editor" : undefined} disabled={busy}
        onClick={event => onSetDeadline(event.currentTarget)}>
        {overdue && "逾期 · "}{scheduleLabel(task, dates.today, scheduleDay)}
      </button>
    </div>
    {context && <span className="todo-widget-context" title={context}>{context}</span>}
    {deadlineEditor}
  </li>;
}

function Widget() {
  const workspace = useSyncExternalStore(subscribeProjects, getProjects);
  const [showTrash, setShowTrash] = useState(false);
  const [layout, setLayout] = useState(readLayout);
  const initialLayout = useRef(layout);
  const [resizingTo, setResizingTo] = useState<boolean>();
  const [columnWidth, setColumnWidth] = useState(0);
  const [dragSplit, setDragSplit] = useState<number>();
  const columns = useRef<HTMLDivElement>(null);
  const drag = useRef<{ pointer: number; x: number; split: number }>(null);
  const [dates, setDates] = useState(() => dueRange(new Date()));
  const [readError, setReadError] = useState(false);
  const [{ colorMode, background }, setAppearance] = useState(readPreferences);
  const [pinned, setPinned] = useState(false);
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const [draft, setDraft] = useState<Draft>();
  const [calendarDate, setCalendarDate] = useState(() => dueRange(new Date()).today);
  const [scheduling, setScheduling] = useState<ScheduleDraft>();
  const [validation, setValidation] = useState("");
  const composeInput = useRef<HTMLInputElement>(null);
  const native = isTauri();
  useProjectUpdates();

  useLayoutEffect(() => {
    if (!native) return;
    const { width, scheduleVisible } = initialLayout.current;
    if (!scheduleVisible && width === undefined) return;
    void invoke("resize_todo_widget", {
      expanded: scheduleVisible,
      width: width ?? defaultExpandedWidth,
    }).catch(() => toast.error("无法恢复组件窗口大小。"));
  }, [native]);

  useEffect(() => {
    const element = columns.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => setColumnWidth(entry.contentRect.width));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(layoutKey, JSON.stringify(layout));
    } catch {
      // Resizing works for this session even when persistent storage is unavailable.
    }
  }, [layout]);

  const availableWidth = Math.max(columnWidth - dividerSize, minListWidth + minScheduleWidth);
  const minSplit = minListWidth / availableWidth;
  const maxSplit = 1 - minScheduleWidth / availableWidth;
  const clampSplit = (split: number) => Math.max(minSplit, Math.min(maxSplit, split));
  const split = clampSplit(dragSplit ?? layout.split);
  const percent = Math.round(split * 100);

  function moveDivider(event: PointerEvent<HTMLDivElement>, finish = false) {
    const active = drag.current;
    if (active?.pointer !== event.pointerId) return;
    const next = clampSplit(active.split + (event.clientX - active.x) / availableWidth);
    if (finish) {
      drag.current = null;
      setDragSplit(undefined);
      if (event.clientX !== active.x) setLayout(current => ({ ...current, split: next }));
    } else {
      setDragSplit(next);
    }
  }

  function cancelDivider() {
    drag.current = null;
    setDragSplit(undefined);
  }

  const scheduleVisible = resizingTo === false ? false : layout.scheduleVisible;

  async function toggleSchedule() {
    if (resizingTo !== undefined) return;
    const expanded = !layout.scheduleVisible;
    cancelDivider();
    if (!native) {
      setLayout(current => ({ ...current, scheduleVisible: expanded }));
      return;
    }

    const frameWidth = Math.max(0, window.innerWidth - columnWidth);
    const listWidth = expanded ? columnWidth : (columnWidth - dividerSize) * split;
    const scheduleWidth = expanded ? layout.scheduleWidth ?? defaultScheduleWidth
      : columnWidth - listWidth - dividerSize;
    setResizingTo(expanded);
    try {
      const width = await invoke<number>("resize_todo_widget", {
        width: frameWidth + listWidth + (expanded ? dividerSize + scheduleWidth : 0),
        expanded,
      });
      setLayout({
        width,
        scheduleWidth,
        scheduleVisible: expanded,
        split: expanded ? listWidth / Math.max(width - frameWidth - dividerSize, listWidth + minScheduleWidth) : split,
      });
    } catch {
      toast.error("无法调整组件窗口大小。");
    } finally {
      setResizingTo(undefined);
    }
  }

  function changeColorMode(mode: ColorMode) {
    try {
      setAppearance(writePreferences({ colorMode: mode }));
    } catch {
      toast.error("无法保存颜色模式。");
    }
  }

  useEffect(() => observePreferences(() => setAppearance(readPreferences())), []);

  useLayoutEffect(() => {
    const media = matchMedia("(prefers-color-scheme: dark)");
    function applyAppearance() {
      const { dataset } = document.documentElement;
      dataset.theme = colorMode === "system" ? (media.matches ? "dark" : "light") : colorMode;
      dataset.workspaceBackground = background;
    }
    applyAppearance();
    media.addEventListener("change", applyAppearance);
    return () => media.removeEventListener("change", applyAppearance);
  }, [background, colorMode]);

  useEffect(() => {
    void readProjects().catch(() => setReadError(true));
    const tick = () => setDates(dueRange(new Date()));
    function focus() {
      tick();
      void refreshProjects().then(() => setReadError(false), () => setReadError(true));
    }
    window.addEventListener("focus", focus);
    const timer = window.setInterval(tick, 15_000);
    return () => {
      window.removeEventListener("focus", focus);
      clearInterval(timer);
    };
  }, []);

  async function save(edit: Parameters<typeof editWidgetTodo>[0]) {
    if (saving.current) return false;
    saving.current = true;
    setBusy(true);
    try {
      await editWidgetTodo(edit);
      return true;
    } catch (error) {
      toast.error("无法保存待办。", { description: typeof error === "string" ? error : undefined, duration: 5000 });
      return false;
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  const editingId = draft?.id;
  const editingPanel = draft?.panel;
  useLayoutEffect(() => {
    if (!editingPanel) return;
    composeInput.current?.focus();
    composeInput.current?.select();
  }, [editingId, editingPanel]);

  function openComposer(panel: Panel, trigger: HTMLButtonElement, task?: Task) {
    setScheduling(undefined);
    const title = task?.title ?? (!draft?.id ? draft?.title ?? "" : "");
    setDraft({ id: task?.id, title, panel, trigger });
    setValidation("");
  }

  function closeComposer() {
    setDraft(undefined);
    setValidation("");
    requestAnimationFrame(() => draft?.trigger.focus());
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft) return;
    const title = draft.title.trim();
    if (!title) {
      setValidation("请输入待办标题。");
      composeInput.current?.focus();
      return;
    }
    const due = draft.panel === "schedule" ? `${calendarDate}T${readPreferences().taskDueTime}` : undefined;
    const saved = await save(draft.id ? { kind: "rename", id: draft.id, title } : { kind: "capture", title, due });
    if (!saved) {
      composeInput.current?.focus();
      return;
    }
    closeComposer();
  }

  async function moveToTrash(task: Task) {
    if (!await save({ kind: "setDeleted", id: task.id, deleted: true })) return;
    if (draft?.id === task.id) closeComposer();
    if (scheduling?.task.id === task.id) setScheduling(undefined);
    toast.success("待办已移到最近删除。", { duration: 6500, action: {
      label: "撤销", onClick: () => void save({ kind: "setDeleted", id: task.id, deleted: false }),
    } });
  }

  function openDeadline(task: Task, panel: Panel, trigger: HTMLButtonElement) {
    if (scheduling?.task.id === task.id && scheduling.panel === panel) {
      closeDeadline();
      return;
    }
    const start = task.start ?? "";
    const due = task.due ? normalizeTaskDue(task.due) : start ? "" : `${dates.today}T${readPreferences().taskDueTime}`;
    setDraft(undefined);
    setScheduling({ task, panel, start, due, trigger });
  }

  function closeDeadline() {
    setScheduling(undefined);
    requestAnimationFrame(() => scheduling?.trigger.focus());
  }

  async function schedule() {
    if (!scheduling) return;
    const { task, start, due } = scheduling;
    const times = { start: start || null, due: due || null };
    if (await save({ kind: "setSchedule", id: task.id, ...times })) {
      closeDeadline();
      const first = (start || due).slice(0, 10);
      if (first && !taskScheduledOn(times, calendarDate)) setCalendarDate(first);
      toast.success(first ? "已更新时间安排。" : "已清除时间安排。");
    }
  }

  async function pin() {
    try {
      await getCurrentWindow().setAlwaysOnTop(!pinned);
      setPinned(!pinned);
    } catch {
      toast.error("无法切换窗口置顶。");
    }
  }

  const projects = new Map(workspace?.projects.map(project => [project.id, project]));
  const listNames = new Map(workspace?.taskLists.map(list => [list.id, list.name]));
  const defaultListId = workspace?.taskLists.find(list => list.isDefault)?.id;
  const statusOptions = taskOptionsFor(workspace, "status");
  const priorityOptions = taskOptionsFor(workspace, "priority");
  const tasks = (workspace?.tasks ?? []).filter(task => task.projectId === null || projects.get(task.projectId)?.archived === false)
    .sort((a, b) => Number(a.status === "done") - Number(b.status === "done"));
  const scheduled = tasks.filter(task => taskScheduledOn(task, calendarDate));
  const monday = (dateAt(calendarDate, 0).getDay() + 6) % 7;
  const week = Array.from({ length: 7 }, (_, i) => dateAt(calendarDate, i - monday));

  function rows(items: Task[], panel: Panel) {
    if (!workspace) return <p>{readError ? "无法读取待办。" : "正在读取待办…"}</p>;
    if (!items.length) return <p>{panel === "schedule" ? "这一天还没有安排待办。" : "没有待办。"}</p>;
    const firstCompleted = items.find(task => task.status === "done")?.id;
    return <ul>{items.map(task => {
      const list = task.listId && task.listId !== defaultListId ? listNames.get(task.listId) : undefined;
      const project = task.projectId && projects.get(task.projectId)?.name;
      const context = panel === "list" ? [list, project].filter(Boolean).join(" · ") : "";
      const editingDeadline = scheduling?.task.id === task.id && scheduling.panel === panel;
      return <TaskRow key={task.id} task={task} context={context} dates={dates} busy={busy} scheduleDay={panel === "schedule" ? calendarDate : undefined}
        completedStart={firstCompleted === task.id} statusOptions={statusOptions} priorityOptions={priorityOptions}
        titleEditor={draft?.id === task.id && draft.panel === panel ? composer(draft) : null}
        deadlineEditor={editingDeadline && <ScheduleEditor editor={scheduling} busy={busy} today={dates.today}
          onChange={setScheduling} onSave={() => void schedule()} onClose={closeDeadline} />}
        onEdit={trigger => openComposer(panel, trigger, task)}
        onSetDeadline={trigger => openDeadline(task, panel, trigger)}
        onRemove={moveToTrash} onSave={save} />;
    })}</ul>;
  }

  function composer(draft: Draft) {
    return <form id={draft.id ? undefined : `widget-add-${draft.panel}`} className="todo-widget-composer"
      onSubmit={event => void submit(event)} onKeyDown={event => {
        if (event.key === "Escape" && !event.nativeEvent.isComposing && !busy) closeComposer();
      }}>
      <input type="text" ref={composeInput} aria-label={draft.id ? "修改待办标题" : "新待办标题"}
        placeholder={draft.id ? "修改标题" : draft.panel === "schedule" ? "添加到所选日期" : "输入待办，按回车添加"}
        maxLength={160} value={draft.title} readOnly={busy} onChange={event => {
          setDraft({ ...draft, title: event.target.value });
          setValidation("");
        }} />
      <button className="quiet icon-only accent" type="submit" aria-label={draft.id ? "保存标题" : "保存待办"}
        title={draft.id ? "保存标题" : "保存待办"} disabled={busy}><CornerDownLeft size={15} aria-hidden="true" /></button>
      <button className="quiet icon-only" type="button" aria-label="关闭输入" onClick={closeComposer} disabled={busy}>
        <X size={15} aria-hidden="true" />
      </button>
      {validation && <span className="todo-widget-validation" role="alert">{validation}</span>}
    </form>;
  }

  function addButton(panel: Panel) {
    const open = draft?.panel === panel && !draft.id;
    const label = panel === "list" ? "添加待办" : "添加日程待办";
    return <button className="quiet icon-only accent todo-widget-add" type="button" aria-label={label} title={label}
      aria-expanded={open} aria-controls={open ? `widget-add-${panel}` : undefined} disabled={!workspace || busy}
      onClick={event => open ? closeComposer() : openComposer(panel, event.currentTarget)}>
      <Plus size={17} aria-hidden="true" />
    </button>;
  }

  function addForm(panel: Panel) {
    return draft?.panel === panel && !draft.id ? <div className="todo-widget-quick-add">{composer(draft)}</div> : null;
  }

  return <main className="todo-widget" data-schedule={scheduleVisible}>
    <header className="todo-widget-head" data-tauri-drag-region>
      <div className="todo-widget-grip" data-tauri-drag-region aria-hidden="true"><span /></div>
      <div className="todo-widget-actions">
        <ColorModeMenu value={colorMode} onChange={changeColorMode} />
        <button className="quiet icon-only" type="button" aria-label="最近删除" title="最近删除" aria-pressed={showTrash}
          onClick={() => {
            if (draft?.panel === "list") setDraft(undefined);
            if (scheduling?.panel === "list") setScheduling(undefined);
            setShowTrash(value => !value);
          }}><Trash2 size={15} aria-hidden="true" /></button>
        {native && <>
          <button className="quiet icon-only" type="button" aria-label="打开待办页面" title="打开待办页面" onClick={() => {
            void invoke("open_todos_in_main").catch(() => toast.error("无法打开待办页面。"));
          }}><ArrowUpRight size={16} aria-hidden="true" /></button>
          <button className="quiet icon-only" type="button" aria-label="组件置顶" title={pinned ? "取消置顶" : "组件置顶"}
            aria-pressed={pinned} onClick={() => void pin()}><Pin size={15} aria-hidden="true" /></button>
          <button className="quiet icon-only" type="button" aria-label="隐藏桌面组件" title="隐藏桌面组件"
            onClick={() => void getCurrentWindow().hide().catch(() => toast.error("无法隐藏组件。"))}><X size={16} aria-hidden="true" /></button>
        </>}
      </div>
    </header>
    <div ref={columns} className="todo-widget-columns" data-schedule={scheduleVisible}
      data-resizing={dragSplit !== undefined}
      style={{ "--list-ratio": split, "--divider-size": `${dividerSize}px` } as CSSProperties}>
      <section id="widget-list-panel" className="todo-widget-panel" aria-labelledby="widget-list-heading">
        <div className="todo-widget-list-head">
          <div className="todo-widget-list-title">
            <h1 id="widget-list-heading">{showTrash ? "最近删除" : scheduleVisible ? "所有待办" : "待办"}</h1>
            <button className="quiet icon-only todo-widget-schedule-toggle" type="button" aria-controls="widget-schedule-panel"
              aria-expanded={layout.scheduleVisible} aria-label={layout.scheduleVisible ? "收起日程" : "展开日程"}
              title={layout.scheduleVisible ? "收起日程" : "展开日程"} disabled={resizingTo !== undefined || columnWidth === 0}
              onClick={() => void toggleSchedule()}>
              {layout.scheduleVisible ? <PanelRightClose size={17} aria-hidden="true" /> : <PanelRightOpen size={17} aria-hidden="true" />}
            </button>
          </div>
          {showTrash ? <button type="button" className="quiet accent" onClick={() => setShowTrash(false)}>返回列表</button> :
            <div className="todo-widget-pane-actions">{workspace && <TaskSummary tasks={tasks} />}{addButton("list")}</div>}
        </div>
        {!showTrash && addForm("list")}
        <div className="todo-widget-content" role="region" aria-label={showTrash ? "删除的待办列表" : "所有待办列表"} tabIndex={0}>
          {showTrash ? workspace?.deletedTasks?.length ? <ul>{workspace.deletedTasks.map(task => <li key={task.id}>
            <span className="todo-widget-summary">{task.title}</span>
            <button className="quiet accent" type="button" disabled={busy} aria-label={`恢复 ${task.title}`}
              onClick={() => void save({ kind: "setDeleted", id: task.id, deleted: false })}><RotateCcw size={14} /> 恢复</button>
          </li>)}</ul> : <p>{workspace ? "没有已删除的待办。" : "正在读取待办…"}</p> : rows(tasks, "list")}
          {readError && <button type="button" className="quiet accent" onClick={() => {
            void refreshProjects().then(() => setReadError(false), () => toast.error("无法读取待办。"));
          }}>重试</button>}
        </div>
      </section>
      {scheduleVisible && <div className="todo-widget-divider" role="separator" tabIndex={0} aria-orientation="vertical"
        aria-label="调整待办和日程的宽度" aria-controls="widget-list-panel"
        aria-valuemin={Math.round(minSplit * 100)} aria-valuemax={Math.round(maxSplit * 100)}
        aria-valuenow={percent} aria-valuetext={`待办 ${percent}%，日程 ${100 - percent}%`}
        title="拖动调整宽度，双击恢复默认"
        onPointerDown={event => {
          if (event.button !== 0 || drag.current) return;
          event.preventDefault();
          event.currentTarget.focus({ preventScroll: true });
          event.currentTarget.setPointerCapture(event.pointerId);
          drag.current = { pointer: event.pointerId, x: event.clientX, split };
          setDragSplit(split);
        }}
        onPointerMove={event => moveDivider(event)}
        onPointerUp={event => moveDivider(event, true)}
        onPointerCancel={cancelDivider}
        onLostPointerCapture={cancelDivider}
        onDoubleClick={() => setLayout(current => ({ ...current, split: defaultSplit }))}
        onKeyDown={event => {
          const step = event.shiftKey ? 0.1 : 0.02;
          const next = event.key === "ArrowLeft" ? split - step : event.key === "ArrowRight" ? split + step :
            event.key === "Home" ? minSplit : event.key === "End" ? maxSplit : undefined;
          if (next === undefined) return;
          event.preventDefault();
          setLayout(current => ({ ...current, split: clampSplit(next) }));
        }} />}
      <section id="widget-schedule-panel" className="todo-widget-panel" aria-labelledby="widget-schedule-heading" hidden={!scheduleVisible}>
        <div className="todo-widget-list-head">
          <h2 id="widget-schedule-heading">日程</h2>
          <div className="todo-widget-week-nav">
            <button className="quiet icon-only" type="button" aria-label="上一周"
              onClick={() => setCalendarDate(dueRange(dateAt(calendarDate, -7)).today)}><ChevronLeft size={15} /></button>
            <button className="quiet" type="button" onClick={() => setCalendarDate(dates.today)}>今天</button>
            <button className="quiet icon-only" type="button" aria-label="下一周"
              onClick={() => setCalendarDate(dueRange(dateAt(calendarDate, 7)).today)}><ChevronRight size={15} /></button>
            {addButton("schedule")}
          </div>
        </div>
        <div className="todo-widget-calendar">
          <div className="todo-widget-week" role="group" aria-label={`${calendarDate.slice(0, 4)} 年 ${Number(calendarDate.slice(5, 7))} 月`}>
            {week.map(day => {
              const date = dueRange(day).today;
              const count = tasks.reduce((total, task) => total + Number(task.status !== "done" && taskScheduledOn(task, date)), 0);
              return <button key={date} type="button" aria-label={`${date}${count > 0 ? `，${count} 项待完成` : ""}`}
                aria-current={date === dates.today ? "date" : undefined} aria-pressed={date === calendarDate} onClick={() => setCalendarDate(date)}>
                <span>{weekdays[day.getDay()]}</span><strong>{day.getDate()}</strong>
                <i data-has-tasks={count > 0} aria-hidden="true" />
              </button>;
            })}
          </div>
        </div>
        <div className="todo-widget-day">
          <time dateTime={calendarDate}>{calendarDate.slice(0, 4)} 年 {Number(calendarDate.slice(5, 7))} 月 {Number(calendarDate.slice(8))} 日</time>
          {workspace && <TaskSummary tasks={scheduled} />}
        </div>
        {addForm("schedule")}
        <div className="todo-widget-content" role="region" aria-label="当天日程列表" tabIndex={0}>{rows(scheduled, "schedule")}</div>
      </section>
    </div>
    <Toaster />
  </main>;
}

const root = document.getElementById("root");
if (root) createRoot(root).render(<Widget />);
