//! Reconnect delays: exponential with full jitter, reset only by a successful sign-in.
//!
//! Design lesson 5: the old relay reset its backoff when the socket opened, so a server that
//! accepted the socket and then refused the login was hammered. Here only `auth_ok` resets it.

use std::time::Duration;

/// Exponential backoff with full jitter.
#[derive(Debug, Clone)]
pub struct Backoff {
    base: Duration,
    cap: Duration,
    attempt: u32,
    rng: u64,
}

impl Backoff {
    /// `seed` feeds the jitter; pass a fixed value in tests and a random one in the app.
    pub fn new(base: Duration, cap: Duration, seed: u64) -> Self {
        Self {
            base,
            cap,
            attempt: 0,
            // xorshift has one bad state, zero.
            rng: seed | 1,
        }
    }

    /// The defaults: 1 s doubling to a 60 s ceiling.
    pub fn standard(seed: u64) -> Self {
        Self::new(Duration::from_secs(1), Duration::from_secs(60), seed)
    }

    /// The delay before the next attempt. Uniform in `[ceiling / 2, ceiling]`, where the ceiling
    /// doubles each time up to the cap, so two clients never retry in step but the wait still
    /// grows.
    pub fn next_delay(&mut self) -> Duration {
        let ceiling = self
            .base
            .saturating_mul(1u32 << self.attempt.min(16))
            .min(self.cap);
        self.attempt = self.attempt.saturating_add(1);
        let half = ceiling / 2;
        let span = u64::try_from((ceiling - half).as_millis()).unwrap_or(u64::MAX);
        let jitter = if span == 0 {
            0
        } else {
            self.next_u64() % (span + 1)
        };
        half + Duration::from_millis(jitter)
    }

    /// Call on `auth_ok`, and only then.
    pub fn reset(&mut self) {
        self.attempt = 0;
    }

    /// How many attempts have failed since the last reset.
    pub fn attempts(&self) -> u32 {
        self.attempt
    }

    fn next_u64(&mut self) -> u64 {
        let mut x = self.rng;
        x ^= x << 13;
        x ^= x >> 7;
        x ^= x << 17;
        self.rng = x;
        x
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn delays_grow_and_stay_under_the_cap() {
        let mut b = Backoff::standard(42);
        let mut last_ceiling = Duration::ZERO;
        for i in 0..20u32 {
            let d = b.next_delay();
            let ceiling = Duration::from_secs(1)
                .saturating_mul(1u32 << i.min(16))
                .min(Duration::from_secs(60));
            assert!(d >= ceiling / 2 && d <= ceiling, "attempt {i}: {d:?}");
            assert!(ceiling >= last_ceiling);
            last_ceiling = ceiling;
        }
        assert!(b.next_delay() <= Duration::from_secs(60));
    }

    #[test]
    fn reset_starts_again_from_the_base() {
        let mut b = Backoff::standard(7);
        for _ in 0..6 {
            b.next_delay();
        }
        b.reset();
        assert_eq!(b.attempts(), 0);
        assert!(b.next_delay() <= Duration::from_secs(1));
    }

    #[test]
    fn two_clients_with_different_seeds_do_not_retry_in_step() {
        let mut a = Backoff::standard(1);
        let mut b = Backoff::standard(2);
        let same = (0..8).filter(|_| a.next_delay() == b.next_delay()).count();
        assert!(same < 8);
    }
}
