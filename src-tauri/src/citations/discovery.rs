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
use std::{cmp::Reverse, collections::HashSet, sync::LazyLock};

static YEAR: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\b(?:18|19|20)[0-9]{2}\b").unwrap());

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
    years: &HashSet<u16>,
    candidates: &[Reference],
) -> (Option<Reference>, Vec<Reference>) {
    struct Ranked<'a> {
        item: &'a Reference,
        exact: bool,
        strong: bool,
        partial: bool,
        evidence: u8,
    }
    let query = normalized_title(value);
    let query_length = query.encode_utf16().count();
    let mut ranked = Vec::new();
    for item in candidates {
        let title = normalized_title(&item.title);
        if title.is_empty() {
            continue;
        }
        let title_length = title.encode_utf16().count();
        let position = query.find(&title);
        let metadata = match position {
            Some(start) => format!("{} {}", &query[..start], &query[start + title.len()..]),
            None => query.clone(),
        };
        let matching_year = [item.year(), item.online_year]
            .into_iter()
            .flatten()
            .any(|year| years.contains(&year) && metadata.contains(&year.to_string()));
        let matching_author = item.author.iter().flatten().take(2).any(|person| {
            let family = normalized_title(
                person
                    .family
                    .as_deref()
                    .or(person.literal.as_deref())
                    .unwrap_or_default(),
            );
            family.encode_utf16().count() > 1 && metadata.contains(&family)
        });
        let venue = normalized_title(item.container.as_deref().unwrap_or_default());
        let matching_venue = venue.encode_utf16().count() >= 4 && metadata.contains(&venue);
        ranked.push(Ranked {
            item,
            exact: title == query,
            strong: title_length >= 8
                && position.is_some()
                && matching_year
                && (matching_author
                    || (item.author.as_ref().is_none_or(Vec::is_empty) && matching_venue)),
            partial: title_length.min(query_length) >= 5
                && (position.is_some() || title.contains(&query)),
            evidence: u8::from(matching_year)
                + u8::from(matching_author)
                + u8::from(matching_venue),
        });
    }
    ranked.sort_by_key(|rank| Reverse((rank.exact, rank.strong, rank.partial, rank.evidence)));
    let second = ranked.get(1);
    let selected = ranked.first().and_then(|best| {
        let unique_exact = best.exact
            && !second.is_some_and(|next| next.exact)
            && query_length >= 5
            && (query_length >= 12 || !second.is_some_and(|next| next.partial));
        let unique_strong = best.strong
            && !second.is_some_and(|next| next.strong && next.evidence == best.evidence);
        (unique_exact || unique_strong).then(|| best.item.clone())
    });
    let ordered = ranked
        .into_iter()
        .take(5)
        .map(|rank| rank.item.clone())
        .collect();
    (selected, ordered)
}

pub async fn title(clients: &Clients, value: &str) -> ProviderResult<LookupResult> {
    let years: HashSet<u16> = YEAR
        .find_iter(value)
        .filter_map(|year| year.as_str().parse().ok())
        .collect();
    let is_citation = !years.is_empty()
        && value.contains(['.', '。', ';', '；', ',', '，', '(', ')', '（', '）']);
    let query_field = if is_citation {
        "query.bibliographic"
    } else {
        "query.title"
    };
    let request = clients.registry.get("https://api.crossref.org/works").query(&[
        (query_field, value), ("rows", "8"),
        ("select", "DOI,title,author,issued,published,published-print,published-online,container-title,publisher,volume,issue,page,article-number,type,URL,ISBN"),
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
    let datacite = datacite.unwrap_or_default();
    let supplement: Vec<_> = array(&datacite["data"])
        .iter()
        .filter_map(datacite_record)
        .collect();
    if crossref.is_err() && supplement.is_empty() {
        return Err(());
    }
    let crossref = crossref.unwrap_or_default();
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
        .filter(|item| {
            seen.insert(
                item.doi
                    .as_deref()
                    .map(str::to_ascii_lowercase)
                    .unwrap_or_else(|| item.id.clone()),
            )
        })
        .collect();
    let (item, candidates) = rank_candidates(value, &years, &candidates);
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
        retryable: None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn discards_affiliation_addresses_in_mixed_author_lists() {
        let record = csl_record(&json!({
            "type": "journal-article",
            "title": ["A hybrid relaxation method for solving generalized linear fractional programs"],
            "author": [
                {"given": "Xia", "family": "Jing"},
                {"name": "School of Mathematics and Information Science, North Minzu University, Yinchuan 750021, China"},
                {"given": "Yuelin", "family": "Gao"},
                {"given": "Xiaoli", "family": "Huang"},
                {"name": "College of Mathematics and Computer Science, Yan'an University, Yan'an 716000, China"},
                {"name": "School of Mathematics and Statistics, Shaanxi Xueqian Normal University, Xian 710061, China"},
                {"name": "Center for Research Transparency"}
            ]
        }))
        .unwrap();
        let authors = record.author.unwrap();
        let names: Vec<_> = authors
            .iter()
            .filter_map(|author| author.family.as_deref().or(author.literal.as_deref()))
            .collect();
        assert_eq!(
            names,
            ["Jing", "Gao", "Huang", "Center for Research Transparency"]
        );
    }

    #[test]
    fn cross_year_article_matches_both_dates_and_cites_the_issue_year() {
        let record = json!({
            "type": "journal-article",
            "title": ["I create routes through trees to help stop howler monkeys being electrocuted by power lines"],
            "author": [{"family": "Gewin"}],
            "volume": "637",
            "issue": "8044",
            "issued": {"date-parts": [[2024, 12, 20]]},
            "published-online": {"date-parts": [[2024, 12, 20]]},
            "published-print": {"date-parts": [[2025, 1, 2]]}
        });
        let item = csl_record(&record).unwrap();
        for year in [2024, 2025] {
            let citation = format!("Gewin. {}. Nature, {year}.", item.title);
            let (selected, _) = rank_candidates(
                &citation,
                &HashSet::from([year]),
                std::slice::from_ref(&item),
            );
            assert_eq!(selected.and_then(|item| item.year()), Some(2025));
        }
    }

    #[test]
    fn explicit_online_issue_date_takes_precedence_over_online_first() {
        let mut record = json!({
            "type": "journal-article",
            "title": ["A sample article"],
            "issued": {"date-parts": [[2024, 12]]},
            "published-online": {"date-parts": [[2024, 12]]}
        });
        assert_eq!(csl_record(&record).and_then(|item| item.year()), Some(2024));
        record["issue"] = json!("1");
        record["journal-issue"] = json!({"published-online": {"date-parts": [[2025, 2]]}});
        assert_eq!(csl_record(&record).and_then(|item| item.year()), Some(2025));
    }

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
        let (selected, shown) = rank_candidates("A sample article", &HashSet::new(), &candidates);
        assert!(selected.is_none());
        assert_eq!(shown.len(), 2);
        let (selected, shown) = rank_candidates(
            "Zhang. A sample article. 2015.",
            &HashSet::from([2015]),
            &candidates,
        );
        assert_eq!(selected.unwrap().id, "10.1/a");
        assert_eq!(shown[0].id, "10.1/a");
    }

    #[test]
    fn exact_titles_outrank_related_titles_and_title_years_do_not_count_as_metadata() {
        let exact = csl_record(&json!({
            "DOI":"10.1/a", "title":["Optimization in 2018"], "issued":{"date-parts":[[2020]]},
            "author":[{"family":"Li"}], "container-title":["Optimization"]
        }))
        .unwrap();
        let related = csl_record(&json!({
            "DOI":"10.1/b", "title":["Optimization in 2018: A survey"], "issued":{"date-parts":[[2018]]},
            "author":[{"family":"Lee"}], "container-title":["Optimization"]
        })).unwrap();
        let candidates = [related, exact];
        let (selected, _) =
            rank_candidates("Optimization in 2018", &HashSet::from([2018]), &candidates);
        assert_eq!(selected.unwrap().id, "10.1/a");
        let (selected, _) = rank_candidates(
            "Li. Optimization in 2018. Optimization, 2020.",
            &HashSet::from([2018, 2020]),
            &candidates,
        );
        assert_eq!(selected.unwrap().id, "10.1/a");
        let (selected, _) = rank_candidates(
            "Lee. Optimization in 2018. Optimization, 2020.",
            &HashSet::from([2018, 2020]),
            &candidates,
        );
        assert!(selected.is_none());
    }
}
