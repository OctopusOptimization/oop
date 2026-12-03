import { invoke } from "@tauri-apps/api/core";

export type Project = { id: string; name: string; description: string; archived: boolean };
export const statuses = { todo: "待办", inProgress: "进行中", done: "已完成" } as const;
export const priorities = { low: "低", normal: "普通", high: "高" } as const;
export type Status = keyof typeof statuses;
export type TaskPriority = keyof typeof priorities;
export type TaskStep = { text: string; done: boolean };
export type TaskList = { id: string; name: string; isDefault: boolean; defaultGroupName?: string | null };
export type TaskListGroup = { id: string; listId: string; name: string };
export type TaskPlacement = { listId: string | null; groupId: string | null };
export type TaskInput = {
  title: string;
  description: string;
  status: Status;
  priority: TaskPriority;
  due: string | null;
  checklist?: TaskStep[];
};
export type Task = TaskInput & TaskPlacement & {
  id: string; projectId: string | null; documentId: string | null; excerpt: string;
  checklist: TaskStep[]; createdAt: string; updatedAt: string;
};
export type Workspace = { projects: Project[]; tasks: Task[]; taskLists: TaskList[]; taskGroups: TaskListGroup[] };

export type Change =
  | { type: "createProject"; name: string; description: string }
  | { type: "editProject"; id: string; name: string; description: string }
  | { type: "archiveProject"; id: string; archived: boolean }
  | { type: "createTask"; projectId: string | null; task: TaskInput; documentId?: string; excerpt?: string; placement?: TaskPlacement }
  | { type: "editTask"; id: string; task: TaskInput; assignment?: { projectId: string | null }; placement?: TaskPlacement }
  | { type: "setTaskStatus"; id: string; status: Status }
  | { type: "createTaskList"; name: string }
  | { type: "renameTaskList"; id: string; name: string }
  | { type: "createTaskGroup"; listId: string; name: string }
  | { type: "renameTaskGroup"; listId: string; groupId: string | null; name: string };

let snapshot: Workspace | undefined;
let reading: Promise<Workspace> | undefined;
let changing: Promise<Workspace> | undefined;
const workspaceEvents = new EventTarget();

export const getProjects = () => snapshot;
export function subscribeProjects(listener: () => void) {
  workspaceEvents.addEventListener("change", listener);
  return () => workspaceEvents.removeEventListener("change", listener);
}

function publishWorkspace(value: Workspace) {
  snapshot = value;
  workspaceEvents.dispatchEvent(new Event("change"));
  return value;
}

export function readProjects(): Promise<Workspace> {
  if (snapshot) return Promise.resolve(snapshot);
  if (changing) return changing.catch(() => readProjects());
  reading ??= invoke<Workspace>("read_projects").then(publishWorkspace).finally(() => { reading = undefined; });
  return reading;
}

export function changeProjects(change: Change): Promise<Workspace> {
  const previous = changing ?? reading;
  const operation = Promise.resolve(previous).catch(() => {}).then(() =>
    invoke<Workspace>("change_projects", { change })).then(publishWorkspace).finally(() => {
    if (changing === operation) changing = undefined;
  });
  changing = operation;
  return operation;
}

export const dueGroups = [
  ["today", "今天"], ["overdue", "逾期"], ["week", "未来七天"],
  ["later", "稍后"], ["undated", "无截止日期"], ["completed", "已完成"],
] as const;
export type DueGroup = typeof dueGroups[number][0];
export const defaultDueTime = "18:00";

export function normalizeTaskDue(due: string) {
  return due.length === 10 ? `${due}T${defaultDueTime}` : due;
}

export function displayTaskDue(due: string) {
  return normalizeTaskDue(due).replace("T", " ");
}

export function isTaskOverdue(task: TaskInput, now: string) {
  return task.status !== "done" && task.due !== null && normalizeTaskDue(task.due) <= now;
}

function localDate(date: Date) {
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()].map((part, index) =>
    String(part).padStart(index === 0 ? 4 : 2, "0")).join("-");
}

function localTime(date: Date) {
  return [date.getHours(), date.getMinutes()].map(part => String(part).padStart(2, "0")).join(":");
}

export function displayTaskTimestamp(date: Date) {
  return `${localDate(date)} ${localTime(date)}`;
}

export function dueRange(at: Date) {
  const ahead = new Date(at);
  ahead.setDate(ahead.getDate() + 7);
  const today = localDate(at);
  return { today, now: `${today}T${localTime(at)}`, weekEnds: localDate(ahead) };
}

export function groupForTask(task: TaskInput, { today, now, weekEnds }: ReturnType<typeof dueRange>): DueGroup {
  if (task.status === "done") return "completed";
  if (!task.due) return "undated";
  if (isTaskOverdue(task, now)) return "overdue";
  const day = task.due.slice(0, 10);
  if (day === today) return "today";
  return day <= weekEnds ? "week" : "later";
}
