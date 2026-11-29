use super::model::safe_http;
use reqwest::{
    dns::{Addrs, Name, Resolve, Resolving},
    redirect::Policy,
    Client, RequestBuilder, StatusCode, Url,
};
use serde_json::Value;
use std::{io, net::IpAddr, sync::Arc, time::Duration};

pub type ProviderResult<T> = Result<T, ()>;
const REQUEST_TIMEOUT: Duration = Duration::from_secs(11);
const MAX_BYTES: usize = 8 * 1024 * 1024;

pub fn public_url(value: &str) -> Option<Url> {
    let mut url = safe_http(value)?;
    let host = url.host_str()?.trim_end_matches('.');
    if url.port().is_some()
        || !host.contains('.')
        || host.contains(':')
        || host
            .bytes()
            .all(|byte| byte.is_ascii_digit() || byte == b'.')
        || matches!(
            host.rsplit('.').next()?,
            "localhost" | "local" | "internal" | "invalid" | "example" | "test" | "onion"
        )
    {
        return None;
    }
    url.set_fragment(None);
    Some(url)
}

// A DOI resolver or publisher may redirect to another host. Resolve permitted hostnames to
// public addresses at connection time so a redirect cannot reach local or private services.
struct PublicDns;

fn public_address(address: IpAddr) -> bool {
    match address {
        IpAddr::V4(address) => {
            let [a, b, c, _] = address.octets();
            !(a == 0
                || a == 10
                || a == 127
                || a >= 224
                || (a == 100 && (64..=127).contains(&b))
                || (a == 169 && b == 254)
                || (a == 172 && (16..=31).contains(&b))
                || (a == 192 && (b == 168 || (b == 0 && matches!(c, 0 | 2)) || b == 88 && c == 99))
                || (a == 198 && (matches!(b, 18 | 19) || b == 51 && c == 100))
                || (a == 203 && b == 0 && c == 113))
        }
        IpAddr::V6(address) => {
            let [a, b, _, _, _, _, _, _] = address.segments();
            // Global unicast, excluding documentation and transition/special-use ranges.
            (a & 0xe000 == 0x2000)
                && a != 0x2002
                && a != 0x3fff
                && !(a == 0x2001 && (b <= 0x01ff || b == 0x0db8))
        }
    }
}

impl Resolve for PublicDns {
    fn resolve(&self, name: Name) -> Resolving {
        Box::pin(async move {
            let resolved: Vec<_> = tokio::net::lookup_host((name.as_str(), 0))
                .await?
                .filter(|address| public_address(address.ip()))
                .collect();
            if resolved.is_empty() {
                return Err(
                    io::Error::new(io::ErrorKind::PermissionDenied, "no public address").into(),
                );
            }
            Ok(Box::new(resolved.into_iter()) as Addrs)
        })
    }
}

pub struct Clients {
    pub registry: Client,
    pub doi: Client,
    pub no_redirect: Client,
}

impl Clients {
    pub fn new() -> Result<Self, reqwest::Error> {
        Ok(Self {
            registry: Client::builder()
                .https_only(true)
                .redirect(Policy::limited(5))
                .build()?,
            no_redirect: Client::builder().redirect(Policy::none()).build()?,
            doi: Client::builder()
                .no_proxy()
                .dns_resolver(Arc::new(PublicDns))
                .redirect(Policy::custom(|attempt| {
                    if attempt.previous().len() >= 8 {
                        return attempt.error("too many redirects");
                    }
                    if public_url(attempt.url().as_str()).is_none() {
                        return attempt.error("redirect target is not a public web URL");
                    }
                    attempt.follow()
                }))
                .build()?,
        })
    }
}

pub async fn bytes(request: RequestBuilder) -> ProviderResult<Option<Vec<u8>>> {
    let mut response = request
        .timeout(REQUEST_TIMEOUT)
        .send()
        .await
        .map_err(|_| ())?;
    if matches!(response.status(), StatusCode::NOT_FOUND | StatusCode::GONE) {
        return Ok(None);
    }
    if !response.status().is_success()
        || response
            .content_length()
            .is_some_and(|len| len > MAX_BYTES as u64)
    {
        return Err(());
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| ())? {
        if bytes.len() + chunk.len() > MAX_BYTES {
            return Err(());
        }
        bytes.extend_from_slice(&chunk);
    }
    Ok(Some(bytes))
}

pub async fn json(request: RequestBuilder) -> ProviderResult<Value> {
    match bytes(request).await? {
        Some(body) => serde_json::from_slice(&body).map_err(|_| ()),
        None => Ok(Value::Null),
    }
}

pub fn endpoint(base: &str, segment: &str) -> Url {
    let mut url = Url::parse(base).expect("valid provider base URL");
    url.path_segments_mut()
        .expect("provider URL has a path")
        .pop_if_empty()
        .push(segment);
    url
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reference_urls_and_doi_redirects_reject_local_addresses() {
        for url in [
            "https://127.0.0.1/",
            "http://[::1]",
            "http://example.local/",
            "http://example.com:8080/",
            "https://name:pass@example.com/",
        ] {
            assert!(public_url(url).is_none(), "{url}");
        }
        for ip in [
            "127.0.0.1",
            "10.1.1.1",
            "100.64.0.1",
            "169.254.169.254",
            "192.168.0.1",
            "::1",
            "::ffff:127.0.0.1",
            "fe80::1",
            "2001:db8::1",
        ] {
            assert!(!public_address(ip.parse().unwrap()), "{ip}");
        }
        assert!(public_address("1.1.1.1".parse().unwrap()));
        assert!(public_url("https://www.nature.com/articles/123").is_some());
    }
}
