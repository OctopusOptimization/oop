use super::{
    model::{
        array, clean, clean_str, csl_record, datacite_record, first, is_affiliation,
        is_institutional_author, language_of, name_from_string, nonempty, record_url, text,
        text_date, value_date, Name, Reference,
    },
    network::{
        bytes, crossref_json, endpoint, json, public_url, publisher_head, Clients, ProviderResult,
    },
};
use crate::text::normalized_title;
use futures_util::{future::BoxFuture, stream::FuturesUnordered, FutureExt, StreamExt};
use regex::Regex;
use reqwest::Url;
use roxmltree::{Document, Node, ParsingOptions};
use scraper::{Html, Selector};
use std::{
    collections::{HashMap, HashSet},
    sync::LazyLock,
};

pub type Found = ProviderResult<Option<Reference>>;
static VERSION: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)v[0-9]+$").unwrap());

pub async fn doi(clients: &Clients, doi: &str) -> Found {
    let mut resolver = Url::parse("https://doi.org/").expect("DOI resolver URL");
    resolver
        .path_segments_mut()
        .expect("DOI resolver path")
        .pop_if_empty()
        .extend(doi.split('/'));
    let negotiated = clients
        .doi
        .get(resolver)
        .header("Accept", "application/vnd.citationstyles.csl+json");
    if let Ok(value) = json(negotiated).await {
        if let Some(mut item) = csl_record(&value).filter(|item| {
            item.doi
                .as_deref()
                .is_none_or(|value| value.eq_ignore_ascii_case(doi))
        }) {
            item.id = doi.to_owned();
            item.doi.get_or_insert_with(|| doi.to_owned());
            verify_publisher_record(clients, &mut item).await;
            return Ok(Some(item));
        }
    }
    let request = clients
        .registry
        .get(endpoint("https://api.crossref.org/works", doi));
    let mut item = csl_record(&crossref_json(clients, request).await?["message"]).filter(|item| {
        item.doi
            .as_deref()
            .is_some_and(|value| value.eq_ignore_ascii_case(doi))
    });
    if let Some(item) = &mut item {
        verify_publisher_record(clients, item).await;
    }
    Ok(item)
}

pub async fn verify_publisher_record(clients: &Clients, item: &mut Reference) {
    if item.kind != "article-journal" || item.doi.is_none() {
        return;
    }
    let Some(mut url) = item.publisher_resource.as_deref().and_then(public_url) else {
        return;
    };
    if matches!(url.host_str(), Some("doi.org" | "dx.doi.org")) {
        return;
    }
    if url.set_scheme("https").is_ok() {
        if let Ok(head) = publisher_head(clients, url).await {
            merge_publisher_metadata(item, &head);
        }
    }
}

fn merge_publisher_metadata(item: &mut Reference, head: &str) {
    static META: LazyLock<Selector> =
        LazyLock::new(|| Selector::parse("head meta[content]").expect("citation meta selector"));
    let document = Html::parse_document(head);
    let mut fields = HashMap::<String, Vec<String>>::new();
    for meta in document.select(&META) {
        let meta = meta.value();
        if let Some(name) = meta.attr("name").or_else(|| meta.attr("property")) {
            if let Some(content) = meta.attr("content").and_then(clean_str) {
                fields
                    .entry(name.to_ascii_lowercase())
                    .or_default()
                    .push(content);
            }
        }
    }
    let get = |keys: &[&str]| {
        keys.iter()
            .find_map(|key| fields.get(*key)?.first().cloned())
    };
    let Some(doi) = get(&["citation_doi", "prism.doi"]) else {
        return;
    };
    let doi = doi.trim();
    let doi = doi
        .strip_prefix("https://doi.org/")
        .or_else(|| doi.strip_prefix("http://doi.org/"))
        .unwrap_or(doi);
    if !item
        .doi
        .as_deref()
        .is_some_and(|value| value.eq_ignore_ascii_case(doi))
        || !get(&["citation_title"])
            .is_some_and(|value| normalized_title(&value) == normalized_title(&item.title))
    {
        return;
    }

    let authors: Vec<_> = fields
        .get("citation_author")
        .into_iter()
        .flatten()
        .map(|name| Name {
            literal: Some(name.clone()),
            ..Name::default()
        })
        .filter(|name| !is_affiliation(name))
        .collect();
    if !authors.is_empty() {
        let known: HashMap<_, _> = item
            .author
            .iter()
            .flatten()
            .flat_map(|name| {
                let given = name.given.as_deref().unwrap_or_default();
                let family = name.family.as_deref().unwrap_or_default();
                [format!("{given} {family}"), format!("{family} {given}")]
                    .into_iter()
                    .map(move |value| {
                        (
                            normalized_title(name.literal.as_deref().unwrap_or(&value)),
                            name,
                        )
                    })
            })
            .collect();
        let confirmed: HashSet<_> = authors
            .iter()
            .filter_map(|name| {
                let key = normalized_title(name.literal.as_deref()?);
                known.get(&key).copied()
            })
            .collect();
        if authors.len() >= item.author.as_ref().map_or(0, Vec::len)
            || item
                .author
                .iter()
                .flatten()
                .all(|name| confirmed.contains(name) || is_institutional_author(name))
        {
            item.author = Some(
                authors
                    .into_iter()
                    .map(|name| {
                        let literal = name.literal.as_deref().unwrap_or_default();
                        if literal.split_once(',').is_some_and(|(family, given)| {
                            !family.trim().is_empty()
                                && !given.trim().is_empty()
                                && !given.contains(',')
                        }) {
                            return name_from_string(literal);
                        }
                        known
                            .get(&normalized_title(literal))
                            .map_or(name, |existing| (*existing).clone())
                    })
                    .collect(),
            );
        }
    }
    item.container =
        get(&["citation_journal_title", "prism.publicationname"]).or_else(|| item.container.take());
    item.volume = get(&["citation_volume", "prism.volume"]).or_else(|| item.volume.take());
    item.issue = get(&["citation_issue", "prism.number"]).or_else(|| item.issue.take());
    let first = get(&["citation_firstpage", "prism.startingpage"]);
    let last = get(&["citation_lastpage", "prism.endingpage"]);
    let range = first.as_ref().zip(last).map(|(first, last)| {
        if first == &last {
            last
        } else {
            format!("{first}-{last}")
        }
    });
    item.page = range
        .or_else(|| get(&["citation_article_number"]))
        .or_else(|| item.page.take())
        .or(first);
    item.issued = get(&["citation_cover_date", "prism.coverdate"])
        .as_deref()
        .and_then(text_date)
        .or_else(|| item.issued.take())
        .or_else(|| {
            get(&["citation_publication_date", "citation_date"])
                .as_deref()
                .and_then(text_date)
        });
    item.publisher_verified = Some(true);
}

fn xml(body: &[u8]) -> ProviderResult<Document<'_>> {
    let xml = std::str::from_utf8(body).map_err(|_| ())?;
    Document::parse_with_options(
        xml,
        ParsingOptions {
            allow_dtd: true,
            nodes_limit: 250_000,
            ..ParsingOptions::default()
        },
    )
    .map_err(|_| ())
}

fn tag(node: Node<'_, '_>, name: &str) -> bool {
    node.is_element() && node.tag_name().name() == name
}

fn child<'a, 'input>(node: Node<'a, 'input>, name: &str) -> Option<Node<'a, 'input>> {
    node.children().find(|node| tag(*node, name))
}

fn nested_text(node: Node<'_, '_>) -> Option<String> {
    nonempty(
        &node
            .descendants()
            .filter(Node::is_text)
            .filter_map(|text| text.text())
            .collect::<String>(),
    )
}

fn child_text(node: Node<'_, '_>, name: &str) -> Option<String> {
    nested_text(child(node, name)?)
}

fn arxiv_record(id: &str, title: String) -> Reference {
    let mut item = Reference::new(format!("arxiv-{id}"), "article", title);
    item.genre = Some("preprint".to_owned());
    item.archive = Some("arXiv".to_owned());
    item.archive_location = Some(id.to_owned());
    item.url = Some(format!("https://arxiv.org/abs/{id}"));
    item
}

fn atom_record(body: &[u8], id: &str, versioned: bool) -> ProviderResult<Reference> {
    let doc = xml(body)?;
    let entry = doc
        .descendants()
        .find(|node| tag(*node, "entry"))
        .ok_or(())?;
    let entry_id = child_text(entry, "id").ok_or(())?;
    if !entry_id.contains("/abs/") {
        return Err(());
    }
    let title = clean_str(&child_text(entry, "title").ok_or(())?).ok_or(())?;
    let mut item = arxiv_record(id, title);
    let published = child_text(entry, "published");
    let date = if versioned {
        child_text(entry, "updated").or(published)
    } else {
        published
    };
    item.issued = date.as_deref().and_then(text_date);
    item.author = Some(
        entry
            .children()
            .filter(|node| tag(*node, "author"))
            .filter_map(|node| clean_str(&child_text(node, "name")?))
            .map(|name| name_from_string(&name))
            .collect(),
    );
    Ok(item)
}

fn arxiv_html_record(body: &[u8], id: &str) -> Found {
    let html = Html::parse_document(&String::from_utf8_lossy(body));
    let title = Selector::parse("meta[name=\"citation_title\"]").expect("arXiv title selector");
    let dates =
        Selector::parse("meta[name=\"citation_date\"], meta[name=\"citation_publication_date\"]")
            .expect("arXiv date selector");
    let authors = Selector::parse("meta[name=\"citation_author\"]").expect("arXiv author selector");
    let title = html
        .select(&title)
        .next()
        .and_then(|meta| clean_str(meta.value().attr("content")?));
    let Some(title) = title else { return Err(()) };
    let mut item = arxiv_record(id, title);
    item.issued = html
        .select(&dates)
        .next()
        .and_then(|meta| text_date(meta.value().attr("content")?));
    item.author = Some(
        html.select(&authors)
            .filter_map(|meta| clean_str(meta.value().attr("content")?))
            .map(|name| name_from_string(&name))
            .collect(),
    );
    Ok(Some(item))
}

pub async fn arxiv(clients: &Clients, id: &str) -> Found {
    let versioned = VERSION.is_match(id);
    let query = clients
        .registry
        .get("https://export.arxiv.org/api/query")
        .query(&[("id_list", id)]);
    if let Ok(Some(body)) = bytes(query).await {
        if let Ok(record) = atom_record(&body, id, versioned) {
            return Ok(Some(record));
        }
    }
    if versioned {
        let url = format!("https://arxiv.org/abs/{id}");
        return match bytes(clients.no_redirect.get(url)).await? {
            Some(body) => arxiv_html_record(&body, id),
            None => Ok(None),
        };
    }
    let doi = format!("10.48550/arxiv.{id}");
    let request = clients
        .registry
        .get(endpoint("https://api.datacite.org/dois", &doi));
    Ok(datacite_record(&json(request).await?["data"]))
}

fn book_title(value: &serde_json::Value) -> Option<String> {
    let mut title = clean(&value["title"])?;
    if let Some(subtitle) = clean(&value["subtitle"]) {
        title.push_str(": ");
        title.push_str(&subtitle);
    }
    Some(title)
}

fn book_record(isbn: &str, title: String) -> Reference {
    let mut book = Reference::new(format!("isbn-{isbn}"), "book", title);
    book.isbn = Some(isbn.to_owned());
    book
}

async fn open_library(clients: &Clients, isbn: &str) -> Found {
    let key = format!("ISBN:{isbn}");
    let request = clients
        .registry
        .get("https://openlibrary.org/api/books")
        .query(&[
            ("bibkeys", key.as_str()),
            ("format", "json"),
            ("jscmd", "data"),
        ]);
    let result = json(request).await?;
    let data = &result[key.as_str()];
    let Some(title) = book_title(data) else {
        return Ok(None);
    };
    let mut book = book_record(isbn, title);
    book.author = Some(
        array(&data["authors"])
            .iter()
            .filter_map(|person| clean(&person["name"]))
            .map(|name| name_from_string(&name))
            .collect(),
    );
    book.issued = value_date(&data["publish_date"]);
    book.publisher = clean(&first(&data["publishers"])["name"]);
    book.publisher_place = clean(&first(&data["publish_places"])["name"]);
    book.url = record_url(&data["url"]);
    Ok(Some(book))
}

async fn google_books(clients: &Clients, isbn: &str) -> Found {
    let mut request = clients
        .no_redirect
        .get("https://www.googleapis.com/books/v1/volumes")
        .query(&[
            ("q", format!("isbn:{isbn}")),
            ("maxResults", "6".to_owned()),
        ]);
    if let Ok(key) = std::env::var("GOOGLE_BOOKS_API_KEY") {
        if !key.is_empty() {
            request = request.query(&[("key", key)]);
        }
    }
    let result = json(request).await?;
    let matched = array(&result["items"])
        .iter()
        .map(|item| &item["volumeInfo"])
        .find(|item| {
            array(&item["industryIdentifiers"])
                .iter()
                .any(|entry| entry["identifier"].as_str() == Some(isbn))
        });
    let Some(data) = matched else { return Ok(None) };
    let Some(title) = book_title(data) else {
        return Ok(None);
    };
    let mut book = book_record(isbn, title);
    book.author = Some(
        array(&data["authors"])
            .iter()
            .filter_map(clean)
            .map(|name| name_from_string(&name))
            .collect(),
    );
    book.issued = value_date(&data["publishedDate"]);
    book.publisher = clean(&data["publisher"]);
    book.url = record_url(&data["infoLink"]);
    book.language = language_of(&book.title, text(&data["language"]));
    Ok(Some(book))
}

async fn crossref_book(clients: &Clients, isbn: &str) -> Found {
    // A book and all of its chapters can share an ISBN. Search publication-level records.
    let filter =
        format!("isbn:{isbn},type:book,type:monograph,type:edited-book,type:reference-book");
    let request = clients
        .registry
        .get("https://api.crossref.org/works")
        .query(&[
            ("filter", filter),
            ("rows", "10".to_owned()),
            (
                "select",
                "DOI,ISBN,title,type,author,issued,publisher,publisher-location,URL".to_owned(),
            ),
        ]);
    let result = crossref_json(clients, request).await?;
    let mut records = array(&result["message"]["items"])
        .iter()
        .filter_map(csl_record)
        .filter(|item| item.kind == "book");
    let Some(mut item) = records.next() else {
        return Ok(None);
    };
    let title = normalized_title(&item.title);
    if records.any(|item| normalized_title(&item.title) != title) {
        return Ok(None);
    }
    item.isbn = Some(isbn.to_owned());
    Ok(Some(item))
}

async fn first_record(requests: Vec<BoxFuture<'_, Found>>) -> Found {
    let mut pending: FuturesUnordered<_> = requests.into_iter().collect();
    let mut failed = false;
    while let Some(result) = pending.next().await {
        match result {
            Ok(Some(record)) => return Ok(Some(record)),
            Ok(None) => {}
            Err(()) => failed = true,
        }
    }
    if failed {
        Err(())
    } else {
        Ok(None)
    }
}

pub async fn isbn(clients: &Clients, isbn: &str) -> Found {
    first_record(vec![
        open_library(clients, isbn).boxed(),
        google_books(clients, isbn).boxed(),
        crossref_book(clients, isbn).boxed(),
    ])
    .await
}

fn pubmed_record(pmid: &str, title: String) -> Reference {
    let mut item = Reference::new(format!("pmid-{pmid}"), "article-journal", title);
    item.pmid = Some(pmid.to_owned());
    item.url = Some(format!("https://pubmed.ncbi.nlm.nih.gov/{pmid}/"));
    item
}

async fn europe_pmc(clients: &Clients, pmid: &str) -> Found {
    let query = format!("EXT_ID:{pmid} AND SRC:MED");
    let request = clients
        .registry
        .get("https://www.ebi.ac.uk/europepmc/webservices/rest/search")
        .query(&[
            ("query", query.as_str()),
            ("format", "json"),
            ("resultType", "core"),
            ("pageSize", "1"),
        ]);
    let result = json(request).await?;
    let data = first(&result["resultList"]["result"]);
    let title = clean(&data["title"]);
    let Some(title) = title.filter(|_| text(&data["pmid"]).as_deref() == Some(pmid)) else {
        return Ok(None);
    };
    let journal = &data["journalInfo"];
    let mut item = pubmed_record(pmid, title);
    item.doi = text(&data["doi"]);
    let authors: Vec<_> = array(&data["authorList"]["author"])
        .iter()
        .filter_map(|entry| {
            if let Some(family) = clean(&entry["lastName"]) {
                return Some(Name {
                    family: Some(family),
                    given: clean(&entry["firstName"]),
                    ..Name::default()
                });
            }
            let literal = clean(&entry["collectiveName"]).or_else(|| clean(&entry["fullName"]))?;
            Some(Name {
                literal: Some(literal),
                ..Name::default()
            })
        })
        .collect();
    item.author = (!authors.is_empty()).then_some(authors);
    item.issued = value_date(&journal["dateOfPublication"])
        .or_else(|| value_date(&data["firstPublicationDate"]))
        .or_else(|| value_date(&data["pubYear"]));
    item.container = clean(&journal["journal"]["title"]).or_else(|| clean(&data["journalTitle"]));
    item.volume = text(&journal["volume"]);
    item.issue = text(&journal["issue"]);
    item.page = text(&data["pageInfo"]);
    item.language = language_of(&item.title, text(&data["language"]));
    Ok(Some(item))
}

fn ncbi_xml(body: &[u8], pmid: &str) -> Found {
    let doc = xml(body)?;
    let Some(record) = doc.descendants().find(|node| tag(*node, "PubmedArticle")) else {
        return Ok(None);
    };
    let Some(citation) = child(record, "MedlineCitation") else {
        return Ok(None);
    };
    if child_text(citation, "PMID").as_deref() != Some(pmid) {
        return Ok(None);
    }
    let Some(article) = child(citation, "Article") else {
        return Ok(None);
    };
    let title = child_text(article, "ArticleTitle").and_then(|title| clean_str(&title));
    let Some(title) = title else { return Ok(None) };
    let journal = child(article, "Journal");
    let issue = journal.and_then(|node| child(node, "JournalIssue"));
    let mut item = pubmed_record(pmid, title);
    item.doi = record
        .descendants()
        .find(|node| tag(*node, "ArticleId") && node.attribute("IdType") == Some("doi"))
        .and_then(nested_text);
    item.author = Some(
        child(article, "AuthorList")
            .into_iter()
            .flat_map(|list| list.children())
            .filter(|node| tag(*node, "Author"))
            .filter_map(|person| {
                if let Some(family) = child_text(person, "LastName") {
                    return Some(Name {
                        family: Some(family),
                        given: child_text(person, "ForeName"),
                        ..Name::default()
                    });
                }
                Some(Name {
                    literal: Some(child_text(person, "CollectiveName")?),
                    ..Name::default()
                })
            })
            .collect(),
    );
    if let Some(date) = issue.and_then(|node| child(node, "PubDate")) {
        let year = child_text(date, "Year");
        let month = child_text(date, "Month").and_then(|month| {
            month
                .parse::<usize>()
                .ok()
                .filter(|value| *value != 0)
                .or_else(|| {
                    let prefix: String = month.to_ascii_lowercase().chars().take(3).collect();
                    [
                        "jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct",
                        "nov", "dec",
                    ]
                    .iter()
                    .position(|value| *value == prefix)
                    .map(|index| index + 1)
                })
                .map(|n| n.to_string())
        });
        let parts: Vec<_> = [year, month, child_text(date, "Day")]
            .into_iter()
            .flatten()
            .collect();
        item.issued =
            text_date(&parts.join("-")).or_else(|| text_date(&child_text(date, "MedlineDate")?));
    }
    item.container = journal
        .and_then(|node| child_text(node, "Title"))
        .and_then(|title| clean_str(&title));
    item.volume = issue.and_then(|node| child_text(node, "Volume"));
    item.issue = issue.and_then(|node| child_text(node, "Issue"));
    item.page = article
        .descendants()
        .find(|node| tag(*node, "MedlinePgn"))
        .and_then(nested_text);
    item.language = language_of(&item.title, child_text(article, "Language"));
    Ok(Some(item))
}

async fn ncbi(clients: &Clients, pmid: &str) -> Found {
    let request = clients
        .registry
        .get("https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi")
        .query(&[("db", "pubmed"), ("retmode", "xml"), ("id", pmid)]);
    match bytes(request).await? {
        Some(body) => ncbi_xml(&body, pmid),
        None => Ok(None),
    }
}

pub async fn pmid(clients: &Clients, pmid: &str) -> Found {
    first_record(vec![
        ncbi(clients, pmid).boxed(),
        europe_pmc(clients, pmid).boxed(),
    ])
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn publisher_metadata_updates_new_dois_and_requires_an_exact_match() {
        let mut item = csl_record(&serde_json::json!({
            "type": "journal-article",
            "title": ["An independent test article"],
            "DOI": "10.1234/check",
            "author": [{"given": "Amy", "family": "Jones"}, {"name": "Research Collaboration"}, {"name": "North University"}],
            "page": "1-8",
            "issued": {"date-parts": [[2024, 12]]}
        }))
        .unwrap();
        let page = r#"<html><head>
            <meta name="CITATION_DOI" content="10.1234/CHECK">
            <meta name="citation_title" content="An independent test article">
            <meta name="citation_author" content="Jones, Amy">
            <meta name="citation_author" content="Affiliation: Department of Science">
            <meta name="citation_author" content="Research Collaboration">
            <meta name="citation_volume" content="20">
            <meta name="citation_issue" content="3">
            <meta name="citation_firstpage" content="501">
            <meta name="citation_lastpage" content="508">
            <meta name="prism.coverDate" content="2025-03-01">
        </head></html>"#;
        merge_publisher_metadata(&mut item, &page.replace("10.1234/CHECK", "10.1234/other"));
        assert_eq!(item.page.as_deref(), Some("1-8"));
        assert_eq!(item.publisher_verified, None);

        merge_publisher_metadata(&mut item, page);
        assert_eq!(item.volume.as_deref(), Some("20"));
        assert_eq!(item.issue.as_deref(), Some("3"));
        assert_eq!(item.page.as_deref(), Some("501-508"));
        assert_eq!(item.year(), Some(2025));
        let authors = item.author.unwrap();
        assert_eq!(authors.len(), 2);
        assert_eq!(authors[0].family.as_deref(), Some("Jones"));
        assert_eq!(
            authors[1].literal.as_deref(),
            Some("Research Collaboration")
        );
        assert_eq!(item.publisher_verified, Some(true));
    }

    #[test]
    fn atom_preserves_version_and_nested_title() {
        let record = atom_record(br#"<feed xmlns="http://www.w3.org/2005/Atom"><entry>
            <id>http://arxiv.org/abs/2501.00001v2</id><published>2025-01-03</published><updated>2025-02-04</updated>
            <title>Study &amp; Notation</title><author><name>Lei Li</name></author>
            </entry></feed>"#, "2501.00001v2", true).unwrap();
        let json = serde_json::to_value(record).unwrap();
        assert_eq!(json["title"], "Study & Notation");
        assert_eq!(json["archive_location"], "2501.00001v2");
        assert_eq!(
            json["issued"]["date-parts"][0],
            serde_json::json!([2025, 2, 4])
        );
        assert_eq!(json["author"][0]["family"], "Li");
    }

    #[test]
    fn pubmed_parses_mixed_content_and_month_names() {
        let input = br#"<!DOCTYPE PubmedArticleSet SYSTEM "https://example.com/pubmed.dtd">
            <PubmedArticleSet><PubmedArticle><MedlineCitation><PMID>1234</PMID><Article>
            <Journal><JournalIssue><PubDate><Year>2017</Year><Month>Oct</Month><Day>21</Day></PubDate></JournalIssue>
            <Title>A Journal</Title></Journal><ArticleTitle>A <i>mixed</i> title</ArticleTitle></Article></MedlineCitation>
            <PubmedData><ArticleIdList><ArticleId IdType="doi">10.1234/example</ArticleId></ArticleIdList></PubmedData>
            </PubmedArticle></PubmedArticleSet>"#;
        let record = ncbi_xml(input, "1234").unwrap().unwrap();
        assert_eq!(record.title, "A mixed title");
        assert_eq!(record.doi.as_deref(), Some("10.1234/example"));
        assert_eq!(
            serde_json::to_value(record).unwrap()["issued"]["date-parts"][0],
            serde_json::json!([2017, 10, 21])
        );
        assert!(ncbi_xml(input, "1235").unwrap().is_none());
    }
}
