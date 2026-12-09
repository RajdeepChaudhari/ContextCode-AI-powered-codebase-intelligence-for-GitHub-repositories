import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { insertUser } from '../db/users.js';

export const registerRouter = Router();

export async function register(email, password) {
  const passwordHash = await bcrypt.hash(password, 12);
  return insertUser({ email, passwordHash });
}

registerRouter.post('/register', async (req, res) => {
  const user = await register(req.body.email, req.body.password);
  res.status(201).json({ id: user.id });
});
