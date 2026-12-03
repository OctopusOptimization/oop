ALTER TABLE project_tasks RENAME TO project_tasks_v2;

CREATE TABLE project_tasks (
    id TEXT PRIMARY KEY NOT NULL,
    project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
    document_id TEXT,
    excerpt TEXT NOT NULL DEFAULT '',
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'todo' CHECK (status IN ('todo', 'inProgress', 'done')),
    priority TEXT NOT NULL DEFAULT 'normal' CHECK (priority IN ('low', 'normal', 'high')),
    due TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CHECK (document_id IS NULL OR project_id IS NOT NULL),
    FOREIGN KEY (project_id, document_id) REFERENCES project_documents(project_id, id)
);

INSERT INTO project_tasks (id, project_id, document_id, excerpt, title, description, status, priority, due, created_at, updated_at)
    SELECT id, project_id, document_id, excerpt, title, description, status, priority, due, created_at, updated_at
    FROM project_tasks_v2;

DROP TABLE project_tasks_v2;
CREATE INDEX project_tasks_by_project ON project_tasks(project_id);
CREATE INDEX project_tasks_by_document ON project_tasks(project_id, document_id);
