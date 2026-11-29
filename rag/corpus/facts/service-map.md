---
id: FACT-service-map
title: jwt-pizza-service map
---

## Routes and what each depends on

| Route | Needs login | Database | Pizza factory |
|---|---|---|---|
| `GET /api/order/menu` | no | yes | no |
| `GET /api/franchise` | no | yes | no |
| `POST /api/auth` (register) | no | yes | no |
| `PUT /api/auth` (login) | no | yes | no |
| `DELETE /api/auth` (logout) | yes | yes | no |
| `GET /api/user/me` | yes | token lookup only | no |
| `GET /api/order` (order history) | yes | yes | no |
| `POST /api/order` (buy pizza) | yes | yes | yes |
| `GET /api/docs`, `GET /` | no | no | no |

Every request that carries a token causes one database lookup in the auth middleware, whatever the route.

## How a request can fail without an exception being logged

- The auth middleware `setAuthUser` wraps the token lookup and the signature check in one try/catch. Any error there, including a database error, leaves the request without a user, and routes that need a login answer `401 unauthorized`.
- `POST /api/order` handles a failed response from the factory itself: it logs a `factory` error and answers `500 Failed to fulfill order at factory`.
- Responses in the 400s are logged at level `warn`, 500s at `error`. A 404 for an unknown path or a 401 without an authorization header is a caller's mistake, not a service fault.

## Where configuration comes from in production

`src/config.js` is written by the "Write config file" step of the "CI Pipeline" GitHub Actions workflow, from repository secrets:

- `JWT_SECRET` -> `jwtSecret`
- `FACTORY_API_KEY` -> `factory.apiKey` (the factory URL is fixed in the workflow)
- `DB_HOSTNAME`, `DB_USERNAME`, `DB_PASSWORD` -> substituted into `db.connection` by `sed` in the "Create dist" step
- `METRICS_*` and `LOGGING_*` -> Grafana Cloud credentials

A changed secret takes effect only after the workflow runs again: it builds a new image, pushes it to ECR, and forces a new ECS deployment of the `jwt-pizza-service` service.

## Logs and metrics

Logs go to Grafana Loki with labels `component` (`jwt-pizza-service` in production), `level`, and `type`. Types are `http`, `db`, `factory`, and `exception`. A `db` event is one SQL statement and is written only after a connection is open. A `factory` event is written only after the factory responds.

Metrics that matter in an incident: `pizza_creation_failures`, `auth_attempts` by status, `requests` by method, and endpoint latency.
