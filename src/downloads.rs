//! Which downloads deserve a question first.

/// File types that can run programs or change Windows when opened.
const RUNS: &[&str] = &[
    "appinstaller", "application", "appx", "appxbundle", "bat", "chm", "cmd", "com", "cpl", "dll", "exe", "gadget", "hta", "inf", "iso", "img",
    "jar", "js", "jse", "lnk", "msc", "msi", "msix", "msixbundle", "msp", "ps1", "psm1", "reg", "scf", "scr", "settingcontent-ms", "sys",
    "url", "vb", "vbe", "vbs", "vhd", "vhdx", "wsf", "wsh", "docm", "xlsm", "pptm",
];

/// A reason to ask before saving, if there is one.
pub fn warning(file_path: &str, address: &str) -> Option<&'static str> {
    let name = file_path.rsplit(['\\', '/']).next().unwrap_or("").trim_end_matches(['.', ' ']);
    let ending = name.rsplit_once('.').map(|(_, e)| e.to_ascii_lowercase()).unwrap_or_default();
    if address.to_ascii_lowercase().starts_with("http:") {
        return Some("It is arriving without encryption, so others on the network could have changed it.");
    }
    RUNS.contains(&ending.as_str()).then_some("This kind of file can run programs or change your computer when opened.")
}

#[cfg(test)]
mod tests {
    use super::warning;

    #[test]
    fn files_that_can_run_are_questioned() {
        for file in ["C:\\Users\\a\\Downloads\\setup.EXE", "a.pdf.exe", "run.ps1", "x.msi. ", "disk.iso"] {
            assert!(warning(file, "https://a.example/f").is_some(), "{file}");
        }
        for file in ["photo.jpg", "notes.pdf", "archive.zip", "exe"] {
            assert!(warning(file, "https://a.example/f").is_none(), "{file}");
        }
        assert!(warning("photo.jpg", "http://a.example/photo.jpg").is_some());
    }
}
