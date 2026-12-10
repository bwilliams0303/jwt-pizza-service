const MAX_FAILED_LOGINS = 10;
const WINDOW_MS = 15 * 60 * 1000;

// Failed login counts by "ip|email". Keying on both stops password guessing against an account
// without locking out other users who share the same IP (or the account owner on another network).
const failures = new Map();

function currentFailures(key, now) {
  const entry = failures.get(key);
  if (entry && entry.resetAt <= now) {
    failures.delete(key);
    return undefined;
  }
  return entry;
}

// Express middleware for the login route. After MAX_FAILED_LOGINS failures within WINDOW_MS,
// further attempts for that IP and email get 429 until the window ends.
function loginLimiter(req, res, next) {
  const key = `${req.ip}|${String(req.body?.email ?? '').toLowerCase()}`;
  const now = Date.now();
  const entry = currentFailures(key, now);
  if (entry && entry.count >= MAX_FAILED_LOGINS) {
    res.setHeader('Retry-After', Math.ceil((entry.resetAt - now) / 1000));
    return res.status(429).json({ message: 'too many failed login attempts, try again later' });
  }

  res.on('finish', () => {
    if (res.statusCode >= 400) {
      const failed = currentFailures(key, Date.now()) ?? { count: 0, resetAt: Date.now() + WINDOW_MS };
      failed.count++;
      failures.set(key, failed);
    }
  });
  next();
}

module.exports = { loginLimiter, MAX_FAILED_LOGINS, WINDOW_MS };
