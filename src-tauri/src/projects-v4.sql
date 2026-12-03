ALTER TABLE project_tasks ADD COLUMN checklist TEXT NOT NULL DEFAULT '[]'
    CHECK (json_valid(checklist) AND json_type(checklist) = 'array');
