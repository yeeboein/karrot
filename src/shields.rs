//! What Karrot blocks and rewrites. No windows or web views here, so it can be tested.

use std::sync::OnceLock;

use url::Url;

use crate::lists;

/// What kind of thing is being asked for.
#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Kind {
    Page,
    Other,
}

#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Verdict {
    Allow,
    Ad,
    Tracker,
    LocalNetwork,
}

fn in_list(host: &str, list: &[&str]) -> bool {
    list.iter().any(|d| host == *d || host.strip_suffix(d).is_some_and(|rest| rest.ends_with('.')))
}

/// Google's own domains, including country ones such as google.de and google.co.uk.
pub fn is_google(host: &str) -> bool {
    let host = host.trim_end_matches('.');
    if in_list(host, lists::GOOGLE) {
        return true;
    }
    let labels: Vec<&str> = host.split('.').collect();
    let n = labels.len();
    if n >= 1 && labels[n - 1] == "google" {
        return true;
    }
    let country = |s: &str| s.len() == 2 && s.chars().all(|c| c.is_ascii_lowercase());
    (n >= 2 && labels[n - 2] == "google" && (labels[n - 1] == "com" || country(labels[n - 1])))
        || (n >= 3 && labels[n - 3] == "google" && matches!(labels[n - 2], "com" | "co") && country(labels[n - 1]))
}

fn is_google_tracking(url: &Url) -> bool {
    let host = url.host_str().unwrap_or("");
    if in_list(host, lists::GOOGLE_TRACKING) {
        return true;
    }
    let path = url.path();
    const STARTS: &[&str] = &["/gen_204", "/client_204", "/ptracking", "/pagead/", "/pcs/activeview", "/ads/", "/api/stats/", "/youtubei/v1/log_event", "/csi_"];
    is_google(host) && (path == "/log" || path.starts_with("/log/") || path == "/csi" || STARTS.iter().any(|s| path.starts_with(s)))
}

/// The "site" two addresses must share to count as the same one. A short list of
/// two-part endings is used, so it is a good guess rather than exact.
pub fn site_of(host: &str) -> String {
    if host.parse::<std::net::IpAddr>().is_ok() {
        return host.to_string();
    }
    let labels: Vec<&str> = host.trim_end_matches('.').split('.').collect();
    let n = labels.len();
    if n <= 2 {
        return labels.join(".");
    }
    let two_part = matches!(labels[n - 2], "co" | "com" | "org" | "net" | "gov" | "ac" | "edu") && labels[n - 1].len() == 2
        || matches!(format!("{}.{}", labels[n - 2], labels[n - 1]).as_str(), "github.io" | "gitlab.io" | "pages.dev" | "vercel.app" | "netlify.app");
    labels[n - if two_part { 3 } else { 2 }..].join(".")
}

pub fn is_local(url: &Url) -> bool {
    match url.host() {
        Some(url::Host::Ipv4(ip)) => ip.is_loopback() || ip.is_private() || ip.is_link_local() || ip.is_unspecified(),
        Some(url::Host::Ipv6(ip)) => ip.is_loopback() || ip.is_unspecified() || (ip.segments()[0] & 0xfe00) == 0xfc00 || (ip.segments()[0] & 0xffc0) == 0xfe80,
        Some(url::Host::Domain(d)) => d == "localhost" || d.ends_with(".localhost") || d.ends_with(".local"),
        None => false,
    }
}

/// Decides about one request. `top` is the address of the page the tab is on.
/// `shields` off allows ads, trackers and Google, but never the local network.
pub fn decide(address: &str, kind: Kind, top: &str, shields: bool) -> Verdict {
    let Ok(url) = Url::parse(address) else { return Verdict::Allow };
    if !matches!(url.scheme(), "http" | "https" | "ws" | "wss") || kind == Kind::Page {
        return Verdict::Allow;
    }
    let host = url.host_str().unwrap_or("").to_string();
    let top_url = Url::parse(top).ok().filter(|u| matches!(u.scheme(), "http" | "https"));
    let top_host = top_url.as_ref().and_then(|u| u.host_str()).unwrap_or("").to_string();

    // Websites may not look around this computer or the home network.
    if is_local(&url) && !top_url.as_ref().is_some_and(is_local) {
        return Verdict::LocalNetwork;
    }
    if !shields {
        return Verdict::Allow;
    }
    // Google loads on Google pages you open, without its tracking, and nowhere else.
    if is_google(&host) {
        if !is_google(&top_host) {
            return Verdict::Tracker;
        }
        if top_host != "accounts.google.com" && is_google_tracking(&url) {
            return Verdict::Tracker;
        }
    }
    if top_host.is_empty() || site_of(&host) == site_of(&top_host) {
        return Verdict::Allow;
    }
    if in_list(&host, lists::ADS) {
        Verdict::Ad
    } else if in_list(&host, lists::TRACKERS) {
        Verdict::Tracker
    } else {
        Verdict::Allow
    }
}

fn tracking_params() -> &'static (Vec<&'static str>, Vec<&'static str>) {
    static SPLIT: OnceLock<(Vec<&str>, Vec<&str>)> = OnceLock::new();
    SPLIT.get_or_init(|| {
        let prefixes = lists::TRACKING_PARAMS.iter().filter_map(|p| p.strip_suffix('*')).collect();
        let exact = lists::TRACKING_PARAMS.iter().copied().filter(|p| !p.ends_with('*')).collect();
        (exact, prefixes)
    })
}

/// A safer form of a page address, if it needs one: HTTPS instead of HTTP (except on
/// this computer and home network), without known tracking parameters.
pub fn safer_page(address: &str) -> Option<String> {
    let mut url = Url::parse(address).ok()?;
    if !matches!(url.scheme(), "http" | "https") {
        return None;
    }
    let mut changed = false;
    if url.scheme() == "http" && !is_local(&url) && url.set_scheme("https").is_ok() {
        changed = true;
    }
    if let Some(query) = url.query() {
        let (exact, prefixes) = tracking_params();
        // The kept parts are left exactly as they were written.
        let all: Vec<&str> = query.split('&').collect();
        let kept: Vec<&str> = all
            .iter()
            .copied()
            .filter(|part| {
                let name = part.split('=').next().unwrap_or("").to_ascii_lowercase();
                !exact.contains(&name.as_str()) && !prefixes.iter().any(|p| name.starts_with(p))
            })
            .collect();
        if kept.len() != all.len() {
            let joined = kept.join("&");
            url.set_query(if joined.is_empty() { None } else { Some(&joined) });
            changed = true;
        }
    }
    changed.then(|| url.into())
}

#[cfg(test)]
mod tests {
    use super::*;

    const SITE: &str = "https://news.example.com/story";

    #[test]
    fn google_is_recognised_without_lookalikes() {
        for host in ["google.com", "www.google.co.uk", "google.de", "fonts.gstatic.com", "i.ytimg.com", "dns.google"] {
            assert!(is_google(host), "{host}");
        }
        for host in ["notgoogle.com", "google.com.evil.example", "google.evil.com", "mygoogleapis.com", "example.com"] {
            assert!(!is_google(host), "{host}");
        }
    }

    #[test]
    fn ads_trackers_and_google_are_blocked_inside_other_sites() {
        let run = |url: &str| decide(url, Kind::Other, SITE, true);
        assert_eq!(run("https://ad.doubleclick.net/x"), Verdict::Tracker);
        assert_eq!(run("https://fonts.googleapis.com/css"), Verdict::Tracker);
        assert_eq!(run("https://www.youtube.com/embed/a"), Verdict::Tracker);
        assert_eq!(run("https://cdn.taboola.com/a.js"), Verdict::Ad);
        assert_eq!(run("https://static.example.com/a.js"), Verdict::Allow);
        assert_eq!(run("https://other.org/a.js"), Verdict::Allow);
        assert_eq!(decide("https://cdn.taboola.com/a.js", Kind::Other, SITE, false), Verdict::Allow);
        assert_eq!(decide("https://www.google.com/", Kind::Page, SITE, true), Verdict::Allow);
    }

    #[test]
    fn google_pages_work_without_their_tracking() {
        let search = "https://www.google.com/search?q=a";
        let run = |url: &str| decide(url, Kind::Other, search, true);
        assert_eq!(run("https://www.gstatic.com/a.js"), Verdict::Allow);
        assert_eq!(run("https://www.google.com/gen_204?a=1"), Verdict::Tracker);
        assert_eq!(run("https://play.google.com/log?x=1"), Verdict::Tracker);
        assert_eq!(run("https://www.google-analytics.com/collect"), Verdict::Tracker);
        assert_eq!(decide("https://play.google.com/log", Kind::Other, "https://accounts.google.com/x", true), Verdict::Allow);
    }

    #[test]
    fn websites_cannot_reach_the_local_network() {
        for url in ["http://127.0.0.1:8080/", "http://192.168.1.1/", "http://[::1]/", "http://localhost:3000/", "http://printer.local/", "http://10.0.0.5/"] {
            assert_eq!(decide(url, Kind::Other, SITE, false), Verdict::LocalNetwork, "{url}");
        }
        assert_eq!(decide("http://localhost:3000/a.js", Kind::Other, "http://localhost:3000/", true), Verdict::Allow);
    }

    #[test]
    fn pages_use_https_and_lose_tracking_parameters() {
        assert_eq!(safer_page("http://example.com/a").unwrap(), "https://example.com/a");
        assert_eq!(safer_page("https://example.com/?q=a%20b&utm_source=x&fbclid=1&n=2").unwrap(), "https://example.com/?q=a%20b&n=2");
        assert_eq!(safer_page("https://example.com/?utm_medium=x").unwrap(), "https://example.com/");
        assert!(safer_page("https://example.com/?q=1").is_none());
        assert!(safer_page("http://localhost:3000/").is_none());
        assert!(safer_page("about:blank").is_none());
    }
}
