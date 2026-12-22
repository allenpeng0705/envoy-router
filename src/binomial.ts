// Exact one-sided upper limit by inversion of the binomial CDF.
export function binomialFailureUpper(k: number, n: number, alpha: number) {
  if (
    !Number.isInteger(n) ||
    n < 1 ||
    n > 5000 ||
    !Number.isInteger(k) ||
    k < 0 ||
    k > n ||
    !(alpha > 0 && alpha < 1)
  )
    throw Error('Invalid binomial parameters')
  if (k === n) return 1
  if (k === 0) return 1 - Math.pow(alpha, 1 / n)
  let lo = 0,
    hi = 1
  for (let j = 0; j < 55; j++) {
    const p = (lo + hi) / 2
    const logQ = Math.log1p(-p)
    let term = n * logQ,
      sum = term
    for (let i = 1; i <= k; i++) {
      term += Math.log((n - i + 1) / i) + Math.log(p) - logQ
      const largest = Math.max(term, sum)
      sum = largest + Math.log1p(Math.exp(Math.min(term, sum) - largest))
    }
    if (sum > Math.log(alpha)) lo = p
    else hi = p
  }
  return hi
}
