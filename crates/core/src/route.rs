//! The routes the app may read through ingress. Anything else is refused before a request is
//! made, so a bug in the window (or a page that talks it into something) cannot reach a form
//! or a route the app has no business with.

/// Which core routes the app may read. The defaults are the read-only pages in the core's
/// surfaces research (8 December 2026), their planned JSON twins, and the plugin UI catalogue.
#[derive(Debug, Clone)]
pub struct AllowList {
    /// Paths allowed exactly, and with `.json` added (`/health`, `/health.json`).
    pub exact: Vec<String>,
    /// Path prefixes, each ending in `/` (`/turn/` allows `/turn/<id>` and `/turn/<id>.json`).
    pub prefixes: Vec<String>,
    /// Paths refused even inside an allowed prefix: the core's POST forms.
    pub denied: Vec<String>,
}

/// The longest route accepted.
pub const MAX_ROUTE_LEN: usize = 512;

impl Default for AllowList {
    fn default() -> Self {
        let s = |v: &[&str]| v.iter().map(|p| (*p).to_owned()).collect();
        Self {
            exact: s(&[
                "/",
                "/gaps",
                "/evals",
                "/evals/case",
                "/health",
                "/approvals",
                "/candidates",
                "/budget",
                "/memory",
                "/proposals",
                "/plugins",
                "/changelog",
            ]),
            prefixes: s(&[
                "/turn/",
                "/approvals/",
                "/candidates/",
                "/memory/",
                "/proposals/",
                "/plugins/",
                "/api/v1/",
                "/ui/v1/",
            ]),
            denied: s(&[
                "/approvals/decide",
                "/safe-mode/exit",
                "/candidates/draft",
                "/candidates/decide",
                "/candidates/edit",
            ]),
        }
    }
}

impl AllowList {
    /// The route to request, or `None` when it is refused. A route is a path on the core,
    /// starting with `/`, with an optional query (`/evals/case?id=x`). No fragment, no `..`,
    /// no encoded separators, no backslashes, no control characters.
    pub fn check(&self, route: &str) -> Option<String> {
        if route.len() > MAX_ROUTE_LEN
            || !route.starts_with('/')
            || route.starts_with("//")
            || route.contains(['#', '\\'])
            || route.chars().any(|c| c.is_control() || c == ' ')
        {
            return None;
        }
        let path = route.split_once('?').map_or(route, |(p, _)| p);
        let lower = path.to_ascii_lowercase();
        if lower.contains("%2e")
            || lower.contains("%2f")
            || lower.contains("%5c")
            || path.contains("//")
            || path.split('/').any(|seg| seg == "." || seg == "..")
        {
            return None;
        }
        let bare = path.strip_suffix(".json").unwrap_or(path);
        if self
            .denied
            .iter()
            .any(|d| bare == d || bare.starts_with(&format!("{d}/")))
        {
            return None;
        }
        // A form's path ends in one of these whatever its prefix (`/candidates/<seq>/edit`).
        if ["/decide", "/draft", "/edit", "/exit"]
            .iter()
            .any(|tail| bare.ends_with(tail))
        {
            return None;
        }
        let allowed = self.exact.iter().any(|e| path == e || bare == e)
            || self
                .prefixes
                .iter()
                .any(|p| path.starts_with(p.as_str()) && path.len() > p.len());
        allowed.then(|| route.to_owned())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn read_only_pages_and_their_twins_are_allowed() {
        let a = AllowList::default();
        for ok in [
            "/",
            "/health",
            "/health.json",
            "/approvals",
            "/approvals.json",
            "/approvals/AB12",
            "/approvals/AB12.json",
            "/turn/0af3",
            "/turn/0af3.json",
            "/evals/case?id=lights.on",
            "/api/v1/turns?before=1700000000000",
            "/ui/v1/catalog",
            "/ui/v1/view/shopping/0123456789abcdef/list",
        ] {
            assert_eq!(a.check(ok).as_deref(), Some(ok), "{ok}");
        }
    }

    #[test]
    fn forms_and_odd_paths_are_refused() {
        let a = AllowList::default();
        for bad in [
            "",
            "health",
            "//evil.example/x",
            "/approvals/decide",
            "/approvals/decide.json",
            "/safe-mode/exit",
            "/candidates/7/edit",
            "/candidates/draft",
            "/turn/",
            "/ui/v1/../../api/config",
            "/ui/v1/%2e%2e/x",
            "/ui/v1/a%2Fb",
            "/turn/a\\b",
            "/health#x",
            "/health\n",
            "/config",
            "/api/hassio/addons",
        ] {
            assert_eq!(a.check(bad), None, "{bad:?}");
        }
        assert_eq!(a.check(&format!("/turn/{}", "a".repeat(600))), None);
    }
}
