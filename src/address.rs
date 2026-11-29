//! Turns what is typed in the address bar into a web address or a search.

use url::Url;

use crate::store;

/// Only these may ever be loaded as an address.
pub fn is_allowed(address: &str) -> bool {
    matches!(Url::parse(address), Ok(u) if matches!(u.scheme(), "http" | "https") && u.host_str().is_some())
}

pub fn resolve(input: &str, engine: &str) -> Option<String> {
    let text = input.trim();
    if text.is_empty() {
        return None;
    }
    let search = || {
        let (_, results, word) = store::engine(engine);
        let query: String = url::form_urlencoded::Serializer::new(String::new()).append_pair(word, text).finish();
        Some(format!("{results}?{query}"))
    };
    let lower = text.to_ascii_lowercase();
    if lower.starts_with("http://") || lower.starts_with("https://") {
        return match Url::parse(text) {
            Ok(u) if u.host_str().is_some() => Some(u.into()),
            _ => search(),
        };
    }
    if text.contains(char::is_whitespace) {
        return search();
    }
    let authority = text.split(['/', '?', '#']).next().unwrap_or("");
    if authority.contains('@') {
        return search();
    }
    let host = match authority.split_once(':') {
        Some((host, port)) if port.parse::<u16>().is_ok() => host,
        Some(_) => return search(),
        None => authority,
    };
    let ip = host.parse::<std::net::Ipv4Addr>().is_ok();
    let named = host.rsplit_once('.').is_some_and(|(name, ending)| {
        !name.is_empty() && ending.chars().count() >= 2 && ending.chars().all(char::is_alphabetic)
    });
    if !(host == "localhost" || ip || named) {
        return search();
    }
    // This computer is reached without encryption; everywhere else uses HTTPS.
    let scheme = if host == "localhost" || host.starts_with("127.") { "http" } else { "https" };
    Url::parse(&format!("{scheme}://{text}")).ok().map(String::from).or_else(search)
}

#[cfg(test)]
mod tests {
    use super::*;

    const DDG: &str = "https://duckduckgo.com/?q=";
    fn open(text: &str) -> Option<String> {
        resolve(text, "DuckDuckGo")
    }

    #[test]
    fn addresses_open_and_words_search() {
        assert_eq!(open("example.com").unwrap(), "https://example.com/");
        assert_eq!(open("  http://a.example/x ").unwrap(), "http://a.example/x");
        assert_eq!(open("localhost:3000").unwrap(), "http://localhost:3000/");
        assert_eq!(open("two words").unwrap(), format!("{DDG}two+words"));
        assert_eq!(open("carrot").unwrap(), format!("{DDG}carrot"));
        assert_eq!(resolve("a&b", "Startpage").unwrap(), "https://www.startpage.com/do/search?query=a%26b");
        assert_eq!(resolve("x", "Nonsense").unwrap(), format!("{DDG}x"));
        assert!(open("   ").is_none());
    }

    #[test]
    fn only_web_addresses_can_load() {
        for bad in ["javascript:alert(1)", "file:///c:/windows/win.ini", "data:text/html,x", "user@evil.example"] {
            assert!(open(bad).unwrap().starts_with(DDG), "{bad}");
        }
        assert!(is_allowed("https://example.com/"));
        assert!(!is_allowed("file:///etc/passwd"));
    }
}
