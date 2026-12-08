//! Why the core's data could not be had. Expected failures are values.

use jarvis_assist::CommandError;

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum CoreError {
    /// Nobody is signed in to Home Assistant, or it refused the sign-in. Never answered from
    /// the cache.
    #[error("signed out")]
    SignedOut,
    /// Home Assistant or the core refused this person: an admin-only panel for a non-admin
    /// (`unauthorized` from `supervisor/ingress/*`), or a 403 from the Supervisor or the core's
    /// `admit()`, such as a household member on an admin route.
    #[error("not allowed")]
    NotAllowed,
    /// Home Assistant answered but the core did not: the app is stopped (502), its ingress is
    /// gone (503), or it is not installed or has no panel for this person.
    #[error("the Jarvis core is not available")]
    CoreUnavailable,
    /// Home Assistant could not be reached, or did not answer in time.
    #[error("Home Assistant cannot be reached")]
    Unreachable,
    /// The app asked for a route outside the allow-list. Nothing was sent.
    #[error("that route is not one the app may read")]
    RouteRefused,
    /// The core has no such route (404), for example a JSON twin it does not serve yet.
    #[error("the core has no such page")]
    NotFound,
    /// Anything else the core answered: another status, a body that is not JSON, or one over
    /// the size cap.
    #[error("unexpected answer from the core: {0}")]
    Protocol(String),
}

impl CoreError {
    /// The short code the window sees.
    pub fn code(&self) -> &'static str {
        match self {
            Self::SignedOut => "signed_out",
            Self::NotAllowed => "not_allowed",
            Self::CoreUnavailable => "core_unavailable",
            Self::Unreachable => "unreachable",
            Self::RouteRefused => "route_refused",
            Self::NotFound => "not_found",
            Self::Protocol(_) => "core_error",
        }
    }

    /// True when the last good copy may be shown instead, marked stale: the house or the core
    /// is down, but the person is still signed in and allowed.
    pub fn may_use_cache(&self) -> bool {
        matches!(self, Self::Unreachable | Self::CoreUnavailable)
    }

    /// From a failed WebSocket command (`supervisor/ingress/*`, `get_panels`).
    pub fn from_command(e: &CommandError) -> Self {
        match e {
            CommandError::SignedOut => Self::SignedOut,
            CommandError::NotConnected | CommandError::Lost | CommandError::Timeout => {
                Self::Unreachable
            }
            CommandError::Failed(ha) if ha.code == "unauthorized" => Self::NotAllowed,
            // `unknown_error` from the Supervisor (app not installed, Supervisor busy) or
            // `unknown_command` (no Supervisor, or a Home Assistant older than 2026.11).
            CommandError::Failed(_) => Self::CoreUnavailable,
        }
    }

    /// From the status of an ingress response that was not a success.
    pub fn from_status(status: u16) -> Self {
        match status {
            401 => Self::SignedOut,
            403 => Self::NotAllowed,
            404 => Self::NotFound,
            502..=504 => Self::CoreUnavailable,
            other => Self::Protocol(format!("HTTP {other}")),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use jarvis_assist::protocol::HaError;

    #[test]
    fn statuses_map_to_what_the_person_should_see() {
        assert_eq!(CoreError::from_status(403), CoreError::NotAllowed);
        assert_eq!(CoreError::from_status(502), CoreError::CoreUnavailable);
        assert_eq!(CoreError::from_status(503), CoreError::CoreUnavailable);
        assert_eq!(CoreError::from_status(404), CoreError::NotFound);
        assert_eq!(CoreError::from_status(500).code(), "core_error");
    }

    #[test]
    fn command_failures_map_too() {
        let failed = |code: &str| {
            CommandError::Failed(HaError {
                code: code.into(),
                message: String::new(),
            })
        };
        assert_eq!(
            CoreError::from_command(&failed("unauthorized")),
            CoreError::NotAllowed
        );
        assert_eq!(
            CoreError::from_command(&failed("unknown_error")),
            CoreError::CoreUnavailable
        );
        assert_eq!(
            CoreError::from_command(&CommandError::SignedOut),
            CoreError::SignedOut
        );
        assert_eq!(
            CoreError::from_command(&CommandError::Timeout),
            CoreError::Unreachable
        );
    }

    #[test]
    fn only_outages_fall_back_to_the_cache() {
        assert!(CoreError::Unreachable.may_use_cache());
        assert!(CoreError::CoreUnavailable.may_use_cache());
        assert!(!CoreError::SignedOut.may_use_cache());
        assert!(!CoreError::NotAllowed.may_use_cache());
        assert!(!CoreError::RouteRefused.may_use_cache());
    }
}
