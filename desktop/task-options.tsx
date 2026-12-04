import { type CSSProperties } from "react";
import type { TaskField, TaskOption, Workspace } from "./project-data";
import "./task-options.css";

const order: Record<TaskField, readonly string[]> = {
  status: ["todo", "inProgress", "", "done"],
  priority: ["high", "", "normal", "low"],
};

export function taskOptionsFor(workspace: Workspace | undefined, field: TaskField) {
  const options = workspace?.taskOptions?.filter(option => option.field === field) ?? [];
  return order[field].flatMap(id => options.filter(option => id ? option.id === id : !option.builtin));
}

export function taskOptionStyle(option?: TaskOption): CSSProperties | undefined {
  return option ? { "--task-option-color": option.color } as CSSProperties : undefined;
}

export function TaskOptionItems({ options }: { options: TaskOption[] }) {
  return options.map(option => <option key={option.id} value={option.id}>{option.name}</option>);
}
