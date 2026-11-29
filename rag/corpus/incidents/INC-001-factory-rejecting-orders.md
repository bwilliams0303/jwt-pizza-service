---
id: INC-001
title: Pizza factory rejecting orders
date: 2026-11-29
environment: dev drill (failure injected with rag/eval/capture.js; the factory's response was simulated)
category: factory-rejecting-orders
---

## Summary

Every pizza purchase failed while the rest of the service kept working. The pizza factory answered the service's order request with an error, and the service passed that on to the diner as a 500. Browsing the menu, logging in, and viewing past orders were unaffected.

## Detection

Three signals appeared together, all on the order path:

- `http POST /api/order -> 500` with response body `{"message":"Failed to fulfill order at factory","followLinkToEndChaos":"https://pizza-factory.cs329.click/api/support/.../report/..."}`. The diner was authenticated.
- A `factory` log event at level `error` for each failed purchase. Its `resBody` held the factory's own message (`chaos monkey` in the drill) and a `reportUrl`.
- No `exception` events. The service handled the failure itself; nothing was thrown.

The metric `pizza_creation_failures` rises with each failed purchase, so an alert on it catches this.

## Impact

Diners could not buy pizza. Each failed attempt still inserted a row into `dinerOrder` and `orderItem`, because the service writes the order to the database before it calls the factory. Those orders exist without a pizza.

## Root cause

The factory reached the service's request and refused it. The service's own code, database, and configuration were healthy. The cause is on the factory's side.

## Resolution

In the drill the injected fault was removed and purchases succeeded again. Against the real factory, the failed response carries a `reportUrl`, which the service returns to the client as `followLinkToEndChaos`; that link is the factory's channel for reporting the failure. Following it was not exercised in the drill.

No redeploy of jwt-pizza-service is needed for this failure.

## Prevention

- Alert on `pizza_creation_failures` and on the 5xx rate for `POST /api/order`.
- Decide what to do with orders that were written to the database but never fulfilled.
