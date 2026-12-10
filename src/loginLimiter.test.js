const request = require('supertest');
const app = require('./service');
const { DB } = require('./database/database.js');
const { MAX_FAILED_LOGINS, WINDOW_MS } = require('./loginLimiter.js');

const user = { name: 'limited diner', password: 'right' };

beforeAll(async () => {
  user.email = Math.random().toString(36).substring(2, 12) + '@test.com';
  await request(app).post('/api/auth').send(user);
});

afterEach(() => {
  jest.restoreAllMocks();
});

async function failLogins(email, count) {
  for (let i = 0; i < count; i++) {
    await request(app).put('/api/auth').send({ email, password: 'wrong' });
  }
}

test('login is blocked after too many failed attempts, even with the right password', async () => {
  await failLogins(user.email, MAX_FAILED_LOGINS);

  const blockedRes = await request(app).put('/api/auth').send(user);
  expect(blockedRes.status).toBe(429);
  expect(blockedRes.body.message).toBe('too many failed login attempts, try again later');
  expect(Number(blockedRes.headers['retry-after'])).toBeGreaterThan(0);
});

test('other accounts can still log in while one is blocked', async () => {
  const other = { name: 'other diner', email: Math.random().toString(36).substring(2, 12) + '@test.com', password: 'b' };
  await request(app).post('/api/auth').send(other);

  const loginRes = await request(app).put('/api/auth').send(other);
  expect(loginRes.status).toBe(200);
});

test('login works again once the window has passed', async () => {
  const later = Date.now() + WINDOW_MS + 1000;
  jest.spyOn(Date, 'now').mockReturnValue(later);

  const loginRes = await request(app).put('/api/auth').send(user);
  expect(loginRes.status).toBe(200);
  await DB.logoutUser(loginRes.body.token);
});
