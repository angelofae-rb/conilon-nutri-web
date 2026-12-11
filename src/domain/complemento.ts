/**
 * "Complementar o que falta" — porte de `Complemento.kt` (o golden compara os dois lados).
 * Cobre o que ainda falta de N, P₂O₅ e K₂O com os adubos escolhidos (automático ou manual) e
 * divide nas aplicações que restam: P₂O₅ de uma vez na 1ª data; N e K em todas.
 */
import { EXCESS_MIN_KG_HA, EXCESS_TOLERANCE } from './calculator'
import { uid } from './model'
import { type PlanoParcela, type ResultadoSaldo, SALDO_MIN_KG_HA, contribuicao, falta as faltaDe, linhaDe, parcelasQueFaltam, startOfDay } from './plano'

export const ALVOS = ['N', 'P', 'K']
const DIA = 86_400_000

export interface AduboC { insumoId: string | null; nome: string; garantias: Record<string, number> }
export interface ItemComplemento { adubo: AduboC; alvos: string[]; doseTotalKgHa: number; aplicacoes: number }
export interface AvisoComplemento { adubo: string; nutriente: string }
export interface Proposta {
  itens: ItemComplemento[]
  parcelas: PlanoParcela[]
  aindaFalta: Record<string, number>
  avisos: AvisoComplemento[]
}
export const dosePorAplicacao = (i: ItemComplemento): number => i.doseTotalKgHa / i.aplicacoes

export function faltas(saldo: ResultadoSaldo): Record<string, number> {
  const out: Record<string, number> = {}
  for (const n of ALVOS) {
    const l = linhaDe(saldo, n)
    if (l && faltaDe(l) >= SALDO_MIN_KG_HA) out[n] = faltaDe(l)
  }
  return out
}

export function aplicacoesSugeridas(saldo: ResultadoSaldo): number {
  const f = faltas(saldo)
  const r: number[] = []
  for (const n of ['N', 'K']) {
    if (!(n in f)) continue
    const l = linhaDe(saldo, n)
    const q = l ? parcelasQueFaltam(l) : null
    if (q !== null) r.push(q)
  }
  const m = r.length ? Math.max(...r) : 1
  return Math.min(6, Math.max(1, m))
}

export function datasSugeridas(ultimaParcelaMillis: number | null, hojeMillis: number, quantidade: number, intervaloDias: number): number[] {
  const passo = Math.max(1, intervaloDias) * DIA
  const hoje = startOfDay(hojeMillis)
  const depois = ultimaParcelaMillis !== null ? startOfDay(ultimaParcelaMillis) + passo : hoje
  const inicio = Math.max(hoje, depois)
  return Array.from({ length: Math.max(1, quantidade) }, (_, i) => inicio + i * passo)
}

const g = (a: AduboC, n: string): number => a.garantias[n] ?? 0

export function escolhaAutomatica(saldo: ResultadoSaldo, adubos: AduboC[]): Record<string, AduboC | null> {
  const f = faltas(saldo)
  const out: Record<string, AduboC | null> = {}
  for (const n of Object.keys(f)) {
    const cand = adubos.filter((a) => g(a, n) > 0)
    const semExtra = cand.filter((a) => !ALVOS.some((m) => m !== n && !(m in f) && g(a, m) > 0))
    const simples = semExtra.filter((a) => !ALVOS.some((m) => m !== n && g(a, m) > 0))
    const ord = (x: AduboC, y: AduboC): number => (g(y, n) - g(x, n)) || (x.nome < y.nome ? -1 : x.nome > y.nome ? 1 : 0)
    out[n] = [...simples].sort(ord)[0] ?? [...semExtra].sort(ord)[0] ?? null
  }
  return out
}

export function propor(
  saldo: ResultadoSaldo,
  escolha: Record<string, AduboC | null | undefined>,
  datas: number[],
  talhaoId: string,
  safraId: string | null,
  ordemInicial: number,
): Proposta {
  const inicial = faltas(saldo)
  const falta: Record<string, number> = {}
  const necessario: Record<string, number> = {}
  for (const n of ALVOS) {
    const l = linhaDe(saldo, n)
    falta[n] = l ? l.necessario - l.aplicado - l.planejado : 0
    necessario[n] = l?.necessario ?? 0
  }

  const porAdubo = new Map<string, { adubo: AduboC; alvos: string[] }>()
  for (const n of ALVOS) {
    const a = escolha[n]
    if (!a) continue
    if (n in inicial && g(a, n) > 0) {
      const e = porAdubo.get(a.nome) ?? { adubo: a, alvos: [] }
      e.alvos.push(n)
      porAdubo.set(a.nome, e)
    }
  }
  const conta = (a: AduboC): number => Object.keys(inicial).filter((n) => g(a, n) > 0).length
  const ordem = [...porAdubo.values()].sort((x, y) => (conta(y.adubo) - conta(x.adubo)) || (ALVOS.indexOf(x.alvos[0]) - ALVOS.indexOf(y.alvos[0])))

  const nDatas = Math.max(1, datas.length)
  const itens: ItemComplemento[] = []
  const trazido = new Map<string, number>()
  for (const { adubo, alvos } of ordem) {
    const ativos = alvos.filter((n) => falta[n] >= SALDO_MIN_KG_HA)
    if (!ativos.length) continue
    const dose = Math.min(...ativos.map((n) => falta[n] / (adubo.garantias[n] / 100)))
    if (!(dose > 0)) continue
    for (const [n, v] of Object.entries(contribuicao(adubo.garantias, dose))) {
      if (n in falta) falta[n] -= v
      if (ALVOS.includes(n) && !ativos.includes(n)) trazido.set(`${adubo.nome}|${n}`, (trazido.get(`${adubo.nome}|${n}`) ?? 0) + v)
    }
    itens.push({ adubo, alvos: ativos, doseTotalKgHa: dose, aplicacoes: ativos.every((n) => n === 'P') ? 1 : nDatas })
  }

  const avisos: AvisoComplemento[] = []
  for (const [k, v] of trazido) {
    const [nome, n] = k.split('|')
    const desnecessario = !(n in inicial)
    const passa = -falta[n] > necessario[n] * EXCESS_TOLERANCE + EXCESS_MIN_KG_HA
    if (v >= SALDO_MIN_KG_HA && (desnecessario || passa)) avisos.push({ adubo: nome, nutriente: n })
  }

  const parcelas: PlanoParcela[] = []
  for (let i = 0; i < nDatas; i++) {
    for (const item of itens) {
      if (i >= item.aplicacoes) continue
      parcelas.push({
        id: uid(), talhaoId, safraId, ordem: ordemInicial + parcelas.length,
        dateMillis: datas[i] ?? datas[datas.length - 1] ?? 0,
        insumoId: item.adubo.insumoId, insumoName: item.adubo.nome, nutrientType: item.alvos[0],
        doseKgHa: dosePorAplicacao(item), applied: false, notes: '',
      })
    }
  }
  const aindaFalta: Record<string, number> = {}
  for (const n of Object.keys(inicial)) if (falta[n] >= SALDO_MIN_KG_HA) aindaFalta[n] = falta[n]
  return { itens, parcelas, aindaFalta, avisos }
}
