import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { app, createUser, resetDb } from './helpers.js';
import { prisma } from '../src/lib/prisma.js';

beforeEach(resetDb);
afterAll(() => prisma.$disconnect());

describe('POST /api/auth/register', () => {
  it('creates a user, hashes the password and sets an httpOnly session cookie', async () => {
    const res = await request(app)
      .post('/api/auth/register')
      .send({ name: 'Ada', email: '  Ada@Example.com ', password: 'Passw0rd!' })
      .expect(201);

    expect(res.body.user).toMatchObject({ name: 'Ada', email: 'ada@example.com' });
    expect(res.body.user.passwordHash).toBeUndefined();
    const cookie = res.headers['set-cookie'].find((c) => c.startsWith('cc_token='));
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Lax/i);

    const stored = await prisma.user.findUnique({ where: { email: 'ada@example.com' } });
    expect(stored.passwordHash).not.toBe('Passw0rd!');
    expect(stored.passwordHash).toMatch(/^\$2[aby]\$12\$/);
  });

  it('rejects duplicate emails with 409', async () => {
    await createUser({ email: 'dup@example.com' });
    const res = await request(app)
      .post('/api/auth/register')
      .send({ name: 'Dup', email: 'DUP@example.com', password: 'Passw0rd!' })
      .expect(409);
    expect(res.body.error.code).toBe('CONFLICT');
  });

  it.each([
    [{ name: 'A', email: 'a@example.com', password: 'short1' }, 'at least 8'],
    [{ name: 'A', email: 'a@example.com', password: 'longpassword' }, 'number'],
    [{ name: 'A', email: 'not-an-email', password: 'Passw0rd!' }, 'valid email'],
    [{ email: 'a@example.com', password: 'Passw0rd!' }, 'Name is required'],
  ])('validates input %#', async (body, message) => {
    const res = await request(app).post('/api/auth/register').send(body).expect(400);
    expect(res.body.error.message).toContain(message);
  });

  it('rejects malformed JSON with 400', async () => {
    await request(app).post('/api/auth/register').set('content-type', 'application/json').send('{bad').expect(400);
  });
});

describe('POST /api/auth/login', () => {
  it('logs in with correct credentials', async () => {
    const { user, password } = await createUser();
    const res = await request(app).post('/api/auth/login').send({ email: user.email, password }).expect(200);
    expect(res.body.user.id).toBe(user.id);
    expect(res.headers['set-cookie'].some((c) => c.startsWith('cc_token='))).toBe(true);
  });

  it('returns the same 401 for a wrong password and an unknown email', async () => {
    const { user } = await createUser();
    const wrong = await request(app).post('/api/auth/login').send({ email: user.email, password: 'Wrong123!' }).expect(401);
    const unknown = await request(app).post('/api/auth/login').send({ email: 'nobody@example.com', password: 'Wrong123!' }).expect(401);
    expect(wrong.body.error.message).toBe(unknown.body.error.message);
  });
});

describe('session handling', () => {
  it('GET /me works with the cookie and with a Bearer token', async () => {
    const { agent, user, token } = await createUser();
    expect((await agent.get('/api/auth/me').expect(200)).body.user.id).toBe(user.id);
    const res = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${token}`).expect(200);
    expect(res.body.user.email).toBe(user.email);
  });

  it('rejects missing, forged and expired tokens', async () => {
    const { user } = await createUser();
    await request(app).get('/api/auth/me').expect(401);

    const forged = jwt.sign({ sub: user.id }, 'not-the-server-secret-not-the-server-secret');
    await request(app).get('/api/auth/me').set('Authorization', `Bearer ${forged}`).expect(401);

    const expired = jwt.sign({ sub: user.id }, process.env.JWT_SECRET, { expiresIn: -10 });
    await request(app).get('/api/auth/me').set('Authorization', `Bearer ${expired}`).expect(401);

    const noneAlg = jwt.sign({ sub: user.id }, '', { algorithm: 'none' });
    await request(app).get('/api/auth/me').set('Authorization', `Bearer ${noneAlg}`).expect(401);
  });

  it('rejects tokens for deleted users', async () => {
    const { token, user } = await createUser();
    await prisma.user.delete({ where: { id: user.id } });
    await request(app).get('/api/auth/me').set('Authorization', `Bearer ${token}`).expect(401);
  });

  it('logout clears the session cookie', async () => {
    const { agent } = await createUser();
    const res = await agent.post('/api/auth/logout').expect(204);
    expect(res.headers['set-cookie'][0]).toMatch(/cc_token=;/);
    await agent.get('/api/auth/me').expect(401);
  });
});
