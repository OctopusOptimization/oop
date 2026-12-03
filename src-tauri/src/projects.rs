use crate::local_data::LocalData;
use chrono::NaiveDateTime;
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use std::{
    path::PathBuf,
    sync::{Arc, Mutex},
    time::Duration,
};
use tauri::State;

const MIGRATION_1: &str = include_str!("projects-v1.sql");
const MIGRATION_2: &str = include_str!("projects-v2.sql");
const MIGRATION_3: &str = include_str!("projects-v3.sql");
const MIGRATION_4: &str = include_str!("projects-v4.sql");
const MIGRATION_5: &str = include_str!("projects-v5.sql");
const MIGRATION_6: &str = include_str!("projects-v6.sql");
const MIGRATION_7: &str = include_str!("projects-v7.sql");
const MIGRATION_8: &str = include_str!("projects-v8.sql");
const DATABASE_ERROR: &str = "无法读写项目数据库，请检查安装目录权限后重试。";
const PROJECT_ID: &str = "lower(hex(randomblob(16)))";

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
        let migrations = [
            MIGRATION_1, MIGRATION_2, MIGRATION_3, MIGRATION_4, MIGRATION_5, MIGRATION_6, MIGRATION_7, MIGRATION_8,
        ];
        if version as usize > migrations.len() {
            return Err("项目数据库由较新版本的 OOP 创建，请用新版打开。");
        }
        if (version as usize) < migrations.len() {
            let tx = db.transaction().map_err(|_| DATABASE_ERROR)?;
            for sql in &migrations[version as usize..] {
                tx.execute_batch(sql).map_err(|_| DATABASE_ERROR)?;
            }
            tx.pragma_update(None, "user_version", migrations.len() as u32)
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
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Status {
    Todo,
    InProgress,
    Done,
}

impl Status {
    fn as_str(&self) -> &'static str {
        match self {
            Self::Todo => "todo",
            Self::InProgress => "inProgress",
            Self::Done => "done",
        }
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Priority {
    Low,
    Normal,
    High,
}

impl Priority {
    fn as_str(&self) -> &'static str {
        match self {
            Self::Low => "low",
            Self::Normal => "normal",
            Self::High => "high",
        }
    }
}

#[derive(Deserialize)]
pub struct TaskInput {
    title: String,
    description: String,
    due: Option<String>,
    status: Status,
    priority: Priority,
    checklist: Option<Vec<TaskStep>>,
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
        status: Status,
    },
    CreateTaskList { name: String },
    RenameTaskList { id: String, name: String },
    CreateTaskGroup { list_id: String, name: String },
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
    let mut tasks = db.prepare("SELECT id, project_id, title, description, status, priority, due,
        document_id, excerpt, checklist, created_at, updated_at, task_list_id, task_group_id FROM project_tasks
        ORDER BY due IS NULL, due, CASE priority WHEN 'high' THEN 0 WHEN 'normal' THEN 1 ELSE 2 END, created_at DESC, id")?;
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
    let mut lists = db.prepare("SELECT id, name, is_default
        FROM task_lists ORDER BY is_default DESC, created_at, id")?;
    let task_lists = lists.query_map([], |row| Ok(TaskList {
        id: row.get(0)?, name: row.get(1)?, is_default: row.get(2)?,
    }))?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    let mut groups = db.prepare("SELECT id, list_id, name FROM task_list_groups ORDER BY created_at, id")?;
    let task_groups = groups.query_map([], |row| Ok(TaskListGroup {
        id: row.get(0)?, list_id: row.get(1)?, name: row.get(2)?,
    }))?.collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(Workspace { projects, tasks, task_lists, task_groups })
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
    fn validate(&self) -> Result<(&str, &str, Option<String>), &'static str> {
        let title = required(&self.title, 160, "任务标题需为 1 至 160 个字符。")?;
        let description = details(&self.description)?;
        let due = self.due.as_ref().map(|value| {
            if value.len() == 10 { format!("{value}T18:00") } else { value.clone() }
        });
        if let Some(date) = due.as_deref() {
            let format = "%Y-%m-%dT%H:%M";
            let parsed = NaiveDateTime::parse_from_str(date, format).ok();
            if date.len() != 16 || !parsed.is_some_and(|time| time.format(format).to_string() == date)
            {
                return Err("请输入有效的截止日期和时间。");
            }
        }
        Ok((title, description, due))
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
            let (title, description, due) = task.validate()?;
            let excerpt = if document_id.is_some() { details(excerpt.as_deref().unwrap_or(""))? } else { "" };
            let checklist = task.encode_checklist()?;
            if let Some(value) = &placement { value.validate(db)?; }
            let list = placement.as_ref().and_then(|value| value.list_id.as_deref());
            let group = placement.as_ref().and_then(|value| value.group_id.as_deref());
            db.execute(&format!("INSERT INTO project_tasks (id, project_id, title, description, due, status, priority,
                document_id, excerpt, checklist, task_list_id, task_group_id)
                SELECT {PROJECT_ID}, ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, COALESCE(?9, '[]'),
                    COALESCE(?10, (SELECT id FROM task_lists WHERE is_default = 1)), ?11
                WHERE (?1 IS NULL OR EXISTS (SELECT 1 FROM projects WHERE id = ?1 AND archived = 0))
                    AND (?7 IS NULL OR EXISTS
                    (SELECT 1 FROM project_documents WHERE id = ?7 AND project_id = ?1))"),
                params![project_id, title, description, due, task.status.as_str(), task.priority.as_str(), document_id, excerpt, checklist, list, group])
        }
        Change::EditTask { id, task, assignment, placement } => {
            let (title, description, due) = task.validate()?;
            let destination = assignment.as_ref().and_then(|value| value.project_id.as_deref());
            let checklist = task.encode_checklist()?;
            if let Some(value) = &placement { value.validate(db)?; }
            let list = placement.as_ref().and_then(|value| value.list_id.as_deref());
            let group = placement.as_ref().and_then(|value| value.group_id.as_deref());
            db.execute("UPDATE project_tasks SET title = ?1, description = ?2, due = ?3, status = ?4,
                priority = ?5, updated_at = CURRENT_TIMESTAMP, checklist = COALESCE(?9, checklist),
                project_id = CASE WHEN ?7 THEN ?8 ELSE project_id END,
                task_list_id = CASE WHEN ?10 THEN COALESCE(?11, (SELECT id FROM task_lists WHERE is_default = 1)) ELSE task_list_id END,
                task_group_id = CASE WHEN ?10 THEN ?12 ELSE task_group_id END
                WHERE id = ?6 AND (project_id IS NULL OR project_id IN (SELECT id FROM projects WHERE archived = 0))
                AND (NOT ?7 OR (document_id IS NULL AND (?8 IS NULL OR ?8 IN (SELECT id FROM projects WHERE archived = 0))))",
                params![title, description, due, task.status.as_str(), task.priority.as_str(), id, assignment.is_some(), destination, checklist,
                    placement.is_some(), list, group])
        }
        Change::SetTaskStatus { id, status } => db.execute(
            "UPDATE project_tasks SET status = ?1, updated_at = CURRENT_TIMESTAMP WHERE id = ?2
            AND (project_id IS NULL OR project_id IN (SELECT id FROM projects WHERE archived = 0))",
            params![status.as_str(), id],
        ),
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
                SELECT {PROJECT_ID}, id, ?2 FROM task_lists WHERE id = ?1 ON CONFLICT(list_id, name) DO NOTHING"),
                params![list_id, name]).map_err(|_| DATABASE_ERROR)?;
            return (changed == 1).then_some(()).ok_or("清单不存在，或已有同名分组。");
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
    change: Change,
) -> Result<Workspace, &'static str> {
    store
        .run(move |db| {
            let transaction = db.unchecked_transaction().map_err(|_| DATABASE_ERROR)?;
            apply_change(&transaction, change)?;
            let snapshot = read_workspace(&transaction).map_err(|_| DATABASE_ERROR)?;
            transaction.commit().map_err(|_| DATABASE_ERROR)?;
            Ok(snapshot)
        })
        .await
}
