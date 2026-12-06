// shopdesk — scrypt password hashing + session middleware (SQLite-backed)
import crypto from 'node:crypto';
import { db, nowLocal, newId } from './db.js';

const SESSION_DAYS = 30;
export const COOKIE = 'shopdesk_session';

export function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const derived = crypto.scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 });
  return `scrypt$16384$8$1$${salt.toString('hex')}$${derived.toString('hex')}`;
}

export function verifyPassword(password, stored) {
  try {
    const [scheme, N, r, p, saltHex, hashHex] = String(stored).split('$');
    if (scheme !== 'scrypt') return false;
    const derived = crypto.scryptSync(password, Buffer.from(saltHex, 'hex'), 64, { N: Number(N), r: Number(r), p: Number(p) });
    const expected = Buffer.from(hashHex, 'hex');
    return derived.length === expected.length && crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

export function createSession(user) {
  const token = crypto.randomBytes(32).toString('hex');
  const expiresAt = Date.now() + SESSION_DAYS * 86400 * 1000;
  db.prepare('INSERT INTO sessions (token, user_id, business_id, expires_at, created_at) VALUES (?, ?, ?, ?, ?)')
    .run(token, user.id, user.business_id, expiresAt, nowLocal());
  return token;
}

export function destroySession(token) {
  db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
}

export function parseCookies(header = '') {
  const out = {};
  for (const part of String(header).split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
  }
  return out;
}

export function attachUser(req, _res, next) {
  try {
    const cookies = parseCookies(req.headers.cookie || '');
    req.sessionToken = cookies[COOKIE] || null;
    req.user = null;
    req.businessId = null;
    if (req.sessionToken) {
      // opportunistic cleanup of expired sessions
      db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(Date.now());
      const session = db.prepare('SELECT * FROM sessions WHERE token = ? AND expires_at > ?').get(req.sessionToken, Date.now());
      if (session) {
        const user = db.prepare('SELECT id, name, email, role, business_id FROM users WHERE id = ?').get(session.user_id);
        if (user) {
          req.user = { id: user.id, name: user.name, email: user.email, role: user.role, businessId: user.business_id };
          req.businessId = user.business_id;
        }
      }
    }
  } catch (err) {
    console.error('attachUser failed:', err);
    req.user = null; req.businessId = null;
  }
  next();
}

export function requireAuth(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'Please sign in to continue.' });
  next();
}

export function requireAdmin(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'Please sign in to continue.' });
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'Only an admin can do that.' });
  next();
}

export function sessionCookie(token, secure = true) {
  return `${COOKIE}=${token}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}${secure ? '; Secure' : ''}`;
}

export function clearSessionCookie() {
  return `${COOKIE}=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0`;
}
