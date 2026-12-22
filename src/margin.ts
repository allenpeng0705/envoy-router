export const marginVersion = 'margin-v1'
export const minimumBuffer = 10
const requestUncertainty = {
  'checked-pattern': 0,
  heuristic: 10,
} as const
type RequestKind = keyof typeof requestUncertainty
type Row = {
  track: string
  point: number
  source: string | null
  validator: string | null
  capability: number | null
  lower: number | null
  status: string
  gap?: number | null
  uncertainty?: number | null
  conservativeGap?: number | null
}
export function applyMargin(
  row: Row,
  input: { request: string; provisional: boolean },
) {
  const request = requestUncertainty[input.request as RequestKind]
  if (row.status !== 'comparable' || row.capability === null || row.lower === null || request === undefined)
    return {
      version: marginVersion,
      track: row.track,
      source: row.source,
      validator: row.validator,
      buffer: null,
      modelUncertainty: null,
      requestUncertainty: null,
      driftPenalty: null,
      margin: null,
      headroom: null,
      status: 'insufficient' as const,
    }
  const modelUncertainty = Math.max(0, row.capability - row.lower)
  const driftPenalty = input.provisional ? 10 : 0
  const margin = minimumBuffer + modelUncertainty + request + driftPenalty
  const headroom = row.capability - row.point - margin
  return {
    version: marginVersion,
    track: row.track,
    source: row.source,
    validator: row.validator,
    buffer: minimumBuffer,
    modelUncertainty,
    requestUncertainty: request,
    driftPenalty,
    margin,
    headroom,
    status: headroom >= 0 ? ('holds' as const) : ('short' as const),
  }
}
export function candidateMargin(
  rows: readonly Row[],
  input: { request: string; provisional: boolean },
) {
  const applied = rows.map((row) => applyMargin(row, input))
  const measured = applied.filter((row) => row.status !== 'insufficient')
  const status = !measured.length
    ? ('insufficient' as const)
    : measured.every((row) => row.status === 'holds')
      ? ('holds' as const)
      : ('short' as const)
  return { version: marginVersion, provisional: input.provisional, status, rows: applied }
}
