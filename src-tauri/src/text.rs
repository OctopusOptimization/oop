use regex::Regex;
use std::sync::LazyLock;
use unicode_normalization::UnicodeNormalization;

static TITLE_SEPARATORS: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"[^\p{L}\p{N}]").unwrap());

pub fn normalized_title(value: &str) -> String {
    let lower = value.nfkd().collect::<String>().to_lowercase();
    TITLE_SEPARATORS.replace_all(&lower, "").into_owned()
}
