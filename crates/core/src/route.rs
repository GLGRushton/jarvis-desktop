//! The routes the app may read through ingress, and the one it may post to. Anything else is
//! refused before a request is made, so a bug in the window (or a page that talks it into
//! something) cannot reach a form or a route the app has no business with.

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
    /// The only paths the app may POST to, matched exactly, with no query and no `.json`
    /// (decision D100): a tap on a plugin screen, `/ui/v1/act` (card D-8). Kept apart from the
    /// read rules so that allowing a prefix to be read never allows anything under it to be
    /// posted.
    pub post: Vec<String>,
}

/// The one route a plugin screen's tap is posted to (the core's card W-07).
pub const ACT_ROUTE: &str = "/ui/v1/act";
/// Where the core proxies a plugin screen's pictures (`/ui/v1/image/<plugin>/<commit>/<kind>/<id>`).
pub const IMAGE_PREFIX: &str = "/ui/v1/image/";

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
            post: s(&[ACT_ROUTE]),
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

    /// The route to POST to, or `None` when it is refused: only a path in [`Self::post`],
    /// exactly as written there (no query, no suffix, no other spelling).
    pub fn check_post(&self, route: &str) -> Option<String> {
        self.post
            .iter()
            .any(|p| p == route)
            .then(|| route.to_owned())
    }

    /// The route of one of a plugin screen's pictures, or `None`: it must be readable and under
    /// [`IMAGE_PREFIX`], with no query.
    pub fn check_image(&self, route: &str) -> Option<String> {
        let rest = route.strip_prefix(IMAGE_PREFIX)?;
        if rest.is_empty() || route.contains('?') {
            return None;
        }
        self.check(route)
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

    #[test]
    fn only_the_act_route_may_be_posted_to() {
        let a = AllowList::default();
        assert_eq!(a.check_post("/ui/v1/act").as_deref(), Some("/ui/v1/act"));
        for bad in [
            "",
            "/",
            "ui/v1/act",
            "/ui/v1/act/",
            "/ui/v1/act.json",
            "/ui/v1/act?x=1",
            "/ui/v1/act#x",
            "/UI/V1/ACT",
            "/ui/v1/act/../catalog",
            "/ui/v1/%61ct",
            "//ui/v1/act",
            "/ui/v1/catalog",
            "/ui/v1/view/shopping/0123456789abcdef/list",
            "/api/v1/turns",
            "/approvals/decide",
            "/safe-mode/exit",
            "/candidates/draft",
            "/health",
        ] {
            assert_eq!(a.check_post(bad), None, "{bad:?}");
        }
    }

    #[test]
    fn reading_a_route_never_allows_posting_to_it() {
        let a = AllowList::default();
        for read in [
            "/ui/v1/catalog",
            "/api/v1/health",
            "/health",
            "/approvals/AB12",
        ] {
            assert!(a.check(read).is_some(), "{read}");
            assert_eq!(a.check_post(read), None, "{read}");
        }
        // And the act route is not something to GET either way: it is posted to only.
        assert_eq!(a.post, vec![ACT_ROUTE.to_owned()]);
    }

    #[test]
    fn pictures_come_only_from_the_image_proxy() {
        let a = AllowList::default();
        let ok = "/ui/v1/image/media/0123456789abcdef0123456789abcdef01234567/asset/cover";
        assert_eq!(a.check_image(ok).as_deref(), Some(ok));
        for bad in [
            "/ui/v1/image/",
            "/ui/v1/catalog",
            "/ui/v1/view/media/0123/player",
            "/ui/v1/image/media/0123/asset/cover?size=big",
            "/ui/v1/image/../catalog",
            "/ui/v1/image/media/0123/entity/%2e%2e",
            "/api/v1/health",
        ] {
            assert_eq!(a.check_image(bad), None, "{bad:?}");
        }
    }
}
