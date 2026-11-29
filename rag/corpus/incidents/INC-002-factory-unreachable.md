---
id: INC-002
title: Pizza factory unreachable
date: 2026-11-29
environment: dev drill (failure injected with rag/eval/capture.js; the network failure was simulated)
category: factory-unreachable
---

## Summary

Every pizza purchase failed with a 500 because the service could not open a connection to the pizza factory at all. Unlike a factory rejection, the factory never answered, so the service threw an unhandled error instead of handling a failed response.

## Detection

- An `exception` event with message `fetch failed` on `POST /api/order`. The stack points at the factory call: `at /usr/src/app/src/routes/orderRouter.js:86`.
- `http POST /api/order -> 500` with response body `{"message":"fetch failed", ...}`. The diner was authenticated.
- No `factory` log event for the failed purchases. The factory log line is written only after the factory responds, so its absence next to failing orders is the distinguishing sign.

The metric `pizza_creation_failures` does not move during this failure. It is recorded after the factory responds, and here the call never returns. Detection has to come from the 5xx rate on `POST /api/order` or from `exception` logs.

## Impact

Diners could not buy pizza. As with any failed purchase, the order rows were already written to `dinerOrder` and `orderItem` before the factory call. Menu, login, and order history kept working.

## Root cause

The outbound HTTPS call from the service to `config.factory.url` failed at the network level (timeout or refused connection). Nothing was wrong with the request itself.

## Resolution

In the drill the injected fault was removed and purchases succeeded again. In production, check in this order:

1. `factory.url` in the deployed `config.js`. CI writes it as `https://pizza-factory.cs329.click` in the "Write config file" step.
2. Whether the factory host is up, from outside the service.
3. Outbound network access from the ECS task.

## Prevention

- Wrap the factory call so a network failure is handled like a rejection: logged as a `factory` error and counted in `pizza_creation_failures`.
- Give the factory call a timeout.
