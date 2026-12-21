// Frozen before replay. A new contract requires a new version and holdout.
export const gates = Object.freeze({
  version: 'invoice-v1',
  minTrain: 40,
  minPairs: 200,
  maxPairs: 5000,
  maxLatencyMs: 5000,
  maxQualityLoss: 0.03,
  minQuality: 0.95,
  minSavings: 0.1,
  alpha: 0.025,
  rollbackFailures: 2,
  window: 20,
})
