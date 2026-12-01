"use strict";
// Official token list and SDK registry, independently read on mainnet:
// https://github.com/koindx/token-list/blob/main/src/tokens/mainnet.json
// https://github.com/koindx/v2-sdk/blob/master/src/addresses.ts
// get_pair("koin", vUSDT) resolves this pool, not the older USDT pool.
const MARKET = Object.freeze({
  chainId: "EiBZK_GGVP0H_fXVAM3j6EAuz3-B-l3ejxRSewi7qIBfSA==",
  protocol: "koindx-v2", poolId: "1E8AjPZxKLJGFouXtNNkPcYxAgsTh4AUTN",
  nativeToken: "19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK", quoteToken: "12VoHz41a4HtfiyhTWbg9RXqGMRbYk6pXh",
  periphery: "17e1q6Fh5RgnuA8K7v4KvXXH4k9qHgsT5s", nativeDecimals: 8, quoteDecimals: 8,
  poolHash: "0x1220a3ca71ad5ca801080265aeec7842a1d51c1d220e6461c72a98344f49b8e5a532",
  peripheryHash: "0x1220a835153f9259c73bc35cc4fd22027402fb2e3891d450f22d1719b4419c875fdf",
  quoteTokenHash: "0x1220e7015d50bdf5cf1efc1e515084c55d9d1b2d888080b55e8480afea156375657b",
});
const REFERENCE = "koindx-vusdt-usd-reference";
module.exports = { MARKET, REFERENCE };
