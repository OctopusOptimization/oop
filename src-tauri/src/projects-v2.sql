CREATE TABLE project_documents (
    id TEXT PRIMARY KEY NOT NULL,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    body TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (project_id, id)
);

CREATE INDEX project_documents_recent ON project_documents(project_id, updated_at DESC);

ALTER TABLE project_tasks RENAME TO project_tasks_v1;
CREATE TABLE project_tasks (
    id TEXT PRIMARY KEY NOT NULL,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    document_id TEXT,
    excerpt TEXT NOT NULL DEFAULT '',
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'todo' CHECK (status IN ('todo', 'inProgress', 'done')),
    priority TEXT NOT NULL DEFAULT 'normal' CHECK (priority IN ('low', 'normal', 'high')),
    due TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (project_id, document_id) REFERENCES project_documents(project_id, id)
);

INSERT INTO project_tasks (id, project_id, title, description, status, priority, due, created_at, updated_at)
    SELECT id, project_id, title, description, status, priority, due, created_at, updated_at
    FROM project_tasks_v1;
DROP TABLE project_tasks_v1;
CREATE INDEX project_tasks_by_project ON project_tasks(project_id);
CREATE INDEX project_tasks_by_document ON project_tasks(project_id, document_id);
