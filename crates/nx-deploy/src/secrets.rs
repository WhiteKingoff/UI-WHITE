//! API keys and RCON passwords in the system credential store, never in files.

use crate::{Error, Result, Secrets};

const SERVICE: &str = "UI White";

fn entry(profile: &str, what: &str) -> Result<keyring::Entry> {
    keyring::Entry::new(SERVICE, &format!("{profile}:{what}")).map_err(|e| Error::Secrets(e.to_string()))
}

fn get(profile: &str, what: &str) -> Result<String> {
    match entry(profile, what)?.get_password() {
        Ok(s) => Ok(s),
        Err(keyring::Error::NoEntry) => Ok(String::new()),
        Err(e) => Err(Error::Secrets(e.to_string())),
    }
}

/// Stores a secret; an empty one removes it.
fn set(profile: &str, what: &str, value: &str) -> Result<()> {
    let entry = entry(profile, what)?;
    let done = if value.is_empty() { entry.delete_credential() } else { entry.set_password(value) };
    match done {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(Error::Secrets(e.to_string())),
    }
}

pub fn load(profile: &str) -> Result<Secrets> {
    Ok(Secrets { token: get(profile, "token")?, rcon_password: get(profile, "rcon")? })
}

/// `None` leaves a secret as it is.
pub fn store(profile: &str, token: Option<&str>, rcon_password: Option<&str>) -> Result<()> {
    if let Some(token) = token {
        set(profile, "token", token)?;
    }
    if let Some(password) = rcon_password {
        set(profile, "rcon", password)?;
    }
    Ok(())
}

pub fn forget(profile: &str) -> Result<()> {
    store(profile, Some(""), Some(""))
}
