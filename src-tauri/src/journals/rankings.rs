use super::{credentials, normalized_title, parse_issn, JournalService};
#[cfg(windows)]
use keyring::{Entry, Error as CredentialError};
use regex::Regex;
use reqwest::{Client, StatusCode};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::path::PathBuf;
use std::{
    collections::BTreeMap,
    env,
    sync::{LazyLock, Mutex},
    time::Duration,
};
use tauri::{Manager, State, WebviewWindow};

static EMPHASIS: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)</?em>").unwrap());
static CREDENTIAL_LOCK: Mutex<()> = Mutex::new(());
const CREDENTIAL_ERROR: &str = "无法读取或保存安装目录中的密钥设置。";
const LEGACY_COOKIE: &str = "citation_studio_easyscholar";
const DISABLED: &str = "disabled";
const FIELDS: [&str; 12] = [
    "sci",
    "ssci",
    "sciif",
    "sciif5",
    "jci",
    "sciUp",
    "sciUpSmall",
    "sciUpTop",
    "xr",
    "xrSmall",
    "xrTop",
    "xrWarn",
];

fn env_value(name: &str) -> Option<String> {
    let value = env::var(name).ok()?.trim().to_owned();
    (!value.is_empty()).then_some(value)
}

#[derive(Deserialize, Serialize)]
struct JcrRank {
    category: Option<String>,
    quartile: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    edition: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    rank: Option<Value>,
}

#[derive(Deserialize)]
struct JcrResponse {
    hits: Vec<JcrHit>,
}

#[derive(Deserialize)]
struct JcrHit {
    matches: Option<Vec<JcrMatch>>,
    ranks: Option<JcrRanks>,
}

#[derive(Deserialize)]
struct JcrMatch {
    value: Option<Vec<String>>,
}

#[derive(Deserialize)]
struct JcrRanks {
    jif: Option<Vec<JcrRank>>,
}

async fn fetch_jcr(
    client: &Client,
    issns: &[String],
    key: &str,
    year: &str,
) -> Option<JcrResponse> {
    client
        .get("https://api.clarivate.com/apis/wos-journals/v1/journals")
        .query(&[
            ("q", issns.join(" OR ").as_str()),
            ("jcrYear", year),
            ("jifQuartile", "Q1;Q2;Q3;Q4"),
            ("limit", "10"),
        ])
        .header("X-ApiKey", key)
        .header("Accept", "application/json")
        .timeout(Duration::from_millis(8500))
        .send()
        .await
        .ok()?
        .error_for_status()
        .ok()?
        .json()
        .await
        .ok()
}

#[tauri::command]
pub async fn journal_jcr(
    service: State<'_, JournalService>,
    issns: Vec<String>,
) -> Result<Value, &'static str> {
    const INVALID: &str = "请提供 1–8 个有效的 ISSN。";
    if issns.is_empty() || issns.len() > 8 {
        return Err(INVALID);
    }
    let mut normalized = Vec::new();
    for submitted in issns {
        let issn = parse_issn(&submitted).ok_or(INVALID)?;
        if !normalized.contains(&issn) {
            normalized.push(issn);
        }
    }
    let Some(key) = env_value("CLARIVATE_JOURNALS_API_KEY") else {
        return Ok(json!({"state":"unconfigured"}));
    };
    let year_text = env_value("CLARIVATE_JCR_YEAR")
        .filter(|value| value.len() == 4 && value.bytes().all(|c| c.is_ascii_digit()))
        .unwrap_or_else(|| "2025".to_owned());
    let year = year_text.parse::<u16>().unwrap_or(2025);
    let Some(response) = fetch_jcr(&service.rankings, &normalized, &key, &year_text).await else {
        return Ok(json!({"state":"unavailable","year":year}));
    };
    for issn in &normalized {
        let hit = response.hits.iter().find(|hit| {
            hit.matches
                .iter()
                .flatten()
                .flat_map(|entry| entry.value.iter().flatten())
                .any(|value| {
                    EMPHASIS
                        .replace_all(value, "")
                        .trim()
                        .eq_ignore_ascii_case(issn)
                })
        });
        let ranks: Vec<_> = hit
            .and_then(|hit| hit.ranks.as_ref()?.jif.as_ref())
            .into_iter()
            .flatten()
            .filter(|rank| {
                rank.category
                    .as_ref()
                    .is_some_and(|value| !value.is_empty())
                    && matches!(rank.quartile.as_deref(), Some("Q1" | "Q2" | "Q3" | "Q4"))
            })
            .collect();
        if !ranks.is_empty() {
            return Ok(json!({"state":"matched","year":year,"ranks":ranks}));
        }
    }
    Ok(json!({"state":"unmatched","year":year}))
}

fn valid_key(key: &str) -> bool {
    (16..=128).contains(&key.len())
        && key
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b'-'))
}

#[derive(Serialize)]
#[serde(tag = "state", rename_all = "lowercase")]
pub enum EasyRankings {
    Matched {
        ranks: BTreeMap<&'static str, String>,
    },
    Unmatched,
    Unset,
    Disabled,
    Invalid,
    Limited,
    Unavailable,
}

fn parse_easy_response(data: Value, key: &str) -> EasyRankings {
    match data["code"].as_i64() {
        Some(40002) => return EasyRankings::Invalid,
        Some(429) => return EasyRankings::Limited,
        Some(200) => {}
        _ => return EasyRankings::Unavailable,
    }
    let all = &data["data"]["officialRank"]["all"];
    let mut ranks = BTreeMap::new();
    for field in FIELDS {
        let raw = &all[field];
        let value = match raw {
            Value::String(text) => text.trim().to_owned(),
            Value::Number(number) => number.to_string(),
            _ => continue,
        };
        if !value.is_empty()
            && !matches!(
                value.to_ascii_lowercase().as_str(),
                "-" | "—" | "n/a" | "na" | "null"
            )
            && !value.contains(key)
        {
            ranks.insert(field, value.chars().take(2000).collect());
        }
    }
    if ranks.is_empty() {
        EasyRankings::Unmatched
    } else {
        EasyRankings::Matched { ranks }
    }
}

async fn lookup_easy(client: &Client, key: &str, title: &str) -> EasyRankings {
    let response = client
        .get("https://www.easyscholar.cc/open/getPublicationRank")
        .query(&[("secretKey", key), ("publicationName", title)])
        .header("Accept", "application/json")
        .timeout(Duration::from_secs(8))
        .send()
        .await;
    let Ok(response) = response else {
        return EasyRankings::Unavailable;
    };
    match response.status() {
        StatusCode::TOO_MANY_REQUESTS => return EasyRankings::Limited,
        StatusCode::UNAUTHORIZED | StatusCode::FORBIDDEN => return EasyRankings::Invalid,
        status if !status.is_success() => return EasyRankings::Unavailable,
        _ => {}
    }
    match response.json().await {
        Ok(data) => parse_easy_response(data, key),
        Err(_) => EasyRankings::Unavailable,
    }
}

fn preference_path(window: &WebviewWindow) -> PathBuf {
    window
        .state::<crate::local_data::LocalData>()
        .0
        .join("settings")
        .join(credentials::FILE_NAME)
}

fn legacy_cookie(window: &WebviewWindow) -> tauri::Result<Option<tauri::webview::Cookie<'static>>> {
    let url = format!("http://127.0.0.1:{}/api/journals/easyscholar", crate::PORT)
        .parse()
        .expect("local easyScholar settings URL");
    Ok(window
        .cookies_for_url(url)?
        .into_iter()
        .find(|cookie| cookie.name() == LEGACY_COOKIE))
}

fn read_preference(window: &WebviewWindow) -> Result<Option<String>, &'static str> {
    let _guard = CREDENTIAL_LOCK.lock().map_err(|_| CREDENTIAL_ERROR)?;
    let path = preference_path(window);
    if let Some(value) = credentials::read(&path).map_err(|_| CREDENTIAL_ERROR)? {
        return Ok((!value.is_empty()).then_some(value));
    }
    #[cfg(windows)]
    {
        let legacy = Entry::new("com.researchtools.tauriprototype", "easyScholar")
            .map_err(|_| CREDENTIAL_ERROR)?;
        let saved = match legacy.get_password() {
            Ok(value) => Some(value),
            Err(CredentialError::NoEntry) => legacy_cookie(window)
                .ok()
                .flatten()
                .map(|cookie| cookie.value().to_owned()),
            Err(_) => return Err(CREDENTIAL_ERROR),
        }
        .filter(|value| value == DISABLED || valid_key(value));
        credentials::write(&path, saved.as_deref().unwrap_or("")).map_err(|_| CREDENTIAL_ERROR)?;
        Ok(saved)
    }
    #[cfg(not(windows))]
    Ok(None)
}

#[derive(Clone, Copy, Serialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
enum CredentialSource {
    Device,
    Server,
    Disabled,
    Unset,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EasySettings {
    source: CredentialSource,
    has_server_key: bool,
    storage: &'static str,
}

fn resolve_settings(saved: Option<String>) -> (EasySettings, Option<String>) {
    let default = env_value("EASYSCHOLAR_SECRET_KEY")
        .or_else(|| env_value("EASYSCHOLAR_LOCAL_SECRET_KEY"))
        .filter(|value| valid_key(value));
    let has_server_key = default.is_some();
    let (source, key) = match saved {
        Some(value) if value == DISABLED => (CredentialSource::Disabled, None),
        Some(value) if valid_key(&value) => (CredentialSource::Device, Some(value)),
        _ if has_server_key => (CredentialSource::Server, default),
        _ => (CredentialSource::Unset, None),
    };
    (
        EasySettings {
            source,
            has_server_key,
            storage: "device",
        },
        key,
    )
}

async fn current(window: WebviewWindow) -> Result<(EasySettings, Option<String>), &'static str> {
    let saved = tauri::async_runtime::spawn_blocking(move || read_preference(&window))
        .await
        .map_err(|_| CREDENTIAL_ERROR)??;
    Ok(resolve_settings(saved))
}

#[tauri::command]
pub async fn easy_scholar_settings(window: WebviewWindow) -> Result<EasySettings, &'static str> {
    current(window).await.map(|(settings, _)| settings)
}

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "lowercase")]
pub enum EasyAction {
    Lookup { title: String },
    Save { key: String },
    Disable,
    Reset,
}

#[derive(Serialize)]
#[serde(untagged)]
pub enum EasyReply {
    Settings(EasySettings),
    Rankings(EasyRankings),
}

#[tauri::command]
pub async fn easy_scholar_action(
    service: State<'_, JournalService>,
    window: WebviewWindow,
    request: EasyAction,
) -> Result<EasyReply, &'static str> {
    let saved = match request {
        EasyAction::Lookup { title } => {
            let title = title.trim();
            if title.encode_utf16().count() > 300 || normalized_title(title).is_empty() {
                return Err("请提供有效刊名。");
            }
            let (settings, key) = current(window).await?;
            let ranks = match key {
                Some(key) => lookup_easy(&service.rankings, &key, title).await,
                None if settings.source == CredentialSource::Disabled => EasyRankings::Disabled,
                None => EasyRankings::Unset,
            };
            return Ok(EasyReply::Rankings(ranks));
        }
        EasyAction::Save { key } => {
            let key = key.trim();
            if !valid_key(key) {
                return Err("请输入有效的 easyScholar SecretKey。");
            }
            match lookup_easy(&service.rankings, key, "Nature").await {
                EasyRankings::Matched { .. } | EasyRankings::Unmatched => Some(key.to_owned()),
                EasyRankings::Invalid => return Err("easyScholar 拒绝了该密钥，请在官网核对。"),
                EasyRankings::Limited => return Err("easyScholar 请求频率受限，请稍后再试。"),
                _ => return Err("暂时无法验证密钥，请稍后再试。"),
            }
        }
        EasyAction::Disable => Some(DISABLED.to_owned()),
        EasyAction::Reset => None,
    };
    let settings = tauri::async_runtime::spawn_blocking(move || {
        let _guard = CREDENTIAL_LOCK.lock().map_err(|_| CREDENTIAL_ERROR)?;
        if saved.is_none() {
            if let Ok(Some(cookie)) = legacy_cookie(&window) {
                let _ = window.delete_cookie(cookie);
            }
        }
        credentials::write(&preference_path(&window), saved.as_deref().unwrap_or(""))
            .map_err(|_| CREDENTIAL_ERROR)?;
        Ok::<_, &'static str>(resolve_settings(saved).0)
    })
    .await
    .map_err(|_| CREDENTIAL_ERROR)??;
    Ok(EasyReply::Settings(settings))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_all_three_rankings_and_filters_empty_or_secret_values() {
        let key = "example-private-key";
        let result = parse_easy_response(
            json!({
                "code": 200, "data": {"officialRank": {"all": {
                    "sci": " Q1 ", "sciif": 7.5, "sciUp": "医学1区", "xr": "1区",
                    "xrWarn": "-", "jci": key, "unrelated": "omit"
                }}}
            }),
            key,
        );
        assert_eq!(
            serde_json::to_value(result).unwrap(),
            json!({
                "state": "matched", "ranks": {"sci":"Q1","sciif":"7.5","sciUp":"医学1区","xr":"1区"}
            })
        );
        assert!(matches!(
            parse_easy_response(json!({"code": 40002}), key),
            EasyRankings::Invalid
        ));
    }
}
