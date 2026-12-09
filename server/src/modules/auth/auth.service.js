import bcrypt from 'bcryptjs';
import { prisma } from '../../lib/prisma.js';
import { AppError, conflict, unauthorized } from '../../lib/errors.js';
import { logger } from '../../lib/logger.js';
import { disconnectAccount } from '../github/github.service.js';

const BCRYPT_ROUNDS = 12;
// Pre-computed hash so login takes the same time whether or not the email exists.
const DUMMY_HASH = bcrypt.hashSync('timing-equaliser', BCRYPT_ROUNDS);

export const publicUser = (u) => ({ id: u.id, email: u.email, name: u.name, createdAt: u.createdAt });

export async function register({ email, password, name }) {
  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) throw conflict('An account with this email already exists');
  const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);
  const user = await prisma.user.create({ data: { email, name, passwordHash } });
  return publicUser(user);
}

export async function login({ email, password }) {
  const user = await prisma.user.findUnique({ where: { email } });
  const ok = await bcrypt.compare(password, user?.passwordHash ?? DUMMY_HASH);
  if (!user || !ok) throw unauthorized('Invalid email or password');
  return publicUser(user);
}

export async function updateProfile(userId, { name }) {
  const user = await prisma.user.update({ where: { id: userId }, data: { name } });
  return publicUser(user);
}

async function verifyPassword(userId, password) {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user || !(await bcrypt.compare(password, user.passwordHash))) {
    throw new AppError(400, 'Current password is incorrect', { code: 'INVALID_PASSWORD' });
  }
  return user;
}

/** Changes the password and revokes every existing session (the caller issues a fresh one). */
export async function changePassword(userId, { currentPassword, newPassword }) {
  await verifyPassword(userId, currentPassword);
  const passwordHash = await bcrypt.hash(newPassword, BCRYPT_ROUNDS);
  await prisma.user.update({ where: { id: userId }, data: { passwordHash, tokensValidAfter: new Date() } });
}

export async function revokeSessions(userId) {
  await prisma.user.update({ where: { id: userId }, data: { tokensValidAfter: new Date() } });
}

/**
 * Deletes the account and everything it owns (repositories, chunks, conversations, usage cascade).
 * GitHub grants are revoked first, best effort, so tokens die with the account.
 */
export async function deleteAccount(userId, { password }) {
  await verifyPassword(userId, password);
  const accounts = await prisma.gitHubAccount.findMany({ where: { userId }, select: { id: true } });
  for (const a of accounts) {
    await disconnectAccount(userId, a.id).catch((err) => logger.warn({ err: err.message }, 'GitHub disconnect during account deletion failed'));
  }
  await prisma.user.delete({ where: { id: userId } });
}
