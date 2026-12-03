INSERT INTO task_lists (id, name)
VALUES (lower(hex(randomblob(16))), '默认清单')
ON CONFLICT(name) DO NOTHING;

UPDATE project_tasks
SET task_list_id = (SELECT id FROM task_lists WHERE name = '默认清单')
WHERE task_list_id IS NULL;
