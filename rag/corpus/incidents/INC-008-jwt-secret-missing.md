---
id: INC-008
title: JWT secret empty, nobody can log in
date: 2026-11-29
environment: dev drill (failure injected with rag/eval/capture.js by setting the JWT secret to an empty string)
category: jwt-secret-missing
---

## Summary

Nobody could log in or register, and everyone already signed in was rejected. The service had no secret to sign or verify login tokens with. Browsing the menu and franchises still worked.

## Detection

- `exception` events with message `secretOrPrivateKey must have a value`, thrown by the `jsonwebtoken` library's `sign` from `setAuth` in `src/routes/authRouter.js`.
- `http 500` with that same message on `PUT /api/auth` (login). Registration (`POST /api/auth`) issues a token through the same function and fails the same way.
- `http 401 "unauthorized"` on routes that need a login (`GET /api/user/me`, `GET /api/order`, `POST /api/order`), with an authorization header sent but no user resolved.
- `db` log events continue, and public routes (`GET /api/order/menu`, `GET /api/franchise`) keep returning 200.

The 401s alone look like a changed JWT secret. The difference is that login itself fails with a 500 and an exception. After a changed secret, login keeps working and hands out new tokens; here it cannot hand out any.

## Impact

Total loss of sign-in. Existing sessions were rejected and no new session could be started, so no one could order.

A registration attempted during the failure still creates the user: the account is written to the database before the token is issued, and then the request fails with a 500. Those diners have an account and were told the sign-up failed.

## Root cause

`jwtSecret` in the service's configuration was an empty string. Signing a token with no secret throws, and verifying one with no secret fails, so both directions broke at once.

## Resolution

In the drill the secret was set back. Logins worked again, and tokens issued before the failure were accepted again.

In production the secret comes from the `JWT_SECRET` GitHub secret, written into `config.js` by the CI "Write config file" step. A secret that is unset or misnamed is substituted as an empty string, without an error from that step. To fix: set `JWT_SECRET`, then re-run the "CI Pipeline" workflow to build and redeploy.

- Setting it to the value it had before lets existing sessions resume.
- Setting it to a new value works too, but every diner has to log in again with `PUT /api/auth`.

Unlike a changed secret, there is no option to leave it and have diners log in again: logging in is what is broken.

## Prevention

- Refuse to start when `jwtSecret` is empty, so a bad configuration fails at deploy time.
- Alert on 5xx responses from `PUT /api/auth`.
