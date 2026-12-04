"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const { RpcScheduler, requestOwner, readScope } = require("../lib/koin-network/rpc-scheduler");
const { PinnedRpcProvider, rpcDiagnostics } = require("../lib/koin-network/rpc-provider");
const { readGroup } = require("../lib/koin-network/read-group");
const CHAIN = "recovery-queue-fixture-chain";
const flush = async () => { for (let n = 0; n < 40; n++) await Promise.resolve(); };
const response = (request, result) => new Response(JSON.stringify({ jsonrpc: "2.0", id: JSON.parse(request.body).id, result }));
function fixture() {
  let now = 0, timerId = 0; const timers = new Map();
  const scheduler = new RpcScheduler({ now: () => now, random: () => 0, schedule: (callback, ms) => {
    const id = ++timerId; timers.set(id, { at: now + ms, callback }); return id;
  } });
  const advance = async ms => {
    const end = now + ms;
    for (;;) {
      const first = [...timers].filter(([, value]) => value.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
      if (!first) break;
      now = first[1].at; timers.delete(first[0]); first[1].callback(); await flush();
    }
    now = end; await flush();
  };
  const settle = async promise => {
    let done = false, value, error;
    promise.then(result => { value = result; done = true; }, reason => { error = reason; done = true; });
    await flush();
    for (let n = 0; !done && n < 500; n++) await advance(50);
    assert.ok(done, "A bounded fixture operation must settle");
    if (error) throw error; return value;
  };
  return { scheduler, advance, settle, now: () => now,
    provider: (urls, fetchImpl, options = {}) => new PinnedRpcProvider(urls, CHAIN, { scheduler, fetchImpl, ...options }) };
}

test("parallel account and verification reads recover after both endpoints cool down", async () => {
  const f = fixture(), urls = ["https://recover-group-one.invalid", "https://recover-group-two.invalid"], calls = [];
  for (const url of urls) { const lease = f.scheduler.attempt(url); lease.throttle(null); lease.close(); }
  await f.advance(1000);
  const p = f.provider(urls, async (url, request) => {
    const body = JSON.parse(request.body); calls.push({ url, ...body });
    return response(request, body.method === "chain.get_chain_id" ? { chain_id: CHAIN } : { index: body.params.index });
  });
  const result = await f.settle(readGroup(p, Array.from({ length: 8 }, (_, index) => () => p.call("chain.read_contract", { index }))));
  assert.deepEqual(result, Array.from({ length: 8 }, (_, index) => ({ index })));
  assert.equal(calls.filter(c => c.method === "chain.read_contract").length, 8);
  assert.ok(calls.every(c => c.url === urls[0]), "Healthy recovery does not force siblings onto the fallback");
  assert.equal(f.scheduler.stats(urls[0]).cooldownRemainingMs, 0);
  assert.equal(f.scheduler.stats(urls[0]).recovering, false);
  assert.equal(f.scheduler.stats(urls[0]).queued, 0);
});

test("a failed full primary recovery permits the whole group to recover on the pinned backup", async () => {
  const f = fixture(), urls = ["https://recover-fail-primary.invalid", "https://recover-good-backup.invalid"], calls = [];
  for (const url of urls) { const lease = f.scheduler.attempt(url); lease.throttle(null); lease.close(); }
  await f.advance(1000);
  const p = f.provider(urls, async (url, request) => {
    const body = JSON.parse(request.body); calls.push({ url, ...body });
    if (url === urls[0] && body.method === "chain.read_contract") return new Response("", { status: 503 });
    return response(request, body.method === "chain.get_chain_id" ? { chain_id: CHAIN } : { index: body.params.index });
  });
  const result = await f.settle(readGroup(p, Array.from({ length: 8 }, (_, index) => () => p.call("chain.read_contract", { index }))));
  assert.deepEqual(result, Array.from({ length: 8 }, (_, index) => ({ index })));
  assert.equal(calls.filter(c => c.url === urls[0] && c.method === "chain.read_contract").length, 1);
  assert.equal(calls.filter(c => c.url === urls[1] && c.method === "chain.read_contract").length, 8);
  assert.equal(f.scheduler.stats(urls[1]).cooldownRemainingMs, 0);
  assert.equal(f.scheduler.stats(urls[1]).queued, 0);
});

test("cancelling a recovery group removes siblings while the probe retains its physical socket", async () => {
  const f = fixture(), url = "https://recover-cancel.invalid", calls = [];
  const initial = f.scheduler.attempt(url); initial.throttle(null); initial.close(); await f.advance(1000);
  let close; const closed = new Promise(resolve => { close = resolve; });
  const p = f.provider([url], async (_url, request) => {
    const body = JSON.parse(request.body); calls.push(body.method);
    if (body.method === "chain.get_chain_id") return response(request, { chain_id: CHAIN });
    await closed; throw Error("Physical transport closed");
  });
  const controller = new AbortController();
  const task = p.withSignal(controller.signal, () => readGroup(p, Array.from({ length: 3 }, () => () => p.call("chain.read_contract", {}))));
  const rejected = assert.rejects(task, error => error.code === "koin_rpc_stopped");
  try {
    await flush(); await f.advance(200);
    assert.equal(f.scheduler.stats(url).queued, 2); assert.equal(f.scheduler.stats(url).active, 1);
    controller.abort(); await rejected;
    assert.equal(f.scheduler.stats(url).queued, 0); assert.equal(f.scheduler.stats(url).active, 1);
    assert.equal(f.scheduler.stats(url).recovering, true);
  } finally { controller.abort(); close(); await rejected; await flush(); }
  assert.equal(f.scheduler.stats(url).active, 0); assert.equal(f.scheduler.stats(url).recovering, false);
  assert.equal(f.scheduler.stats(url).cooldownRemainingMs, 2000);
  assert.deepEqual(calls, ["chain.get_chain_id", "chain.read_contract"]);
});

test("recovery waits stay inside the existing attempt deadline and never send after cancellation", { timeout: 2000 }, async () => {
  const f = fixture(), url = "https://recover-deadline.invalid", calls = [];
  const initial = f.scheduler.attempt(url); initial.throttle(null); initial.close(); await f.advance(1000);
  const p = f.provider([url], async (_url, request) => {
    const body = JSON.parse(request.body); calls.push(body.method);
    if (body.method === "chain.get_chain_id") return response(request, { chain_id: CHAIN });
    await new Promise((resolve, reject) => {
      request.signal.addEventListener("abort", () => reject(Error("Transport closed")), { once: true });
      if (request.signal.aborted) reject(Error("Transport closed"));
    });
  }, { timeoutMs: 100, attemptTimeoutMs: 60 });
  const task = readGroup(p, Array.from({ length: 4 }, () => () => p.call("chain.read_contract", {})));
  const rejected = assert.rejects(task, error => error.code === "koin_rpc_unavailable" && rpcDiagnostics(error).some(row => row.kind === "timeout"));
  await flush(); await f.advance(200); await rejected; await flush();
  assert.equal(f.scheduler.stats(url).active, 0); assert.equal(f.scheduler.stats(url).queued, 0);
  assert.deepEqual(calls, ["chain.get_chain_id", "chain.read_contract"]);
});

test("same-owner recovery waiting is bounded, reserves probe progress, and cannot delay another owner's fallback", async () => {
  const f = fixture(), url = "https://recover-capacity.invalid", scope = requestOwner(true), controller = new AbortController();
  const initial = f.scheduler.attempt(url); initial.throttle(null); initial.close(); await f.advance(1000);
  const probe = f.scheduler.attempt(url, scope);
  const waits = Array.from({ length: 15 }, () => f.scheduler.readAttempt(url, controller.signal, scope).catch(error => error.code));
  assert.equal(f.scheduler.stats(url).queued, 15);
  assert.throws(() => f.scheduler.readAttempt(url, controller.signal, scope), { code: "rpc_queue_full" });
  assert.throws(() => f.scheduler.readAttempt(url, controller.signal, requestOwner(true)), { code: "rpc_endpoint_cooldown" });
  const release = await f.scheduler.slot(url, controller.signal, scope, probe);
  assert.equal(f.scheduler.stats(url).active, 1);
  controller.abort(); assert.deepEqual(await Promise.all(waits), Array(15).fill("rpc_queue_stopped"));
  assert.equal(f.scheduler.stats(url).queued, 0); release(); probe.close();
});

test("a full supported group recovers without weakening chain pinning or caching later observations", async () => {
  const f = fixture(), url = "https://recover-freshness.invalid", calls = [];
  const initial = f.scheduler.attempt(url); initial.throttle(null); initial.close(); await f.advance(1000);
  let chain = CHAIN;
  const p = f.provider([url], async (_url, request) => {
    const body = JSON.parse(request.body); calls.push(body.method);
    return response(request, body.method === "chain.get_chain_id" ? { chain_id: chain } : { observation: calls.length });
  });
  const results = await f.settle(readScope("availability", () => readGroup(p, Array.from({ length: 16 }, () => () => p.call("chain.read_contract", {})))));
  assert.equal(new Set(results.map(r => r.observation)).size, 16);
  chain = "wrong-chain"; const previous = calls.filter(m => m === "chain.read_contract").length;
  await assert.rejects(f.settle(readGroup(p, [() => p.call("chain.read_contract", {}), () => p.getChainId()])), error => error.code === "koin_rpc_chain_mismatch");
  assert.equal(calls.filter(m => m === "chain.read_contract").length, previous);
});
