const request = require('supertest');
const app = require('../service');
const { Role, DB } = require('../database/database.js');
const config = require('../config.js');
const logger = require('../logger.js');

let adminAuthToken;
let dinerAuthToken;
let menuItem;

if (process.env.VSCODE_INSPECTOR_OPTIONS) {
  jest.setTimeout(60 * 1000 * 5); // 5 minutes
}

beforeAll(async () => {
  const admin = await createAdminUser();
  adminAuthToken = (await request(app).put('/api/auth').send(admin)).body.token;

  const diner = { name: 'pizza diner', email: randomName() + '@test.com', password: 'a' };
  dinerAuthToken = (await request(app).post('/api/auth').send(diner)).body.token;
});

afterEach(() => {
  jest.restoreAllMocks();
});

test('admin can add a menu item', async () => {
  const item = { title: randomName(), description: 'test pizza', image: 'pizza1.png', price: 0.0001 };
  const addRes = await request(app).put('/api/order/menu').set('Authorization', `Bearer ${adminAuthToken}`).send(item);
  expect(addRes.status).toBe(200);

  menuItem = addRes.body.find((m) => m.title === item.title);
  expect(menuItem).toMatchObject(item);
});

test('diner cannot add a menu item', async () => {
  const item = { title: randomName(), description: 'test pizza', image: 'pizza1.png', price: 0.0001 };
  const addRes = await request(app).put('/api/order/menu').set('Authorization', `Bearer ${dinerAuthToken}`).send(item);
  expect(addRes.status).toBe(403);
  expect(addRes.body.message).toBe('unable to add menu item');
});

test('get menu', async () => {
  const menuRes = await request(app).get('/api/order/menu');
  expect(menuRes.status).toBe(200);
  expect(menuRes.body).toEqual(expect.arrayContaining([expect.objectContaining({ id: menuItem.id })]));
});

// Don't call the real pizza factory from a test. Only factory calls get this response; other fetches (logging) are unaffected.
function mockFactory(response) {
  const otherFetch = global.fetch;
  jest.spyOn(global, 'fetch').mockImplementation((url, options) => (String(url).startsWith(config.factory.url) ? Promise.resolve(response) : otherFetch(url, options)));
}

test('create order', async () => {
  mockFactory({ ok: true, json: async () => ({ reportUrl: 'http://report', jwt: 'factory.jwt.token' }) });
  const factoryLogger = jest.spyOn(logger, 'factoryLogger');

  const order = { franchiseId: 1, storeId: 1, items: [{ menuId: menuItem.id, description: menuItem.title, price: menuItem.price }] };
  const orderRes = await request(app).post('/api/order').set('Authorization', `Bearer ${dinerAuthToken}`).send(order);
  expect(orderRes.status).toBe(200);
  expect(orderRes.body.order).toMatchObject(order);
  expect(orderRes.body.jwt).toBe('factory.jwt.token');
  expect(orderRes.body.followLinkToEndChaos).toBe('http://report');
  expect(factoryLogger).toHaveBeenCalledWith(true, { diner: expect.objectContaining({ email: expect.any(String) }), order: expect.objectContaining(order) }, { reportUrl: 'http://report', jwt: 'factory.jwt.token' });
});

test('create order fails when factory fails', async () => {
  mockFactory({ ok: false, json: async () => ({ reportUrl: 'http://report' }) });

  const order = { franchiseId: 1, storeId: 1, items: [{ menuId: menuItem.id, description: menuItem.title, price: menuItem.price }] };
  const orderRes = await request(app).post('/api/order').set('Authorization', `Bearer ${dinerAuthToken}`).send(order);
  expect(orderRes.status).toBe(500);
  expect(orderRes.body.message).toBe('Failed to fulfill order at factory');
});

test('order uses menu prices, not the prices the client sends', async () => {
  mockFactory({ ok: true, json: async () => ({ reportUrl: 'http://report', jwt: 'factory.jwt.token' }) });

  const order = { franchiseId: 1, storeId: 1, items: [{ menuId: menuItem.id, description: 'free pizza', price: -1000 }] };
  const orderRes = await request(app).post('/api/order').set('Authorization', `Bearer ${dinerAuthToken}`).send(order);
  expect(orderRes.status).toBe(200);
  expect(orderRes.body.order.items).toEqual([{ menuId: menuItem.id, description: menuItem.title, price: menuItem.price }]);
});

test('order with an unknown menu item is rejected', async () => {
  const order = { franchiseId: 1, storeId: 1, items: [{ menuId: -1, description: 'Veggie', price: 0.0038 }] };
  const orderRes = await request(app).post('/api/order').set('Authorization', `Bearer ${dinerAuthToken}`).send(order);
  expect(orderRes.status).toBe(400);
  expect(orderRes.body.message).toBe('unknown menu item -1');
});

test('order with no items is rejected', async () => {
  const orderRes = await request(app).post('/api/order').set('Authorization', `Bearer ${dinerAuthToken}`).send({ franchiseId: 1, storeId: 1, items: [] });
  expect(orderRes.status).toBe(400);
});

test('get orders', async () => {
  const ordersRes = await request(app).get('/api/order').set('Authorization', `Bearer ${dinerAuthToken}`);
  expect(ordersRes.status).toBe(200);
  expect(ordersRes.body.orders.length).toBeGreaterThan(0);
  expect(ordersRes.body.orders[0].items[0].menuId).toBe(menuItem.id);
});

test('get orders requires auth', async () => {
  const ordersRes = await request(app).get('/api/order');
  expect(ordersRes.status).toBe(401);
});

test('diner cannot turn on chaos', async () => {
  const chaosRes = await request(app).put('/api/order/chaos/true').set('Authorization', `Bearer ${dinerAuthToken}`);
  expect(chaosRes.status).toBe(200);
  expect(chaosRes.body).toEqual({ chaos: false });
});

test('admin chaos fails orders until it is turned off', async () => {
  const order = { franchiseId: 1, storeId: 1, items: [{ menuId: menuItem.id, description: menuItem.title, price: menuItem.price }] };
  mockFactory({ ok: true, json: async () => ({ reportUrl: 'http://report', jwt: 'factory.jwt.token' }) });
  jest.spyOn(Math, 'random').mockReturnValue(0);

  const onRes = await request(app).put('/api/order/chaos/true').set('Authorization', `Bearer ${adminAuthToken}`);
  expect(onRes.body).toEqual({ chaos: true });
  const failedRes = await request(app).post('/api/order').set('Authorization', `Bearer ${dinerAuthToken}`).send(order);
  expect(failedRes.status).toBe(500);
  expect(failedRes.body.message).toBe('Chaos monkey');

  const offRes = await request(app).put('/api/order/chaos/false').set('Authorization', `Bearer ${adminAuthToken}`);
  expect(offRes.body).toEqual({ chaos: false });
  const orderRes = await request(app).post('/api/order').set('Authorization', `Bearer ${dinerAuthToken}`).send(order);
  expect(orderRes.status).toBe(200);
});

function randomName() {
  return Math.random().toString(36).substring(2, 12);
}

async function createAdminUser() {
  let user = { password: 'toomanysecrets', roles: [{ role: Role.Admin }] };
  user.name = randomName();
  user.email = user.name + '@admin.com';

  user = await DB.addUser(user);
  return { ...user, password: 'toomanysecrets' };
}
