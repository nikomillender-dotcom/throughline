// Idempotency guard for the Monday digest scheduler (section 9): at most one
// digest per user per calendar date, even if the scheduler tick overlaps its
// own interval or the process restarts mid-minute.
export function alreadySentToday(db, userId, dateStr) {
  const row = db.prepare("SELECT 1 FROM digest_log WHERE user_id = ? AND sent_date = ?").get(userId, dateStr);
  return !!row;
}

export function markSent(db, userId, dateStr, sentAtIso) {
  db.prepare("INSERT OR IGNORE INTO digest_log (user_id, sent_date, sent_at) VALUES (?, ?, ?)").run(
    userId, dateStr, sentAtIso
  );
}
