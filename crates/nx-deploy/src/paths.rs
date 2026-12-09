use crate::{Error, Result};

/// A server path must stay inside the server: relative, `/`-separated, no `.` or
/// `..` parts, no drive letters, backslashes or control characters.
pub fn check_path(path: &str) -> Result<()> {
    let bad = path.is_empty()
        || path.len() > 512
        || path.starts_with('/')
        || path.contains(['\\', ':'])
        || path.chars().any(char::is_control)
        || path.split('/').any(|part| part.is_empty() || part == "." || part == ".." || part.ends_with(['.', ' ']));
    if bad {
        Err(Error::BadPath(path.to_string()))
    } else {
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_paths_inside_the_server() {
        for ok in ["server.properties", "plugins/DeluxeMenus/gui_menus/shop.yml", "world/datapacks/srv-dialogs/pack.mcmeta", "plugins/BetterHud/assets/a b/x.png"] {
            assert!(check_path(ok).is_ok(), "{ok}");
        }
        for bad in ["", "/etc/passwd", "../x", "plugins/../../x", "a//b", "./a", "C:/x", "a\\b", "a/b/", "a\nb", "con. ", "plugins/x."] {
            assert!(check_path(bad).is_err(), "{bad:?}");
        }
    }
}
