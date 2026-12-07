//! Nonce-correlated pending replies.

use std::collections::HashMap;
use std::sync::Mutex;

use tokio::sync::oneshot;

#[derive(Debug, PartialEq, Eq, thiserror::Error)]
pub enum ResolveError {
    #[error("unknown or already-answered request id")]
    UnknownId,
}

/// Map of in-flight request ids to the waiting receiver.
///
/// Ids are random v4 UUIDs, so a page script cannot guess one to forge a
/// reply. Each id resolves at most once; unknown or duplicate ids are refused.
pub struct Pending<T> {
    waiting: Mutex<HashMap<String, oneshot::Sender<T>>>,
}

impl<T> Default for Pending<T> {
    fn default() -> Self {
        Self {
            waiting: Mutex::new(HashMap::new()),
        }
    }
}

impl<T> Pending<T> {
    pub fn register(&self) -> (String, oneshot::Receiver<T>) {
        let id = uuid::Uuid::new_v4().to_string();
        let (tx, rx) = oneshot::channel();
        self.lock().insert(id.clone(), tx);
        (id, rx)
    }

    pub fn resolve(&self, id: &str, value: T) -> Result<(), ResolveError> {
        let tx = self.lock().remove(id).ok_or(ResolveError::UnknownId)?;
        // The receiver may have timed out and been dropped; that is fine.
        let _ = tx.send(value);
        Ok(())
    }

    pub fn cancel(&self, id: &str) {
        self.lock().remove(id);
    }

    #[cfg(test)]
    fn len(&self) -> usize {
        self.lock().len()
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, HashMap<String, oneshot::Sender<T>>> {
        // A poisoned lock only means another thread panicked mid-insert; the
        // map itself is still usable.
        self.waiting.lock().unwrap_or_else(|e| e.into_inner())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn resolves_registered_id() {
        let p = Pending::default();
        let (id, rx) = p.register();
        p.resolve(&id, 42).unwrap();
        assert_eq!(rx.await.unwrap(), 42);
        assert_eq!(p.len(), 0);
    }

    #[test]
    fn unknown_id_is_refused() {
        let p: Pending<i32> = Pending::default();
        assert_eq!(p.resolve("nope", 1), Err(ResolveError::UnknownId));
    }

    #[test]
    fn duplicate_reply_is_refused() {
        let p = Pending::default();
        let (id, _rx) = p.register();
        p.resolve(&id, 1).unwrap();
        assert_eq!(p.resolve(&id, 2), Err(ResolveError::UnknownId));
    }

    #[test]
    fn cancelled_id_is_refused() {
        let p = Pending::default();
        let (id, _rx) = p.register();
        p.cancel(&id);
        assert_eq!(p.resolve(&id, 1), Err(ResolveError::UnknownId));
    }

    #[test]
    fn ids_are_unique() {
        let p: Pending<()> = Pending::default();
        let (a, _ra) = p.register();
        let (b, _rb) = p.register();
        assert_ne!(a, b);
    }
}
