import { prisma } from '../lib/prisma.js';
import { AUTH_COOKIE, verifyAccessToken } from '../lib/jwt.js';
import { unauthorized } from '../lib/errors.js';

function extractToken(req) {
  const header = req.get('authorization');
  if (header?.startsWith('Bearer ')) return header.slice(7);
  return req.cookies?.[AUTH_COOKIE];
}

/** Verifies the JWT and attaches `req.user = { id, email, name }`. */
export async function requireAuth(req, _res, next) {
  const token = extractToken(req);
  if (!token) throw unauthorized();

  let payload;
  try {
    payload = verifyAccessToken(token);
  } catch {
    throw unauthorized('Session expired or invalid');
  }

  const found = await prisma.user.findUnique({
    where: { id: payload.sub },
    select: { id: true, email: true, name: true, createdAt: true, tokensValidAfter: true },
  });
  if (!found) throw unauthorized('Account no longer exists');
  const { tokensValidAfter, ...user } = found;
  // Revoked by a password change or "sign out everywhere". iat has 1-second resolution, so tokens from the
  // revocation second are rejected too; fresh tokens are issued in the following second.
  if (tokensValidAfter && payload.iat <= Math.floor(tokensValidAfter.getTime() / 1000)) {
    throw unauthorized('Session expired or invalid');
  }

  req.user = user;
  next();
}
