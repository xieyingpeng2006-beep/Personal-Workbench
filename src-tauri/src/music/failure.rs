//! Stable public codes without guessing VIP or copyright from an empty URL.
pub(super) fn public(error: String) -> String {
    let Some((tag, message)) = error.strip_prefix('[').and_then(|s| s.split_once(']')) else {
        return error;
    };
    let code = match tag {
        "auth_required" => "NOT_LOGGED_IN",
        "vip_required" => "VIP_REQUIRED",
        "copyright_restricted" => "COPYRIGHT_RESTRICTED",
        "timeout" => "NETWORK_TIMEOUT",
        "signature_invalid" => "SIGNATURE_INVALID",
        "upstream_rejected" => "UPSTREAM_REJECTED",
        "unavailable" => "UNAVAILABLE",
        "network" => "NETWORK_ERROR",
        "service" => "SERVICE_ERROR",
        "invalid_response" => "INVALID_RESPONSE",
        "permission" => "PERMISSION_DENIED",
        "storage" => "STORAGE_ERROR",
        "unsupported" => "UNSUPPORTED_CAPABILITY",
        "cancelled" => "CANCELLED",
        _ => return error,
    };
    format!("[{code}]{}", message)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn ambiguous_denials_are_not_fabricated_as_vip_or_copyright() {
        for (input, expected) in [
            ("auth_required", "NOT_LOGGED_IN"),
            ("timeout", "NETWORK_TIMEOUT"),
            ("unavailable", "UNAVAILABLE"),
            ("permission", "PERMISSION_DENIED"),
            ("vip_required", "VIP_REQUIRED"),
            ("copyright_restricted", "COPYRIGHT_RESTRICTED"),
            ("signature_invalid", "SIGNATURE_INVALID"),
        ] {
            assert_eq!(
                public(format!("[{input}] 测试")),
                format!("[{expected}] 测试")
            );
        }
    }
}
