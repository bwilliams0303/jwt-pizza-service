---
id: INC-006
title: Database schema missing on the server
date: 2026-11-29
environment: dev drill (failure injected with rag/eval/capture.js by pointing the service at a database name that does not exist on the server)
category: database-missing
---

## Summary

The service connected to its MySQL server and logged in, but the database it expects was not there. Every route that needs the database failed. The symptoms matched other database failures: 500s on public routes and 401s on routes that need a login.

## Detection

- `exception` events with message `Unknown database '<name>'`, thrown from `DB._getConnection` in `src/database/database.js` at the `USE` statement.
- `http 500` with that same message on `GET /api/order/menu`, `GET /api/franchise`, and `PUT /api/auth`.
- `http 401 "unauthorized"` on routes that need a login, with an authorization header sent but no user resolved.
- `db` log events stop.

"Unknown database" comes from MySQL after a successful login, so the host, the network, and the credentials are all fine. The server is simply missing the schema.

## Impact

Total outage for anything backed by data. Signed-in diners saw themselves as logged out.

## Root cause

The database named in the service's configuration did not exist on the server the service was connected to.

The service creates its database and tables only once, when the process starts (`initializeDatabase` runs `CREATE DATABASE IF NOT EXISTS` and the table statements). It never checks again. So if the database is dropped, or the server is replaced with an empty one, while the service is running, every request fails until the service restarts.

## Resolution

In the drill the database name was set back and all routes recovered.

In production the name is fixed as `pizza` in the CI "Write config file" step, so a wrong name is unlikely; a missing schema is the case to expect. To fix:

1. Restart the service so `initializeDatabase` runs again: force a new ECS deployment of the `jwt-pizza-service` service, or re-run the "CI Pipeline" workflow. Startup recreates the empty schema and the default admin user.
2. Restore the data. A recreated schema has no menu, franchises, stores, or users. Restore from a database backup, or reseed with `scripts/generateData.sh`.

The restart path was not exercised in the drill; it follows from how `initializeDatabase` works. Changing `DB_HOSTNAME`, `DB_USERNAME`, or `DB_PASSWORD` does not help.

## Prevention

- Keep database backups and know how to restore them.
- Alert on `exception` events whose stack includes `DB._getConnection`.
