---
id: INC-003
title: Database host name does not resolve
date: 2026-11-29
environment: dev drill (failure injected with rag/eval/capture.js by pointing the service at a database host that does not resolve)
category: database-host-unresolvable
---

## Summary

The service could not reach its MySQL database. Every route that needs the database failed. The failure looked like two different problems at once: 500s on public routes and 401s on routes that need a login.

## Detection

- `exception` events with message `getaddrinfo ENOTFOUND <database host>`, thrown from `DB._getConnection` in `src/database/database.js`.
- `http -> 500` with that same message on routes that do not need a login: `GET /api/order/menu`, `GET /api/franchise`, and `PUT /api/auth`.
- `http -> 401 "unauthorized"` on routes that need a login (`GET /api/user/me`, `GET /api/order`, `POST /api/order`), with an authorization header sent but no user resolved.
- `db` log events stop. A statement is logged only after a connection is opened, so the last successful `db` event marks the start of the outage.

The 401s are misleading. The auth middleware (`setAuthUser`) checks each token against the database; when that lookup throws, it swallows the error and treats the request as not logged in. So a database outage shows up as "unauthorized" for signed-in users, with no exception logged for those requests. The 500s with a connection error on public routes are what separate this from a token problem.

## Impact

Total outage for anything backed by data: menu, franchises, login, registration, orders. Signed-in diners saw themselves as logged out.

## Root cause

The database host in the service's configuration did not resolve, so no connection could be opened. The database itself was not shown to be down; the service was pointed at the wrong place.

## Resolution

In the drill the host was set back and all routes recovered immediately. No sessions were lost: tokens issued before the outage worked again.

In production the host comes from the `DB_HOSTNAME` GitHub secret. CI writes `127.0.0.1` into `config.js` for the tests, then the "Create dist" step replaces it with the secret using `sed`. To fix a wrong host: correct the secret, then re-run the "CI Pipeline" workflow so a new image is built and ECS is redeployed.

## Prevention

- Have `setAuthUser` let database errors through as 500s so an outage is not reported as "unauthorized".
- Alert on `exception` events whose stack includes `DB._getConnection`.
