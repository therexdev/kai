"use strict";
const { Contract, utils } = require("koilib"), crypto = require("node:crypto");
const { MARKET } = require("./koindx-market"), { readGroup } = require("./read-group");
const { uint } = require("./policy");
const field = (type, id, address = false) => ({ type, id, ...(address ? { options: { "(koinos.btype)": "ADDRESS" } } : {}) });
// Minimal read-only wire types. The deployed registry takes string names;
// reserve field IDs are unchanged by the upstream camelCase/snake_case rename.
const types = { nested: {
  empty: { fields: {} }, pair_args: { fields: { tokenA: field("string", 1), tokenB: field("string", 2) } },
  address: { fields: { value: field("bytes", 1, true) } },
  reserves: { fields: { kLast: field("string", 1), reserveA: field("uint64", 2), reserveB: field("uint64", 3), blockTime: field("uint64", 4) } },
  tokens: { fields: { tokenA: field("bytes", 1, true), tokenB: field("bytes", 2, true) } },
} };
const method = (name, argument, result) => ({ argument, return: result, read_only: true, entry_point: crypto.createHash("sha256").update(name).digest().readUInt32BE(0) });
const ABI = { koilib_types: types, methods: { get_pair: method("get_pair", "pair_args", "address"), get_reserves: method("get_reserves", "empty", "reserves"), get_tokens: method("get_tokens", "empty", "tokens") } };
const blockId = value => { if (!/^0x1220[0-9a-f]{64}$/.test(value)) throw Error("KoinDX head identity required"); return value; };
function head(value, now, policy) {
  const height = uint(value?.head_topology?.height), time = Number(uint(value?.head_block_time));
  if (!height || height > BigInt(Number.MAX_SAFE_INTEGER) || !Number.isSafeInteger(time) || time > now + 15000 || now - time > policy.maxHeadAgeMs) throw Error("Fresh KoinDX chain head required");
  return { id: blockId(value.head_topology.id), height: String(height), time };
}
class KoindxReader {
  constructor({ provider, deployment, clock = Date.now }) {
    Object.assign(this, { provider, deployment, clock });
    this.registry = new Contract({ id: MARKET.periphery, abi: ABI, provider });
    this.pool = new Contract({ id: MARKET.poolId, abi: ABI, provider });
    this.native = new Contract({ id: MARKET.nativeToken, abi: utils.tokenAbi, provider });
    this.quote = new Contract({ id: MARKET.quoteToken, abi: utils.tokenAbi, provider });
  }
  async observe(policy, signal) {
    const p = this.provider;
    const run = async () => {
      const generation = p.readGeneration;
      const [chain, start, registry, tokens, reserves, nativeDecimals, quoteDecimals, poolCode, registryCode, quoteCode, nativeCode, nativeName] = await readGroup(p, [
        () => p.getChainId(), () => p.getHeadInfo(),
        () => this.registry.functions.get_pair({ tokenA: "koin", tokenB: MARKET.quoteToken }),
        () => this.pool.functions.get_tokens(), () => this.pool.functions.get_reserves(),
        () => this.native.functions.decimals(), () => this.quote.functions.decimals(),
        () => p.invokeGetContractMetadata(MARKET.poolId), () => p.invokeGetContractMetadata(MARKET.periphery),
        () => p.invokeGetContractMetadata(MARKET.quoteToken), () => p.invokeGetContractMetadata(MARKET.nativeToken),
        () => p.invokeGetContractAddress("koin"),
      ]);
      if (chain !== MARKET.chainId || registry.result?.value !== MARKET.poolId || nativeName.value?.address !== MARKET.nativeToken ||
          nativeDecimals.result?.value !== 8 || quoteDecimals.result?.value !== 8 ||
          poolCode.value?.hash !== MARKET.poolHash || registryCode.value?.hash !== MARKET.peripheryHash ||
          quoteCode.value?.hash !== MARKET.quoteTokenHash || nativeCode.value?.hash !== this.deployment.tokenHash)
        throw Error("KoinDX market identity, code or decimals changed");
      const pair = tokens.result, r = reserves.result;
      if (!pair || new Set([pair.tokenA, pair.tokenB]).size !== 2 || ![pair.tokenA, pair.tokenB].every(t => [MARKET.nativeToken, MARKET.quoteToken].includes(t))) throw Error("KoinDX token pair changed");
      const end = head(await p.getHeadInfo(), this.clock(), policy), begin = head(start, this.clock(), policy);
      if (BigInt(end.height) < BigInt(begin.height) || BigInt(end.height) - BigInt(begin.height) > 20n) throw Error("KoinDX observation crossed an inconsistent head");
      if (begin.id !== end.id) {
        const [canonical] = await p.getBlocks(Number(begin.height), 1, end.id, { returnBlock: false, returnReceipt: false });
        if (canonical?.block_id !== begin.id || String(canonical.block_height) !== begin.height) throw Error("KoinDX observation crossed a fork");
      }
      if (generation !== p.readGeneration) throw Error("KoinDX observation crossed RPC endpoints");
      signal?.throwIfAborted();
      const koin = uint(pair.tokenA === MARKET.nativeToken ? r?.reserveA : r?.reserveB), quote = uint(pair.tokenA === MARKET.quoteToken ? r?.reserveA : r?.reserveB);
      const reserveUpdatedAt = Number(uint(r?.blockTime)), observedAt = this.clock();
      if (!koin || quote < uint(policy.minQuoteReserveAtoms) || !Number.isSafeInteger(reserveUpdatedAt) || reserveUpdatedAt < 1 || reserveUpdatedAt > end.time ||
          observedAt - reserveUpdatedAt > policy.maxReserveAgeMs) throw Error("KoinDX reserves are empty, too small or stale");
      return { observedAt, begin, end, reserveUpdatedAt, koinAtoms: String(koin), quoteAtoms: String(quote) };
    };
    return typeof p.withSignal === "function" ? p.withSignal(signal, run) : run();
  }
}
module.exports = { KoindxReader, ABI, head };
