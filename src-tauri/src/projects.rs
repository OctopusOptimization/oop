use crate::local_data::LocalData;
use chrono::NaiveDateTime;
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use std::{
    path::PathBuf,
    sync::{Arc, Mutex},
    time::Duration,
};
use tauri::{Emitter, EventTarget, State, WebviewWindow};

const MIGRATION_1: &str = include_str!("projects-v1.sql");
const MIGRATION_2: &str = include_str!("projects-v2.sql");
const MIGRATION_3: &str = include_str!("projects-v3.sql");
const MIGRATION_4: &str = include_str!("projects-v4.sql");
const MIGRATION_5: &str = include_str!("projects-v5.sql");
const MIGRATION_6: &str = include_str!("projects-v6.sql");
const MIGRATION_7: &str = include_str!("projects-v7.sql");
const MIGRATION_8: &str = include_str!("projects-v8.sql");
const MIGRATION_9: &str = include_str!("projects-v9.sql");
const MIGRATION_10: &str = include_str!("projects-v10.sql");
const MIGRATION_11: &str = include_str!("projects-v11.sql");
const MIGRATIONS: [&str; 12] = [
    MIGRATION_1, MIGRATION_2, MIGRATION_3, MIGRATION_4, MIGRATION_5, MIGRATION_6, MIGRATION_7, MIGRATION_8,
    MIGRATION_9, MIGRATION_10, MIGRATION_11, include_str!("projects-v12.sql"),
];
const DATABASE_ERROR: &str = "无法读写项目数据库，请检查安装目录权限后重试。";
const PROJECT_ID: &str = "lower(hex(randomblob(16)))";
const DEFAULT_TASK_GROUP: &str = "默认分组";

#[derive(Clone)]
pub struct Projects {
    file: PathBuf,
    connection: Arc<Mutex<Option<Connection>>>,
}

impl Projects {
    pub fn new(data: &LocalData) -> Self {
        Self {
            file: data.0.join("oop.sqlite"),
            connection: Arc::new(Mutex::new(None)),
        }
    }

    pub(super) async fn run<T: Send + 'static>(
        &self,
        action: impl FnOnce(&Connection) -> Result<T, &'static str> + Send + 'static,
    ) -> Result<T, &'static str> {
        let store = self.clone();
        tauri::async_runtime::spawn_blocking(move || {
            let mut slot = store.connection.lock().map_err(|_| DATABASE_ERROR)?;
            if slot.is_none() {
                *slot = Some(store.open()?);
            }
            action(slot.as_ref().expect("database initialized"))
        })
        .await
        .map_err(|_| DATABASE_ERROR)?
    }

    fn open(&self) -> Result<Connection, &'static str> {
        let mut db = Connection::open(&self.file).map_err(|_| DATABASE_ERROR)?;
        db.busy_timeout(Duration::from_secs(3))
            .map_err(|_| DATABASE_ERROR)?;
        db.pragma_update(None, "foreign_keys", "ON")
            .map_err(|_| DATABASE_ERROR)?;
        let version: u32 = db
            .pragma_query_value(None, "user_version", |row| row.get(0))
            .map_err(|_| DATABASE_ERROR)?;
        if version as usize > MIGRATIONS.len() {
            return Err("项目数据库由较新版本的 OOP 创建，请用新版打开。");
        }
        if (version as usize) < MIGRATIONS.len() {
            let tx = db.transaction().map_err(|_| DATABASE_ERROR)?;
            for sql in &MIGRATIONS[version as usize..] {
                tx.execute_batch(sql).map_err(|_| DATABASE_ERROR)?;
            }
            tx.pragma_update(None, "user_version", MIGRATIONS.len() as u32)
                .map_err(|_| DATABASE_ERROR)?;
            tx.commit().map_err(|_| DATABASE_ERROR)?;
        }
        Ok(db)
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Project {
    id: String,
    name: String,
    description: String,
    archived: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Task {
    id: String,
    project_id: Option<String>,
    title: String,
    description: String,
    status: String,
    priority: String,
    start: Option<String>,
    due: Option<String>,
    document_id: Option<String>,
    excerpt: String,
    checklist: Vec<TaskStep>,
    created_at: String,
    updated_at: String,
    list_id: Option<String>,
    group_id: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct TaskList {
    id: String,
    name: String,
    is_default: bool,
    default_group_name: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct TaskListGroup {
    id: String,
    list_id: String,
    name: String,
}

#[derive(Serialize)]
pub struct Workspace {
    projects: Vec<Project>,
    tasks: Vec<Task>,
    #[serde(rename = "taskLists")]
    task_lists: Vec<TaskList>,
    #[serde(rename = "taskGroups")]
    task_groups: Vec<TaskListGroup>,
    #[serde(rename = "deletedTasks")]
    deleted_tasks: Vec<DeletedTask>,
    #[serde(rename = "taskOptions")]
    task_options: Vec<TaskOption>,
}

#[derive(Serialize)]
struct DeletedTask {
    id: String,
    title: String,
}

#[derive(Clone, Copy, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum TaskField {
    Status,
    Priority,
}

impl TaskField {
    fn as_str(self) -> &'static str {
        match self {
            Self::Status => "status",
            Self::Priority => "priority",
        }
    }

    fn fallback(self) -> &'static str {
        match self {
            Self::Status => "inProgress",
            Self::Priority => "normal",
        }
    }

    fn resolve<'a>(self, db: &Connection, id: &'a str) -> Result<(&'a str, Option<&'a str>), &'static str> {
        let builtin = db.query_row("SELECT builtin FROM task_options WHERE field = ?1 AND id = ?2",
            params![self.as_str(), id], |row| row.get::<_, bool>(0));
        match builtin {
            Ok(true) => Ok((id, None)),
            Ok(false) => Ok((self.fallback(), Some(id))),
            Err(rusqlite::Error::QueryReturnedNoRows) => Err("此待办选项已移除，请重新选择。"),
            Err(_) => Err(DATABASE_ERROR),
        }
    }
}

#[derive(Serialize)]
struct TaskOption {
    id: String,
    field: String,
    name: String,
    color: String,
    builtin: bool,
}

#[derive(Deserialize)]
pub struct TaskInput {
    title: String,
    description: String,
    start: Option<String>,
    due: Option<String>,
    status: String,
    priority: String,
    checklist: Option<Vec<TaskStep>>,
}

impl TaskInput {
    pub(super) fn captured(title: String, due: Option<String>) -> Self {
        Self {
            title,
            description: String::new(),
            start: None,
            due,
            status: "todo".to_owned(),
            priority: "normal".to_owned(),
            checklist: None,
        }
    }
}

#[derive(Deserialize, Serialize)]
struct TaskStep {
    text: String,
    done: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskAssignment {
    project_id: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskPlacement {
    list_id: Option<String>,
    group_id: Option<String>,
}

impl TaskPlacement {
    fn validate(&self, db: &Connection) -> Result<(), &'static str> {
        let valid: bool = db.query_row(
            "SELECT (?1 IS NULL OR EXISTS (SELECT 1 FROM task_lists WHERE id = ?1))
                AND (?2 IS NULL OR EXISTS (SELECT 1 FROM task_list_groups WHERE id = ?2
                    AND list_id = COALESCE(?1, (SELECT id FROM task_lists WHERE is_default = 1))))",
            params![self.list_id, self.group_id], |row| row.get(0),
        ).map_err(|_| DATABASE_ERROR)?;
        valid.then_some(()).ok_or("任务清单或分组已不存在，请重新选择。")
    }
}

#[derive(Deserialize)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Change {
    CreateProject {
        name: String,
        description: String,
    },
    EditProject {
        id: String,
        name: String,
        description: String,
    },
    ArchiveProject {
        id: String,
        archived: bool,
    },
    CreateTask {
        project_id: Option<String>,
        task: TaskInput,
        document_id: Option<String>,
        excerpt: Option<String>,
        placement: Option<TaskPlacement>,
    },
    EditTask {
        id: String,
        task: TaskInput,
        assignment: Option<TaskAssignment>,
        placement: Option<TaskPlacement>,
    },
    SetTaskStatus {
        id: String,
        status: String,
    },
    RenameTask {
        id: String,
        title: String,
    },
    SetTaskDeleted { id: String, deleted: bool },
    SetTaskSchedule { id: String, start: Option<String>, due: Option<String> },
    SetTaskPriority { id: String, priority: String },
    SaveTaskOption { field: TaskField, id: Option<String>, name: String, color: String },
    DeleteTaskOption { field: TaskField, id: String },
    CreateTaskList { name: String },
    RenameTaskList { id: String, name: String },
    CreateTaskGroup { list_id: String, name: String },
    RenameTaskGroup { list_id: String, group_id: Option<String>, name: String },
}

fn read_workspace(db: &Connection) -> rusqlite::Result<Workspace> {
    let mut projects = db.prepare(
        "SELECT id, name, description, archived FROM projects ORDER BY updated_at DESC, id",
    )?;
    let projects = projects
        .query_map([], |row| {
            Ok(Project {
                id: row.get(0)?,
                name: row.get(1)?,
                description: row.get(2)?,
                archived: row.get(3)?,
            })
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    let mut tasks = db.prepare("SELECT id, project_id, title, description, COALESCE(status_option_id, status),
        COALESCE(priority_option_id, priority), due,
        document_id, excerpt, checklist, created_at, updated_at, task_list_id, task_group_id, start_at FROM project_tasks
        WHERE deleted_at IS NULL
        ORDER BY due IS NULL, due, CASE WHEN priority = 'high' THEN 0 WHEN priority_option_id IS NOT NULL THEN 1
            WHEN priority = 'normal' THEN 2 ELSE 3 END, created_at DESC, id")?;
    let tasks = tasks
        .query_map([], |row| {
            let json: String = row.get(9)?;
            let checklist = serde_json::from_str(&json).map_err(|error| {
                rusqlite::Error::FromSqlConversionFailure(9, rusqlite::types::Type::Text, Box::new(error))
            })?;
            Ok(Task {
                id: row.get(0)?,
                project_id: row.get(1)?,
                title: row.get(2)?,
                description: row.get(3)?,
                status: row.get(4)?,
                priority: row.get(5)?,
                start: row.get(14)?,
                due: row.get(6)?,
                document_id: row.get(7)?,
                excerpt: row.get(8)?,
                checklist,
                created_at: row.get(10)?,
                updated_at: row.get(11)?,
                list_id: row.get(12)?,
                group_id: row.get(13)?,
            })
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    let mut lists = db.prepare("SELECT id, name, is_default, default_group_name
        FROM task_lists ORDER BY is_default DESC, created_at, id")?;
    let task_lists = lists.query_map([], |row| Ok(TaskList {
        id: row.get(0)?, name: row.get(1)?, is_default: row.get(2)?, default_group_name: row.get(3)?,
    }))?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    let mut groups = db.prepare("SELECT id, list_id, name FROM task_list_groups ORDER BY created_at, id")?;
    let task_groups = groups.query_map([], |row| Ok(TaskListGroup {
        id: row.get(0)?, list_id: row.get(1)?, name: row.get(2)?,
    }))?.collect::<rusqlite::Result<Vec<_>>>()?;
    let mut deleted = db.prepare("SELECT id, title FROM project_tasks
        WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC, id")?;
    let deleted_tasks = deleted.query_map([], |row| Ok(DeletedTask {
        id: row.get(0)?, title: row.get(1)?,
    }))?.collect::<rusqlite::Result<Vec<_>>>()?;
    let mut options = db.prepare("SELECT id, field, name, color, builtin FROM task_options ORDER BY rowid")?;
    let task_options = options.query_map([], |row| Ok(TaskOption {
        id: row.get(0)?, field: row.get(1)?, name: row.get(2)?, color: row.get(3)?, builtin: row.get(4)?,
    }))?.collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(Workspace { projects, tasks, task_lists, task_groups, deleted_tasks, task_options })
}

fn required<'a>(
    value: &'a str,
    limit: usize,
    message: &'static str,
) -> Result<&'a str, &'static str> {
    let value = value.trim();
    if value.is_empty() || value.chars().count() > limit {
        return Err(message);
    }
    Ok(value)
}

fn details(value: &str) -> Result<&str, &'static str> {
    let value = value.trim();
    if value.chars().count() > 4_000 {
        return Err("描述最多 4000 个字符。");
    }
    Ok(value)
}

impl TaskInput {
    fn validate(&self) -> Result<(&str, &str), &'static str> {
        let title = required(&self.title, 160, "任务标题需为 1 至 160 个字符。")?;
        let description = details(&self.description)?;
        Ok((title, description))
    }

    fn encode_checklist(&self) -> Result<Option<String>, &'static str> {
        let Some(checklist) = &self.checklist else { return Ok(None); };
        if checklist.len() > 50 {
            return Err("每项任务最多包含 50 个检查项。");
        }
        let mut normalized = Vec::with_capacity(checklist.len());
        for step in checklist {
            let text = required(&step.text, 160, "检查项需为 1 至 160 个字符。")?;
            normalized.push(TaskStep { text: text.to_owned(), done: step.done });
        }
        serde_json::to_string(&normalized).map(Some).map_err(|_| DATABASE_ERROR)
    }
}

fn validated_task_time(value: Option<&str>, default_time: &str, message: &'static str) -> Result<Option<String>, &'static str> {
    let Some(value) = value else { return Ok(None) };
    let date = if value.len() == 10 { format!("{value}T{default_time}") } else { value.to_owned() };
    let format = "%Y-%m-%dT%H:%M";
    let parsed = NaiveDateTime::parse_from_str(&date, format).ok();
    if date.len() != 16 || !parsed.is_some_and(|time| time.format(format).to_string() == date) {
        return Err(message);
    }
    Ok(Some(date))
}

fn validated_schedule(start: Option<&str>, due: Option<&str>) -> Result<(Option<String>, Option<String>), &'static str> {
    let start = validated_task_time(start, "09:00", "请输入有效的开始日期和时间。")?;
    let due = validated_task_time(due, "18:00", "请输入有效的截止日期和时间。")?;
    if matches!((&start, &due), (Some(start), Some(due)) if start > due) {
        return Err("开始时间不能晚于截止时间。");
    }
    Ok((start, due))
}

fn apply_change(db: &Connection, change: Change) -> Result<(), &'static str> {
    let changed = match change {
        Change::CreateProject { name, description } => db.execute(
            &format!("INSERT INTO projects (id, name, description) VALUES ({PROJECT_ID}, ?1, ?2)"),
            params![required(&name, 100, "项目名称需为 1 至 100 个字符。")?, details(&description)?],
        ),
        Change::EditProject { id, name, description } => db.execute(
            "UPDATE projects SET name = ?1, description = ?2, updated_at = CURRENT_TIMESTAMP WHERE id = ?3",
            params![required(&name, 100, "项目名称需为 1 至 100 个字符。")?, details(&description)?, id],
        ),
        Change::ArchiveProject { id, archived } => db.execute(
            "UPDATE projects SET archived = ?1, updated_at = CURRENT_TIMESTAMP WHERE id = ?2",
            params![archived, id],
        ),
        Change::CreateTask { project_id, task, document_id, excerpt, placement } => {
            let (title, description) = task.validate()?;
            let (start, due) = validated_schedule(task.start.as_deref(), task.due.as_deref())?;
            let (status, status_option) = TaskField::Status.resolve(db, &task.status)?;
            let (priority, priority_option) = TaskField::Priority.resolve(db, &task.priority)?;
            let excerpt = if document_id.is_some() { details(excerpt.as_deref().unwrap_or(""))? } else { "" };
            let checklist = task.encode_checklist()?;
            if let Some(value) = &placement { value.validate(db)?; }
            let list = placement.as_ref().and_then(|value| value.list_id.as_deref());
            let group = placement.as_ref().and_then(|value| value.group_id.as_deref());
            db.execute(&format!("INSERT INTO project_tasks (id, project_id, title, description, due, status, priority,
                document_id, excerpt, checklist, task_list_id, task_group_id, status_option_id, priority_option_id, start_at)
                SELECT {PROJECT_ID}, ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, COALESCE(?9, '[]'),
                    COALESCE(?10, (SELECT id FROM task_lists WHERE is_default = 1)), ?11, ?12, ?13, ?14
                WHERE (?1 IS NULL OR EXISTS (SELECT 1 FROM projects WHERE id = ?1 AND archived = 0))
                    AND (?7 IS NULL OR EXISTS
                    (SELECT 1 FROM project_documents WHERE id = ?7 AND project_id = ?1))"),
                params![project_id, title, description, due, status, priority, document_id, excerpt, checklist, list, group, status_option, priority_option, start])
        }
        Change::EditTask { id, task, assignment, placement } => {
            let (title, description) = task.validate()?;
            let (start, due) = validated_schedule(task.start.as_deref(), task.due.as_deref())?;
            let (status, status_option) = TaskField::Status.resolve(db, &task.status)?;
            let (priority, priority_option) = TaskField::Priority.resolve(db, &task.priority)?;
            let destination = assignment.as_ref().and_then(|value| value.project_id.as_deref());
            let checklist = task.encode_checklist()?;
            if let Some(value) = &placement { value.validate(db)?; }
            let list = placement.as_ref().and_then(|value| value.list_id.as_deref());
            let group = placement.as_ref().and_then(|value| value.group_id.as_deref());
            db.execute("UPDATE project_tasks SET title = ?1, description = ?2, due = ?3, status = ?4,
                priority = ?5, updated_at = CURRENT_TIMESTAMP, checklist = COALESCE(?9, checklist),
                status_option_id = ?13, priority_option_id = ?14, start_at = ?15,
                project_id = CASE WHEN ?7 THEN ?8 ELSE project_id END,
                task_list_id = CASE WHEN ?10 THEN COALESCE(?11, (SELECT id FROM task_lists WHERE is_default = 1)) ELSE task_list_id END,
                task_group_id = CASE WHEN ?10 THEN ?12 ELSE task_group_id END
                WHERE id = ?6 AND deleted_at IS NULL AND (project_id IS NULL OR project_id IN (SELECT id FROM projects WHERE archived = 0))
                AND (NOT ?7 OR (document_id IS NULL AND (?8 IS NULL OR ?8 IN (SELECT id FROM projects WHERE archived = 0))))",
                params![title, description, due, status, priority, id, assignment.is_some(), destination, checklist,
                    placement.is_some(), list, group, status_option, priority_option, start])
        }
        Change::SetTaskStatus { id, status } => {
            let (status, option) = TaskField::Status.resolve(db, &status)?;
            db.execute("UPDATE project_tasks SET status = ?1, status_option_id = ?3, updated_at = CURRENT_TIMESTAMP WHERE id = ?2
                AND deleted_at IS NULL AND (project_id IS NULL OR project_id IN (SELECT id FROM projects WHERE archived = 0))",
                params![status, id, option])
        }
        Change::RenameTask { id, title } => db.execute(
            "UPDATE project_tasks SET title = ?1, updated_at = CURRENT_TIMESTAMP WHERE id = ?2
            AND deleted_at IS NULL AND (project_id IS NULL OR project_id IN (SELECT id FROM projects WHERE archived = 0))",
            params![required(&title, 160, "待办标题需为 1 至 160 个字符。")?, id],
        ),
        Change::SetTaskDeleted { id, deleted } => db.execute(
            "UPDATE project_tasks SET deleted_at = CASE WHEN ?2 THEN COALESCE(deleted_at, CURRENT_TIMESTAMP) ELSE NULL END
            WHERE id = ?1",
            params![id, deleted],
        ),
        Change::SetTaskSchedule { id, start, due } => {
            let (start, due) = validated_schedule(start.as_deref(), due.as_deref())?;
            db.execute("UPDATE project_tasks SET start_at = ?2, due = ?3, updated_at = CURRENT_TIMESTAMP WHERE id = ?1
                AND deleted_at IS NULL AND (project_id IS NULL OR project_id IN (SELECT id FROM projects WHERE archived = 0))",
                params![id, start, due])
        }
        Change::SetTaskPriority { id, priority } => {
            let (priority, option) = TaskField::Priority.resolve(db, &priority)?;
            db.execute("UPDATE project_tasks SET priority = ?2, priority_option_id = ?3, updated_at = CURRENT_TIMESTAMP WHERE id = ?1
                AND deleted_at IS NULL AND (project_id IS NULL OR project_id IN (SELECT id FROM projects WHERE archived = 0))",
                params![id, priority, option])
        }
        Change::SaveTaskOption { field, id, name, color } => {
            let name = required(&name, 24, "选项名称需为 1 至 24 个字符。")?;
            let color = color.strip_prefix('#').filter(|value| {
                value.len() == 6 && value.bytes().all(|byte| byte.is_ascii_hexdigit())
            }).ok_or("请选择有效的颜色。")?;
            let color = format!("#{color}").to_ascii_lowercase();
            let changed = if let Some(id) = id {
                db.execute("UPDATE task_options SET name = ?3, color = ?4 WHERE field = ?1 AND id = ?2
                    AND NOT EXISTS (SELECT 1 FROM task_options WHERE field = ?1 AND name = ?3 AND id <> ?2)",
                    params![field.as_str(), id, name, color])
            } else {
                db.execute(&format!("INSERT INTO task_options (id, field, name, color) VALUES ({PROJECT_ID}, ?1, ?2, ?3)
                    ON CONFLICT(field, name) DO NOTHING"), params![field.as_str(), name, color])
            }.map_err(|_| DATABASE_ERROR)?;
            return (changed == 1).then_some(()).ok_or("选项已移除，或已有同名选项。");
        }
        Change::DeleteTaskOption { field, id } => {
            let changed = db.execute("DELETE FROM task_options WHERE field = ?1 AND id = ?2 AND builtin = 0",
                params![field.as_str(), id]).map_err(|_| DATABASE_ERROR)?;
            return (changed == 1).then_some(()).ok_or("找不到可删除的自定义选项。");
        }
        Change::CreateTaskList { name } => {
            let name = required(&name, 60, "清单名称需为 1 至 60 个字符。")?;
            let changed = db.execute(&format!("INSERT INTO task_lists (id, name) VALUES ({PROJECT_ID}, ?1)
                ON CONFLICT(name) DO NOTHING"), [name]).map_err(|_| DATABASE_ERROR)?;
            return (changed == 1).then_some(()).ok_or("已存在同名清单。");
        }
        Change::RenameTaskList { id, name } => {
            let name = required(&name, 60, "清单名称需为 1 至 60 个字符。")?;
            let changed = db.execute("UPDATE task_lists SET name = ?2 WHERE id = ?1
                AND NOT EXISTS (SELECT 1 FROM task_lists WHERE name = ?2 AND id <> ?1)",
                params![id, name]).map_err(|_| DATABASE_ERROR)?;
            return (changed == 1).then_some(()).ok_or("清单不存在，或已有同名清单。");
        }
        Change::CreateTaskGroup { list_id, name } => {
            let name = required(&name, 60, "分组名称需为 1 至 60 个字符。")?;
            let changed = db.execute(&format!("INSERT INTO task_list_groups (id, list_id, name)
                SELECT {PROJECT_ID}, id, ?2 FROM task_lists WHERE id = ?1 AND COALESCE(default_group_name, ?3) COLLATE NOCASE <> ?2
                ON CONFLICT(list_id, name) DO NOTHING"),
                params![list_id, name, DEFAULT_TASK_GROUP]).map_err(|_| DATABASE_ERROR)?;
            return (changed == 1).then_some(()).ok_or("清单不存在，或已有同名分组。");
        }
        Change::RenameTaskGroup { list_id, group_id, name } => {
            let name = required(&name, 60, "分组名称需为 1 至 60 个字符。")?;
            let changed = if let Some(id) = group_id {
                db.execute("UPDATE task_list_groups SET name = ?3 WHERE id = ?2 AND list_id = ?1
                    AND (name = ?3 OR EXISTS (SELECT 1 FROM task_lists WHERE id = ?1 AND COALESCE(default_group_name, ?4) COLLATE NOCASE <> ?3))
                    AND NOT EXISTS (SELECT 1 FROM task_list_groups WHERE list_id = ?1 AND name = ?3 AND id <> ?2)",
                    params![list_id, id, name, DEFAULT_TASK_GROUP])
            } else {
                db.execute("UPDATE task_lists SET default_group_name = ?2 WHERE id = ?1
                    AND (COALESCE(default_group_name, ?3) = ?2 OR NOT EXISTS
                        (SELECT 1 FROM task_list_groups WHERE list_id = ?1 AND name = ?2))",
                    params![list_id, name, DEFAULT_TASK_GROUP])
            }.map_err(|_| DATABASE_ERROR)?;
            return (changed == 1).then_some(()).ok_or("分组不存在，或当前清单已有同名分组。");
        }
    }.map_err(|_| DATABASE_ERROR)?;
    if changed == 0 {
        return Err("找不到要修改的项目或任务，项目也可能已归档。");
    }
    Ok(())
}

#[tauri::command]
pub async fn read_projects(store: State<'_, Projects>) -> Result<Workspace, &'static str> {
    store
        .run(|db| read_workspace(db).map_err(|_| DATABASE_ERROR))
        .await
}

#[tauri::command]
pub async fn change_projects(
    store: State<'_, Projects>,
    window: WebviewWindow,
    change: Change,
) -> Result<Workspace, &'static str> {
    let workspace = store
        .run(move |db| {
            let transaction = db.unchecked_transaction().map_err(|_| DATABASE_ERROR)?;
            apply_change(&transaction, change)?;
            let snapshot = read_workspace(&transaction).map_err(|_| DATABASE_ERROR)?;
            transaction.commit().map_err(|_| DATABASE_ERROR)?;
            Ok(snapshot)
        })
        .await?;
    let target = if window.label() == "main" { "todo-widget" } else { "main" };
    let _ = window.emit_to(EventTarget::window(target), "oop:tasks-changed", ());
    Ok(workspace)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn upgrades_legacy_due_dates_and_saves_a_task_range() {
        let directory = tempfile::tempdir().unwrap();
        let store = Projects::new(&LocalData(directory.path().to_path_buf()));
        let legacy = Connection::open(&store.file).unwrap();
        for migration in &MIGRATIONS[..11] {
            legacy.execute_batch(migration).unwrap();
        }
        legacy.pragma_update(None, "user_version", 11).unwrap();
        legacy.execute("INSERT INTO project_tasks (id, title, due) VALUES ('legacy', '论文', '2026-12-08')", []).unwrap();
        legacy.execute("UPDATE task_options SET color = '#554488' WHERE id = 'high'", []).unwrap();
        drop(legacy);

        let db = store.open().unwrap();
        let workspace = read_workspace(&db).unwrap();
        let task = &workspace.tasks[0];
        assert!(task.start.is_none());
        assert_eq!(task.due.as_deref(), Some("2026-12-08"));
        let color = |id| workspace.task_options.iter().find(|option| option.id == id).unwrap().color.as_str();
        assert_eq!(color("high"), "#554488");
        assert_eq!(color("normal"), "#a96b08");

        let set_range = |start: &str, due: &str| apply_change(&db, Change::SetTaskSchedule {
            id: "legacy".to_owned(), start: Some(start.to_owned()), due: Some(due.to_owned()),
        });
        set_range("2026-12-06T09:30", "2026-12-08T17:30").unwrap();
        assert!(set_range("2026-12-08T18:00", "2026-12-08T17:30").is_err());
        assert!(set_range("2026-02-30T09:00", "2026-12-08T17:30").is_err());
        let workspace = read_workspace(&db).unwrap();
        assert_eq!(workspace.tasks[0].start.as_deref(), Some("2026-12-06T09:30"));
        assert_eq!(workspace.tasks[0].due.as_deref(), Some("2026-12-08T17:30"));
    }

    #[test]
    fn custom_options_survive_renaming_and_fall_back_when_removed() {
        let directory = tempfile::tempdir().unwrap();
        let store = Projects::new(&LocalData(directory.path().to_path_buf()));
        let db = store.open().unwrap();
        let save_option = |field, id, name: &str, color: &str| apply_change(&db, Change::SaveTaskOption {
            field, id, name: name.into(), color: color.into(),
        });
        save_option(TaskField::Status, None, "待审阅", "#6758a5").unwrap();
        save_option(TaskField::Priority, None, "紧急", "#a64b58").unwrap();
        let workspace = read_workspace(&db).unwrap();
        let find_option = |name| workspace.task_options.iter().find(|option| option.name == name).unwrap().id.clone();
        let status = find_option("待审阅");
        let priority = find_option("紧急");
        let mut task = TaskInput::captured("论文".into(), None);
        task.status = status.clone();
        task.priority = priority.clone();
        apply_change(&db, Change::CreateTask { project_id: None, task, document_id: None, excerpt: None, placement: None }).unwrap();

        save_option(TaskField::Status, Some(status.clone()), "待复核", "#008566").unwrap();
        assert!(save_option(TaskField::Status, None, "待复核", "#008566").is_err());
        let workspace = read_workspace(&db).unwrap();
        let option = workspace.task_options.iter().find(|option| option.id == status).unwrap();
        assert_eq!((&*option.name, &*option.color), ("待复核", "#008566"));
        assert_eq!(workspace.tasks[0].status, status);
        assert_eq!(workspace.tasks[0].priority, priority);
        let id = workspace.tasks[0].id.clone();
        assert!(apply_change(&db, Change::SetTaskStatus { id: id.clone(), status: priority.clone() }).is_err());
        assert!(apply_change(&db, Change::DeleteTaskOption { field: TaskField::Status, id: "done".into() }).is_err());

        apply_change(&db, Change::SetTaskDeleted { id: id.clone(), deleted: true }).unwrap();
        apply_change(&db, Change::DeleteTaskOption { field: TaskField::Status, id: status }).unwrap();
        apply_change(&db, Change::DeleteTaskOption { field: TaskField::Priority, id: priority }).unwrap();
        apply_change(&db, Change::SetTaskDeleted { id, deleted: false }).unwrap();
        let workspace = read_workspace(&db).unwrap();
        assert_eq!((&*workspace.tasks[0].status, &*workspace.tasks[0].priority), ("inProgress", "normal"));
        assert_eq!(workspace.tasks[0].title, "论文");
    }

    #[test]
    fn deleted_tasks_are_hidden_and_restored_with_metadata() {
        let directory = tempfile::tempdir().unwrap();
        let store = Projects::new(&LocalData(directory.path().to_path_buf()));
        let old = Connection::open(&store.file).unwrap();
        for migration in [
            MIGRATION_1, MIGRATION_2, MIGRATION_3, MIGRATION_4, MIGRATION_5, MIGRATION_6,
            MIGRATION_7, MIGRATION_8, MIGRATION_9,
        ] {
            old.execute_batch(migration).unwrap();
        }
        old.pragma_update(None, "user_version", 9).unwrap();
        old.execute(
            r#"INSERT INTO project_tasks (id, title, status, description, checklist) VALUES
            ('task-1', 'Draft', 'done', 'Keep the notes', '[{"text":"Check sources","done":true}]')"#,
            [],
        ).unwrap();
        drop(old);
        let db = store.open().unwrap();
        assert_eq!(read_workspace(&db).unwrap().tasks[0].title, "Draft");
        let id = "task-1".to_owned();
        let due = Some("2026-12-10T18:30".to_owned());
        apply_change(&db, Change::SetTaskSchedule { id: id.clone(), start: None, due: due.clone() }).unwrap();
        apply_change(&db, Change::SetTaskPriority { id: id.clone(), priority: "high".into() }).unwrap();
        apply_change(&db, Change::SetTaskDeleted { id: id.clone(), deleted: true }).unwrap();
        let workspace = read_workspace(&db).unwrap();
        assert!(workspace.tasks.is_empty());
        assert_eq!(workspace.deleted_tasks[0].title, "Draft");
        assert!(apply_change(&db, Change::SetTaskSchedule { id: id.clone(), start: None, due: None }).is_err());
        apply_change(&db, Change::SetTaskDeleted { id, deleted: false }).unwrap();
        let workspace = read_workspace(&db).unwrap();
        assert!(workspace.deleted_tasks.is_empty());
        let task = &workspace.tasks[0];
        assert_eq!(task.due, due);
        assert_eq!(task.priority, "high");
        assert_eq!(task.status, "done");
        assert_eq!(task.description, "Keep the notes");
        assert!(task.checklist[0].done);
    }

    #[test]
    fn renames_default_and_custom_groups_in_a_v8_workspace() {
        let directory = tempfile::tempdir().unwrap();
        let store = Projects::new(&LocalData(directory.path().to_path_buf()));
        let old = Connection::open(&store.file).unwrap();
        for migration in [
            MIGRATION_1, MIGRATION_2, MIGRATION_3, MIGRATION_4, MIGRATION_5, MIGRATION_6,
            MIGRATION_7, MIGRATION_8,
        ] {
            old.execute_batch(migration).unwrap();
        }
        old.pragma_update(None, "user_version", 8).unwrap();
        let list: String = old.query_row("SELECT id FROM task_lists WHERE is_default = 1", [], |row| row.get(0)).unwrap();
        old.execute("INSERT INTO task_list_groups (id, list_id, name) VALUES ('group-1', ?1, 'Drafts')", [&list]).unwrap();
        old.execute("INSERT INTO project_tasks (id, title, task_list_id, task_group_id) VALUES
            ('task-1', 'Task with group', ?1, 'group-1'), ('task-2', 'Task in default group', ?1, NULL)", [&list]).unwrap();
        drop(old);

        let db = store.open().unwrap();
        let rename = |group: Option<&str>, name: &str| apply_change(&db, Change::RenameTaskGroup {
            list_id: list.clone(), group_id: group.map(str::to_owned), name: name.to_owned(),
        });
        assert!(read_workspace(&db).unwrap().task_lists[0].default_group_name.is_none());
        assert!(rename(None, "drafts").is_err());
        rename(None, "Inbox").unwrap();
        assert!(rename(Some("group-1"), "inbox").is_err());
        assert!(apply_change(&db, Change::CreateTaskGroup { list_id: list.clone(), name: "INBOX".into() }).is_err());
        rename(Some("group-1"), "Manuscripts").unwrap();
        let workspace = read_workspace(&db).unwrap();
        assert_eq!(workspace.task_lists[0].default_group_name.as_deref(), Some("Inbox"));
        assert_eq!(workspace.task_groups[0].name, "Manuscripts");
        assert_eq!(workspace.tasks.iter().find(|task| task.id == "task-1").unwrap().group_id.as_deref(), Some("group-1"));
        assert!(workspace.tasks.iter().find(|task| task.id == "task-2").unwrap().group_id.is_none());
    }
}
