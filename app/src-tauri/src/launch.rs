//! How the app was started.

/// The argument the autostart entry passes, so a start at sign-in stays quietly in the tray.
pub const AUTOSTART_FLAG: &str = "--autostart";

/// True when Windows started the app at sign-in (the autostart entry adds [`AUTOSTART_FLAG`]).
pub fn started_at_login<I, S>(args: I) -> bool
where
    I: IntoIterator<Item = S>,
    S: AsRef<str>,
{
    args.into_iter()
        .skip(1)
        .any(|a| a.as_ref() == AUTOSTART_FLAG)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_plain_launch_is_not_a_login_start() {
        assert!(!started_at_login(["jarvis-desk.exe"]));
    }

    #[test]
    fn the_autostart_flag_marks_a_login_start() {
        assert!(started_at_login(["jarvis-desk.exe", "--autostart"]));
    }

    #[test]
    fn the_program_name_alone_never_counts() {
        assert!(!started_at_login(["--autostart"]));
    }
}
