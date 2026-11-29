use crate::text::normalized_title;
use regex::Regex;
use serde::{Deserialize, Serialize};
use std::{collections::HashMap, sync::LazyLock};
use unicode_normalization::UnicodeNormalization;

static SEPARATORS: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"[^\p{L}\p{N}]+").unwrap());
static ARTICLE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)^the\s+").unwrap());
static ARTICLES: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)^(?:a|an|the)\s+").unwrap());
static SINGLE_WORD: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^(?:[\p{Latin}\p{Greek}\p{Cyrillic}]\p{M}*)+$").unwrap());
static ISSN: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)^(?:ISSN\s*:?\s*)?([0-9]{4})-?([0-9]{3}[0-9X])$").unwrap());

pub(super) fn parse_issn(value: &str) -> Option<String> {
    let parts = ISSN.captures(value.trim())?;
    Some(format!("{}-{}", &parts[1], parts[2].to_ascii_uppercase()))
}

fn comparison_title(value: &str) -> String {
    normalized_title(&ARTICLE.replace(value, ""))
}

fn iso_title(value: &str) -> String {
    let normalized = value.nfkc().collect::<String>().trim().to_lowercase();
    let words = ARTICLE.replace(&normalized, "").replace('&', " and ");
    SEPARATORS.replace_all(&words, " ").trim().to_owned()
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct NlmAbbreviation {
    value: String,
    pub nlm_id: String,
    snapshot: String,
}

#[derive(Clone, Debug)]
pub(super) struct NlmJournal {
    pub title: String,
    pub print_issn: Option<String>,
    pub electronic_issn: Option<String>,
    pub nlm: NlmAbbreviation,
}

#[derive(Debug, Serialize)]
pub(super) struct JournalIso {
    pub value: String,
    source: &'static str,
    url: &'static str,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
struct JournalZone {
    category: String,
    zone: String,
}

#[derive(Debug, Serialize)]
pub(super) struct XinruiRanking {
    year: u16,
    zones: Vec<JournalZone>,
    #[serde(skip_serializing_if = "Option::is_none")]
    url: Option<&'static str>,
}

#[derive(Default, Debug, Serialize)]
pub(super) struct Metadata {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub iso: Option<JournalIso>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub nlm: Option<NlmAbbreviation>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub xinrui: Option<XinruiRanking>,
}

#[derive(Deserialize)]
struct NlmCatalog {
    snapshot: String,
    records: Vec<(String, String, String, String, String)>,
}

struct NlmIndex {
    by_issn: HashMap<String, Option<usize>>,
    by_title: HashMap<String, Option<usize>>,
    records: Vec<NlmJournal>,
}

impl NlmIndex {
    fn insert(
        map: &mut HashMap<String, Option<usize>>,
        key: String,
        records: &[NlmJournal],
        index: usize,
        identity: impl Fn(&NlmJournal) -> &str,
    ) {
        map.entry(key)
            .and_modify(|current| {
                if current.is_some_and(|old| identity(&records[old]) != identity(&records[index])) {
                    *current = None;
                }
            })
            .or_insert(Some(index));
    }
}

static NLM: LazyLock<NlmIndex> = LazyLock::new(|| {
    let catalog: NlmCatalog =
        serde_json::from_str(include_str!("../../../lib/data/journal-iso.json")).expect("NLM data");
    let mut index = NlmIndex {
        by_issn: HashMap::new(),
        by_title: HashMap::new(),
        records: Vec::with_capacity(catalog.records.len()),
    };
    for (value, nlm_id, title, print, electronic) in catalog.records {
        let name = comparison_title(&title);
        let print_issn = (!print.is_empty()).then_some(print);
        let electronic_issn = (!electronic.is_empty()).then_some(electronic);
        index.records.push(NlmJournal {
            title,
            print_issn,
            electronic_issn,
            nlm: NlmAbbreviation {
                value,
                nlm_id,
                snapshot: catalog.snapshot.clone(),
            },
        });
        let position = index.records.len() - 1;
        NlmIndex::insert(
            &mut index.by_title,
            name,
            &index.records,
            position,
            |item| &item.nlm.nlm_id,
        );
        let item = &index.records[position];
        for issn in [&item.print_issn, &item.electronic_issn]
            .into_iter()
            .flatten()
        {
            NlmIndex::insert(
                &mut index.by_issn,
                issn.clone(),
                &index.records,
                position,
                |item| &item.nlm.value,
            );
        }
    }
    index
});

pub(super) fn nlm_by_issn(issn: &str) -> Option<&'static NlmJournal> {
    let index = (*NLM.by_issn.get(issn)?)?;
    NLM.records.get(index)
}

pub(super) fn nlm_by_title(title: &str) -> Option<&'static NlmJournal> {
    let index = (*NLM.by_title.get(&comparison_title(title))?)?;
    NLM.records.get(index)
}

static ISO: LazyLock<HashMap<String, String>> = LazyLock::new(|| {
    let abbreviations: serde_json::Map<String, serde_json::Value> =
        serde_json::from_str(include_str!("../../../lib/data/journal-iso4.json"))
            .expect("ISO 4 data");
    abbreviations
        .into_iter()
        .map(|(title, value)| {
            (
                iso_title(&title),
                value.as_str().expect("ISO 4 name").to_owned(),
            )
        })
        .collect()
});

fn find_iso(title: &str, issns: &[&str]) -> Option<JournalIso> {
    let key = iso_title(title);
    if key == "acta physica sinica" && issns.contains(&"1000-3290") {
        return Some(JournalIso {
            value: "Acta Phys. Sin.".to_owned(),
            source: "期刊官网",
            url: "https://wulixb.iphy.ac.cn/en/article/doi/10.7498/aps.72.20221759",
        });
    }
    if let Some(value) = ISO.get(&key) {
        return Some(JournalIso {
            value: value.clone(),
            source: "JabRef 缩写表",
            url: "https://github.com/JabRef/abbrv.jabref.org/tree/17104778470d26f89e96dc308a439864c1a99f02/journals",
        });
    }
    let word = ARTICLES.replace(title.trim(), "");
    SINGLE_WORD.is_match(&word).then(|| JournalIso {
        value: word.into_owned(),
        source: "ISO 4 · 单词刊名",
        url: "https://www.issn.org/wp-content/uploads/2021/09/ISSNManual_ENG2015_23-01-2015.pdf",
    })
}

#[derive(Deserialize)]
struct XinruiCatalog {
    year: u16,
    subjects: Vec<String>,
    records: Vec<Vec<serde_json::Value>>,
}

struct XinruiIndex {
    year: u16,
    by_issn: HashMap<String, Vec<(String, JournalZone)>>,
}

static XINRUI: LazyLock<XinruiIndex> = LazyLock::new(|| {
    let catalog: XinruiCatalog =
        serde_json::from_str(include_str!("../../../lib/data/xinrui-2026.json"))
            .expect("Xinrui data");
    let mut by_issn: HashMap<String, Vec<_>> = HashMap::new();
    for record in catalog.records {
        let [title, subject, zone, issns @ ..] = record.as_slice() else {
            continue;
        };
        let (Some(title), Some(subject), Some(zone)) =
            (title.as_str(), subject.as_u64(), zone.as_u64())
        else {
            continue;
        };
        let Some(category) = catalog.subjects.get(subject as usize) else {
            continue;
        };
        let name = comparison_title(title);
        let rank = JournalZone {
            category: category.clone(),
            zone: format!("{zone}区"),
        };
        for issn in issns.iter().filter_map(|value| value.as_str()) {
            by_issn
                .entry(issn.to_owned())
                .or_default()
                .push((name.clone(), rank.clone()));
        }
    }
    XinruiIndex {
        year: catalog.year,
        by_issn,
    }
});

fn find_xinrui(title: &str, issns: &[&str]) -> Option<XinruiRanking> {
    let name = comparison_title(title);
    // The public workbook has shifted ISSNs on these rows. The linked records are authoritative.
    let verified = [
        (
            "lancet",
            ["0140-6736", "1474-547X"],
            "https://www.xr-scholar.com/Journals/j-p289ynw4",
        ),
        (
            "lancetoncology",
            ["1470-2045", "1474-5488"],
            "https://www.xr-scholar.com/Journals/j-g2oeo0yj",
        ),
    ];
    if let Some((_, _, url)) = verified
        .iter()
        .find(|(title, ids, _)| *title == name && ids.iter().any(|issn| issns.contains(issn)))
    {
        return Some(XinruiRanking {
            year: 2026,
            zones: vec![JournalZone {
                category: "医学".to_owned(),
                zone: "1区".to_owned(),
            }],
            url: Some(url),
        });
    }
    let mut zones = Vec::new();
    for issn in issns {
        for (item_title, rank) in XINRUI.by_issn.get(*issn).into_iter().flatten() {
            if *item_title == name && !zones.contains(rank) {
                zones.push(rank.clone());
            }
        }
    }
    (!zones.is_empty()).then_some(XinruiRanking {
        year: XINRUI.year,
        zones,
        url: None,
    })
}

pub(super) fn metadata(title: &str, issns: &[&str]) -> Metadata {
    Metadata {
        iso: find_iso(title, issns),
        nlm: issns
            .iter()
            .find_map(|issn| nlm_by_issn(issn).map(|item| item.nlm.clone())),
        xinrui: find_xinrui(title, issns),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn iso4_preserves_single_word_titles_and_periods() {
        assert_eq!(
            metadata("Optimization", &[]).iso.unwrap().value,
            "Optimization"
        );
        assert_eq!(
            metadata("Acta Physica Sinica", &["1000-3290"])
                .iso
                .unwrap()
                .value,
            "Acta Phys. Sin."
        );
        assert_eq!(
            metadata("Journal of the American Chemical Society", &[])
                .iso
                .unwrap()
                .value,
            "J. Am. Chem. Soc."
        );
    }

    #[test]
    fn xinrui_checks_the_title_as_well_as_the_issn() {
        let rank = metadata("The Lancet", &["0140-6736"]).xinrui.unwrap();
        assert_eq!(rank.year, 2026);
        assert_eq!(rank.zones[0].zone, "1区");
        assert!(metadata("Nature", &["0140-6736"]).xinrui.is_none());
    }
}
