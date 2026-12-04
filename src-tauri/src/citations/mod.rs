mod discovery;
mod model;
mod network;
mod providers;

use model::Reference;
use network::{Clients, ProviderResult};
use regex::Regex;
use serde::{Deserialize, Serialize};
use std::{sync::LazyLock, time::Duration};
use tauri::State;

static DOI: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^10\.[0-9]{4,9}/\S+$").unwrap());
static ARXIV: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)^(?:[0-9]{4}\.[0-9]{4,5}|[a-z][a-z.-]+/[0-9]{7})(?:v[0-9]+)?$").unwrap()
});
static ISBN: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^(?:[0-9]{9}[0-9X]|97[89][0-9]{10})$").unwrap());
static PMID: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^[0-9]{1,9}$").unwrap());

#[derive(Debug, Clone, Copy, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum InputKind {
    Doi,
    Arxiv,
    Isbn,
    Pmid,
    Url,
    Title,
}

#[derive(Serialize)]
pub struct LookupResult {
    kind: InputKind,
    #[serde(skip_serializing_if = "Option::is_none")]
    source: Option<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    item: Option<Reference>,
    #[serde(skip_serializing_if = "Option::is_none")]
    candidates: Option<Vec<Reference>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    message: Option<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    retryable: Option<bool>,
}

impl LookupResult {
    fn new(kind: InputKind) -> Self {
        Self {
            kind,
            source: None,
            item: None,
            candidates: None,
            message: None,
            retryable: None,
        }
    }
}

pub struct CitationService(Clients);

impl CitationService {
    pub fn new() -> Result<Self, reqwest::Error> {
        Clients::new().map(Self)
    }
}

async fn lookup(clients: &Clients, kind: InputKind, value: &str) -> ProviderResult<LookupResult> {
    let (item, source) = match kind {
        InputKind::Doi => (providers::doi(clients, value).await?, "DOI / Crossref"),
        InputKind::Arxiv => (providers::arxiv(clients, value).await?, "arXiv / DataCite"),
        InputKind::Isbn => (
            providers::isbn(clients, value).await?,
            "Open Library / Google Books / Crossref",
        ),
        InputKind::Pmid => (
            providers::pmid(clients, value).await?,
            "PubMed / Europe PMC",
        ),
        InputKind::Url => return discovery::website(clients, value).await,
        InputKind::Title => return discovery::title(clients, value).await,
    };
    let message = item
        .is_none()
        .then_some("没有查到记录，请检查输入或手动补录。");
    Ok(LookupResult {
        kind,
        item,
        source: Some(source),
        message,
        candidates: None,
        retryable: None,
    })
}

#[tauri::command]
pub async fn reference_lookup(
    service: State<'_, CitationService>,
    raw: String,
    kind: InputKind,
    value: String,
) -> Result<LookupResult, &'static str> {
    if raw.len() > 12_000 {
        return Err("单条文献过长。");
    }
    let raw = raw.trim();
    if raw.is_empty() || raw.encode_utf16().count() > 3000 || value.encode_utf16().count() > 3000 {
        return Err("单条文献须为 1–3000 个字符。");
    }
    let valid = match kind {
        InputKind::Doi => DOI.is_match(&value),
        InputKind::Arxiv => ARXIV.is_match(&value),
        InputKind::Isbn => ISBN.is_match(&value),
        InputKind::Pmid => PMID.is_match(&value),
        InputKind::Url | InputKind::Title => true,
    };
    if !valid {
        return Err("标识符格式无效，请检查输入。");
    }
    let result =
        tokio::time::timeout(Duration::from_secs(24), lookup(&service.0, kind, &value)).await;
    match result {
        Ok(Ok(result)) => Ok(result),
        Ok(Err(())) => Ok(LookupResult {
            message: Some("数据源暂时无法返回结果。可以重试或手动补录。"),
            retryable: Some(true),
            ..LookupResult::new(kind)
        }),
        Err(_) => Ok(LookupResult {
            message: Some("连接失败或请求超时，可以重试。"),
            retryable: Some(true),
            ..LookupResult::new(kind)
        }),
    }
}
