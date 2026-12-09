import crypto from 'node:crypto';

const sessions = new Map();

export function createSession(user) {
  const token = crypto.randomBytes(24).toString('hex');
  sessions.set(token, { userId: user.id, createdAt: Date.now() });
  return { token };
}

export function getSession(token) {
  return sessions.get(token) ?? null;
}
