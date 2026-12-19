"use strict";
const { isPrepaid, isUsd } = require("./product");
const fs = require("fs"), path = require("path"), { utils } = require("koilib");
const { KoinChain } = require("./chain"), { assertPaymentMode, testDomain } = require("./payment-mode");
const { TestSigning } = require("./test-signing"), { TestAccounts } = require("./test-accounts");
const { FundedSessionObserver } = require("./funded-session"), { RewardObserver } = require("./reward-observer");
const { RewardClaims } = require("./reward-claims"), { RewardCycle } = require("./reward-cycle");
const { RewardCycleRunner } = require("./reward-cycle-runner"), { RehearsalSubmitter } = require("./rehearsal-submitter");
const { Meter } = require("./metering"), { createTokenizerLoader } = require("./tokenizer"), { Scheduler } = require("../scheduler");
const P = require("./job-protocol"), Policy = require("./policy"), M = require("./reward-manifest");
const Transport = require("./rpc-transport");
const { readScope } = require("./rpc-scheduler");
const { runtimeMetrics, rewardCycleObservation } = require("./runtime-metrics");
const encoded = a => utils.encodeBase64url(utils.decodeBase58(a));
function purchaseQuoteScope(target, pricingPolicyHash, config) {
  // Keep the exact legacy scope for saved intent replay. Omitted optional
  // settings must stay absent: canonical journal keys cannot contain undefined.
  return { ...target, pricingPolicyHash, version: config.version,
    ...(config.purchaseQuoteBudget === undefined ? {} : { budget: config.purchaseQuoteBudget }) };
}
function qualificationPolicies(config) { return [...(config?.qualificationPolicies || (config?.qualificationPolicy ? [config.qualificationPolicy] : [])), ...(config?.catalogExtension?.qualificationPolicies || [])]; }
function loadRuntimeMeter(config, tokenizerDir) {
  const modelEntries = require("./model-configuration").entries(config);
  const loadTokenizer = createTokenizerLoader();
  let meter = new Meter(modelEntries.map(({ tariff, tokenizer }) => ({ tariff,
    adapter: loadTokenizer(config.models ? path.join(tokenizerDir, tariff.model) : tokenizerDir, tokenizer) })));
  if (meter.policyHash !== config.policyHash) throw Error("Test tariff commitment mismatch");
  const addition = require("./additive-catalog").extension(config);
  if (addition) meter = new (require("./additive-catalog").AdditiveMeter)(meter, addition.models.map(({tariff,tokenizer}) => ({tariff,adapter:loadTokenizer(path.join(tokenizerDir,tariff.model),tokenizer)})), addition.policyHash);
  return meter;
}
class TestRuntime {
  constructor({ config, stateDir, signers, accountsFile, tokenizerDir, qualificationsFile, operatorSecret, client = new KoinChain(config.deployment), clock = Date.now, purchasePrice, accountService, claimSponsorship = () => null, managedKey, managedFetch }) {
    assertPaymentMode(config.mode, client); this.clock = clock; this.client = client; this.config = config; this.stateDir = stateDir;
    this.qualificationsFile = qualificationsFile; this.signers = signers; this.busy = false; this.stopped = false; this.errors = [];
    const activation = require("./shadow-storage-activation");
    const identity = activation.storageIdentity(config), storage = activation.inspectStorage(stateDir, { identity });
    this.processMetrics = runtimeMetrics;
    this.observations = new Map();
    this.rewardEpochObservations = new Map();
    const prices = this.prices = require("./purchase-price").purchasePrice({ mode: config.mode, fixture: purchasePrice, reviewed: config.purchasePricing, deployment: client.d, clock });
    this.prepaid = isPrepaid(client.d);
    this.hosts = new (require("./test-hosts").TestHosts)(path.join(stateDir, "hosts"), client.d.chainId);
    const target = { chainId: client.d.chainId, credits: client.d.credits, creditsHash: client.d.creditsHash, domain: testDomain(client.d, config.schedulerUrl), policyHash: config.policyHash };
    let meter = loadRuntimeMeter(config, tokenizerDir);
    if (this.prepaid && isUsd(client.d)) meter = new (require("./managed-provider").ManagedMeter)(meter);
    if (managedKey) {
      if (!this.prepaid || !isUsd(client.d)) throw Error("Managed inference requires USD prepaid credits");
      const { ManagedProvider } = require("./managed-provider");
      this.managed = new ManagedProvider({ key: managedKey, verifier: client.d.verifier, signer: signers[client.d.verifier], domain: target.domain, clock, ...(managedFetch ? { fetchImpl: managedFetch } : {}) });
      if (config.freePolicy) config = this.config = { ...config, freePolicy: { ...config.freePolicy,
        eligibleModels: [...new Set([...config.freePolicy.eligibleModels, ...require("./managed-protocol").models.map(m => m.model), require("./image-protocol").model.model])] } };
    }
    const addition = require("./additive-catalog").extension(config);
    this.meter = meter;
    this.target = target; this.observer = new FundedSessionObserver(client.provider, { ...target, token: client.d.token, verifier: client.d.verifier, version: String(config.version), clock });
    const basePolicy = { maxRcPerTransaction: config.maxRcPerTransaction, maxRcPerDay: config.maxRcPerDay, maxAttempts: 3, minRetryMs: 10000 };
    this.settlementPolicy = { ...basePolicy, verifier: client.d.verifier, payer: config.roles.settlement };
    if (config.accountMode === "public" && !accountService) throw Error("Public account service is unavailable");
    const accounts = this.accounts = config.accountMode === "public" ? accountService : new TestAccounts(accountsFile, clock);
    if (config.accountMode === "public" && this.prepaid) accounts.configureWalletCredits?.({ target, schedulerUrl: config.schedulerUrl, clock });
    this.providerDevices = config.accountMode === "public" && this.prepaid ? new (require("./provider-devices").ProviderDevices)({
      directory: path.join(stateDir, "provider-devices"), schedulerUrl: config.schedulerUrl, target, deployment: client.d, clock,
      presenceOutbox: storage.mode === "sqlite-shadow",
      catalog: catalogPolicyHash => require("./model-catalog").modelCatalog({ meter, target, catalogPolicyHash, networkOverview: () => require("./network-overview").networkOverview(this), clock }),
      status: (wallet, deviceId) => ({ mode: config.mode, mainnetPaymentsEnabled: config.mode === "mainnet-pilot", automaticPayouts: true, observedAt: clock(),
        providers: [require("./provider-readiness").providerReadiness(this, wallet, undefined, deviceId)], payouts: this.claims.accountStatus(wallet), lastCycleCheck: this.lastSuccess || null,
        rewardSummaries: [this.rewardSummary(wallet)].filter(Boolean) }),
    }) : null;
    this.scheduler = new Scheduler({ providerDevices: this.providerDevices, dataDir: path.join(stateDir, "scheduler"), operatorSecret, accounts,
      settlement: null, bootstrapPoolSat: "0", priceSources: [],
      koinShadow: { audience: config.schedulerUrl, clock, providerDevices: this.providerDevices, storage, identity },
      koinPrepaid: this.prepaid ? { managed: this.managed, providerDevices: this.providerDevices, clock, client, target, meter, freePolicy: config.freePolicy, publicAccounts: config.accountMode === "public", networkOverview: () => require("./network-overview").networkOverview(this),
        purchasePricePreview: isUsd(client.d) && typeof prices.readEvidence === "function" ? async () => {
          const expected = require("./purchase-price").pricingIdentity(config.purchasePricing, client.d);
          return require("./purchase-price").preview(prices, expected, clock);
        } : null,
        fixedKoinQuote: process.env.KAI_FIXED_KOIN_COMPAT_V1 === "1" && isUsd(client.d) && ((config.mode === "isolated-rehearsal" && client.d.network === "isolated") || (config.mode === "mainnet-pilot" && client.d.network === "mainnet")) ? async (account, packs, accountId, intentId) => {
          const verified = await client.verify();
          if (verified.paused || String(verified.credits.version) !== String(config.version)) throw Error("Fixed KOIN purchasing unavailable");
          if (!this.fixedCompatIssuer) this.fixedCompatIssuer = new (require("./purchase-fixed-koin-compat-issuer").FixedCompatIssuer)({
            directory: path.join(stateDir, "purchase-quotes-fixed-compat"), deployment: client.d,
            signer: signers[client.d.verifier], version: config.version, clock
          });
          return this.fixedCompatIssuer.issue(account, packs, accountId, intentId);
        } : null,
        purchaseQuote: isUsd(client.d) ? async (account, amount, denomination = "KOIN", accountId = account, intentId) => {
          if (config.mode !== "isolated-rehearsal") {
            if (!this.quoteIssuer) {
              let pricingPolicyHash;
              try { pricingPolicyHash = require("./purchase-price").pricingIdentity(config.purchasePricing, client.d); }
              catch { throw Object.assign(Error("Validated purchase pricing is unavailable. Existing credits are still usable."), { code: "PURCHASE_PRICE_UNAVAILABLE" }); }
              this.quoteIssuer = new (require("./purchase-quote-journal").PurchaseQuoteIssuer)({ directory: path.join(stateDir, "purchase-quotes"),
                deployment: client.d, signer: signers[client.d.verifier], prices, policy: config.purchaseQuoteBudget,
                scope: purchaseQuoteScope(target, pricingPolicyHash, config), version: config.version, clock });
            }
            return this.quoteIssuer.issue(account, amount, denomination, accountId, intentId);
          }
          if (!["USD", "KOIN"].includes(denomination)) throw Error("Unsupported purchase denomination");
          if (denomination === "KOIN" && (typeof amount !== "string" || amount.length > 20 || !Policy.uint(amount))) throw Error("Positive KOIN amount required");
          const price = await prices.read();
          if (denomination === "USD") amount = require("./purchase-quote").nativeForDollars(amount, price.usdPerKoin);
          require("./purchase-price").assertPurchaseSize(price, amount, { isolated: config.mode === "isolated-rehearsal" });
          return { args: await require("./purchase-quote").issue({ deployment: client.d, signer: signers[client.d.verifier], account, amount, usdPerKoin: price.usdPerKoin, version: config.version, now: clock(), ...(price.expiresAt !== undefined ? { ttlMs: Math.min(300000, price.expiresAt - clock()) } : {}) }) };
        } : null, encryptionKey: require("crypto").createHash("sha256").update("prepaid-answers:" + operatorSecret).digest(),
        qualify: (a, model, modelHash, now, worker) => this.qualified(a, model, modelHash, now, worker), accept: ({ output }) => typeof output === "string" && output.trim().length > 0 } : null,
      koinFundedSessions: this.prepaid ? null : { clock, observer: this.observer, target, meter, settlementPolicy: this.settlementPolicy,
        work: { clock, qualify: (a, model, modelHash, now, worker) => this.qualified(a, model, modelHash, now, worker) },
        accept: ({ output }) => typeof output === "string" && output.trim().length > 0 } });
    this.ledger = (this.scheduler.koinPrepaid || this.scheduler.koinFundedSessions).ledger;
    this.scheduler.managedProvider = this.managed;
    this.managed?.start();
    // Existing signed manifests remain immutable under the new evidence grace.
    const savedShadow = this.scheduler.koinShadow.ledger;
    this.rewardStorageInitialized = typeof savedShadow.initialize !== "function";
    if (this.rewardStorageInitialized) savedShadow.markSealedMany(savedShadow.getUnsealedEpochs()
      .filter(epoch => fs.existsSync(path.join(stateDir, "manifest-" + epoch + ".json"))));
    if (config.qualificationPolicy || config.qualificationPolicies) {
      const Qualification = require("./provider-qualification"), multi = !!config.qualificationPolicies;
      this.qualifier = new (multi ? require("./provider-qualification-set").ProviderQualificationSet : Qualification.ProviderQualification)({ file: path.join(stateDir, "automatic-qualification.json"),
        ...(multi ? { policies: [...config.qualificationPolicies, ...(addition?.qualificationPolicies || [])] } : { policy: config.qualificationPolicy }), target, meter, clock, providerDevices: this.providerDevices,
        preparePresence: worker => this.providerDevices?.presence(worker), reviewed: () => this.reviewedQualifications() });
      this.scheduler.providerQualification = this.qualifier;
    }
    if (this.rewardStorageInitialized) this.retireLegacyReadinessCapacity();
    if (this.prepaid && config.freePolicy) {
      this.sponsorship = new (require("./sponsorship-readiness").SponsorshipReadiness)({ freePolicy: config.freePolicy, version: config.version, clock });
      this.ledger.free.isAvailable = model => (require("./image-protocol").find(model) ? this.managed?.images.ready()===true : model ? this.managed?.ready(model) === true : this.managed?.snapshot().ready === true || this.managed?.images.ready()===true) || this.sponsorship.ready();
      this.ledger.free.limits = model => model && !require("./managed-protocol").find(model) ? this.sponsorship.limits() : undefined;
    }
    this.signing = new TestSigning(path.join(stateDir, "signing"), { client, signers, mode: config.mode });
    if (this.prepaid) this.prepaidSettlement = new (require("./prepaid-settlement").PrepaidSettlement)({ client, ledger: this.ledger, signing: this.signing, config, clock });
    this.rewardTarget = { chainId: client.d.chainId, credits: client.d.credits, creditsHash: client.d.creditsHash,
      rewards: client.d.rewards, rewardsHash: client.d.rewardsHash, token: client.d.token, tokenHash: client.d.tokenHash,
      verifier: client.d.verifier, version: String(config.version), workCapBps: 8000, ...(isUsd(client.d) ? { rewardBasis: "usd-pool" } : {}) };
    const rewardObserver = this.rewardObserver = new RewardObserver(client.provider, { target: this.rewardTarget, clock });
    this.claims = new RewardClaims(path.join(stateDir, "claims"), { target: this.rewardTarget, clock,
      resourceCeiling: require("./claim-resources").ceiling(basePolicy.maxRcPerTransaction, basePolicy.maxRcPerDay),
      sponsorship: claimSponsorship,
      preflight: tx => Transport.resourceReadiness(client, tx, "claim"),
      policy: { ...basePolicy, verifier: config.roles.claims, payer: config.roles.claims }, observer: rewardObserver });
    this.cycle = new RewardCycle(path.join(stateDir, "cycle"), { mode: config.mode, target: this.rewardTarget, clock,
      preflight: tx => Transport.resourceReadiness(client, tx),
      policy: { ...basePolicy, verifier: client.d.verifier, payer: config.roles.lifecycle }, budgetPolicy: { dailyBps: 500, availabilityBps: 7000 }, observer: rewardObserver });
    const submit = Transport.submitter(client);
    this.cycleRunner = new RewardCycleRunner({ mode: config.mode, cycle: this.cycle, claims: this.claims, timeoutMs: 30000,
      prepare: (d, { signal }) => Transport.withSignal(signal, () => this.signing.prepare(P.hash(`cycle:${d.epoch}:${d.method}`), { operation: d.operation, owner: d.payer, maxRc: d.maxRc, signers: d.signers })), submit });
    this.submitter = new RehearsalSubmitter({ mode: config.mode, client, settlements: this.prepaid ? null : this.ledger, claims: this.claims,
      timeoutMs: 30000,
      observeSettlement: id => this.observeJob(id),
      prepareClaim: (d, { signal }) => Transport.withSignal(signal, () => this.prepareClaim(d)),
      recoverClaim: (d, { signal }) => Transport.withSignal(signal, () => this.prepareClaim(d, true)), submit });
  }
  async prepareClaim(d, recovery = false) {
    const id = P.hash("claim:" + d.id);
    try {
      const transaction = recovery
        ? await this.signing.recoverClaimResources(id, { operation: d.operation, originalTxId: d.originalTxId, maxRc: d.maxRc })
        : await this.signing.prepareEstimatedClaim(id, { operation: d.operation, owner: d.payer, maxRc: d.maxRc,
          floorRc: this.config.maxRcPerTransaction });
      return { transaction, alternatives: this.signing.claimAlternatives(id) };
    } catch (error) { error.claimResourcePreparation = true; throw error; }
  }
  initialize() {
    if (this.rewardStorageInitialization) return this.rewardStorageInitialization;
    const shadow = this.scheduler?.koinShadow?.ledger;
    if (typeof shadow?.initialize !== "function") return Promise.resolve();
    this.rewardStorageInitialization = (async () => {
      await shadow.ready;
      const epochs = await shadow.readUnsealedEpochs();
      const sealedEpochs = epochs.filter(epoch => fs.existsSync(path.join(this.stateDir, "manifest-" + epoch + ".json")));
      const models = qualificationPolicies(this.config).filter(require("./runtime-readiness").isPolicy).map(p => p.model);
      // The coordinator seals immutable manifests, retires obsolete readiness
      // records, and only then replays accepted presence. No tick may precede it.
      await shadow.initialize({ sealedEpochs, ...(models.length ? { retirement: { models, verified: this.qualifications() } } : {}) });
      this.rewardStorageInitialized = true;
    })();
    return this.rewardStorageInitialization;
  }
  assertRewardStorageInitialized() {
    if (this.rewardStorageInitialized === false) throw Object.assign(Error("Reward storage is not initialized"),
      { code: "SHADOW_STORAGE_NOT_READY", statusCode: 503 });
  }
  reviewedQualifications() {
    if (fs.statSync(this.qualificationsFile).size > 65536) throw Error("Qualification file too large");
    const list = JSON.parse(fs.readFileSync(this.qualificationsFile, "utf8"));
    if (!Array.isArray(list) || list.length > 64) throw Error("Bounded reviewed Test qualifications required");
    return list;
  }
  qualifications() {
    const automatic = this.qualifier?.records() || [], reviewed = this.reviewedQualifications();
    const readinessModels = new Set((qualificationPolicies(this.config))
      .filter(require("./runtime-readiness").isPolicy).map(p => p.model));
    return [...reviewed.filter(q => !readinessModels.has(q.model) && !automatic.some(a => a.address === q.address && a.modelHash === q.modelHash)), ...automatic].filter(q => !q.providerAuthorization || this.providerDevices?.active(q.providerAuthorization, q.address, q.providerDeviceId));
  }
  retireLegacyReadinessCapacity() {
    const models = (qualificationPolicies(this.config))
      .filter(require("./runtime-readiness").isPolicy).map(p => p.model);
    if (models.length) return this.scheduler.koinShadow.ledger.retireUnmatchedQualifications(models, this.qualifications());
  }
  qualified(address, model, modelHash, now = this.clock(), assignedWorker, qualificationSnapshot) {
    const worker = assignedWorker || (!qualificationSnapshot ? [...this.scheduler.workers.values()].filter(w => w.address === address && w.lastSeen <= now && (!this.providerDevices || this.providerDevices.workerActive(w))).sort((a, b) => b.lastSeen - a.lastSeen)[0] : undefined);
    const readinessPolicy = (qualificationPolicies(this.config))
      .find(p => p.model === model && require("./runtime-readiness").isPolicy(p));
    if (readinessPolicy && !(this.qualifier?.engines?.get(model) || this.qualifier)?.readinessWorker?.(worker)) return false;
    const status = this.qualifier?.status(address, model);
    if (status && ["testing", "failed"].includes(status.state) && (!worker?.providerDeviceId || !status.deviceId || status.deviceId === worker.providerDeviceId)) return false;
    if (worker && this.providerDevices && !this.providerDevices.workerActive(worker)) return false;
    return (qualificationSnapshot || this.qualifications()).some(q => (!q.providerAuthorization || q.providerAuthorization === worker?.providerAuthorization) && q.address === address && q.model === model && q.modelHash === modelHash && q.expires > now && q.expires <= now + Policy.DAY &&
      (!q.fingerprint || q.fingerprint === worker?.fingerprint) && (worker?.capabilities?.koinQualification !== 1 || q.fingerprint === worker.fingerprint || q.capacityId.endsWith(worker.fingerprint)));
  }
  async observeJob(id) {
    const h = this.ledger.job(id), key = h.session;
    const prior = this.observations.get(key);
    if (prior) {
      try { const e = await this.observer.verify(prior); if (["verified", "reversible"].includes(e.state)) return prior; } catch {}
      this.observations.delete(key);
    }
    const observed = await this.observer.observe({ id: h.session, owner: h.owner, purpose: "reconciliation" });
    this.observations.set(key, observed.observationId); return observed.observationId;
  }
  async prepareSettlements() {
    for (const h of this.ledger.pendingJobs()) {
      if (h.state === "verified") { this.ledger.prepareNextSettlement(h.session); continue; }
      if (h.state !== "prepared") continue;
      const signingId = P.hash("settlement:" + h.id);
      if (this.signing.status().some(r => r.owner === this.settlementPolicy.verifier && ["signing", "signed"].includes(r.state) && r.id !== signingId)) return;
      const observationId = await this.observeJob(h.id), evidence = await this.observer.verify(observationId);
      if (evidence.state !== "verified") continue;
      const p = this.settlementPolicy, operation = await this.ledger.settlementOperation(h.id);
      const tx = await this.signing.prepare(P.hash("settlement:" + h.id), { operation, owner: p.verifier, payer: p.payer,
        maxRc: p.maxRcPerTransaction, signers: [...new Set([p.verifier, p.payer])] });
      await this.ledger.stageSettlement({ id: h.id, observationId, transaction: tx });
      break;
    }
  }
  async recoverPreparedRewards() {
    // Replay callbacks through the separate durable signing journal. A prior
    // signing fence with missing bytes still blocks; a saved envelope is reused.
    for (const epoch of this.cycle.days()) for (const step of this.cycle.status(epoch).steps) {
      if (step.state !== "signing") continue;
      const owner = this.config.roles.lifecycle, tx = await this.signing.prepare(P.hash(`cycle:${epoch}:${step.method}`), {
        operation: await this.cycle.operation(epoch, step.method), owner, maxRc: this.config.maxRcPerTransaction,
        signers: step.method === "propose_root" ? [owner, this.client.d.verifier] : [owner] });
      await this.cycle.stage(epoch, step.method, tx);
    }
    const id = this.claims.next();
    if (id && this.claims.status(id).state === "signing") {
      const result = await this.prepareClaim({ id, operation: await this.claims.operation(id), payer: this.config.roles.claims,
        maxRc: require("./claim-resources").ceiling(this.config.maxRcPerTransaction, this.config.maxRcPerDay) });
      await this.claims.stage(id, result.transaction, result.alternatives);
    }
  }
  async availabilityTick() {
    if (this.availabilityBusy || this.stopped) return;
    this.availabilityBusy = true;
    try {
      this.assertRewardStorageInitialized();
      await require("./availability-runtime").refreshAvailability(this);
      this.lastAvailabilitySuccess = this.clock(); this.availabilityError = null;
    } catch (error) {
      this.availabilityError = { at: this.clock(), message: Transport.safeError(error) };
    } finally { this.availabilityBusy = false; }
  }
  async collectRewards() {
    this.assertRewardStorageInitialized();
    if (!this.availabilityBusy) await require("./availability-runtime").refreshQualifications(this);
    const shadow = this.scheduler.koinShadow.ledger, today = Math.floor(this.clock() / Policy.DAY);
    const days = this.cycle.days(), old = days.filter(epoch => Number(epoch) < today);
    const after = old.indexOf(this.lastCollectedEpoch);
    const rotated = after < 0 ? old : [...old.slice(after + 1), ...old.slice(0, after + 1)];
    // Import today's confirmed budget before bounded historical work. A bad
    // old manifest cannot repeatedly hide the current earning period.
    const selected = [...days.filter(epoch => Number(epoch) >= today), ...rotated.slice(0, 2)];
    for (const epoch of selected) {
      if (Number(epoch) < today) this.lastCollectedEpoch = epoch;
      const n = Number(epoch), chain = (await readScope(n === today ? "availability" : "background",
        () => this.client.read("rewards", "get_epoch", { epoch }))).epoch;
      if (!chain) continue;
      (this.rewardEpochObservations ||= new Map()).set(epoch, { observedAt: this.clock(),
        rootHash: chain.root ? Buffer.from(chain.root.hash, "base64url").toString("hex") : null,
        reviewUntil: Number(chain.review_until || 0), expired: chain.expired === true });
      for (const e of this.rewardEpochObservations.keys()) if (Number(e) < today - 32) this.rewardEpochObservations.delete(e);
      const budget = shadow.readBudget ? await shadow.readBudget(epoch) : shadow.getBudget(epoch);
      if (!budget) {
        await shadow.importBudget(epoch, { epoch: n, openedAt: Number(chain.opened_at), version: Number(chain.version),
          total: chain.budget, availability: chain.availability_budget, work: chain.work_budget });
      }
      if (n >= today) { await shadow.tick(); continue; }
      const file = path.join(this.stateDir, "manifest-" + epoch + ".json");
      if (fs.existsSync(file)) {
        const progress = shadow.readDayProgress ? await shadow.readDayProgress(epoch) : shadow.getDayProgress(epoch);
        if (progress.sealed !== true) await shadow.markSealed(epoch);
        this.cycle.importManifest(JSON.parse(fs.readFileSync(file, "utf8"))); continue;
      }
      await shadow.tick();
      const progress = shadow.readDayProgress ? await shadow.readDayProgress(epoch) : shadow.getDayProgress(epoch);
      if (this.clock() <= (n + 1) * Policy.DAY + 45000 ||
          (progress.lastIntervalEnd ?? Math.ceil(Number(chain.opened_at) / 60000) * 60000) < (n + 1) * Policy.DAY) continue;
      // An irreversible state observed AFTER the epoch boundary fixes its work
      // total. Later/unsent obligations settle in a later chain day. Included
      // but unreconciled old work still fails the exact total comparison below.
      const minimumTime = String((n + 1) * Policy.DAY);
      const epochProof = await this.rewardObserver.inspectClosedEpochWork({ epoch, minimumTime });
      if (epochProof.state !== "verified") continue;
      require("./reward-observer").assertClosedEpochWorkEvidence(epochProof, { target: this.rewardTarget, epoch, minimumTime, now: this.clock() });
      const work = [], sums = new Map();
      for (const h of this.ledger.settledJobs()) {
        const f = h.finality, blocks = await readScope("background", () => this.client.provider.getBlocksById([f.blockId], { returnBlock: true, returnReceipt: true }));
        const block = blocks.block_items?.find(b => b.block_id === f.blockId);
        if (!block || block.block?.id !== f.blockId || block.block_height !== f.height) throw Error("Missing settled work block");
        if (Math.floor(Number(block.block.header.timestamp) / Policy.DAY) !== n) continue;
        if (this.prepaid && !this.ledger.rewardEligible(h, h.provider)) throw Error("Settled customer-provider ownership requires reward review");
        const sponsored = h.settlement?.kind === "unified-usage", amount = sponsored ? h.receipt.usage.amount : h.funding?.paidUsed ?? h.receipt.usage.amount;
        work.push({ epoch: n, jobId: h.id, address: h.provider, points: amount, charged: amount, verified: true, finalized: true, free: sponsored && h.funding.paidUsed === "0", sponsored, refunded: false });
        sums.set(h.provider, (sums.get(h.provider) || 0n) + BigInt(amount));
      }
      for (const [address, amount] of sums) {
        const actual = await readScope("background", () => this.client.read("credits", "get_spend", { epoch, account: encoded(address) }));
        if (BigInt(actual.amount || "0") !== amount) throw Error("Reward work differs from on-chain paid usage");
      }
      const total = await readScope("background", () => this.client.read("credits", "get_spend", { epoch }));
      if (BigInt(total.amount || "0") !== BigInt(epochProof.totalSpent) || [...sums.values()].reduce((a, b) => a + b, 0n) !== BigInt(epochProof.totalSpent)) throw Error("Unexplained Test paid work; reward review required");
      await shadow.commitWork(epoch, work);
      const manifestEvidence = shadow.getManifestEvidence
        ? await shadow.getManifestEvidence(epoch, { workBasis: this.rewardTarget.rewardBasis })
        : await (async () => {
          const evidence = await shadow.getClosedEvidence(epoch);
          return { evidenceHash: P.hash(JSON.stringify(evidence)), allocation: Policy.allocate({ ...evidence, workBasis: this.rewardTarget.rewardBasis }) };
        })();
      const { evidenceHash, allocation } = manifestEvidence;
      const rows = allocation.allocations.filter(a => BigInt(a.availability) + BigInt(a.work) > 0n);
      const tree = M.build(this.rewardTarget, epoch, rows);
      const manifest = { schema: 1, mode: require("./payment-network").rewardMode(this.rewardTarget), target: this.rewardTarget, epoch,
        evidenceHash,
        root: tree.root, allocations: tree.claims.map(({ address, availability, work }) => ({ address, availability, work })) };
      const signature = Buffer.from(await this.signers[this.rewardTarget.verifier].signHash(M.signingHash(manifest))).toString("base64");
      const envelope = { manifest, signature }, fd = fs.openSync(file, "wx", 0o600);
      try { fs.writeFileSync(fd, JSON.stringify(envelope)); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
      await shadow.markSealed(epoch);
      this.cycle.importManifest(envelope);
    }
  }
  async tick() {
    if (this.busy || this.stopped) return; this.busy = true;
    this.processingStartedAt = this.clock();
    const stage = name => { this.processingStage = name; };
    const failed = error => {
      const rpc = require("./rpc-provider").rpcDiagnostics(error);
      this.errors.push({ at: this.clock(), stage: this.processingStage,
        message: String(error.message).slice(0, 220), eventLoop: (this.processMetrics || runtimeMetrics).eventLoopSnapshot(), ...(rpc.length && { rpc }) });
      this.errors = this.errors.slice(-20);
    };
    try {
      this.assertRewardStorageInitialized();
      if (this.prepaid) {
        stage("purchase_confirmations");
        await this.scheduler.koinPrepaid.purchases.tick();
        stage("usage_settlement");
        await this.prepaidSettlement.tick();
      }
      stage("contract_verification"); await readScope("availability", () => this.client.verify());
      stage("signature_reconciliation"); await this.signing.reconcile();
      let payoutFailed = false;
      stage("prepared_reward_recovery");
      try { await this.recoverPreparedRewards(); }
      catch (error) {
        if (!this.prepaid || !require("./claim-resources").isPreparationWait(error)) throw error;
        failed(error); payoutFailed = true;
      }
      const ids = this.ledger.pendingJobs().filter(h => h.state === "submitted").slice(0, 16).map(h => h.id);
      stage("payout_confirmation");
      try { if (!payoutFailed) await this.submitter.tick({ settlementIds: ids, claimLimit: 4 }); }
      catch (error) {
        // Prepaid usage was handled separately above. An older provider payout
        // must not suppress independently verified daily epochs/availability.
        // The legacy combined settlement runner retains its original gate.
        if (!this.prepaid || !((error?.code === "koin_rpc_unavailable" && error.retryable === true) ||
          require("./claim-resources").isPreparationWait(error))) throw error;
        failed(error); payoutFailed = true;
      }
      if (!this.prepaid) { stage("prepare_settlements"); await this.prepareSettlements(); }
      stage("reward_pool");
      const pool = await readScope("availability", () => this.client.read("rewards", "balances"));
      stage("reward_cycles");
      const openCurrentDay = BigInt(pool.liquid || "0") > BigInt(pool.liabilities || "0");
      const cycleResult = await this.cycleRunner.tick({ openCurrentDay });
      this.rewardCycleObservation = rewardCycleObservation(cycleResult, this.clock(), openCurrentDay);
      stage("reward_collection"); await this.collectRewards();
      this.lastRewardSuccess = this.clock();
      if (!payoutFailed) this.lastSuccess = this.clock();
    } catch (error) { failed(error); }
    finally { this.processingStage = null; this.busy = false; }
  }
  start() {
    if (typeof this.scheduler?.koinShadow?.ledger?.initialize === "function")
      return this.initialize().then(() => this.startScheduling());
    return TestRuntime.prototype.startScheduling.call(this);
  }
  startScheduling() {
    if (this.stopped) return;
    if (this.sponsorship) {
      // A separate read-only RPC cursor keeps payment retries from delaying
      // free access. No signer, transaction or policy change enters this loop.
      const client = this.client.d.network === "isolated" ? this.client : new KoinChain(this.client.d,
        new (require("./rpc-provider").PinnedRpcProvider)(this.client.d.rpc, this.client.d.chainId, { timeoutMs: 12000, attemptTimeoutMs: 5000 }));
      this.sponsorship.start(client);
    }
    if (this.prices.refresh) {
      const refreshPrice = () => this.prices.refresh().then(() => { this.priceError = null; }).catch(() => { this.priceError = "Validated purchase pricing unavailable; existing credits remain usable."; });
      refreshPrice(); this.priceTimer = setInterval(refreshPrice, 10000); this.priceTimer.unref();
    }
    if (this.prepaid) { this.lastServing = this.clock(); this.servingTimer = setInterval(() => { try { this.ledger.ping(); this.lastServing = this.clock(); } catch {} }, 5000); this.servingTimer.unref(); }
    this.releaseProcessMetrics ||= (this.processMetrics || runtimeMetrics).acquire();
    this.availabilityTick(); this.availabilityTimer = setInterval(() => this.availabilityTick(), 5000); this.availabilityTimer.unref();
    this.timer = setInterval(() => this.tick(), 10000); this.timer.unref(); return this.tick(); }
  rewardSummary(account) {
    try { return require("./reward-summary").rewardSummary(this, account); }
    catch { return null; } // Preserve payout history when estimates are unavailable.
  }
  status() {
    const settled = this.ledger.settledJobs(), charged = settled.reduce((n, h) => n + BigInt(h.receipt.usage.amount), 0n);
    const split = { rewards: 0n, mining: 0n, operations: 0n };
    for (const h of isUsd(this.client.d) ? [] : settled) { const row = Policy.revenueSplit(h.receipt.usage.amount); for (const key of Object.keys(split)) split[key] += BigInt(row[key]); }
    return { product: this.client.d.product || "legacy-reservations", mode: this.config.mode, mainnetPaymentsEnabled: this.config.mode === "mainnet-pilot", automaticPayouts: true,
    chainId: this.client.d.chainId, lastSuccess: this.lastSuccess || null,
    lastRewardSuccess: this.lastRewardSuccess || null,
    processingStage: this.processingStage || null, processingStartedAt: this.processingStartedAt || null, errors: this.errors,
    qualificationModels: (qualificationPolicies(this.config)).map(p => ({
      model: p.model, modelHash: p.modelHash, policyHash: P.hash(JSON.stringify(p)), minPass: p.minPass, total: p.cases.length, maxLatencyMs: p.maxLatencyMs
    })).sort((a, b) => a.model.localeCompare(b.model)),
    sponsorship: { configured: !!this.config.freePolicy, ready: this.sponsorship?.ready() === true },
    claimSponsorship: this.claims.sponsorshipStatus?.() || null,
    claimQueue: this.claims.queueStatus?.() || null,
    pendingJobs: this.ledger.pendingJobs().map(h => ({ id: h.id, state: h.state })),
    cycles: this.cycle.days().map(e => this.cycle.status(e)), signing: this.signing.status(), resources: this.signing.resourceUsage(),
    accounting: { settledRequests: settled.length, chargedAtoms: String(charged), ...(isUsd(this.client.d) ? { unit: "USD-1e-8", purchaseDestination: this.client.d.masterNode } : { unit: "KOIN-1e-8", revenueSplit: Object.fromEntries(Object.entries(split).map(([k, v]) => [k, String(v)])) }),
      inputTokens: settled.reduce((n, h) => n + h.receipt.usage.inputTokens, 0), outputTokens: settled.reduce((n, h) => n + h.receipt.usage.outputTokens, 0),
      ...(this.config.models ? { tariffs: this.meter.tariffs() } : { tariff: this.config.tariff }), hardwareCostMeasured: false },
    admissionMode: this.qualifier?.readinessVersion === 1 ? "runtime-readiness" : "quality-benchmark",
    qualityPolicy: this.qualifier?.readinessVersion === 1 ? "Network admission verifies two fresh signed runtime-readiness responses on the pinned model and tokenizer, not a general answer-quality score. Readiness expires after one day and renews automatically. Historical quality results remain separate."
      : this.qualifier ? "Providers must pass the explicitly reviewed quality and latency cases. Signed one-day qualification renews automatically; token counts are verified."
      : "Reviewed model qualification is required. Automatic benchmark criteria are unavailable; an online connection does not renew expired evidence." }; }
  stopScheduling() {
    this.stopped = true; this.sponsorship?.close(); clearInterval(this.timer); clearInterval(this.availabilityTimer);
    clearInterval(this.servingTimer); clearInterval(this.priceTimer); this.prices.close?.();
  }
  async close() {
    this.stopScheduling();
    if (this.busy || this.availabilityBusy) throw Error("Wait for active settlement and availability passes before closing journals");
    this.releaseProcessMetrics?.(); this.releaseProcessMetrics = null;
    let failure;
    try { await this.openSocial?.close(); await this.scheduler.close(); } catch (error) { failure = error; }
    // Scheduler.close joins the storage worker before settling, including its
    // error path. Source receipts must remain open until that drain has ended.
    for (const resource of [this.quoteIssuer, this.fixedCompatIssuer, this.claims, this.cycle, this.signing, this.hosts, this.providerDevices]) {
      try { await resource?.close(); } catch (error) { failure ||= error; }
    }
    if (failure) throw failure;
  }
}
module.exports = { TestRuntime, purchaseQuoteScope, loadRuntimeMeter };
