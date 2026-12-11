/**
 * Marcha de absorção do conilon no ano agrícola do Espírito Santo (florada ~julho/agosto):
 * em que mês os frutos e a planta puxam mais N e K, e quando chove. Serve para o produtor
 * localizar as parcelas no ano. Mesma tabela do app Android (`EpocasConilon.kt`).
 *
 * Intensidade RELATIVA (0 baixa … 3 muito alta), aproximada a partir de:
 *  - Partelli et al. (2014, Pesq. Agropec. Bras. 49:5) — conilon no ES, florada em julho: N e P
 *    acumulam mais rápido nos frutos entre ~100 e 250 dias após a florada; o K, de ~100 dias
 *    até a maturação (~280 dias).
 *  - Partelli et al. (2014, R. Bras. Ci. Solo 38:214) — o ciclo da florada à maturação varia com
 *    o clone (precoce ~216 dias, tardio ~300): precoces adiantam a demanda, tardios atrasam.
 *  - Incaper (2019): N e K parcelados no período chuvoso, outubro a março.
 */
export type Nivel = 0 | 1 | 2 | 3

export interface MesDoCiclo {
  /** Mês do calendário (0 = janeiro … 11 = dezembro). */
  mes: number
  sigla: string
  fase: string
  n: Nivel
  k: Nivel
  /** Período chuvoso do Incaper (outubro a março). */
  chuva: boolean
}

/** O ano agrícola, de julho (florada) a junho (colheita). */
export const CICLO: MesDoCiclo[] = [
  { mes: 6, sigla: 'Jul', fase: 'Florada', n: 0, k: 0, chuva: false },
  { mes: 7, sigla: 'Ago', fase: 'Florada', n: 0, k: 0, chuva: false },
  { mes: 8, sigla: 'Set', fase: 'Chumbinho', n: 1, k: 0, chuva: false },
  { mes: 9, sigla: 'Out', fase: 'Chumbinho', n: 1, k: 1, chuva: true },
  { mes: 10, sigla: 'Nov', fase: 'Expansão', n: 2, k: 2, chuva: true },
  { mes: 11, sigla: 'Dez', fase: 'Expansão', n: 3, k: 2, chuva: true },
  { mes: 0, sigla: 'Jan', fase: 'Granação', n: 3, k: 3, chuva: true },
  { mes: 1, sigla: 'Fev', fase: 'Granação', n: 3, k: 3, chuva: true },
  { mes: 2, sigla: 'Mar', fase: 'Granação', n: 2, k: 3, chuva: true },
  { mes: 3, sigla: 'Abr', fase: 'Maturação', n: 1, k: 2, chuva: false },
  { mes: 4, sigla: 'Mai', fase: 'Colheita', n: 0, k: 1, chuva: false },
  { mes: 5, sigla: 'Jun', fase: 'Colheita', n: 0, k: 0, chuva: false },
]

export const NIVEL_TEXTO = ['baixa', 'média', 'alta', 'muito alta'] as const

/** Grupos de fase para a legenda do gráfico (índices em [CICLO]). */
export const FASES: { fase: string; de: number; ate: number }[] = [
  { fase: 'Florada', de: 0, ate: 1 },
  { fase: 'Chum\u00ADbinho', de: 2, ate: 3 },
  { fase: 'Expan\u00ADsão', de: 4, ate: 5 },
  { fase: 'Granação', de: 6, ate: 8 },
  { fase: 'Maturação e colheita', de: 9, ate: 11 },
]

export const mesDoCiclo = (ms: number): MesDoCiclo => {
  const m = new Date(ms).getMonth()
  return CICLO.find((c) => c.mes === m) as MesDoCiclo
}
export const indiceNoCiclo = (ms: number): number => CICLO.findIndex((c) => c.mes === new Date(ms).getMonth())

/** "Granação · demanda de N e K muito alta" — a época de uma data, em uma linha. */
export function epocaTexto(ms: number): string {
  const c = mesDoCiclo(ms)
  const n = NIVEL_TEXTO[c.n]
  const k = NIVEL_TEXTO[c.k]
  return n === k ? `${c.fase} · demanda de N e K ${n}` : `${c.fase} · demanda de N ${n}, K ${k}`
}

export const LEMBRETE_CHUVA =
  'Adubo granulado só age dissolvido no solo: aplique com a terra úmida, logo depois de uma chuva ou com chuva prevista para os próximos dias. ' +
  'Ureia jogada em solo seco e sol forte perde nitrogênio para o ar. Se a lavoura é irrigada, aplique e irrigue em seguida.'

export const FONTE_MARCHA =
  'Intensidade aproximada, baseada no acúmulo de nutrientes nos frutos do conilon no ES (Partelli et al., 2014) ' +
  'e no período chuvoso do Incaper (2019). Clones precoces adiantam cerca de 1 mês; tardios atrasam.'
