use crate::text::normalized_title;
use regex::Regex;
use reqwest::Url;
use scraper::Html;
use serde::Serialize;
use serde_json::Value;
use std::sync::LazyLock;

static MARKUP: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)&(?:#|\w+;)|</?[a-z][^>]*>").unwrap());
static DATE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"\b(1[0-9]{3}|20[0-9]{2}|21[0-9]{2})(?:[-/](0?[1-9]|1[0-2])(?:[-/](0?[1-9]|[12][0-9]|3[01]))?)?\b").unwrap()
});
static HAN: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\p{Han}").unwrap());
static HAN_NAME: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^[\p{Han}·・]+$").unwrap());
static INSTITUTION: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)\b(?:school|college|department|faculty|division|university|institut(?:e|ion)|laborator(?:y|ies)|cent(?:er|re)|hospital)\b").unwrap()
});
static AFFILIATION_LABEL: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)^(?:affiliation|institutional address)\s*[:：]").unwrap());
static POSTAL_CODE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\b[0-9]{4,6}\b").unwrap());
static CITATION_CORRECTIONS: LazyLock<Value> = LazyLock::new(|| {
    serde_json::from_str(include_str!("../../../lib/data/citation-corrections.json"))
        .expect("valid publisher-verified citation corrections")
});

#[derive(Clone, Debug, Default, Eq, Hash, PartialEq, Serialize)]
pub struct Name {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub given: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub family: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub literal: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
pub struct DateParts {
    #[serde(rename = "date-parts")]
    date_parts: [Vec<u16>; 1],
}

impl DateParts {
    pub fn new(parts: Vec<u16>) -> Self {
        Self {
            date_parts: [parts],
        }
    }
}

#[derive(Clone, Debug, Default, Serialize)]
pub struct Reference {
    pub id: String,
    #[serde(rename = "type")]
    pub kind: String,
    pub title: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub author: Option<Vec<Name>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub issued: Option<DateParts>,
    #[serde(skip)]
    pub online_year: Option<u16>,
    #[serde(skip)]
    pub publisher_resource: Option<String>,
    #[serde(rename = "publisherVerified", skip_serializing_if = "Option::is_none")]
    pub publisher_verified: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub accessed: Option<DateParts>,
    #[serde(rename = "container-title", skip_serializing_if = "Option::is_none")]
    pub container: Option<String>,
    #[serde(rename = "DOI", skip_serializing_if = "Option::is_none")]
    pub doi: Option<String>,
    #[serde(rename = "ISBN", skip_serializing_if = "Option::is_none")]
    pub isbn: Option<String>,
    #[serde(rename = "PMID", skip_serializing_if = "Option::is_none")]
    pub pmid: Option<String>,
    #[serde(rename = "URL", skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub volume: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub issue: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub page: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub publisher: Option<String>,
    #[serde(rename = "publisher-place", skip_serializing_if = "Option::is_none")]
    pub publisher_place: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub edition: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub genre: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub archive: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub archive_location: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub language: Option<String>,
}

impl Reference {
    pub fn new(id: impl Into<String>, kind: impl Into<String>, title: String) -> Self {
        Self {
            id: id.into(),
            kind: kind.into(),
            language: language_of(&title, None),
            title,
            ..Self::default()
        }
    }

    pub fn year(&self) -> Option<u16> {
        self.issued.as_ref()?.date_parts[0].first().copied()
    }
}

pub fn array(value: &Value) -> &[Value] {
    match value {
        Value::Null => &[],
        Value::Array(values) => values,
        value => std::slice::from_ref(value),
    }
}

pub fn first(value: &Value) -> &Value {
    array(value).first().unwrap_or(&Value::Null)
}

pub fn text(value: &Value) -> Option<String> {
    match value {
        Value::Number(number) => Some(number.to_string()),
        Value::String(text) => nonempty(text),
        _ => None,
    }
}

pub fn nonempty(text: &str) -> Option<String> {
    let value = text.trim();
    (!value.is_empty()).then(|| value.to_owned())
}

pub fn clean_str(value: &str) -> Option<String> {
    let normalized = if MARKUP.is_match(value) {
        Html::parse_fragment(value)
            .root_element()
            .text()
            .collect::<String>()
    } else {
        value.to_owned()
    };
    let value = normalized.split_whitespace().collect::<Vec<_>>().join(" ");
    (!value.is_empty()).then_some(value)
}

pub fn clean(value: &Value) -> Option<String> {
    clean_str(&text(value)?)
}

pub fn text_date(value: &str) -> Option<DateParts> {
    let parts = DATE.captures(value)?;
    Some(DateParts::new(
        (1..=3)
            .filter_map(|i| parts.get(i)?.as_str().parse().ok())
            .collect(),
    ))
}

pub fn value_date(value: &Value) -> Option<DateParts> {
    text_date(&text(value)?)
}

fn csl_date(value: &Value) -> Option<DateParts> {
    let parts = first(&value["date-parts"]).as_array()?;
    let number = |i| text(parts.get(i)?).and_then(|part| part.parse::<u16>().ok());
    let year = number(0).filter(|year| (1..=9999).contains(year))?;
    let mut date = vec![year];
    if let Some(month) = number(1).filter(|month| (1..=12).contains(month)) {
        date.push(month);
        if let Some(day) = number(2).filter(|day| (1..=31).contains(day)) {
            date.push(day);
        }
    }
    Some(DateParts::new(date))
}

pub fn name_from_string(value: &str) -> Name {
    let name = value.trim();
    if let Some((family, given)) = name.split_once(',') {
        return Name {
            family: nonempty(family),
            given: nonempty(given),
            ..Name::default()
        };
    }
    if HAN_NAME.is_match(name) {
        return Name {
            family: nonempty(name),
            ..Name::default()
        };
    }
    let mut parts: Vec<_> = name.split_whitespace().collect();
    if parts.len() <= 1 {
        return Name {
            literal: nonempty(name),
            ..Name::default()
        };
    }
    let family = parts.pop().map(str::to_owned);
    Name {
        family,
        given: Some(parts.join(" ")),
        ..Name::default()
    }
}

pub fn is_affiliation(name: &Name) -> bool {
    let components;
    let value = if let Some(literal) = &name.literal {
        literal.as_str()
    } else {
        components = [name.family.as_deref(), name.given.as_deref()]
            .into_iter()
            .flatten()
            .collect::<Vec<_>>()
            .join(", ");
        &components
    };
    let separators = value.matches([',', '，']).count();
    AFFILIATION_LABEL.is_match(value)
        || (INSTITUTION.is_match(value)
            && (separators >= 2 || (separators == 1 && POSTAL_CODE.is_match(value))))
}

pub fn is_institutional_author(name: &Name) -> bool {
    name.literal
        .as_deref()
        .is_some_and(|literal| INSTITUTION.is_match(literal))
}

fn authors(value: &Value) -> Option<Vec<Name>> {
    let mut names: Vec<_> = array(value)
        .iter()
        .filter_map(|author| {
            let name = Name {
                given: clean(&author["given"]),
                family: clean(&author["family"]),
                literal: clean(&author["literal"]).or_else(|| clean(&author["name"])),
            };
            (name.family.is_some() || name.literal.is_some() || name.given.is_some())
                .then_some(name)
        })
        .collect();
    // Some publishers deposit department addresses as corporate authors.
    if names
        .iter()
        .any(|name| name.given.is_some() && name.family.is_some() && !is_affiliation(name))
    {
        names.retain(|name| !is_affiliation(name));
    }
    (!names.is_empty()).then_some(names)
}

fn correct_journal_metadata(item: &mut Reference) {
    let Some(doi) = item.doi.as_ref().filter(|_| item.kind == "article-journal") else {
        return;
    };
    let Some(correction) = CITATION_CORRECTIONS.get(doi.to_ascii_lowercase()) else {
        return;
    };

    item.volume = item.volume.take().or_else(|| text(&correction["volume"]));
    item.issue = item.issue.take().or_else(|| text(&correction["issue"]));
    if item.page.is_none()
        || item
            .page
            .as_deref()
            .zip(correction["earlyPage"].as_str())
            .is_some_and(|(page, early)| {
                page.replace(char::is_whitespace, "")
                    .replace(['–', '—'], "-")
                    .replace("--", "-")
                    == early
            })
    {
        item.page = text(&correction["page"]).or_else(|| item.page.take());
    }
    if item.container.is_none()
        || item.container.as_deref() == correction["previousJournal"].as_str()
    {
        item.container = text(&correction["journal"]).or_else(|| item.container.take());
    }
    for name in item
        .author
        .iter_mut()
        .flatten()
        .filter(|name| name.literal.is_none())
    {
        if array(&correction["reversedAuthors"])
            .iter()
            .any(|official| {
                name.given.as_deref() == official["family"].as_str()
                    && name.family.as_deref() == official["given"].as_str()
            })
        {
            std::mem::swap(&mut name.given, &mut name.family);
        }
    }
}

pub fn language_of(title: &str, language: Option<String>) -> Option<String> {
    if let Some(language) = language.filter(|language| language != "und") {
        return Some(match language.to_ascii_lowercase().as_str() {
            "zho" | "chi" | "zh" => "zh-CN".to_owned(),
            _ => language,
        });
    }
    HAN.is_match(title).then(|| "zh-CN".to_owned())
}

pub fn safe_http(value: &str) -> Option<Url> {
    let url = Url::parse(value).ok()?;
    (matches!(url.scheme(), "https" | "http")
        && url.username().is_empty()
        && url.password().is_none())
    .then_some(url)
}

pub fn record_url(value: &Value) -> Option<String> {
    safe_http(&text(value)?).map(|url| url.to_string())
}

pub fn csl_record(data: &Value) -> Option<Reference> {
    let title = clean(first(&data["title"]))?;
    let doi = text(&data["DOI"]).or_else(|| text(&data["doi"]));
    let input_type = text(&data["type"]).unwrap_or_else(|| "document".to_owned());
    let kind = match input_type.as_str() {
        "journal-article" => "article-journal",
        "proceedings-article" => "paper-conference",
        "book-chapter" | "book-section" => "chapter",
        "reference-entry" => "entry-encyclopedia",
        "monograph" | "edited-book" | "reference-book" => "book",
        "posted-content" => "article",
        "dissertation" => "thesis",
        "journal" => "periodical",
        "report-series" => "report",
        "component" | "other" => "document",
        "peer-review" => "review",
        value => value,
    };
    let volume = text(&data["volume"]);
    let issue = text(&data["issue"]);
    let issue_data = &data["journal-issue"];
    let issue_date = if kind == "article-journal" {
        csl_date(&issue_data["published-print"])
            .or_else(|| csl_date(&issue_data["published-online"]))
            .or_else(|| match (&volume, &issue) {
                (None, None) => None,
                _ => csl_date(&data["published-print"]),
            })
    } else {
        None
    };
    let online_year =
        csl_date(&data["published-online"]).and_then(|date| date.date_parts[0].first().copied());
    let url = record_url(&data["URL"]).filter(|value| {
        doi.is_none()
            || !safe_http(value)
                .and_then(|url| url.host_str().map(str::to_owned))
                .is_some_and(|host| matches!(host.as_str(), "doi.org" | "dx.doi.org"))
    });
    let mut item = Reference {
        id: doi
            .clone()
            .or_else(|| text(&data["id"]))
            .unwrap_or_else(|| normalized_title(&title)),
        kind: kind.to_owned(),
        language: language_of(&title, text(&data["language"])),
        title,
        author: authors(&data["author"]),
        issued: issue_date.or_else(|| {
            ["issued", "published", "published-print", "published-online"]
                .iter()
                .find_map(|field| csl_date(&data[*field]))
        }),
        online_year,
        publisher_resource: text(&data["resource"]["primary"]["URL"])
            .or_else(|| text(&data["URL"])),
        container: clean(first(&data["container-title"])),
        publisher: clean(&data["publisher"]),
        publisher_place: clean(&data["publisher-place"])
            .or_else(|| clean(&data["publisher-location"])),
        edition: text(&data["edition"]),
        volume,
        issue,
        page: text(&data["page"]).or_else(|| text(&data["article-number"])),
        doi,
        isbn: text(first(&data["ISBN"])),
        pmid: text(&data["PMID"]),
        url,
        genre: clean(&data["genre"]),
        ..Reference::default()
    };
    correct_journal_metadata(&mut item);
    Some(item)
}

pub fn datacite_record(value: &Value) -> Option<Reference> {
    let data = &value["attributes"];
    let title = clean(&first(&data["titles"])["title"])?;
    let doi = text(&data["doi"])?;
    let archive_id = doi
        .get(..15)
        .filter(|prefix| prefix.eq_ignore_ascii_case("10.48550/arxiv."))
        .map(|_| doi[15..].to_owned())
        .filter(|id| !id.is_empty());
    let kind = if archive_id.is_some() {
        "article"
    } else {
        match data["types"]["resourceTypeGeneral"].as_str() {
            Some("Dataset") => "dataset",
            Some("Book") => "book",
            _ => "document",
        }
    };
    let mut item = Reference::new(&doi, kind, title);
    if let Some(id) = archive_id {
        item.genre = Some("preprint".to_owned());
        item.archive = Some("arXiv".to_owned());
        item.url = Some(format!("https://arxiv.org/abs/{id}"));
        item.archive_location = Some(id);
    } else {
        item.url = record_url(&data["url"]);
    }
    item.doi = Some(doi);
    item.issued = value_date(&data["publicationYear"]);
    item.author = Some(
        array(&data["creators"])
            .iter()
            .filter_map(|creator| {
                if let Some(family) = clean(&creator["familyName"]) {
                    Some(Name {
                        family: Some(family),
                        given: clean(&creator["givenName"]),
                        ..Name::default()
                    })
                } else {
                    clean(&creator["name"]).map(|name| name_from_string(&name))
                }
            })
            .collect(),
    );
    Some(item)
}
