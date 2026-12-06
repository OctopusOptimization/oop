ALTER TABLE project_tasks ADD COLUMN start_at TEXT;

UPDATE task_options SET color = CASE id
    WHEN 'inProgress' THEN '#3567d8'
    WHEN 'done' THEN '#238453'
    WHEN 'high' THEN '#d53b38'
    WHEN 'normal' THEN '#a96b08'
    WHEN 'low' THEN '#267f88'
END
WHERE builtin = 1 AND (id, color) IN (VALUES
    ('inProgress', '#537cda'), ('done', '#388968'), ('high', '#cc684b'),
    ('normal', '#6278a9'), ('low', '#4d8894')
);
