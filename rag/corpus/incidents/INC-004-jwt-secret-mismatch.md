---
id: INC-004
title: JWT secret changed, existing sessions rejected
date: 2026-11-29
environment: dev drill (failure injected with rag/eval/capture.js by changing the JWT secret while tokens signed with the old one were in use)
category: jwt-secret-mismatch
---

## Summary

Signed-in diners were rejected on every request that needs a login, while the service itself was healthy. The secret used to verify login tokens no longer matched the one the tokens were signed with.

## Detection

- `http -> 401 "unauthorized"` on routes that need a login (`GET /api/user/me`, `GET /api/order`, `POST /api/order`), with an authorization header sent but no user resolved.
- No 5xx responses and no `exception` events anywhere.
- `db` log events continue normally. The token lookup `SELECT userId FROM auth WHERE token=?` still runs and still finds the token.
- Public routes (`GET /api/order/menu`, `GET /api/franchise`) keep returning 200, and `PUT /api/auth` (login) keeps returning 200.

The auth middleware (`setAuthUser`) verifies each token's signature with `config.jwtSecret`. When verification fails it swallows the error and treats the request as not logged in, so nothing is logged except the 401.

## Impact

Every diner holding a token from before the change was effectively logged out. No data was lost and no purchase was half-completed: requests were refused before any work was done.

## Root cause

`jwtSecret` changed between the time tokens were issued and the time they were checked. Tokens are signed and verified with the same secret, so every earlier token failed verification.

## Resolution

In the drill the secret was set back and the old tokens worked again.

In production the secret comes from the `JWT_SECRET` GitHub secret, written into `config.js` by the CI "Write config file" step. Two ways out:

1. If the change was a mistake, restore the previous value and re-run the "CI Pipeline" workflow to redeploy. Existing sessions resume.
2. If the change was intended (a rotation), no fix is needed on the service. Diners log in again with `PUT /api/auth` and receive a token signed with the new secret.

## Prevention

- Treat a `JWT_SECRET` change as a planned event that logs everyone out.
- Alert on the 401 rate for requests that carry an authorization header.
