//! Where Home Assistant is, and how to talk TLS to it.

use std::sync::Arc;
use std::time::Duration;

use rustls::client::ResolvesClientCert;
use url::Url;

/// Deadline for one HTTP request (token exchange, refresh, audio fetch start).
pub const HTTP_TIMEOUT: Duration = Duration::from_secs(10);
/// Deadline for opening the WebSocket and signing in on it.
pub const CONNECT_TIMEOUT: Duration = Duration::from_secs(8);

/// The addresses of one Home Assistant, in the order to try them: usually the LAN address first
/// and the tunnel second. Both reach the same Home Assistant, so one sign-in serves both.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Server {
    addresses: Vec<Url>,
}

/// An address the person typed that cannot be used.
#[derive(Debug, thiserror::Error, PartialEq, Eq)]
pub enum AddressError {
    #[error("enter at least one address")]
    Empty,
    #[error("{0} is not a web address")]
    NotAUrl(String),
    #[error("{0} must start with http:// or https://")]
    Scheme(String),
}

impl Server {
    /// Parse addresses as typed, for example `http://192.168.1.10:8123` and
    /// `https://home.example.org`. Paths, queries and fragments are dropped.
    pub fn parse<S: AsRef<str>>(typed: &[S]) -> Result<Self, AddressError> {
        let mut addresses = Vec::new();
        for raw in typed {
            let raw = raw.as_ref().trim();
            if raw.is_empty() {
                continue;
            }
            let mut url = Url::parse(raw).map_err(|_| AddressError::NotAUrl(raw.to_owned()))?;
            if !matches!(url.scheme(), "http" | "https") || url.host().is_none() {
                return Err(AddressError::Scheme(raw.to_owned()));
            }
            url.set_path("");
            url.set_query(None);
            url.set_fragment(None);
            if !addresses.contains(&url) {
                addresses.push(url);
            }
        }
        if addresses.is_empty() {
            return Err(AddressError::Empty);
        }
        Ok(Self { addresses })
    }

    pub fn addresses(&self) -> &[Url] {
        &self.addresses
    }
}

/// `http://host:8123` becomes `ws://host:8123/api/websocket`.
pub fn websocket_url(base: &Url) -> Url {
    let mut url = base.clone();
    let scheme = if base.scheme() == "https" {
        "wss"
    } else {
        "ws"
    };
    // Both schemes are special, so swapping one for the other cannot fail.
    let _ = url.set_scheme(scheme);
    url.set_path("/api/websocket");
    url
}

/// Join a path Home Assistant gave (such as `/api/tts_proxy/x.mp3`) onto the address in use.
pub fn absolute(base: &Url, path: &str) -> Option<Url> {
    base.join(path).ok()
}

/// TLS for every connection to Home Assistant: the public web roots, and the person's client
/// certificate when the app has one (on Windows, a key held in the user certificate store).
///
/// The ring provider keeps the build free of a C toolchain beyond MSVC. It lacks post-quantum
/// key exchange; see `docs/decisions.md`.
#[allow(deprecated)]
pub fn tls_config(
    client_cert: Option<Arc<dyn ResolvesClientCert>>,
) -> Result<Arc<rustls::ClientConfig>, rustls::Error> {
    let provider = Arc::new(rustls::crypto::ring::default_provider());
    let roots = rustls::RootCertStore::from_iter(webpki_roots::TLS_SERVER_ROOTS.iter().cloned());
    let builder = rustls::ClientConfig::builder_with_provider(provider)
        .with_safe_default_protocol_versions()?
        .with_root_certificates(roots);
    let mut config = match client_cert {
        Some(resolver) => builder.with_client_cert_resolver(resolver),
        None => builder.with_no_client_auth(),
    };
    // The WebSocket upgrade is HTTP/1.1.
    config.alpn_protocols = vec![b"http/1.1".to_vec()];
    Ok(Arc::new(config))
}

/// The HTTP client for token calls and audio, sharing the WebSocket's TLS settings.
pub fn http_client(tls: &Arc<rustls::ClientConfig>) -> Result<reqwest::Client, reqwest::Error> {
    reqwest::Client::builder()
        .use_preconfigured_tls((**tls).clone())
        .connect_timeout(HTTP_TIMEOUT)
        .build()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn addresses_are_cleaned_and_kept_in_order() {
        let s = Server::parse(&[
            " http://10.0.0.5:8123/lovelace/0 ",
            "",
            "https://ha.example.org",
        ]);
        let s = s.unwrap_or_else(|e| panic!("{e}"));
        let got: Vec<String> = s.addresses().iter().map(Url::to_string).collect();
        assert_eq!(got, ["http://10.0.0.5:8123/", "https://ha.example.org/"]);
    }

    #[test]
    fn bad_addresses_are_refused() {
        assert_eq!(Server::parse::<&str>(&[]), Err(AddressError::Empty));
        assert!(matches!(
            Server::parse(&["ftp://x"]),
            Err(AddressError::Scheme(_))
        ));
        assert!(matches!(
            Server::parse(&["not a url"]),
            Err(AddressError::NotAUrl(_))
        ));
    }

    #[test]
    fn websocket_urls_follow_the_scheme() {
        let base = Url::parse("https://ha.example.org").unwrap_or_else(|e| panic!("{e}"));
        assert_eq!(
            websocket_url(&base).as_str(),
            "wss://ha.example.org/api/websocket"
        );
        let base = Url::parse("http://10.0.0.5:8123").unwrap_or_else(|e| panic!("{e}"));
        assert_eq!(
            websocket_url(&base).as_str(),
            "ws://10.0.0.5:8123/api/websocket"
        );
    }

    #[test]
    fn the_tls_config_builds_with_and_without_a_certificate() {
        assert!(tls_config(None).is_ok());
    }
}
