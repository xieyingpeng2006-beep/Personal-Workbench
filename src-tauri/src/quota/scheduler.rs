#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RefreshDecision {
    AfterSeconds(u64),
    Stop,
    Pause,
}

#[derive(Debug, Clone, Copy, Default)]
pub struct RefreshInput {
    pub manual: bool,
    pub danger: bool,
    pub http_status: Option<u16>,
    pub retry_after_secs: Option<u64>,
    pub failure_count: u32,
    pub schema_error: bool,
    pub timed_out: bool,
}

pub fn decide(input: RefreshInput) -> RefreshDecision {
    if input.manual {
        return RefreshDecision::AfterSeconds(0);
    }
    if input.schema_error {
        return RefreshDecision::Pause;
    }
    if let Some(status) = input.http_status {
        match status {
            401 | 403 => return RefreshDecision::Stop,
            429 => {
                return RefreshDecision::AfterSeconds(input.retry_after_secs.unwrap_or(60));
            }
            status if status >= 500 => {
                return RefreshDecision::AfterSeconds(backoff_seconds(input.failure_count));
            }
            _ => {}
        }
    }
    if input.timed_out || input.failure_count > 0 {
        return RefreshDecision::AfterSeconds(backoff_seconds(input.failure_count.max(1)));
    }
    if input.danger {
        return RefreshDecision::AfterSeconds(5 * 60);
    }
    RefreshDecision::AfterSeconds(10 * 60)
}

pub(super) fn backoff_seconds(failure_count: u32) -> u64 {
    const STEPS: [u64; 5] = [60, 120, 300, 900, 1800];
    let index = failure_count.saturating_sub(1) as usize;
    STEPS[index.min(STEPS.len() - 1)]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn uses_the_specified_intervals_and_backoff() {
        assert_eq!(
            decide(RefreshInput::default()),
            RefreshDecision::AfterSeconds(600)
        );
        assert_eq!(
            decide(RefreshInput {
                danger: true,
                ..RefreshInput::default()
            }),
            RefreshDecision::AfterSeconds(300)
        );
        assert_eq!(
            decide(RefreshInput {
                manual: true,
                ..RefreshInput::default()
            }),
            RefreshDecision::AfterSeconds(0)
        );
        assert_eq!(backoff_seconds(1), 60);
        assert_eq!(backoff_seconds(2), 120);
        assert_eq!(backoff_seconds(3), 300);
        assert_eq!(backoff_seconds(4), 900);
        assert_eq!(backoff_seconds(5), 1800);
        assert_eq!(backoff_seconds(9), 1800);
    }

    #[test]
    fn stops_or_pauses_instead_of_hammering() {
        assert_eq!(
            decide(RefreshInput {
                http_status: Some(401),
                ..RefreshInput::default()
            }),
            RefreshDecision::Stop
        );
        assert_eq!(
            decide(RefreshInput {
                http_status: Some(403),
                ..RefreshInput::default()
            }),
            RefreshDecision::Stop
        );
        assert_eq!(
            decide(RefreshInput {
                http_status: Some(429),
                retry_after_secs: Some(42),
                ..RefreshInput::default()
            }),
            RefreshDecision::AfterSeconds(42)
        );
        assert_eq!(
            decide(RefreshInput {
                schema_error: true,
                ..RefreshInput::default()
            }),
            RefreshDecision::Pause
        );
    }
}
