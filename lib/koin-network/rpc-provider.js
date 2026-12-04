"use strict";
const { Provider } = require("koilib");
const { AsyncLocalStorage } = require("node:async_hooks");
const { rpcFetch } = require("./rpc-http");
const D = require("./rpc-diagnostics");
const Gateway = require("./rpc-gateway-diagnostics");
const { SharedPins } = require("./rpc-shared-pin");
const { endpointAttempt, endpointReadAttempt, endpointSlot, endpointStats, requestOwner } = require("./rpc-scheduler");
const { retryDelayMs } = require("./rpc-backoff");

const READS = new Set([
  "chain.get_chain_id", "chain.get_head_info", "chain.get_account_rc",
  "chain.get_account_nonce", "chain.read_contract", "chain.get_resource_limits",
  "chain.get_fork_heads", "transaction_store.get_transactions_by_id",
  "block_store.get_blocks_by_id", "block_store.get_blocks_by_height",
]);
function retryableMethod(method, params) {
  return READS.has(method) ||
    (method === "chain.invoke_system_call" &&
      ["get_contract_metadata", "get_contract_address"].includes(params?.name)) ||
    (method === "chain.submit_transaction" && params?.broadcast === false);
}
class RpcFailure extends Error {
  constructor(message, retryable = false, code = "koin_rpc_unavailable") {
    super(message); this.retryable = retryable; this.code = code;
  }
}
const unavailable = () => new RpcFailure(
  "KOIN RPC is temporarily unavailable. Check confirmation again shortly.", true);
const stopped = () => new RpcFailure("KOIN RPC request stopped.", false, "koin_rpc_stopped");
const failureKinds = new Set(["queue", "cooldown", "cancelled", "network", "http", "json", "response", "rpc", "timeout"]);
// Operator-only diagnostics contain fixed categories and numeric transport
// facts. Never retain RPC params, bodies, signatures, URLs with query strings,
// upstream messages or arbitrary exception text.
function rpcDiagnostics(error) {
  if (!Array.isArray(error?.rpcDiagnostics)) return [];
  return error.rpcDiagnostics.slice(-3).flatMap(value => {
    if (!value || !failureKinds.has(value.kind)) return [];
    let origin;
    try { const url = new URL(value.endpoint); if (url.protocol !== "https:") return []; origin = url.origin; }
    catch { return []; }
    const row = { endpoint: origin, kind: value.kind,
      method: READS.has(value.method) || ["chain.invoke_system_call", "chain.submit_transaction"].includes(value.method) ? value.method : "other" };
    for (const key of ["httpStatus", "rpcCode", "active", "queued"])
      if (Number.isSafeInteger(value[key])) row[key] = value[key];
    for (const key of ["elapsedMs", "budgetMs", "queueWaitMs", "cooldownRemainingMs", "requestIntervalMs"]) if (D.duration(value[key]) !== undefined) row[key] = D.duration(value[key]);
    if (Array.isArray(value.networkCodes)) row.networkCodes = D.networkCodes(value.networkCodes);
    if (Array.isArray(value.networkAttempts)) row.networkAttempts = value.networkAttempts.slice(0, 8).map(D.addressAttempt).filter(Boolean);
    if (Gateway.reasons.has(value.gatewayReason)) row.gatewayReason = value.gatewayReason;
    const transport = D.transportDetails(value.transport); if (transport) row.transport = transport;
    return [row];
  });
}
function diagnostics(error, rows) {
  Object.defineProperty(error, "rpcDiagnostics", { value: rpcDiagnostics({ rpcDiagnostics: rows }), configurable: true });
  return error;
}
function failure(error, endpoint, method, kind, extra = {}, pool = endpointStats(endpoint)) {
  return diagnostics(error, [{ endpoint, method, kind, active: pool.active, queued: pool.queued, requestIntervalMs: pool.requestIntervalMs, ...extra }]);
}
function rejection(error) {
  // RPC errors may contain request bodies and signatures. Inspect a bounded
  // string only to select a fixed public category, never return that string.
  let detail = "";
  if (typeof error?.message === "string") detail += error.message.slice(0, 4096);
  if (typeof error?.data === "string") detail += error.data.slice(0, 4096);
  if (/insufficient rc|insufficient mana|compute bandwidth limit|rc limit/i.test(detail))
    return new RpcFailure("KOIN RPC rejected the transaction: insufficient rc.", false, "koin_rpc_insufficient_rc");
  // Koinos JSON-RPC can return HTTP 200 while its AMQP connection to the
  // chain service is down. Match that gateway diagnostic exactly: contract
  // failures/logs mentioning AMQP are not evidence of a transport outage.
  const amqpUnavailable = typeof error?.data === "string" && error.data.length <= 4096 &&
    /^rpc failed, AMQP connection is not open$/i.test(error.data.trim());
  if (error?.code === -32603 && (amqpUnavailable ||
      /context deadline exceeded|temporarily unavailable|service unavailable|upstream timed out/i.test(detail)))
    return unavailable();
  return new RpcFailure("KOIN RPC rejected the request.", false, "koin_rpc_rejected");
}

// Koilib's default shared cursor aborts instead of trying a backup. Its optional
// retry loop also retries broadcasts. Override only the transport: all inherited
// serializers and helpers still use this call, and writes have one attempt.
class PinnedRpcProvider extends Provider {
  #endpoints; #chainId; #fetch; #timeoutMs; #attemptTimeoutMs; #scheduler; #signals = new AsyncLocalStorage();
  #pins = new SharedPins();
  #preferred = 0; #lastAccepted = 0; #generation = 0; #requestId = 0;
  // Each endpoint attempt includes a chain-id probe followed by the requested
  // operation. Allow both reads to finish on a slow node, and leave a full
  // backup attempt after a stalled primary without removing the total bound.
  constructor(rpc, chainId, { fetchImpl = rpcFetch, timeoutMs = 45000, attemptTimeoutMs = 20000,
    scheduler = { attempt: endpointAttempt, readAttempt: endpointReadAttempt, slot: endpointSlot, stats: endpointStats } } = {}) {
    if (!Array.isArray(rpc) || !rpc.length || rpc.length > 3 || new Set(rpc).size !== rpc.length ||
        typeof chainId !== "string" || !chainId || typeof fetchImpl !== "function" ||
        typeof scheduler?.attempt !== "function" || typeof scheduler?.slot !== "function" || typeof scheduler?.stats !== "function" ||
        (scheduler.readAttempt !== undefined && typeof scheduler.readAttempt !== "function") ||
        !Number.isSafeInteger(timeoutMs) || timeoutMs < 10 || timeoutMs > 45000 ||
        !Number.isSafeInteger(attemptTimeoutMs) || attemptTimeoutMs < 10 || attemptTimeoutMs > timeoutMs)
      throw Error("Invalid pinned KOIN RPC settings");
    const endpoints = Object.freeze(rpc.map(value => {
      const url = new URL(value);
      if (url.protocol !== "https:" || url.username || url.password || url.hash)
        throw Error("Pinned HTTPS KOIN RPC required");
      return value;
    }));
    super(endpoints);
    Object.defineProperty(this, "rpcNodes", { value: endpoints, writable: false, configurable: false });
    this.#endpoints = endpoints; this.#chainId = chainId; this.#fetch = fetchImpl;
    this.#timeoutMs = timeoutMs; this.#attemptTimeoutMs = attemptTimeoutMs; this.#scheduler = scheduler;
  }
  withSignal(signal, run) {
    const parent = this.#signals.getStore();
    const combined = parent && signal ? AbortSignal.any([parent, signal]) : signal || parent;
    return this.#signals.run(combined, run);
  }
  get readGeneration() { return this.#generation; }
  #failure(error, endpoint, method, kind, extra = {}) {
    return failure(error, endpoint, method, kind, extra, this.#scheduler.stats(endpoint));
  }
  async #request(endpoint, method, params, signal, owner, lease) {
    signal.throwIfAborted();
    // Waiting is inside the existing attempt deadline. Keep the slot until
    // the response body is consumed; cancellation never permits a late send.
    let release; const queuedAt = performance.now();
    try { release = await this.#scheduler.slot(endpoint, signal, owner, lease); }
    catch (error) { throw this.#failure(signal.aborted ? stopped() : unavailable(), endpoint, method,
      signal.aborted ? "cancelled" : error?.code === "rpc_endpoint_cooldown" ? "cooldown" : "queue",
      { cooldownRemainingMs: error?.cooldownRemainingMs }); }
    try { return await this.#requestInSlot(endpoint, method, params, signal, performance.now() - queuedAt, lease); }
    finally { release(); }
  }
  async #requestInSlot(endpoint, method, params, signal, queueWaitMs, lease) {
    signal.throwIfAborted();
    const id = ++this.#requestId;
    let response;
    try {
      response = await this.#fetch(endpoint, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, jsonrpc: "2.0", method, params }), signal,
        redirect: "error",
      });
    } catch (error) { throw this.#failure(unavailable(), endpoint, method, "network", { queueWaitMs, ...D.networkDetails(error) }); }
    signal.throwIfAborted();
    if (!response?.ok) {
      if ([429, 503].includes(response?.status)) lease.throttle(retryDelayMs(response));
      const gateway = await Gateway.read(response, id, signal);
      await response?.body?.cancel().catch(() => {});
      const error = [403, 429].includes(response?.status) || response?.status >= 500 ? unavailable() : new RpcFailure("KOIN RPC refused the request.");
      throw this.#failure(error, endpoint, method, "http", { httpStatus: response?.status, ...gateway, queueWaitMs, transport: response?.rpcTransport });
    }
    let json;
    try {
      const body = await response.text();
      signal.throwIfAborted();
      if (body.length > 16 * 1024 * 1024) throw Error("Response too large");
      json = JSON.parse(body);
    } catch { throw this.#failure(unavailable(), endpoint, method, "json"); }
    if (!json || typeof json !== "object" || Array.isArray(json) || json.jsonrpc !== "2.0" || json.id !== id ||
        (Object.hasOwn(json, "result") === Object.hasOwn(json, "error"))) throw this.#failure(unavailable(), endpoint, method, "response");
    if (Object.hasOwn(json, "error")) throw this.#failure(rejection(json.error), endpoint, method, "rpc", { rpcCode: json.error?.code });
    return json.result;
  }
  async #attempt(endpoint, method, params, remaining, signal, owner) {
    const controller = new AbortController();
    let timer, onAbort, phase = "chain.get_chain_id"; const started = performance.now();
    const task = async () => {
      let lease, pin;
      try { lease = retryableMethod(method, params) && this.#scheduler.readAttempt
        ? await this.#scheduler.readAttempt(endpoint, controller.signal, owner) : this.#scheduler.attempt(endpoint, owner); }
      catch (error) { throw this.#failure(unavailable(), endpoint, phase,
        error?.code === "rpc_queue_full" ? "queue" : error?.code === "rpc_queue_stopped" ? "cancelled" : "cooldown",
        { cooldownRemainingMs: error?.cooldownRemainingMs }); }
      try {
        const share = method !== "chain.submit_transaction" && retryableMethod(method, params);
        if (share) {
          try {
            pin = this.#pins.join(owner, endpoint, controller.signal,
              signal => this.#request(endpoint, "chain.get_chain_id", {}, signal, owner, lease), stopped,
              error => error instanceof RpcFailure ? diagnostics(new RpcFailure(error.message, error.retryable, error.code), rpcDiagnostics(error)) : unavailable());
          } catch (error) {
            throw this.#failure(unavailable(), endpoint, phase, "queue");
          }
        }
        const chain = pin ? await pin.result : await this.#request(endpoint, "chain.get_chain_id", {}, controller.signal, owner, lease);
        if (chain?.chain_id !== this.#chainId)
          throw new RpcFailure("Deployment chain mismatch", false, "koin_rpc_chain_mismatch");
        controller.signal.throwIfAborted();
        const result = method === "chain.get_chain_id" ? chain :
          await this.#request(endpoint, phase = method, params, controller.signal, owner, lease);
        controller.signal.throwIfAborted(); lease.success(); return result;
      } finally { if (pin) await pin.settled; lease.close(); }
    };
    try {
      return await Promise.race([task(), new Promise((_, reject) => {
        onAbort = () => { controller.abort(); reject(stopped()); };
        signal?.addEventListener("abort", onAbort, { once: true });
        if (signal?.aborted) onAbort();
        timer = setTimeout(() => { controller.abort(); reject(this.#failure(unavailable(), endpoint, phase, "timeout", { elapsedMs: performance.now() - started, budgetMs: remaining })); }, remaining);
      })]);
    } catch (error) {
      if (signal?.aborted) throw stopped();
      throw error instanceof RpcFailure ? error : unavailable();
    } finally {
      clearTimeout(timer); controller.abort();
      if (onAbort) signal?.removeEventListener("abort", onAbort);
    }
  }
  async call(method, params, { signal } = {}) {
    const scoped = this.#signals.getStore();
    if (scoped) signal = signal ? AbortSignal.any([signal, scoped]) : scoped;
    if (signal?.aborted) throw stopped();
    const captured = structuredClone(params), retry = retryableMethod(method, captured);
    const owner = requestOwner(retry);
    const preferred = this.#preferred, deadline = Date.now() + this.#timeoutMs;
    const count = retry ? this.#endpoints.length : 1, failures = [];
    for (let attempt = 0; attempt < count; attempt++) {
      if (signal?.aborted) throw stopped();
      const index = (preferred + attempt) % this.#endpoints.length;
      const remaining = Math.min(this.#attemptTimeoutMs, deadline - Date.now());
      if (remaining <= 0) throw unavailable();
      try {
        const result = await this.#attempt(this.#endpoints[index], method, captured, remaining, signal, owner);
        if (signal?.aborted) throw stopped();
        // Count every accepted endpoint transition, including a late old
        // primary response, so concurrent A/B/A reads cannot form a snapshot.
        if (index !== this.#lastAccepted) { this.#lastAccepted = index; this.#generation++; }
        // A late primary success does not undo a healthy fallback preference.
        if (attempt > 0) this.#preferred = index;
        return result;
      } catch (error) {
        failures.push(...rpcDiagnostics(error));
        if (!(error instanceof RpcFailure) || !error.retryable || attempt + 1 >= count) throw diagnostics(error, failures);
      }
    }
    throw unavailable();
  }
}
module.exports = { PinnedRpcProvider, rpcDiagnostics, transportVersion: 1, backoffVersion: 1, reliabilityVersion: 1 };
