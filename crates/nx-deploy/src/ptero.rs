//! Pterodactyl client API (`/api/client`, keys `ptlc_…`): read and write server
//! files, send console commands. The panel creates missing folders on write.

use crate::{Error, Files, Result};
use std::time::Duration;
use ureq::tls::{RootCerts, TlsConfig, TlsProvider};
use ureq::Agent;

const MAX_FILE: u64 = 256 << 20;
const RETRIES: u32 = 4;

#[derive(Clone)]
pub struct Pterodactyl {
    agent: Agent,
    /// `https://panel.example.com/api/client/servers/<id>`
    base: String,
    token: String,
}

/// Percent-encodes a server path for a query string, keeping `/`.
fn encode(path: &str) -> String {
    let mut out = String::with_capacity(path.len() + 1);
    out.push_str("%2F");
    for b in path.bytes() {
        if b.is_ascii_alphanumeric() || b"-_.~/".contains(&b) {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

type Response = ureq::http::Response<ureq::Body>;

impl Pterodactyl {
    pub fn new(panel: &str, server: &str, token: &str) -> Result<Pterodactyl> {
        let panel = panel.trim().trim_end_matches('/');
        let server = server.trim();
        if !(panel.starts_with("https://") || panel.starts_with("http://")) || panel.len() < 10 {
            return Err(Error::NoServer(panel.to_string()));
        }
        if server.is_empty() || !server.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
            return Err(Error::NoServer(server.to_string()));
        }
        if token.trim().is_empty() {
            return Err(Error::Auth(String::new()));
        }
        let tls = TlsConfig::builder().provider(TlsProvider::NativeTls).root_certs(RootCerts::PlatformVerifier).build();
        let config = Agent::config_builder()
            .http_status_as_error(false)
            .timeout_connect(Some(Duration::from_secs(15)))
            .timeout_global(Some(Duration::from_secs(120)))
            .tls_config(tls)
            .user_agent("UI White")
            .build();
        Ok(Pterodactyl { agent: config.into(), base: format!("{panel}/api/client/servers/{server}"), token: token.trim().to_string() })
    }

    /// One request; waits and retries while the panel says "too many requests".
    fn call(&self, method: &str, path: &str, body: Option<(&str, &[u8])>) -> Result<Response> {
        let url = format!("{}{path}", self.base);
        let auth = format!("Bearer {}", self.token);
        for attempt in 0..=RETRIES {
            let sent = match (method, body) {
                ("POST", Some((kind, bytes))) => self.agent.post(&url).header("Authorization", &auth).header("Accept", "application/json").header("Content-Type", kind).send(bytes),
                _ => self.agent.get(&url).header("Authorization", &auth).header("Accept", "application/json").call(),
            };
            let response = sent.map_err(|e| Error::Network(e.to_string()))?;
            let status = response.status().as_u16();
            if status == 429 && attempt < RETRIES {
                let wait = response.headers().get("retry-after").and_then(|v| v.to_str().ok()?.trim().parse::<u64>().ok()).unwrap_or(2 + attempt as u64 * 2);
                std::thread::sleep(Duration::from_secs(wait.min(30)));
                continue;
            }
            if status == 401 || status == 403 {
                return Err(Error::Auth(status.to_string()));
            }
            return Ok(response);
        }
        unreachable!("the last attempt returns")
    }

    fn text(response: &mut Response) -> String {
        response.body_mut().with_config().limit(1 << 20).read_to_string().unwrap_or_default()
    }

    fn unexpected(mut response: Response) -> Error {
        let status = response.status().as_u16();
        let body = Self::text(&mut response);
        let detail = match serde_json::from_str::<serde_json::Value>(&body) {
            Ok(v) => v["errors"][0]["detail"].as_str().unwrap_or_default().to_string(),
            Err(_) => body.chars().take(200).collect(),
        };
        Error::Http(format!("{status} {detail}").trim().to_string())
    }

    fn json(mut response: Response) -> Result<serde_json::Value> {
        let body = Self::text(&mut response);
        serde_json::from_str(&body).map_err(|_| Error::Http(format!("not JSON: {}", body.chars().take(120).collect::<String>())))
    }

    /// The server's name and whether it is running.
    pub fn server(&self) -> Result<(String, Option<bool>)> {
        let response = self.call("GET", "", None)?;
        match response.status().as_u16() {
            200 => {}
            404 => return Err(Error::NoServer(self.base.rsplit('/').next().unwrap_or_default().to_string())),
            _ => return Err(Self::unexpected(response)),
        }
        let info = Self::json(response)?;
        let name = info["attributes"]["name"].as_str().unwrap_or_default().to_string();
        let running = match self.call("GET", "/resources", None) {
            Ok(r) if r.status().as_u16() == 200 => Self::json(r).ok().and_then(|v| v["attributes"]["current_state"].as_str().map(|s| s == "running")),
            _ => None,
        };
        Ok((name, running))
    }

    /// Whether a file is listed in its folder; tells "missing" from other read errors.
    fn listed(&self, path: &str) -> Result<bool> {
        let (dir, name) = path.rsplit_once('/').unwrap_or(("", path));
        let response = self.call("GET", &format!("/files/list?directory={}", encode(dir)), None)?;
        if response.status().as_u16() != 200 {
            // A folder that does not exist cannot be listed: the file is not there either.
            return Ok(false);
        }
        let list = Self::json(response)?;
        Ok(list["data"].as_array().is_some_and(|items| items.iter().any(|i| i["attributes"]["name"] == name)))
    }

    pub fn command(&self, command: &str) -> Result<()> {
        let body = serde_json::to_vec(&serde_json::json!({ "command": command })).unwrap_or_default();
        let response = self.call("POST", "/command", Some(("application/json", &body)))?;
        match response.status().as_u16() {
            200 | 204 => Ok(()),
            502 => Err(Error::Offline(String::new())),
            _ => Err(Self::unexpected(response)),
        }
    }
}

impl Files for Pterodactyl {
    fn read(&self, path: &str) -> Result<Option<Vec<u8>>> {
        let mut response = self.call("GET", &format!("/files/contents?file={}", encode(path)), None)?;
        match response.status().as_u16() {
            200 => response.body_mut().with_config().limit(MAX_FILE).read_to_vec().map(Some).map_err(|e| Error::Network(e.to_string())),
            404 => Ok(None),
            _ if !self.listed(path)? => Ok(None),
            _ => Err(Self::unexpected(response)),
        }
    }

    fn write(&self, path: &str, bytes: &[u8]) -> Result<()> {
        let response = self.call("POST", &format!("/files/write?file={}", encode(path)), Some(("text/plain", bytes)))?;
        match response.status().as_u16() {
            200 | 204 => Ok(()),
            _ => Err(Self::unexpected(response)),
        }
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use std::io::{BufRead, BufReader, Read, Write};
    use std::net::TcpListener;
    use std::sync::{Arc, Mutex};

    #[derive(Debug, Clone)]
    pub struct Seen {
        pub method: String,
        pub target: String,
        pub auth: String,
        pub body: Vec<u8>,
    }

    /// A one-thread HTTP server answering with `reply(method, target, body)`.
    pub fn serve(reply: impl Fn(&str, &str, &[u8]) -> (u16, String) + Send + 'static) -> (String, Arc<Mutex<Vec<Seen>>>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = format!("http://{}", listener.local_addr().unwrap());
        let seen = Arc::new(Mutex::new(Vec::new()));
        let log = seen.clone();
        std::thread::spawn(move || {
            for stream in listener.incoming() {
                let Ok(mut stream) = stream else { continue };
                let mut reader = BufReader::new(stream.try_clone().unwrap());
                let mut line = String::new();
                if reader.read_line(&mut line).is_err() || line.is_empty() {
                    continue;
                }
                let mut parts = line.split_whitespace();
                let (method, target) = (parts.next().unwrap_or_default().to_string(), parts.next().unwrap_or_default().to_string());
                let (mut length, mut auth) = (0usize, String::new());
                loop {
                    let mut header = String::new();
                    reader.read_line(&mut header).unwrap();
                    if header.trim().is_empty() {
                        break;
                    }
                    let (name, value) = header.split_once(':').unwrap();
                    match name.to_ascii_lowercase().as_str() {
                        "content-length" => length = value.trim().parse().unwrap(),
                        "authorization" => auth = value.trim().to_string(),
                        _ => {}
                    }
                }
                let mut body = vec![0; length];
                reader.read_exact(&mut body).unwrap();
                let (status, text) = reply(&method, &target, &body);
                log.lock().unwrap().push(Seen { method, target, auth, body });
                let head = format!("HTTP/1.1 {status} X\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", text.len());
                let _ = stream.write_all(head.as_bytes());
                let _ = stream.write_all(text.as_bytes());
            }
        });
        (addr, seen)
    }

    #[test]
    fn encodes_paths() {
        assert_eq!(encode("plugins/My Plugin/конфиг.yml"), "%2Fplugins/My%20Plugin/%D0%BA%D0%BE%D0%BD%D1%84%D0%B8%D0%B3.yml");
        assert_eq!(encode(""), "%2F");
    }

    #[test]
    fn rejects_bad_settings() {
        assert!(matches!(Pterodactyl::new("panel.example.com", "abcd", "k"), Err(Error::NoServer(_))));
        assert!(matches!(Pterodactyl::new("https://panel.example.com", "ab/cd", "k"), Err(Error::NoServer(_))));
        assert!(matches!(Pterodactyl::new("https://panel.example.com", "abcd", " "), Err(Error::Auth(_))));
    }

    #[test]
    fn talks_to_the_panel() {
        let (addr, seen) = serve(|method, target, body| match (method, target) {
            ("GET", "/api/client/servers/abcd1234") => (200, r#"{"object":"server","attributes":{"name":"Lobby","identifier":"abcd1234"}}"#.into()),
            ("GET", "/api/client/servers/abcd1234/resources") => (200, r#"{"object":"stats","attributes":{"current_state":"running"}}"#.into()),
            ("GET", "/api/client/servers/abcd1234/files/contents?file=%2Fserver.properties") => (200, "level-name=hub\n".into()),
            ("GET", t) if t.starts_with("/api/client/servers/abcd1234/files/contents?file=%2Fplugins/New") => (500, r#"{"errors":[{"detail":"boom"}]}"#.into()),
            ("GET", "/api/client/servers/abcd1234/files/list?directory=%2Fplugins/New") => (200, r#"{"data":[{"attributes":{"name":"other.yml"}}]}"#.into()),
            ("GET", t) if t.contains("files/contents?file=%2Fplugins/Gone") => (500, "{}".into()),
            ("GET", t) if t.contains("files/list?directory=%2Fplugins/Gone") => (200, r#"{"data":[{"attributes":{"name":"x.yml"}}]}"#.into()),
            ("POST", "/api/client/servers/abcd1234/files/write?file=%2Fplugins/New/x.yml") => (204, String::new()),
            ("POST", "/api/client/servers/abcd1234/command") if body == br#"{"command":"dm reload"}"# => (204, String::new()),
            ("POST", "/api/client/servers/abcd1234/command") => (502, String::new()),
            _ => (404, String::new()),
        });
        let api = Pterodactyl::new(&format!("{addr}/"), "abcd1234", "ptlc_secret").unwrap();
        assert_eq!(api.server().unwrap(), ("Lobby".to_string(), Some(true)));
        assert_eq!(api.read("server.properties").unwrap().as_deref(), Some(&b"level-name=hub\n"[..]));
        assert_eq!(api.read("plugins/New/x.yml").unwrap(), None, "not listed in its folder: missing");
        assert!(matches!(api.read("plugins/Gone/x.yml"), Err(Error::Http(d)) if d == "500"), "listed but unreadable: an error");
        api.write("plugins/New/x.yml", b"a: 1\n").unwrap();
        api.command("dm reload").unwrap();
        assert!(matches!(api.command("stop"), Err(Error::Offline(_))));
        let seen = seen.lock().unwrap();
        assert!(seen.iter().all(|s| s.auth == "Bearer ptlc_secret"));
        assert!(seen.iter().any(|s| s.method == "POST" && s.target.ends_with("write?file=%2Fplugins/New/x.yml") && s.body == b"a: 1\n"));
    }

    #[test]
    fn reports_a_bad_key_and_a_missing_server() {
        let (addr, _) = serve(|_, target, _| if target.contains("/nope") { (404, String::new()) } else { (401, String::new()) });
        assert!(matches!(Pterodactyl::new(&addr, "abcd", "bad").unwrap().server(), Err(Error::Auth(_))));
        let (addr, _) = serve(|_, _, _| (404, r#"{"errors":[{"code":"NotFoundHttpException"}]}"#.into()));
        assert!(matches!(Pterodactyl::new(&addr, "nope", "k").unwrap().server(), Err(Error::NoServer(s)) if s == "nope"));
    }
}
