export const RISK_THRESHOLDS = {
  critical: 47,
  high: 28,
  moderate: 10,
} as const

export function riskBandForScore(score: number): 'crítico' | 'alto' | 'moderado' | 'baixo' {
  if (score >= RISK_THRESHOLDS.critical) return 'crítico'
  if (score >= RISK_THRESHOLDS.high) return 'alto'
  if (score >= RISK_THRESHOLDS.moderate) return 'moderado'
  return 'baixo'
}

export function riskColorForScore(score: number): string {
  if (score >= RISK_THRESHOLDS.critical) return '#8B0000'
  if (score >= RISK_THRESHOLDS.high) return '#E63946'
  if (score >= RISK_THRESHOLDS.moderate) return '#F4A261'
  return '#A8DADC'
}
