use super::{
    model::{
        array, clean, csl_record, datacite_record, language_of, name_from_string, record_url, text,
        value_date, DateParts, Name, Reference,
    },
    network::{json, public_url, Clients, ProviderResult},
    InputKind, LookupResult,
};
use crate::text::normalized_title;
use chrono::{Datelike, Utc};
use regex::Regex;
use reqwest::Url;
use serde_json::Value;
use std::{collections::HashSet, sync::LazyLock};

static YEAR: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\b(?:19|20)[0-9]{2}\b").unwrap());

fn accessed() -> DateParts {
    let today = Utc::now();
    DateParts::new(vec![
        today.year() as u16,
        today.month() as u16,
        today.day() as u16,
    ])
}

async fn zotero(clients: &Clients, mut endpoint: Url, url: &Url) -> Option<Reference> {
    endpoint
        .path_segments_mut()
        .ok()?
        .pop_if_empty()
        .push("web");
    let request = clients
        .no_redirect
        .post(endpoint)
        .header("Content-Type", "text/plain")
        .body(url.as_str().to_owned());
    let rows = json(request).await.ok()?;
    let [data] = array(&rows) else { return None };
    let title = clean(&data["title"])?;
    let kind = match data["itemType"].as_str() {
        Some("journalArticle") => "article-journal",
        Some("magazineArticle") => "article-magazine",
        Some("newspaperArticle") => "article-newspaper",
        Some("bookSection") => "chapter",
        Some("conferencePaper") => "paper-conference",
        Some("preprint") => "article",
        Some("book") => "book",
        Some("thesis") => "thesis",
        Some("report") => "report",
        Some("blogPost") => "post-weblog",
        Some("encyclopediaArticle") => "entry-encyclopedia",
        _ => "webpage",
    };
    let mut item = Reference::new(url.as_str(), kind, title);
    item.doi = text(&data["DOI"]);
    item.isbn = text(&data["ISBN"]);
    let authors: Vec<_> = array(&data["creators"])
        .iter()
        .filter(|person| person["creatorType"] == "author")
        .filter_map(|person| {
            if let Some(name) = clean(&person["name"]) {
                return Some(Name {
                    literal: Some(name),
                    ..Name::default()
                });
            }
            let family = clean(&person["lastName"]);
            let given = clean(&person["firstName"]);
            (family.is_some() || given.is_some()).then_some(Name {
                family,
                given,
                literal: None,
            })
        })
        .collect();
    item.author = (!authors.is_empty()).then_some(authors);
    item.issued = value_date(&data["date"]);
    item.url = record_url(&data["url"]).or_else(|| Some(url.to_string()));
    item.container = clean(&data["publicationTitle"]).or_else(|| clean(&data["websiteTitle"]));
    item.publisher = clean(&data["publisher"]);
    item.volume = text(&data["volume"]);
    item.issue = text(&data["issue"]);
    item.page = text(&data["pages"]);
    item.language = language_of(&item.title, text(&data["language"]));
    Some(item)
}

pub async fn website(clients: &Clients, value: &str) -> ProviderResult<LookupResult> {
    let mut result = LookupResult::new(InputKind::Url);
    result.source = Some("网页元数据");
    result.message = Some("未获取到网页标题，可以手动补录。");
    let Some(url) = public_url(value) else {
        return Ok(result);
    };
    let translator = std::env::var("ZOTERO_TRANSLATION_URL")
        .ok()
        .and_then(|value| super::model::safe_http(value.trim()));
    if let Some(endpoint) = translator {
        if let Some(item) = zotero(clients, endpoint, &url).await {
            result.source = Some("Zotero");
            result.item = Some(item);
            result.message = None;
            return Ok(result);
        }
    }
    let request = clients
        .no_redirect
        .get("https://api.microlink.io/")
        .query(&[("url", url.as_str())]);
    let feed = json(request).await?;
    let data = &feed["data"];
    result.source = Some("Microlink");
    if let Some(title) = clean(&data["title"]) {
        let mut item = Reference::new(url.as_str(), "webpage", title);
        item.author = clean(&data["author"]).map(|name| vec![name_from_string(&name)]);
        item.issued = value_date(&data["date"]);
        item.container = clean(&data["publisher"]);
        item.url = record_url(&data["url"]).or_else(|| Some(url.to_string()));
        item.accessed = Some(accessed());
        item.language = language_of(&item.title, text(&data["lang"]));
        result.item = Some(item);
        result.message = None;
    }
    Ok(result)
}

fn rank_candidates(
    value: &str,
    year: Option<u16>,
    candidates: &[Reference],
) -> (Option<Reference>, Vec<Reference>) {
    let query = normalized_title(value);
    let query_length = query.encode_utf16().count();
    let mut exact = Vec::new();
    let mut contained = Vec::new();
    let mut partial = Vec::new();
    for (index, item) in candidates.iter().enumerate() {
        let title = normalized_title(&item.title);
        let title_length = title.encode_utf16().count();
        if title == query {
            exact.push(index);
        }
        if title_length.min(query_length) >= 5 && (title.contains(&query) || query.contains(&title))
        {
            partial.push(index);
        }
        if title_length >= 12
            && query.contains(&title)
            && year.is_some()
            && item.year() == year
            && item.author.iter().flatten().take(2).any(|person| {
                let family = person
                    .family
                    .as_deref()
                    .map(normalized_title)
                    .unwrap_or_default();
                family.encode_utf16().count() > 1 && query.contains(&family)
            })
        {
            contained.push(index);
        }
    }
    let selected = match (exact.as_slice(), partial.len(), contained.as_slice()) {
        ([index], 1, _) | ([], _, [index]) => Some(candidates[*index].clone()),
        _ => None,
    };
    let mut seen = HashSet::new();
    let ordered = exact
        .into_iter()
        .chain(contained)
        .chain(partial)
        .chain(0..candidates.len())
        .filter(|index| seen.insert(*index))
        .take(5)
        .map(|index| candidates[index].clone())
        .collect();
    (selected, ordered)
}

pub async fn title(clients: &Clients, value: &str) -> ProviderResult<LookupResult> {
    let year = YEAR
        .find(value)
        .and_then(|year| year.as_str().parse::<u16>().ok());
    let is_citation = year.is_some() && value.contains(['.', '。', ';', '；']);
    let query_field = if is_citation {
        "query.bibliographic"
    } else {
        "query.title"
    };
    let request = clients.registry.get("https://api.crossref.org/works").query(&[
        (query_field, value), ("rows", "8"),
        ("select", "DOI,title,author,issued,published,container-title,publisher,volume,issue,page,article-number,type,URL,ISBN"),
    ]);
    let datacite = async {
        if is_citation || value.encode_utf16().count() > 300 {
            return Ok(Value::Null);
        }
        let phrase = value.replace(['"', '\\'], " ");
        let query = format!("titles.title:\"{}\" AND prefix:10.48550", phrase.trim());
        json(
            clients
                .registry
                .get("https://api.datacite.org/dois")
                .query(&[("query", query.as_str()), ("page[size]", "6")]),
        )
        .await
    };
    let (crossref, datacite) = tokio::join!(json(request), datacite);
    if crossref.is_err() && (is_citation || datacite.is_err()) {
        return Err(());
    }
    let crossref = crossref.unwrap_or_default();
    let datacite = datacite.unwrap_or_default();
    let supplement: Vec<_> = array(&datacite["data"])
        .iter()
        .filter_map(datacite_record)
        .collect();
    let source = if supplement.is_empty() {
        "Crossref"
    } else {
        "Crossref / DataCite"
    };
    let mut seen = HashSet::new();
    let candidates: Vec<_> = array(&crossref["message"]["items"])
        .iter()
        .filter_map(csl_record)
        .chain(supplement)
        .filter(|item| seen.insert(item.id.clone()))
        .collect();
    let (item, candidates) = rank_candidates(value, year, &candidates);
    let message = if item.is_some() {
        None
    } else if candidates.is_empty() {
        Some("没有查到记录，可以手动补录。")
    } else {
        Some("请选择与原文对应的记录，或手动补录。")
    };
    Ok(LookupResult {
        kind: InputKind::Title,
        source: Some(source),
        item,
        candidates: Some(candidates),
        message,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn ambiguous_titles_are_reviewed_and_full_citations_use_year_and_author() {
        let candidates = [
            csl_record(&json!({
                "DOI":"10.1/a", "title":["A sample article"], "issued":{"date-parts":[[2015]]},
                "author":[{"family":"Zhang"}]
            }))
            .unwrap(),
            csl_record(&json!({
                "DOI":"10.1/b", "title":["A sample article"], "issued":{"date-parts":[[2021]]},
                "author":[{"family":"Zhang"}]
            }))
            .unwrap(),
        ];
        let (selected, shown) = rank_candidates("A sample article", None, &candidates);
        assert!(selected.is_none());
        assert_eq!(shown.len(), 2);
        let (selected, shown) =
            rank_candidates("Zhang. A sample article. 2015.", Some(2015), &candidates);
        assert_eq!(selected.unwrap().id, "10.1/a");
        assert_eq!(shown[0].id, "10.1/a");
    }
}
