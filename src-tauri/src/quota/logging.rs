use std::sync::LazyLock;

use regex::Regex;

use crate::quota::error::AppError;

static SECRET_PATTERNS: LazyLock<Vec<(Regex, &'static str)>> = LazyLock::new(|| {
    vec![
        (
            Regex::new(r"(?i)(authorization\s*[:=]\s*)(?:bearer\s+)?\S+").expect("auth pattern"),
            "${1}[REDACTED]",
        ),
        (
            Regex::new(r"(?i)\bbearer\s+[A-Za-z0-9\-._~+/]+=*").expect("bearer pattern"),
            "[REDACTED]",
        ),
        (
            Regex::new(
                r#"(?i)((?:api[_-]?key|access[_-]?token|refresh[_-]?token|id[_-]?token|x-api-key)\s*['"]?\s*[:=]\s*['"]?)[^'"\s,}&]+"#,
            )
            .expect("token field pattern"),
            "${1}[REDACTED]",
        ),
        (
            Regex::new(r"\bsk-[A-Za-z0-9_\-]{8,}").expect("api key pattern"),
            "[REDACTED]",
        ),
        (
            Regex::new(r"\bLTAI[A-Za-z0-9]{8,}").expect("access key id pattern"),
            "[REDACTED]",
        ),
        (
            Regex::new(
                r#"(?i)((?:accesskeysecret|access[_-]?key[_-]?secret|accesskeyid|access[_-]?key[_-]?id)\s*['\"]?\s*[:=]\s*['\"]?)[^'"\s,}&]+"#,
            )
            .expect("access key field pattern"),
            "${1}[REDACTED]",
        ),
        (
            Regex::new(r"\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}")
                .expect("jwt pattern"),
            "[REDACTED]",
        ),
    ]
});

pub fn sanitize(input: &str) -> String {
    let mut redacted = input.to_string();
    for (pattern, replacement) in SECRET_PATTERNS.iter() {
        redacted = pattern.replace_all(&redacted, *replacement).into_owned();
    }
    redacted
}

pub fn assert_no_secrets(payload: &str) -> Result<(), AppError> {
    if sanitize(payload) != payload {
        return Err(AppError::new(
            "SECRET_REJECTED",
            "持久化内容包含疑似凭据，已拒绝写入",
        ));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn redacts_headers_keys_and_tokens() {
        let input = concat!(
            "Authorization: Bearer sk-supersecretvalue ",
            "api_key=sk-live-anothersecret ",
            r#"{"access_token":"eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.payloaddata.signature1"} "#,
            "DeepSeek HTTP 200 duration=120ms"
        );
        let clean = sanitize(input);
        assert!(!clean.contains("sk-supersecretvalue"));
        assert!(!clean.contains("sk-live-anothersecret"));
        assert!(!clean.contains("eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9"));
        assert!(clean.contains("DeepSeek HTTP 200 duration=120ms"));
        assert!(clean.contains("[REDACTED]"));
        let access = sanitize("AccessKeyId=LTAIunittestkey1 AccessKeySecret=unittestsecretvalue1");
        assert!(!access.contains("LTAIunittestkey1"));
        assert!(!access.contains("unittestsecretvalue1"));
    }

    #[test]
    fn leaves_ordinary_diagnostics_untouched() {
        let input = "provider=deepseek http=200 parser=v1 duration_ms=84";
        assert_eq!(sanitize(input), input);
        assert!(assert_no_secrets(input).is_ok());
    }
}
