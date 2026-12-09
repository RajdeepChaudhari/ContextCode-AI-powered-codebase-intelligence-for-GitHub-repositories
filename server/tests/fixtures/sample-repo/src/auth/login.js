import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { findUserByEmail } from '../db/users.js';
import { createSession } from './session.js';

export const loginRouter = Router();

/**
 * Verifies the password and starts a session.
 */
export async function login(email, password) {
  const user = await findUserByEmail(email);
  if (!user) {
    return null;
  }
  const ok = await bcrypt.compare(password, user.passwordHash);
  return ok ? createSession(user) : null;
}

loginRouter.post('/login', async (req, res) => {
  const session = await login(req.body.email, req.body.password);
  if (!session) {
    return res.status(401).json({ error: 'Invalid email or password' });
  }
  res.json({ token: session.token });
});
