---
id: INC-005
title: Database rejecting the service's credentials
date: 2026-11-29
environment: dev drill (failure injected with rag/eval/capture.js by giving the service the wrong database password)
category: database-credentials-rejected
---

## Summary

The service reached its MySQL database, and the database refused to let it in. Every route that needs the database failed. From the outside it looked the same as the database being unreachable: 500s on public routes and 401s on routes that need a login.

## Detection

- `exception` events with message `Access denied for user 'root'@'172.18.0.1' (using password: YES)`, thrown from `DB._getConnection` in `src/database/database.js`.
- `http 500` with that same message on routes that do not need a login: `GET /api/order/menu`, `GET /api/franchise`, and `PUT /api/auth`.
- `http 401 "unauthorized"` on routes that need a login, with an authorization header sent but no user resolved. As in any database failure, the auth middleware swallows the failed token lookup.
- `db` log events stop.

"Access denied" is the telling detail. It is MySQL's own answer, so the host name resolved, the network path works, and the server is running. Only the login was refused.

## Impact

Total outage for anything backed by data: menu, franchises, login, registration, orders. Signed-in diners saw themselves as logged out.

## Root cause

The user name or password in the service's configuration did not match what the database accepts. Nothing was wrong with the host, the network, or the database's data.

## Resolution

In the drill the password was set back and all routes recovered at once, including for tokens issued before the failure.

In production the credentials come from the `DB_USERNAME` and `DB_PASSWORD` GitHub secrets. CI writes placeholder values into `config.js` for the tests, then the "Create dist" step replaces them with the secrets using `sed`. To fix: make the secrets match the database user (or reset the database user's password to match the secret), then re-run the "CI Pipeline" workflow so a new image is built and ECS is redeployed. Changing `DB_HOSTNAME` does not help; the host is already correct.

## Prevention

- Change the database password and the `DB_PASSWORD` secret together, followed by a deploy.
- Alert on `exception` events whose stack includes `DB._getConnection`.
