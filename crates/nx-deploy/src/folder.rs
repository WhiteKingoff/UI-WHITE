use crate::{Error, Files, Result};
use std::path::PathBuf;

/// A server folder on this computer.
pub struct Folder {
    root: PathBuf,
}

impl Folder {
    pub fn open(root: &str) -> Result<Folder> {
        let root = PathBuf::from(root);
        if !root.is_dir() {
            return Err(Error::NoFolder(root.to_string_lossy().into_owned()));
        }
        Ok(Folder { root })
    }

    fn path(&self, path: &str) -> PathBuf {
        path.split('/').fold(self.root.clone(), |p, part| p.join(part))
    }
}

fn io(e: std::io::Error) -> Error {
    Error::Io(e.to_string())
}

impl Files for Folder {
    fn read(&self, path: &str) -> Result<Option<Vec<u8>>> {
        match std::fs::read(self.path(path)) {
            Ok(bytes) => Ok(Some(bytes)),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
            Err(e) => Err(io(e)),
        }
    }

    /// Writes next to the target and renames over it, so a running server never
    /// reads a half-written file.
    fn write(&self, path: &str, bytes: &[u8]) -> Result<()> {
        let target = self.path(path);
        if let Some(dir) = target.parent() {
            std::fs::create_dir_all(dir).map_err(io)?;
        }
        let mut temp = target.clone().into_os_string();
        temp.push(".uiwhite-tmp");
        let temp = PathBuf::from(temp);
        std::fs::write(&temp, bytes).map_err(io)?;
        std::fs::rename(&temp, &target).map_err(|e| {
            let _ = std::fs::remove_file(&temp);
            io(e)
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn writes_over_existing_files_and_makes_folders() {
        let dir = std::env::temp_dir().join(format!("nx-deploy-folder-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let folder = Folder::open(&dir.to_string_lossy()).unwrap();
        folder.write("a/b/c.txt", b"one").unwrap();
        folder.write("a/b/c.txt", b"two").unwrap();
        assert_eq!(std::fs::read(dir.join("a").join("b").join("c.txt")).unwrap(), b"two");
        assert_eq!(std::fs::read_dir(dir.join("a").join("b")).unwrap().count(), 1, "no temp file left");
        assert!(matches!(Folder::open(&dir.join("missing").to_string_lossy()), Err(Error::NoFolder(_))));
        std::fs::remove_dir_all(dir).unwrap();
    }
}
