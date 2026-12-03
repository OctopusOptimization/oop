ALTER TABLE task_lists ADD COLUMN is_default INTEGER NOT NULL DEFAULT 0 CHECK (is_default IN (0, 1));

UPDATE task_lists SET is_default = 1 WHERE name = '默认清单';

CREATE UNIQUE INDEX task_lists_single_default ON task_lists(is_default) WHERE is_default = 1;
