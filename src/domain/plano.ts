/**
 * Planejador de adubação — porte de `PlanoAdubacaoGenerator.kt`, `SaldoAplicado.kt` e
 * `SaldoDoPlano.kt` do app Android. O `golden.test.ts` compara o gerador e o saldo daqui com os
 * do Kotlin; mantenha os dois lados iguais.
 */
import { EXCESS_MIN_KG_HA, EXCESS_TOLERANCE, microSymbol, type CommercialFertilizerResult } from './calculator'
import type { Insumo } from './insumos'
import { isFormation, uid } from './model'
import type { Recommendation } from './recommendation'
import { MIN_SPLITS } from './tables'

// ---------- Modelos (mesmos campos das tabelas do Android) ----------
export interface Safra { id: string; name: string; isActive: boolean }

export interface Adubacao {
  id: string; talhaoId: string; dateMillis: number; productName: string
  /** Código do nutriente: "N", "P", "K", "S", "CA", "MG", "B", "CU", "FE", "MN", "ZN". */
  type: string
  /** % do nutriente no adubo. */
  concentration: number
  /** kg de PRODUTO por hectare. */
  quantityKgHa: number
  safraId: string | null
}

export interface PlanoParcela {
  id: string; talhaoId: string; safraId: string | null; ordem: number; dateMillis: number
  insumoId: string | null; insumoName: string
  /** Nutriente principal da parcela ("N", "P", "K"...). */
  nutrientType: string
  doseKgHa: number
  applied: boolean
  notes: string
}

export const nutrientAppliedKgHa = (a: Adubacao): number => a.quantityKgHa * (a.concentration / 100)

// ---------- Datas ----------
export function startOfDay(ms: number): number {
  const d = new Date(ms)
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
}
export const isSameOrAfterDay = (ms: number, ref: number): boolean => startOfDay(ms) >= startOfDay(ref)

// ---------- O que o Caderno já registra como aplicado ----------
/**
 * kg/ha de nutriente puro por código. Vale a adubação da safra ativa feita no dia da amostra ou
 * depois (por dia, não por instante): o que veio antes da análise já está refletido no laudo.
 */
export function saldoAplicado(adubacoes: Adubacao[], safraId: string | null, dataAmostraMillis: number): Record<string, number> {
  const out: Record<string, number> = {}
  for (const a of adubacoes) {
    if ((a.safraId ?? null) !== safraId || !isSameOrAfterDay(a.dateMillis, dataAmostraMillis)) continue
    const k = a.type.toUpperCase()
    out[k] = (out[k] ?? 0) + nutrientAppliedKgHa(a)
  }
  return out
}

/** Dias (início do dia) em que o Caderno registra cada nutriente desde a amostra. */
export function diasAplicadosPorNutriente(adubacoes: Adubacao[], safraId: string | null, dataAmostraMillis: number): Record<string, Set<number>> {
  const out: Record<string, Set<number>> = {}
  for (const a of adubacoes) {
    if ((a.safraId ?? null) !== safraId || !isSameOrAfterDay(a.dateMillis, dataAmostraMillis) || !(nutrientAppliedKgHa(a) > 0)) continue
    ;(out[a.type.toUpperCase()] ??= new Set()).add(startOfDay(a.dateMillis))
  }
  return out
}

// ---------- Nutrientes de um adubo ----------
/** Ordem dos nutrientes no resumo e nos chips de tipo da parcela. */
export const NUTRIENTES_DO_PLANO = ['N', 'P', 'K', 'S', 'CA', 'MG', 'B', 'ZN', 'CU', 'MN', 'FE']

/** Garantias do adubo (% por código do plano): o que aplicar o produto credita no saldo. */
export function nutrientesFornecidos(i: Insumo): [string, number][] {
  const l: [string, number][] = [
    ['N', i.n], ['P', i.p2o5], ['K', i.k2o], ['CA', i.ca], ['S', i.s], ['MG', i.mg],
    ['B', i.b], ['CU', i.cu], ['FE', i.fe], ['MN', i.mn], ['ZN', i.zn],
  ]
  return l.filter(([, v]) => v > 0)
}
export const garantiasDoInsumo = (i: Insumo): Record<string, number> => Object.fromEntries(nutrientesFornecidos(i))

/**
 * Tipo de parcela para um adubo, pelas garantias da etiqueta. N, P e K têm prioridade
 * (superfosfato simples é "P", não "Ca"); sem nenhum deles, vale a maior garantia entre os demais.
 * Empate fica com o primeiro da lista (20-05-20 vira "N").
 */
export function nutrientePrincipal(garantias: Record<string, number>): string | null {
  const maior = (chaves: string[]): string | null => {
    let melhor: string | null = null
    let valor = 0
    for (const k of chaves) {
      const v = garantias[k] ?? 0
      if (v > valor) { melhor = k; valor = v }
    }
    return melhor
  }
  return maior(['N', 'P', 'K']) ?? maior(NUTRIENTES_DO_PLANO.slice(3))
}

// ---------- Gerador do plano ----------
export interface GerarArgs {
  talhaoId: string
  safraId: string | null
  commercial: CommercialFertilizerResult
  numParcelas: number
  startDateMillis: number
  intervalDays: number
  /** Parcelas deste plano já aplicadas, por nutriente principal. */
  parcelasJaAplicadas?: Record<string, number>
  /** Por ADUBO (nome); quando informado vale no lugar do anterior. */
  parcelasJaAplicadasPorProduto?: Record<string, number> | null
  ordemInicial?: number
}

const DIA = 86_400_000

export function gerarPlano(a: GerarArgs): PlanoParcela[] {
  if (a.numParcelas <= 0) return []
  const ja = a.parcelasJaAplicadas ?? {}
  const porProduto = a.parcelasJaAplicadasPorProduto ?? null
  const dayMillis = Math.max(1, Math.trunc(a.intervalDays)) * DIA
  const parcelas: PlanoParcela[] = []
  for (const product of a.commercial.products) {
    if (product.kgPerHa <= 0) continue
    // gramsPerPlantPerSplit nulo = não se parcela (P, micros): tudo na primeira parcela.
    const parcelavel = product.gramsPerPlantPerSplit !== null
    const feitas = porProduto !== null ? (porProduto[product.name] ?? 0) : (ja[product.mainNutrient] ?? 0)
    const iteracoes = parcelavel ? Math.max(1, a.numParcelas - feitas) : 1
    const dose = product.kgPerHa / iteracoes
    for (let i = 0; i < iteracoes; i++) {
      parcelas.push({
        id: uid(), talhaoId: a.talhaoId, safraId: a.safraId, ordem: 0, dateMillis: a.startDateMillis + dayMillis * i,
        insumoId: null, insumoName: product.name, nutrientType: product.mainNutrient, doseKgHa: dose,
        applied: false, notes: '',
      })
    }
  }
  const ini = a.ordemInicial ?? 1
  // ordenação estável por data: na mesma data vale a ordem do cálculo
  return [...parcelas].sort((x, y) => x.dateMillis - y.dateMillis).map((p, i) => ({ ...p, ordem: ini + i }))
}

/** N e K seguem o período chuvoso (outubro a março, Incaper 2019). */
export function foraDoPeriodoChuvoso(ms: number): boolean {
  const mes = new Date(ms).getMonth()
  return mes >= 3 && mes <= 8
}

// ---------- Registro da adubação ao marcar a parcela como feita ----------
export const adubacaoIdDe = (parcelaId: string): string => `plano:${parcelaId}`
export const adubacaoIdDoNutriente = (parcelaId: string, tipo: string, tipoPrincipal: string): string =>
  tipo.toUpperCase() === tipoPrincipal.toUpperCase() ? adubacaoIdDe(parcelaId) : `${adubacaoIdDe(parcelaId)}:${tipo.toUpperCase()}`
export const ehAdubacaoDoPlano = (id: string): boolean => id.startsWith('plano:')
export const ehAdubacaoDaParcela = (id: string, parcelaId: string): boolean =>
  id === adubacaoIdDe(parcelaId) || id.startsWith(adubacaoIdDe(parcelaId) + ':')

/**
 * Uma adubação por nutriente que o produto fornece (um formulado entrega N, P e K). Sem o insumo
 * cadastrado, registra uma só, com 0% — a aplicação fica no histórico mas não mexe no saldo.
 */
export function adubacoesDaParcela(p: PlanoParcela, insumo: Insumo | undefined, agoraMillis: number): { adubacoes: Adubacao[]; aviso: string | null } {
  const nutrientes = insumo ? nutrientesFornecidos(insumo) : []
  let aviso: string | null = null
  if (!nutrientes.some(([t]) => t.toUpperCase() === p.nutrientType.toUpperCase())) {
    aviso = `"${p.insumoName}" não tem ${p.nutrientType} cadastrado nos Insumos: ` +
      (nutrientes.length === 0 ? 'a aplicação foi registrada, mas não altera o saldo.'
        : `o saldo recebe só o que ele traz (${nutrientes.map(([t]) => t).join(', ')}).`)
  }
  const base = {
    talhaoId: p.talhaoId,
    // Não se aplica no futuro: marcar "feito" uma parcela agendada registra hoje.
    dateMillis: Math.min(p.dateMillis, agoraMillis),
    productName: p.insumoName, quantityKgHa: p.doseKgHa, safraId: p.safraId,
  }
  const lista: [string, number][] = nutrientes.length ? nutrientes : [[p.nutrientType, 0]]
  return {
    aviso,
    adubacoes: lista.map(([type, concentration]) => ({
      ...base, id: adubacaoIdDoNutriente(p.id, type, p.nutrientType), type, concentration,
    })),
  }
}

// ---------- Saldo do plano ----------
export const SALDO_MIN_KG_HA = 0.5
export const PRINCIPAIS = ['N', 'P', 'K']
const PARCELADOS = new Set(['N', 'K'])

export interface LinhaSaldo {
  nutriente: string
  necessario: number
  aplicado: number
  planejado: number
  /** Aplicações do plano (feitas ou não) que trazem o nutriente, contadas por dia. */
  parcelas: number
  parcelasPrevistas: number | null
}
export const coberto = (l: LinhaSaldo): number => l.aplicado + l.planejado
export const falta = (l: LinhaSaldo): number => Math.max(0, l.necessario - coberto(l))
export const excesso = (l: LinhaSaldo): number => Math.max(0, coberto(l) - l.necessario)
export const passou = (l: LinhaSaldo): boolean => excesso(l) > l.necessario * EXCESS_TOLERANCE + EXCESS_MIN_KG_HA
export const completo = (l: LinhaSaldo): boolean => l.necessario >= SALDO_MIN_KG_HA && falta(l) < SALDO_MIN_KG_HA
export const parcelasQueFaltam = (l: LinhaSaldo): number | null =>
  l.parcelasPrevistas === null ? null : Math.max(0, l.parcelasPrevistas - l.parcelas)

export interface ResultadoSaldo { linhas: LinhaSaldo[]; semCadastro: string[] }
export const principais = (r: ResultadoSaldo): LinhaSaldo[] => r.linhas.filter((l) => PRINCIPAIS.includes(l.nutriente))
export const outros = (r: ResultadoSaldo): LinhaSaldo[] => r.linhas.filter((l) => !PRINCIPAIS.includes(l.nutriente))
export const linhaDe = (r: ResultadoSaldo | null | undefined, n: string): LinhaSaldo | undefined => r?.linhas.find((l) => l.nutriente === n)

/** Necessidade cheia da recomendação (antes do que já foi aplicado), por código de nutriente. */
export function necessidadeDe(rec: Recommendation): Record<string, number> {
  const m: Record<string, number> = { N: rec.npk.nKgPerHa, P: rec.npk.p2o5KgPerHa, K: rec.npk.k2oKgPerHa }
  if (rec.sulfur.informed) m.S = rec.sulfur.recommendationKgPerHa
  for (const mi of rec.micronutrients) if (mi.recKgHa !== null && mi.recKgHa !== undefined) m[microSymbol(mi)] = mi.recKgHa
  return Object.fromEntries(Object.entries(m).filter(([, v]) => v > 0))
}

/** Parcelas de N e K previstas: 3 na formação; na produção, o parcelamento do talhão (mínimo 3). */
export const parcelasPrevistas = (rec: Recommendation): number =>
  isFormation(rec.sample.stage) ? MIN_SPLITS : Math.max(MIN_SPLITS, rec.sample.numSplits)

export function contribuicao(garantias: Record<string, number>, doseKgHa: number): Record<string, number> {
  const out: Record<string, number> = {}
  for (const [k, pct] of Object.entries(garantias)) {
    const v = (doseKgHa * pct) / 100
    if (v > 0) out[k] = v
  }
  return out
}

/** Todos os nutrientes que a dose de um adubo traz (kg/ha), na ordem do plano; ignora < 0,05 kg/ha. */
export function trazPorNutriente(garantias: Record<string, number>, doseKgHa: number): Array<[string, number]> {
  const traz = contribuicao(garantias, doseKgHa)
  return NUTRIENTES_DO_PLANO.filter((n) => (traz[n] ?? 0) >= 0.05).map((n) => [n, traz[n]] as [string, number])
}

/** O "aplicado" do Caderno sem a dose de uma parcela já feita (ao editar essa parcela). */
export function aplicadoSemParcela(aplicado: Record<string, number>, garantias: Record<string, number>, doseKgHa: number): Record<string, number> {
  const novo = { ...aplicado }
  for (const [n, v] of Object.entries(contribuicao(garantias, doseKgHa))) novo[n] = Math.max(0, (novo[n] ?? 0) - v)
  return novo
}

/** Saldo: necessário − aplicado − planejado (só as parcelas PENDENTES entram em "planejado"). */
export function calcularSaldo(
  necessidade: Record<string, number>,
  aplicado: Record<string, number>,
  parcelas: PlanoParcela[],
  garantiasDe: (p: PlanoParcela) => Record<string, number> | null,
  previstas: number | null,
  diasAplicados: Record<string, Iterable<number>> = {},
): ResultadoSaldo {
  const planejado: Record<string, number> = {}
  // Aplicações por DIA (parcelas + Caderno): formulado + ureia no mesmo dia são uma aplicação só.
  const dias: Record<string, Set<number>> = {}
  for (const [n, ds] of Object.entries(diasAplicados)) for (const d of ds) (dias[n.toUpperCase()] ??= new Set()).add(d)
  const semCadastro: string[] = []
  for (const p of parcelas) {
    const g = garantiasDe(p)
    if (g === null) {
      if (!p.applied && !semCadastro.includes(p.insumoName)) semCadastro.push(p.insumoName)
      continue
    }
    for (const [n, v] of Object.entries(contribuicao(g, p.doseKgHa))) {
      ;(dias[n] ??= new Set()).add(startOfDay(p.dateMillis))
      if (!p.applied) planejado[n] = (planejado[n] ?? 0) + v
    }
  }
  const linhas: LinhaSaldo[] = []
  for (const n of NUTRIENTES_DO_PLANO) {
    const nec = necessidade[n] ?? 0
    const ap = aplicado[n] ?? 0
    const pl = planejado[n] ?? 0
    const relevante = nec >= SALDO_MIN_KG_HA || (PRINCIPAIS.includes(n) && (pl >= SALDO_MIN_KG_HA || ap >= SALDO_MIN_KG_HA))
    if (!relevante) continue
    linhas.push({
      nutriente: n, necessario: nec, aplicado: ap, planejado: pl, parcelas: dias[n]?.size ?? 0,
      parcelasPrevistas: PARCELADOS.has(n) ? previstas : null,
    })
  }
  return { linhas, semCadastro }
}

/** Dose de produto (kg/ha) que cobre o que falta, dividida pelas parcelas que restam (N e K). */
export function doseSugerida(linha: LinhaSaldo | undefined, garantiaPct: number): number | null {
  if (!linha || garantiaPct <= 0 || falta(linha) < SALDO_MIN_KG_HA) return null
  const restantes = Math.max(1, parcelasQueFaltam(linha) ?? 1)
  return falta(linha) / restantes / (garantiaPct / 100)
}
