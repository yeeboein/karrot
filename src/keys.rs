//! Keyboard shortcuts. They work while a page or the toolbar has the keyboard.

#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Shortcut {
    NewTab,
    CloseTab,
    ReopenTab,
    Incognito,
    NextTab,
    PreviousTab,
    TabNumber(u32),
    LastTab,
    Address,
    Bookmark,
    Bookmarks,
    Settings,
    ClosePanel,
}

/// `key` is the Windows virtual key code.
pub fn shortcut(key: u32, ctrl: bool, shift: bool, alt: bool) -> Option<Shortcut> {
    use Shortcut::*;
    if alt {
        // Ctrl+Alt is how many keyboards type extra letters, so it is left alone.
        return None;
    }
    if !ctrl {
        return None;
    }
    Some(match (key, shift) {
        (0x54, false) => NewTab,        // T
        (0x54, true) => ReopenTab,
        (0x57, false) => CloseTab,      // W
        (0x4E, true) => Incognito,      // N
        (0x09, false) => NextTab,       // Tab
        (0x09, true) => PreviousTab,
        (0x31..=0x38, false) => TabNumber(key - 0x31),
        (0x39, false) => LastTab,
        (0x4C, false) => Address,       // L
        (0x44, false) => Bookmark,      // D
        (0x42, true) => Bookmarks,      // B
        (0xBC, false) => Settings,      // comma
        _ => return None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn shortcuts_need_ctrl_and_leave_typing_alone() {
        assert_eq!(shortcut(0x54, true, false, false), Some(Shortcut::NewTab));
        assert_eq!(shortcut(0x54, true, true, false), Some(Shortcut::ReopenTab));
        assert_eq!(shortcut(0x33, true, false, false), Some(Shortcut::TabNumber(2)));
        assert_eq!(shortcut(0x54, false, false, false), None);
        assert_eq!(shortcut(0x44, true, false, true), None);
        // Copy, paste, find and reload stay with the page.
        for key in [0x43, 0x56, 0x46, 0x52] {
            assert_eq!(shortcut(key, true, false, false), None);
        }
    }
}
