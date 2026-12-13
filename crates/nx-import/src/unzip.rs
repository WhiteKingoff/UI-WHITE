//! Reads zip archives as packs are shipped: stored or deflated entries, names
//! in UTF-8 or in whatever code page the author's archiver used.
//!
//! Entries are indexed first and unpacked on request, so a pack carrying a
//! hundred megabytes of language files costs nothing for the files never read.

const END: u32 = 0x0605_4b50;
const CENTRAL: u32 = 0x0201_4b50;
const LOCAL: u32 = 0x0403_4b50;
/// No single file of a GUI pack comes near this; anything bigger is not read.
const MAX_ENTRY: usize = 64 << 20;

pub(crate) struct Entry {
    /// Forward slashes; a name that is not UTF-8 is read lossily.
    pub name: String,
    deflated: bool,
    packed: usize,
    size: usize,
    local: usize,
}

pub(crate) struct Archive<'a> {
    bytes: &'a [u8],
    pub entries: Vec<Entry>,
}

fn u16_at(b: &[u8], at: usize) -> Option<usize> {
    b.get(at..at + 2).map(|s| u16::from_le_bytes([s[0], s[1]]) as usize)
}

fn u32_at(b: &[u8], at: usize) -> Option<u32> {
    b.get(at..at + 4).map(|s| u32::from_le_bytes([s[0], s[1], s[2], s[3]]))
}

impl<'a> Archive<'a> {
    pub fn open(bytes: &'a [u8]) -> Option<Self> {
        let last = bytes.len().checked_sub(22)?;
        let end = (last.saturating_sub(65_535)..=last).rev().find(|&i| u32_at(bytes, i) == Some(END))?;
        let mut at = u32_at(bytes, end + 16)? as usize;
        let mut entries = Vec::new();
        // Walk until the directory ends rather than trusting the 16-bit entry count.
        while u32_at(bytes, at) == Some(CENTRAL) {
            let method = u16_at(bytes, at + 10)?;
            let name_len = u16_at(bytes, at + 28)?;
            let raw = bytes.get(at + 46..at + 46 + name_len)?;
            let name = String::from_utf8_lossy(raw).replace('\\', "/");
            let (packed, size) = (u32_at(bytes, at + 20)? as usize, u32_at(bytes, at + 24)? as usize);
            if (method == 0 || method == 8) && !name.ends_with('/') && size <= MAX_ENTRY && !name.contains("__MACOSX") {
                entries.push(Entry { name, deflated: method == 8, packed, size, local: u32_at(bytes, at + 42)? as usize });
            }
            at += 46 + name_len + u16_at(bytes, at + 30)? + u16_at(bytes, at + 32)?;
        }
        Some(Archive { bytes, entries })
    }

    /// The unpacked file, or `None` when it is damaged.
    pub fn read(&self, index: usize) -> Option<Vec<u8>> {
        let e = self.entries.get(index)?;
        if u32_at(self.bytes, e.local)? != LOCAL {
            return None;
        }
        let start = e.local + 30 + u16_at(self.bytes, e.local + 26)? + u16_at(self.bytes, e.local + 28)?;
        let packed = self.bytes.get(start..start.checked_add(e.packed)?)?;
        if !e.deflated {
            return Some(packed.to_vec());
        }
        // The limit keeps a corrupt size field from allocating without bound.
        let data = miniz_oxide::inflate::decompress_to_vec_with_limit(packed, e.size).ok()?;
        (data.len() == e.size).then_some(data)
    }
}

#[cfg(test)]
pub(crate) mod tests {
    /// A zip with deflated entries, the way archivers write them.
    pub fn zip(files: &[(&str, &[u8])]) -> Vec<u8> {
        let (mut out, mut central) = (Vec::new(), Vec::new());
        for (name, data) in files {
            let packed = miniz_oxide::deflate::compress_to_vec(data, 6);
            let local = out.len() as u32;
            let head = |sig: u32, v: &mut Vec<u8>| {
                v.extend_from_slice(&sig.to_le_bytes());
                if sig == super::CENTRAL {
                    v.extend_from_slice(&20u16.to_le_bytes());
                }
                v.extend_from_slice(&20u16.to_le_bytes()); // version needed
                v.extend_from_slice(&0u16.to_le_bytes()); // flags
                v.extend_from_slice(&8u16.to_le_bytes()); // deflate
                v.extend_from_slice(&[0; 4]); // time, date
                v.extend_from_slice(&0u32.to_le_bytes()); // crc (not checked)
                v.extend_from_slice(&(packed.len() as u32).to_le_bytes());
                v.extend_from_slice(&(data.len() as u32).to_le_bytes());
                v.extend_from_slice(&(name.len() as u16).to_le_bytes());
                v.extend_from_slice(&0u16.to_le_bytes()); // extra
            };
            head(super::LOCAL, &mut out);
            out.extend_from_slice(name.as_bytes());
            out.extend_from_slice(&packed);
            head(super::CENTRAL, &mut central);
            central.extend_from_slice(&[0; 6]); // comment length, disk, internal attributes
            central.extend_from_slice(&[0; 4]); // external attributes
            central.extend_from_slice(&local.to_le_bytes());
            central.extend_from_slice(name.as_bytes());
        }
        let at = out.len() as u32;
        let size = central.len() as u32;
        out.extend_from_slice(&central);
        out.extend_from_slice(&super::END.to_le_bytes());
        out.extend_from_slice(&[0; 4]);
        out.extend_from_slice(&(files.len() as u16).to_le_bytes());
        out.extend_from_slice(&(files.len() as u16).to_le_bytes());
        out.extend_from_slice(&size.to_le_bytes());
        out.extend_from_slice(&at.to_le_bytes());
        out.extend_from_slice(&0u16.to_le_bytes());
        out
    }

    #[test]
    fn reads_what_it_wrote() {
        let bytes = zip(&[("a/b.txt", b"hello hello hello"), ("c.yml", b"x: 1")]);
        let archive = super::Archive::open(&bytes).unwrap();
        let names: Vec<_> = archive.entries.iter().map(|e| e.name.as_str()).collect();
        assert_eq!(names, ["a/b.txt", "c.yml"]);
        assert_eq!(archive.read(0).unwrap(), b"hello hello hello");
        assert_eq!(archive.read(1).unwrap(), b"x: 1");
    }
}
