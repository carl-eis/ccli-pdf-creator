//! Account-safety pacing (`01` Caveat 3, `03` §3).
//!
//! Every SongSelect request takes a [`Permit`] first. Only one permit exists
//! at a time (single flight), and a permit is only handed out once a random
//! 2–5 s gap has passed since the previous request finished. The gap doubles
//! after a rate-limit or challenge, up to a cap, and resets after a success.
//! The floor cannot be configured lower than [`MIN_GAP_FLOOR`].

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use tokio::sync::{MutexGuard, Notify};
use tokio::time::Instant;

/// No configuration can space requests closer than this.
pub const MIN_GAP_FLOOR: Duration = Duration::from_secs(2);
pub const DEFAULT_MAX_GAP: Duration = Duration::from_secs(5);
pub const MAX_BACKOFF_GAP: Duration = Duration::from_secs(60);

/// Uniform random number in `[0, 1)`.
pub type Jitter = Box<dyn FnMut() -> f64 + Send>;

/// OS-seeded randomness (uuid already pulls in `getrandom`).
pub fn os_jitter() -> Jitter {
    Box::new(|| {
        let bits = (uuid::Uuid::new_v4().as_u128() >> 64) as u64 >> 11;
        bits as f64 / (1u64 << 53) as f64
    })
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Config {
    min_gap: Duration,
    max_gap: Duration,
}

impl Config {
    /// Gaps below the floor are raised to it; `max` is at least `min`.
    pub fn new(min_gap: Duration, max_gap: Duration) -> Self {
        let min_gap = min_gap.max(MIN_GAP_FLOOR);
        Self {
            min_gap,
            max_gap: max_gap.max(min_gap),
        }
    }
}

impl Default for Config {
    fn default() -> Self {
        Self::new(MIN_GAP_FLOOR, DEFAULT_MAX_GAP)
    }
}

#[derive(Debug, Default)]
struct State {
    last_done: Option<Instant>,
    backoff: u32,
}

pub struct Throttle {
    config: Config,
    state: tokio::sync::Mutex<State>,
    jitter: Mutex<Jitter>,
}

impl Default for Throttle {
    fn default() -> Self {
        Self::new(Config::default(), os_jitter())
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
#[error("cancelled")]
pub struct Cancelled;

impl Throttle {
    pub fn new(config: Config, jitter: Jitter) -> Self {
        Self {
            config,
            state: tokio::sync::Mutex::new(State::default()),
            jitter: Mutex::new(jitter),
        }
    }

    fn gap(&self, backoff: u32) -> Duration {
        let r = {
            let mut j = self.jitter.lock().unwrap_or_else(|e| e.into_inner());
            (j)().clamp(0.0, 1.0)
        };
        let span = self.config.max_gap - self.config.min_gap;
        let base = self.config.min_gap + span.mul_f64(r);
        let factor = 2u32.saturating_pow(backoff.min(8));
        (base * factor).min(MAX_BACKOFF_GAP.max(self.config.max_gap))
    }

    /// Wait for our turn: no other request in flight and the gap has passed.
    pub async fn acquire(&self, cancel: Option<&CancelToken>) -> Result<Permit<'_>, Cancelled> {
        let state = match cancel {
            Some(c) => tokio::select! {
                s = self.state.lock() => s,
                _ = c.cancelled() => return Err(Cancelled),
            },
            None => self.state.lock().await,
        };
        if let Some(last) = state.last_done {
            let ready_at = last + self.gap(state.backoff);
            match cancel {
                Some(c) => tokio::select! {
                    _ = tokio::time::sleep_until(ready_at) => {}
                    _ = c.cancelled() => return Err(Cancelled),
                },
                None => tokio::time::sleep_until(ready_at).await,
            }
        }
        Ok(Permit {
            state,
            outcome: Outcome::Neutral,
        })
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Outcome {
    Neutral,
    Success,
    Backoff,
}

/// Exclusive right to send one request. Dropping it starts the next gap.
pub struct Permit<'a> {
    state: MutexGuard<'a, State>,
    outcome: Outcome,
}

impl Permit<'_> {
    /// The request succeeded: reset any backoff.
    pub fn success(&mut self) {
        self.outcome = Outcome::Success;
    }

    /// The server pushed back (rate limit, challenge): widen the next gap.
    pub fn backoff(&mut self) {
        self.outcome = Outcome::Backoff;
    }
}

impl Drop for Permit<'_> {
    fn drop(&mut self) {
        match self.outcome {
            Outcome::Neutral => {}
            Outcome::Success => self.state.backoff = 0,
            Outcome::Backoff => self.state.backoff = self.state.backoff.saturating_add(1),
        }
        self.state.last_done = Some(Instant::now());
    }
}

/// Cooperative cancellation shared between a batch and its controller.
#[derive(Clone, Default)]
pub struct CancelToken(Arc<CancelInner>);

#[derive(Default)]
struct CancelInner {
    flag: AtomicBool,
    notify: Notify,
}

impl CancelToken {
    pub fn cancel(&self) {
        self.0.flag.store(true, Ordering::SeqCst);
        self.0.notify.notify_waiters();
    }

    pub fn is_cancelled(&self) -> bool {
        self.0.flag.load(Ordering::SeqCst)
    }

    pub async fn cancelled(&self) {
        loop {
            // Register before checking so a concurrent cancel() is not missed.
            let notified = self.0.notify.notified();
            if self.is_cancelled() {
                return;
            }
            notified.await;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixed(r: f64) -> Jitter {
        Box::new(move || r)
    }

    fn throttle(r: f64) -> Throttle {
        Throttle::new(Config::default(), fixed(r))
    }

    #[test]
    fn floor_cannot_be_lowered() {
        let c = Config::new(Duration::from_millis(10), Duration::from_millis(20));
        assert_eq!(c.min_gap, MIN_GAP_FLOOR);
        assert_eq!(c.max_gap, MIN_GAP_FLOOR);
    }

    #[test]
    fn gap_is_jittered_between_min_and_max() {
        assert_eq!(throttle(0.0).gap(0), Duration::from_secs(2));
        assert_eq!(throttle(0.5).gap(0), Duration::from_millis(3500));
        assert_eq!(throttle(0.999_999).gap(0).as_secs(), 4);
        assert!(throttle(7.0).gap(0) <= DEFAULT_MAX_GAP);
    }

    #[test]
    fn os_jitter_is_in_range() {
        let mut j = os_jitter();
        for _ in 0..100 {
            let r = j();
            assert!((0.0..1.0).contains(&r));
        }
    }

    #[test]
    fn backoff_doubles_and_caps() {
        let t = throttle(0.0);
        assert_eq!(t.gap(1), Duration::from_secs(4));
        assert_eq!(t.gap(2), Duration::from_secs(8));
        assert_eq!(t.gap(10), MAX_BACKOFF_GAP);
    }

    #[tokio::test(start_paused = true)]
    async fn first_request_is_immediate_then_spaced() {
        let t = throttle(0.5);
        let start = Instant::now();
        drop(t.acquire(None).await.unwrap());
        assert_eq!(start.elapsed(), Duration::ZERO);
        drop(t.acquire(None).await.unwrap());
        assert_eq!(start.elapsed(), Duration::from_millis(3500));
    }

    #[tokio::test(start_paused = true)]
    async fn gap_counts_from_when_the_request_finished() {
        let t = throttle(0.0);
        let start = Instant::now();
        {
            let _p = t.acquire(None).await.unwrap();
            tokio::time::sleep(Duration::from_secs(10)).await; // slow request
        }
        drop(t.acquire(None).await.unwrap());
        assert_eq!(start.elapsed(), Duration::from_secs(12));
    }

    #[tokio::test(start_paused = true)]
    async fn idle_time_counts_towards_the_gap() {
        let t = throttle(0.0);
        drop(t.acquire(None).await.unwrap());
        tokio::time::sleep(Duration::from_secs(30)).await;
        let before = Instant::now();
        drop(t.acquire(None).await.unwrap());
        assert_eq!(before.elapsed(), Duration::ZERO);
    }

    #[tokio::test(start_paused = true)]
    async fn backoff_widens_then_success_resets() {
        let t = throttle(0.0);
        let mut p = t.acquire(None).await.unwrap();
        p.backoff();
        drop(p);
        let s = Instant::now();
        let mut p = t.acquire(None).await.unwrap();
        assert_eq!(s.elapsed(), Duration::from_secs(4));
        p.success();
        drop(p);
        let s = Instant::now();
        drop(t.acquire(None).await.unwrap());
        assert_eq!(s.elapsed(), Duration::from_secs(2));
    }

    #[tokio::test(start_paused = true)]
    async fn single_flight() {
        let t = Arc::new(throttle(0.0));
        let p = t.acquire(None).await.unwrap();
        let t2 = t.clone();
        let waiter = tokio::spawn(async move {
            let s = Instant::now();
            drop(t2.acquire(None).await.unwrap());
            s.elapsed()
        });
        tokio::time::sleep(Duration::from_secs(5)).await;
        drop(p);
        // Waited 5 s for the permit, then the 2 s gap.
        assert_eq!(waiter.await.unwrap(), Duration::from_secs(7));
    }

    #[tokio::test(start_paused = true)]
    async fn cancel_interrupts_the_wait() {
        let t = Arc::new(throttle(0.0));
        drop(t.acquire(None).await.unwrap());
        let cancel = CancelToken::default();
        let (t2, c2) = (t.clone(), cancel.clone());
        let waiter = tokio::spawn(async move { t2.acquire(Some(&c2)).await.is_err() });
        tokio::time::sleep(Duration::from_millis(500)).await;
        cancel.cancel();
        assert!(waiter.await.unwrap());
        assert!(cancel.is_cancelled());
    }

    #[tokio::test]
    async fn already_cancelled_token_resolves() {
        let c = CancelToken::default();
        c.cancel();
        c.cancelled().await;
    }
}
