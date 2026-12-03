UPDATE project_tasks SET due = due || 'T18:00' WHERE length(due) = 10;
