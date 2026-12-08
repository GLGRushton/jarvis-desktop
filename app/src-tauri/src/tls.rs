//! The client certificate for the tunnel, from the Windows user certificate store.
//!
//! The private key stays in the store: rustls-cng signs with it through CNG, so it never touches
//! disk or this process's memory. Away from home the tunnel's WAF rule refuses a connection that
//! does not present it.

use std::sync::Arc;

use rustls::client::ResolvesClientCert;

/// A resolver for the certificate with this SHA-1 thumbprint (hex, spaces allowed), or `None` when
/// no thumbprint is set. An error says why the certificate could not be used.
#[cfg(windows)]
pub fn client_certificate(
    thumbprint: Option<&str>,
) -> Result<Option<Arc<dyn ResolvesClientCert>>, String> {
    let Some(thumbprint) = thumbprint else {
        return Ok(None);
    };
    windows_store::resolver(thumbprint).map(Some)
}

#[cfg(not(windows))]
pub fn client_certificate(
    thumbprint: Option<&str>,
) -> Result<Option<Arc<dyn ResolvesClientCert>>, String> {
    match thumbprint {
        None => Ok(None),
        Some(_) => Err("client certificates are read from the Windows certificate store".into()),
    }
}

#[cfg_attr(not(windows), allow(dead_code))]
/// Parse a thumbprint as Windows shows it ("ab 12 ..." or "AB12...").
pub fn parse_thumbprint(text: &str) -> Option<Vec<u8>> {
    let hex: String = text
        .chars()
        .filter(|c| !c.is_whitespace() && *c != ':')
        .collect();
    if hex.len() != 40 {
        return None;
    }
    (0..20)
        .map(|i| u8::from_str_radix(hex.get(i * 2..i * 2 + 2)?, 16).ok())
        .collect()
}

#[cfg(windows)]
mod windows_store {
    use std::sync::Arc;

    use rustls::client::ResolvesClientCert;
    use rustls::pki_types::CertificateDer;
    use rustls::sign::CertifiedKey;
    use rustls::SignatureScheme;
    use rustls_cng::signer::CngSigningKey;
    use rustls_cng::store::{CertStore, CertStoreType};

    #[derive(Debug)]
    struct StoreCert {
        key: Arc<CertifiedKey>,
        signer: CngSigningKey,
    }

    impl ResolvesClientCert for StoreCert {
        fn resolve(
            &self,
            _hints: &[&[u8]],
            offered: &[SignatureScheme],
        ) -> Option<Arc<CertifiedKey>> {
            self.signer
                .supported_schemes()
                .iter()
                .any(|s| offered.contains(s))
                .then(|| self.key.clone())
        }

        fn has_certs(&self) -> bool {
            true
        }
    }

    pub fn resolver(thumbprint: &str) -> Result<Arc<dyn ResolvesClientCert>, String> {
        let hash =
            super::parse_thumbprint(thumbprint).ok_or("the thumbprint is not 40 hex digits")?;
        let store = CertStore::open(CertStoreType::CurrentUser, "my").map_err(|e| e.to_string())?;
        let found = store.find_by_sha1(hash).map_err(|e| e.to_string())?;
        let cert = found
            .first()
            .ok_or("no certificate with that thumbprint in your store")?;
        // Silent: never pop a Windows dialog from a background reconnect.
        let key = cert.acquire_key(true).map_err(|e| e.to_string())?;
        let chain: Vec<CertificateDer<'static>> = cert
            .as_chain_der()
            .map_err(|e| e.to_string())?
            .into_iter()
            .map(CertificateDer::from)
            .collect();
        let signer = CngSigningKey::new(key).map_err(|e| e.to_string())?;
        let key = Arc::new(CertifiedKey::new(chain, Arc::new(signer.clone())));
        Ok(Arc::new(StoreCert { key, signer }))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn thumbprints_parse_as_windows_shows_them() {
        let spaced = "ab 12 cd 34 ef 56 78 90 ab 12 cd 34 ef 56 78 90 ab 12 cd 34";
        let packed = "AB12CD34EF567890AB12CD34EF567890AB12CD34";
        assert_eq!(parse_thumbprint(spaced), parse_thumbprint(packed));
        assert_eq!(parse_thumbprint(packed).map(|v| v.len()), Some(20));
        assert_eq!(parse_thumbprint("abc"), None);
        assert_eq!(
            parse_thumbprint("zz12CD34EF567890AB12CD34EF567890AB12CD34"),
            None
        );
    }
}
