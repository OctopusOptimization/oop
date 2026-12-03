ALTER TABLE task_lists ADD COLUMN default_group_name TEXT
    CHECK (default_group_name IS NULL OR length(default_group_name) BETWEEN 1 AND 60);
