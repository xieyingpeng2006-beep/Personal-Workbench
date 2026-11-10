/// Codex and Grok credentials stay in the CLI-managed auth files.
/// This application does not read them during M1, does not copy them, and never writes them.
pub fn may_persist_cli_auth() -> bool {
    false
}

pub fn may_modify_cli_auth() -> bool {
    false
}

pub fn auth_files_are_read_only_external() -> bool {
    true
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cli_auth_policy_is_read_only_and_external() {
        assert!(!may_persist_cli_auth());
        assert!(!may_modify_cli_auth());
        assert!(auth_files_are_read_only_external());
    }
}
