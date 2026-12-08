//! The connection status the person sees, and how a failure maps onto it.
//!
//! Design lesson 5: a wrong credential says so. It is never shown as a generic "offline".

use serde::Serialize;

/// The connection to Home Assistant, as the person should see it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Status {
    /// No server address has been entered yet.
    NotSetUp,
    /// Nobody is signed in, or Home Assistant refused the login (wrong, expired or revoked).
    SignedOut,
    /// Trying to connect.
    Connecting,
    /// The server could not be reached.
    Unreachable,
    /// The server (or the tunnel in front of it) refused the client certificate.
    CertificateRefused,
    /// Signed in and ready.
    Connected,
}

/// Why a connection attempt failed. Expected failures are values, not panics.
#[derive(Debug, thiserror::Error, Clone, PartialEq, Eq)]
pub enum ConnectError {
    /// Home Assistant refused the credential (`auth_invalid`, or `invalid_grant` on refresh).
    #[error("Home Assistant refused the sign-in")]
    SignedOut,
    /// A TLS alert about the client certificate, or the tunnel's 403 before the upgrade.
    #[error("the server refused the client certificate")]
    CertificateRefused,
    /// No answer, a refused connection, a DNS failure or a timeout.
    #[error("the server could not be reached")]
    Unreachable,
    /// The server answered something this client does not understand.
    #[error("unexpected answer from the server: {0}")]
    Protocol(String),
}

impl ConnectError {
    /// The status to show for this failure.
    pub fn status(&self) -> Status {
        match self {
            Self::SignedOut => Status::SignedOut,
            Self::CertificateRefused => Status::CertificateRefused,
            Self::Unreachable | Self::Protocol(_) => Status::Unreachable,
        }
    }

    /// When several addresses were tried, the most useful failure to show. A refused login
    /// matters more than a refused certificate, which matters more than "unreachable": the
    /// home address is often unreachable away from home, and that hides nothing.
    pub fn most_informative(self, other: Self) -> Self {
        fn rank(e: &ConnectError) -> u8 {
            match e {
                ConnectError::SignedOut => 3,
                ConnectError::CertificateRefused => 2,
                ConnectError::Protocol(_) => 1,
                ConnectError::Unreachable => 0,
            }
        }
        if rank(&other) > rank(&self) {
            other
        } else {
            self
        }
    }
}

/// Classify a WebSocket connect error.
pub(crate) fn classify_ws(err: &tokio_tungstenite::tungstenite::Error) -> ConnectError {
    use tokio_tungstenite::tungstenite::Error as E;
    match err {
        // Cloudflare's WAF answers the upgrade request with 403 when no valid client
        // certificate came with it. Home Assistant itself never answers the upgrade with 403.
        E::Http(resp) if resp.status().as_u16() == 403 => ConnectError::CertificateRefused,
        E::Http(resp) => ConnectError::Protocol(format!("HTTP {}", resp.status().as_u16())),
        E::Tls(_) => ConnectError::CertificateRefused,
        E::Io(io) if is_certificate_alert(io) => ConnectError::CertificateRefused,
        _ => ConnectError::Unreachable,
    }
}

/// True when an I/O error carries a TLS alert about the client's certificate.
pub(crate) fn is_certificate_alert(io: &std::io::Error) -> bool {
    use rustls::AlertDescription as A;
    let Some(inner) = io.get_ref() else {
        return false;
    };
    match inner.downcast_ref::<rustls::Error>() {
        Some(rustls::Error::AlertReceived(alert)) => matches!(
            alert,
            A::CertificateRequired
                | A::BadCertificate
                | A::UnsupportedCertificate
                | A::CertificateRevoked
                | A::CertificateExpired
                | A::CertificateUnknown
                | A::UnknownCA
                | A::AccessDenied
                | A::HandshakeFailure
        ),
        _ => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_refused_login_outranks_everything() {
        let e = ConnectError::Unreachable.most_informative(ConnectError::SignedOut);
        assert_eq!(e, ConnectError::SignedOut);
        let e = ConnectError::SignedOut.most_informative(ConnectError::CertificateRefused);
        assert_eq!(e, ConnectError::SignedOut);
        let e = ConnectError::Unreachable.most_informative(ConnectError::CertificateRefused);
        assert_eq!(e.status(), Status::CertificateRefused);
    }

    #[test]
    fn status_names_are_snake_case() {
        let s = serde_json::to_string(&Status::CertificateRefused).unwrap_or_default();
        assert_eq!(s, "\"certificate_refused\"");
    }

    #[test]
    fn a_certificate_alert_is_recognised() {
        let io = std::io::Error::other(rustls::Error::AlertReceived(
            rustls::AlertDescription::CertificateRequired,
        ));
        assert!(is_certificate_alert(&io));
        let io = std::io::Error::other("connection reset");
        assert!(!is_certificate_alert(&io));
    }
}
