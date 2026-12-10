const request = require('supertest');
const app = require('./service');
const version = require('./version.json');
const { DB } = require('./database/database.js');

beforeAll(async () => {
  // Let the database finish initializing so it doesn't log after the tests complete.
  await DB.initialized;
});

test('welcome', async () => {
  const res = await request(app).get('/');
  expect(res.status).toBe(200);
  expect(res.body).toEqual({ message: 'welcome to JWT Pizza', version: version.version });
});

test('docs', async () => {
  const res = await request(app).get('/api/docs');
  expect(res.status).toBe(200);
  expect(res.body.version).toBe(version.version);
  expect(res.body.endpoints.length).toBeGreaterThan(0);
  expect(res.body.config).toBeUndefined();
});

test('error responses do not include a stack trace', async () => {
  const res = await request(app).put('/api/auth').set('Content-Type', 'application/json').send('{ not json');
  expect(res.status).toBe(400);
  expect(res.body.stack).toBeUndefined();
});

test('unexpected errors return a generic message', async () => {
  jest.spyOn(DB, 'getMenu').mockRejectedValueOnce(new Error('connect ECONNREFUSED 10.0.0.5:3306'));
  const res = await request(app).get('/api/order/menu');
  expect(res.status).toBe(500);
  expect(res.body).toEqual({ message: 'internal server error' });
});

test('unknown endpoint', async () => {
  const res = await request(app).get('/api/does-not-exist');
  expect(res.status).toBe(404);
  expect(res.body.message).toBe('unknown endpoint');
});

test('a request that throws is logged as an exception', async () => {
  const fetchSpy = jest.spyOn(global, 'fetch');

  const res = await request(app).put('/api/auth').set('Content-Type', 'application/json').send('{ not json');

  expect(res.status).toBe(400);
  const logged = fetchSpy.mock.calls.map(([, options]) => JSON.parse(options.body).streams[0]);
  const exception = logged.find((stream) => stream.stream.type === 'exception');
  expect(exception.stream.level).toBe('warn');
  expect(JSON.parse(exception.values[0][1])).toMatchObject({ method: 'PUT', path: '/api/auth', message: expect.stringContaining('JSON') });
});
