CREATE TABLE task_options (
    id TEXT PRIMARY KEY,
    field TEXT NOT NULL CHECK (field IN ('status', 'priority')),
    name TEXT NOT NULL COLLATE NOCASE,
    color TEXT NOT NULL,
    builtin INTEGER NOT NULL DEFAULT 0 CHECK (builtin IN (0, 1)),
    UNIQUE (field, name)
);

INSERT INTO task_options (id, field, name, color, builtin) VALUES
    ('todo', 'status', '待办', '#687280', 1),
    ('inProgress', 'status', '进行中', '#537cda', 1),
    ('done', 'status', '已完成', '#388968', 1),
    ('high', 'priority', '高', '#cc684b', 1),
    ('normal', 'priority', '普通', '#6278a9', 1),
    ('low', 'priority', '低', '#4d8894', 1);

ALTER TABLE project_tasks ADD COLUMN status_option_id TEXT REFERENCES task_options(id) ON DELETE SET NULL;
ALTER TABLE project_tasks ADD COLUMN priority_option_id TEXT REFERENCES task_options(id) ON DELETE SET NULL;
