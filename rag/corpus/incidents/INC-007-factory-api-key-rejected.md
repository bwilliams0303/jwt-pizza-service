---
id: INC-007
title: Pizza factory rejecting the service's API key
date: 2026-11-29
environment: dev drill (failure injected with rag/eval/capture.js; the factory's response was simulated)
category: factory-api-key-rejected
---

## Summary

Every pizza purchase failed with a 500 because the pizza factory refused the service's API key. To the diner it looked the same as the factory rejecting orders for its own reasons. The rest of the service kept working.

## Detection

- `http 500` on `POST /api/order` with response body `{"message":"Failed to fulfill order at factory"}`. The diner was authenticated.
- A `factory` log event at level `error` for each failed purchase, whose `resBody` is `{"message":"invalid API key"}`.
- No `exception` events.

Two details separate this from a factory that is rejecting orders on its own. The factory's message is about the key. And the factory's response has no `reportUrl`, so the 500 sent to the diner has no `followLinkToEndChaos` link.

The metric `pizza_creation_failures` rises with each failed purchase.

## Impact

Diners could not buy pizza. Each failed attempt still inserted rows into `dinerOrder` and `orderItem`, because the order is written before the factory is called. Menu, login, and order history kept working.

## Root cause

The API key the service sends to the factory (`config.factory.apiKey`) was not one the factory accepts. The factory was up and answering.

## Resolution

In the drill the injected fault was removed and purchases succeeded again.

In production the key comes from the `FACTORY_API_KEY` GitHub secret, written into `config.js` by the CI "Write config file" step. To fix: set the secret to the correct key, then re-run the "CI Pipeline" workflow so a new image is built and ECS is redeployed. The same secret is used by the workflow's "Update coverage" step to post the coverage badge, so a badge that stopped updating is a second sign of a bad key.

There is no factory report link to follow for this failure.

## Prevention

- After changing `FACTORY_API_KEY`, place a test order before calling the deploy done.
- Alert on `pizza_creation_failures`.
