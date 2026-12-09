import jwt from 'jsonwebtoken';
import { env, isProd } from '../config/env.js';

export const AUTH_COOKIE = 'cc_token';

export const signAccessToken = (userId) =>
  jwt.sign({ sub: userId }, env.JWT_SECRET, { expiresIn: env.JWT_EXPIRES_IN, algorithm: 'HS256' });

export const verifyAccessToken = (token) => jwt.verify(token, env.JWT_SECRET, { algorithms: ['HS256'] });

function maxAgeMs() {
  const m = /^(\d+)([smhd])$/.exec(env.JWT_EXPIRES_IN);
  if (!m) return 7 * 24 * 3600 * 1000;
  return Number(m[1]) * { s: 1e3, m: 6e4, h: 36e5, d: 864e5 }[m[2]];
}

export const authCookieOptions = () => ({
  httpOnly: true,
  secure: isProd,
  sameSite: 'lax',
  path: '/',
  maxAge: maxAgeMs(),
});
