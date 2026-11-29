mod credentials;
mod catalog;
pub(crate) mod rankings;

use crate::text::normalized_title;
use catalog::{metadata, nlm_by_issn, nlm_by_title, parse_issn, Metadata, NlmJournal};
use reqwest::{redirect::Policy, Client, StatusCode};
use serde::{Deserialize, Serialize};
use std::{collections::HashSet, time::Duration};
use tauri::State;

pub struct JournalService {
    crossref: Client,
    rankings: Client,
}

impl JournalService {
    pub fn new() -> Result<Self, reqwest::Error> {
        Ok(Self {
            crossref: Client::builder()
                .https_only(true)
                .redirect(Policy::limited(5))
                .build()?,
            rankings: Client::builder()
                .https_only(true)
                .redirect(Policy::none())
                .build()?,
        })
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Journal {
    title: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    publisher: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    print_issn: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    electronic_issn: Option<String>,
    other_issns: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    doi_count: Option<u64>,
    #[serde(flatten)]
    metadata: Metadata,
    #[serde(skip_serializing_if = "Option::is_none")]
    title_source: Option<&'static str>,
}

#[derive(Deserialize)]
struct CrossrefResponse {
    message: CrossrefJournal,
}

#[derive(Deserialize)]
struct CrossrefJournal {
    title: Option<String>,
    publisher: Option<String>,
    #[serde(default, rename = "ISSN")]
    issns: Vec<String>,
    #[serde(default, rename = "issn-type")]
    typed_issns: Vec<TypedIssn>,
    counts: Option<CrossrefCounts>,
    items: Option<Vec<CrossrefJournal>>,
}

#[derive(Deserialize)]
struct TypedIssn {
    #[serde(rename = "type")]
    kind: Option<String>,
    value: Option<String>,
}

#[derive(Deserialize)]
struct CrossrefCounts {
    #[serde(rename = "total-dois")]
    total_dois: Option<u64>,
}

impl CrossrefJournal {
    fn into_journal(self) -> Option<Journal> {
        let title = self.title?.trim().to_owned();
        if title.is_empty() {
            return None;
        }
        let primary = |kind| {
            let typed = self
                .typed_issns
                .iter()
                .find(|entry| entry.kind.as_deref() == Some(kind))?;
            parse_issn(typed.value.as_deref()?)
        };
        let print_issn = primary("print");
        let electronic_issn = primary("electronic");
        let mut seen = HashSet::new();
        let other_issns: Vec<_> = self
            .issns
            .iter()
            .chain(
                self.typed_issns
                    .iter()
                    .filter_map(|entry| entry.value.as_ref()),
            )
            .filter_map(|value| parse_issn(value))
            .filter(|issn| {
                Some(issn) != print_issn.as_ref() && Some(issn) != electronic_issn.as_ref()
            })
            .filter(|issn| seen.insert(issn.clone()))
            .collect();
        let primary_issns: Vec<_> = [print_issn.as_deref(), electronic_issn.as_deref()]
            .into_iter()
            .flatten()
            .collect();
        let index = if primary_issns.is_empty() {
            metadata(
                &title,
                &other_issns.iter().map(String::as_str).collect::<Vec<_>>(),
            )
        } else {
            metadata(&title, &primary_issns)
        };
        Some(Journal {
            title,
            publisher: self
                .publisher
                .map(|value| value.trim().to_owned())
                .filter(|value| !value.is_empty()),
            print_issn,
            electronic_issn,
            other_issns,
            doi_count: self
                .counts
                .and_then(|counts| counts.total_dois)
                .filter(|count| *count <= 9_007_199_254_740_991),
            metadata: index,
            title_source: None,
        })
    }
}

impl From<&NlmJournal> for Journal {
    fn from(journal: &NlmJournal) -> Self {
        let issns = [
            journal.print_issn.as_deref(),
            journal.electronic_issn.as_deref(),
        ];
        let mut index = metadata(
            &journal.title,
            &issns.into_iter().flatten().collect::<Vec<_>>(),
        );
        index.nlm = Some(journal.nlm.clone());
        Self {
            title: journal.title.clone(),
            publisher: None,
            print_issn: journal.print_issn.clone(),
            electronic_issn: journal.electronic_issn.clone(),
            other_issns: Vec::new(),
            doi_count: None,
            metadata: index,
            title_source: Some("NLM"),
        }
    }
}

fn title_rank(title: &str, query: &str) -> u8 {
    let title = normalized_title(title);
    if title == query {
        0
    } else if title.starts_with(query) {
        1
    } else if title.contains(query) {
        2
    } else {
        3
    }
}

async fn search(client: &Client, query: &str) -> Result<Vec<Journal>, &'static str> {
    const UNAVAILABLE: &str = "暂时无法连接 Crossref，请稍后重试。";
    let issn = parse_issn(query);
    let endpoint = "https://api.crossref.org/journals";
    let request = match &issn {
        Some(value) => client.get(format!("{endpoint}/{value}")),
        None => client
            .get(endpoint)
            .query(&[("query", query), ("rows", "60")]),
    };
    let response = request
        .header("Accept", "application/json")
        .timeout(Duration::from_secs(11))
        .send()
        .await
        .map_err(|_| UNAVAILABLE)?;
    if response.status() == StatusCode::NOT_FOUND {
        if let Some(value) = &issn {
            return Ok(nlm_by_issn(value).map(Journal::from).into_iter().collect());
        }
    }
    let message = response
        .error_for_status()
        .map_err(|_| UNAVAILABLE)?
        .json::<CrossrefResponse>()
        .await
        .map_err(|_| UNAVAILABLE)?
        .message;
    if let Some(issn) = issn {
        let journal = message.into_journal();
        if let Some(item) = &journal {
            let primary_match = [item.print_issn.as_deref(), item.electronic_issn.as_deref()]
                .contains(&Some(issn.as_str()));
            if !primary_match {
                if let Some(nlm) = nlm_by_issn(&issn) {
                    if normalized_title(&nlm.title) != normalized_title(&item.title) {
                        return Ok(vec![Journal::from(nlm)]);
                    }
                }
            }
        }
        return Ok(journal.into_iter().collect());
    }
    let mut journals: Vec<_> = message
        .items
        .ok_or(UNAVAILABLE)?
        .into_iter()
        .filter_map(CrossrefJournal::into_journal)
        .collect();
    let name = normalized_title(query);
    journals.sort_by_cached_key(|journal| title_rank(&journal.title, &name));
    if let Some(nlm) = nlm_by_title(query) {
        let already_listed = journals.iter().any(|journal| {
            journal
                .metadata
                .nlm
                .as_ref()
                .is_some_and(|tag| tag.nlm_id == nlm.nlm.nlm_id)
                || normalized_title(&journal.title) == name
        });
        if !already_listed {
            journals.insert(0, Journal::from(nlm));
        }
    }
    journals.truncate(12);
    Ok(journals)
}

#[tauri::command]
pub async fn journal_search(
    service: State<'_, JournalService>,
    query: String,
) -> Result<Vec<Journal>, &'static str> {
    let query = query.trim();
    if query.encode_utf16().count() > 180 || normalized_title(query).is_empty() {
        return Err("请输入 180 字符以内的期刊名称或 ISSN。");
    }
    search(&service.crossref, query).await
}
