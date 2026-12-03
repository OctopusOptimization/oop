CREATE TABLE task_lists (
    id TEXT PRIMARY KEY NOT NULL,
    name TEXT NOT NULL UNIQUE COLLATE NOCASE,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE task_list_groups (
    id TEXT PRIMARY KEY NOT NULL,
    list_id TEXT NOT NULL REFERENCES task_lists(id),
    name TEXT NOT NULL COLLATE NOCASE,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (list_id, name)
);

ALTER TABLE project_tasks ADD COLUMN task_list_id TEXT REFERENCES task_lists(id);
ALTER TABLE project_tasks ADD COLUMN task_group_id TEXT REFERENCES task_list_groups(id)
    CHECK (task_group_id IS NULL OR task_list_id IS NOT NULL);
CREATE INDEX project_tasks_by_list ON project_tasks(task_list_id, task_group_id);

CREATE TRIGGER project_tasks_check_group_insert
BEFORE INSERT ON project_tasks WHEN NEW.task_group_id IS NOT NULL
BEGIN
    SELECT RAISE(ABORT, 'group does not belong to list') WHERE NOT EXISTS (
        SELECT 1 FROM task_list_groups WHERE id = NEW.task_group_id AND list_id = NEW.task_list_id
    );
END;

CREATE TRIGGER project_tasks_check_group_update
BEFORE UPDATE OF task_list_id, task_group_id ON project_tasks WHEN NEW.task_group_id IS NOT NULL
BEGIN
    SELECT RAISE(ABORT, 'group does not belong to list') WHERE NOT EXISTS (
        SELECT 1 FROM task_list_groups WHERE id = NEW.task_group_id AND list_id = NEW.task_list_id
    );
END;
