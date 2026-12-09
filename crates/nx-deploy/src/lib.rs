//! Putting a project's server files on a Minecraft server.
//!
//! A server is reached in one of two ways: a folder on this computer (a local test
//! server, a network share) or a Pterodactyl panel through its client API. Console
//! commands go through the panel, or over RCON when the server has it enabled.
//! Nothing here ever deletes a file on the server: deploying only writes.

mod folder;
mod paths;
mod ptero;
mod rcon;
#[cfg(feature = "keyring")]
pub mod secrets;

use serde::{Deserialize, Serialize};
use std::fmt;
use std::path::Path;

pub use folder::Folder;
pub use paths::check_path;
pub use ptero::Pterodactyl;
pub use rcon::Rcon;

/// Why a deploy step failed. The UI shows `code` translated and `detail` as is.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "code", content = "detail", rename_all = "camelCase")]
pub enum Error {
    /// A server path that is absolute, has `..` or other unsafe parts.
    BadPath(String),
    /// The chosen folder does not exist or is not a folder.
    NoFolder(String),
    /// Reading or writing a local file failed.
    Io(String),
    /// The panel rejected the API key.
    Auth(String),
    /// The panel has no server with this id, or the key has no access to it.
    NoServer(String),
    /// The server must be running for console commands.
    Offline(String),
    /// The panel answered with an unexpected status.
    Http(String),
    /// The panel or the RCON port could not be reached.
    Network(String),
    /// RCON refused the password.
    RconAuth(String),
    /// RCON spoke something unexpected.
    Rcon(String),
    /// Neither the panel nor RCON can take console commands for this server.
    NoConsole(String),
    /// The system credential store failed.
    Secrets(String),
}

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let (code, detail) = match self {
            Error::BadPath(d) => ("bad path", d),
            Error::NoFolder(d) => ("no folder", d),
            Error::Io(d) => ("io", d),
            Error::Auth(d) => ("auth", d),
            Error::NoServer(d) => ("no server", d),
            Error::Offline(d) => ("offline", d),
            Error::Http(d) => ("http", d),
            Error::Network(d) => ("network", d),
            Error::RconAuth(d) => ("rcon auth", d),
            Error::Rcon(d) => ("rcon", d),
            Error::NoConsole(d) => ("no console", d),
            Error::Secrets(d) => ("secrets", d),
        };
        write!(f, "{code}: {detail}")
    }
}

impl std::error::Error for Error {}

pub type Result<T> = std::result::Result<T, Error>;

/// What a connection check found out about the server.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Probe {
    /// The panel's server name, or the folder's name.
    pub name: String,
    /// Whether the server is running, when that can be known.
    pub running: Option<bool>,
    /// `level-name` from server.properties: the world folder data packs go into.
    pub level_name: Option<String>,
    /// Whether console commands can be sent (panel, or RCON configured).
    pub console: bool,
}

/// Where the server's files are.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Target {
    /// A folder on this computer: the server's root, next to server.properties.
    Folder { root: String },
    /// A server on a Pterodactyl panel. `server` is the short id from its URL.
    #[serde(rename_all = "camelCase")]
    Pterodactyl { panel: String, server: String },
}

/// RCON address; the password is kept apart, like every secret.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RconAddress {
    pub host: String,
    pub port: u16,
}

/// A saved server. Holds no secrets: the API key and the RCON password live in the
/// system credential store under the profile's id.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Profile {
    pub id: String,
    pub name: String,
    pub target: Target,
    #[serde(default)]
    pub rcon: Option<RconAddress>,
}

/// Secrets of a profile, looked up by the caller.
#[derive(Default, Clone)]
pub struct Secrets {
    /// Pterodactyl client API key (`ptlc_…`).
    pub token: String,
    pub rcon_password: String,
}

/// Where files go.
pub trait Files {
    /// Contents of a server file, `None` when there is no such file.
    fn read(&self, path: &str) -> Result<Option<Vec<u8>>>;
    /// Writes a server file, making its folders.
    fn write(&self, path: &str, bytes: &[u8]) -> Result<()>;
}

/// An open connection to one server.
pub struct Session {
    files: Box<dyn Files>,
    panel: Option<Pterodactyl>,
    folder_name: Option<String>,
    rcon: Option<(RconAddress, String)>,
}

impl Session {
    pub fn open(profile: &Profile, secrets: &Secrets) -> Result<Session> {
        let rcon = profile.rcon.clone().filter(|r| !r.host.trim().is_empty()).map(|r| (r, secrets.rcon_password.clone()));
        Ok(match &profile.target {
            Target::Folder { root } => {
                let folder = Folder::open(root)?;
                let folder_name = Path::new(root).file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| root.clone());
                Session { files: Box::new(folder), panel: None, folder_name: Some(folder_name), rcon }
            }
            Target::Pterodactyl { panel, server } => {
                let api = Pterodactyl::new(panel, server, &secrets.token)?;
                Session { files: Box::new(api.clone()), panel: Some(api), folder_name: None, rcon }
            }
        })
    }

    /// Checks the connection and reads what the deploy needs to know.
    pub fn probe(&self) -> Result<Probe> {
        let (name, running) = match &self.panel {
            Some(api) => api.server()?,
            None => (self.folder_name.clone().unwrap_or_default(), None),
        };
        let level_name = self.files.read("server.properties")?.and_then(|b| level_name(&String::from_utf8_lossy(&b)));
        Ok(Probe { name, running, level_name, console: self.panel.is_some() || self.rcon.is_some() })
    }

    pub fn read(&self, path: &str) -> Result<Option<Vec<u8>>> {
        check_path(path)?;
        self.files.read(path)
    }

    pub fn write(&self, path: &str, bytes: &[u8]) -> Result<()> {
        check_path(path)?;
        self.files.write(path, bytes)
    }

    /// Runs a console command (without the leading `/`). The panel answers nothing;
    /// RCON returns the server's reply.
    pub fn command(&self, command: &str) -> Result<String> {
        let command = command.trim().trim_start_matches('/');
        if let Some(api) = &self.panel {
            api.command(command)?;
            return Ok(String::new());
        }
        match &self.rcon {
            Some((addr, password)) => Rcon::connect(&addr.host, addr.port, password)?.command(command),
            None => Err(Error::NoConsole(String::new())),
        }
    }
}

/// `level-name` from the text of server.properties.
pub fn level_name(properties: &str) -> Option<String> {
    properties.lines().find_map(|line| {
        let line = line.trim_start();
        if line.starts_with('#') || line.starts_with('!') {
            return None;
        }
        let (key, value) = line.split_once(['=', ':'])?;
        (key.trim() == "level-name").then(|| value.trim().replace("\\:", ":").replace("\\\\", "\\")).filter(|v| !v.is_empty())
    })
}

/// Saved servers, from the app's config folder. A missing or broken file is an empty list.
pub fn load_profiles(file: &Path) -> Vec<Profile> {
    std::fs::read(file).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default()
}

pub fn save_profiles(file: &Path, profiles: &[Profile]) -> Result<()> {
    if let Some(dir) = file.parent() {
        std::fs::create_dir_all(dir).map_err(|e| Error::Io(e.to_string()))?;
    }
    let json = serde_json::to_vec_pretty(profiles).map_err(|e| Error::Io(e.to_string()))?;
    std::fs::write(file, json).map_err(|e| Error::Io(e.to_string()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_level_name() {
        assert_eq!(level_name("#Minecraft server properties\nlevel-name=survival\nmotd=hi\n").as_deref(), Some("survival"));
        assert_eq!(level_name("level-name = worlds/main \r\n").as_deref(), Some("worlds/main"));
        assert_eq!(level_name("# level-name=x\nlevel-seed=\n"), None);
        assert_eq!(level_name("level-name=\n"), None);
    }

    #[test]
    fn profiles_round_trip() {
        let dir = std::env::temp_dir().join(format!("nx-deploy-profiles-{}", std::process::id()));
        let file = dir.join("servers.json");
        assert!(load_profiles(&file).is_empty());
        let list = vec![
            Profile { id: "a".into(), name: "Local".into(), target: Target::Folder { root: "C:/srv".into() }, rcon: Some(RconAddress { host: "127.0.0.1".into(), port: 25575 }) },
            Profile { id: "b".into(), name: "Host".into(), target: Target::Pterodactyl { panel: "https://panel.example".into(), server: "1a2b3c4d".into() }, rcon: None },
        ];
        save_profiles(&file, &list).unwrap();
        assert_eq!(load_profiles(&file), list);
        let json = std::fs::read_to_string(&file).unwrap();
        assert!(json.contains("\"kind\": \"pterodactyl\"") && !json.contains("token"), "{json}");
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn errors_serialize_with_a_code() {
        assert_eq!(serde_json::to_value(Error::Offline("x".into())).unwrap(), serde_json::json!({ "code": "offline", "detail": "x" }));
    }

    #[test]
    fn folder_session_end_to_end() {
        let dir = std::env::temp_dir().join(format!("nx-deploy-session-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("server.properties"), "level-name=lobby\n").unwrap();
        let profile = Profile { id: "x".into(), name: "x".into(), target: Target::Folder { root: dir.to_string_lossy().into_owned() }, rcon: None };
        let session = Session::open(&profile, &Secrets::default()).unwrap();
        let probe = session.probe().unwrap();
        assert_eq!((probe.level_name.as_deref(), probe.console, probe.running), (Some("lobby"), false, None));
        session.write("plugins/A/config.yml", b"a: 1\n").unwrap();
        assert_eq!(session.read("plugins/A/config.yml").unwrap().as_deref(), Some(&b"a: 1\n"[..]));
        assert_eq!(session.read("plugins/A/none.yml").unwrap(), None);
        assert!(matches!(session.write("../escape.txt", b""), Err(Error::BadPath(_))));
        assert!(matches!(session.command("dm reload"), Err(Error::NoConsole(_))));
        std::fs::remove_dir_all(dir).unwrap();
    }
}
