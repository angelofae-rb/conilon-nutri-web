/**
 * O cálculo do app web tem de dar o MESMO resultado do app Android.
 *
 * `golden.json` foi gerado pelo domínio Kotlin (tools/golden/GoldenGenerator.kt) com 1.500
 * amostras variadas — estágios, metas, fronteiras de classe, camada de 20–40 cm, adubos
 * simples e formulados, desconto do que já foi aplicado. Aqui o TypeScript roda as mesmas
 * entradas e cada número e cada texto precisa bater.
 */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { recommend } from '../recommendation'
import { buildShoppingList } from '../shopping'
import { projectYield } from '../yieldProjection'
import { avaliarEstagio, mesesDePlantio } from '../estagioPorIdade'
import {
  type PlanoParcela, calcularSaldo, completo, doseSugerida, excesso, falta, garantiasDoInsumo, gerarPlano, linhaDe,
  necessidadeDe, parcelasPrevistas, parcelasQueFaltam, passou,
} from '../plano'
import { defaultInsumos } from '../insumos'
import { type AduboC, aplicacoesSugeridas, datasSugeridas, escolhaAutomatica, faltas, propor } from '../complemento'
import type { SoilSample } from '../model'
import type { ChosenProduct, LimeApplication } from '../calculator'

interface GoldenCase {
  input: {
    sample: SoilSample; chosen: ChosenProduct[]; vDesired: number | null; prnt: number; useOm: boolean
    limeApplication: LimeApplication | null; applied: Record<string, number>; areaHa: number; prices: Record<string, number>
  }
  output: { rec: unknown; shopping: unknown; yield: unknown }
}
const golden = JSON.parse(readFileSync(fileURLToPath(new URL('./golden.json', import.meta.url)), 'utf8')) as {
  recommendation: GoldenCase[]
  estagio: { stage: string; plantio: number; agora: number; meses: number; aviso: unknown }[]
  plano: {
    input: {
      sample: SoilSample; chosen: ChosenProduct[]; applied: Record<string, number>; numParcelas: number; intervalDays: number
      start: number; jaPorProduto: Record<string, number> | null; jaPorNutriente: Record<string, number>; ordemInicial: number
      feitas: boolean[]; desconhecido: string | null
      diasAplicados?: Record<string, number[]>; automatico: boolean; escolhaManual: Record<string, string | null> | null
    }
    output: { parcelas: unknown[]; saldo: unknown; necessidade: unknown; previstas: number; sugerida: unknown; complemento: unknown }
  }[]
  catalogo: Record<string, Record<string, number>>
}
const PRODUTOS_GOLDEN = golden.catalogo
const garantiasDoCatalogo = (nome: string): Record<string, number> => PRODUTOS_GOLDEN[nome]

/** Diferenças entre o esperado (Kotlin) e o obtido (TS); números com tolerância relativa de 1e-9. */
function diff(expected: unknown, actual: unknown, path: string, out: string[]): void {
  if (out.length > 10) return
  if (typeof expected === 'number') {
    if (typeof actual !== 'number') { out.push(`${path}: esperado ${expected}, veio ${String(actual)}`); return }
    const tol = 1e-9 * Math.max(1, Math.abs(expected))
    if (!(Math.abs(expected - actual) <= tol)) out.push(`${path}: esperado ${expected}, veio ${actual}`)
    return
  }
  if (expected === null || typeof expected !== 'object') {
    if (expected !== actual) out.push(`${path}: esperado ${JSON.stringify(expected)}, veio ${JSON.stringify(actual)}`)
    return
  }
  if (Array.isArray(expected)) {
    if (!Array.isArray(actual) || actual.length !== expected.length) {
      out.push(`${path}: lista com ${Array.isArray(actual) ? actual.length : 'nada'} itens, esperado ${expected.length}`)
      return
    }
    expected.forEach((e, i) => diff(e, actual[i], `${path}[${i}]`, out))
    return
  }
  if (actual === null || typeof actual !== 'object') { out.push(`${path}: esperado objeto, veio ${JSON.stringify(actual)}`); return }
  for (const [k, v] of Object.entries(expected as Record<string, unknown>)) {
    if (!(k in (actual as Record<string, unknown>))) { out.push(`${path}.${k}: ausente no TS`); continue }
    diff(v, (actual as Record<string, unknown>)[k], `${path}.${k}`, out)
  }
}

describe('cálculo igual ao do app Android (golden)', () => {
  it(`tem casos suficientes (${golden.recommendation.length})`, () => {
    expect(golden.recommendation.length).toBeGreaterThanOrEqual(1000)
  })

  it('recomendação, lista de compras e projeção batem em todos os casos', () => {
    const falhas: string[] = []
    golden.recommendation.forEach((c, i) => {
      const { input } = c
      const rec = recommend(input.sample, {
        chosenProducts: input.chosen, vDesired: input.vDesired, prnt: input.prnt,
        useOrganicMatterCredit: input.useOm, limeApplication: input.limeApplication ?? undefined,
        alreadyApplied: input.applied,
      })
      const out: string[] = []
      diff(c.output.rec, rec, `caso ${i} rec`, out)
      diff(c.output.shopping, buildShoppingList(rec.commercial, input.areaHa, input.prices), `caso ${i} compras`, out)
      diff(c.output.yield, projectYield(rec, input.applied, input.areaHa), `caso ${i} projeção`, out)
      if (out.length && falhas.length < 30) falhas.push(...out.slice(0, 3))
    })
    expect(falhas).toEqual([])
  })

  it('idade x estágio bate em todos os casos', () => {
    const falhas: string[] = []
    golden.estagio.forEach((c, i) => {
      if (mesesDePlantio(c.plantio, c.agora) !== c.meses) falhas.push(`estágio ${i}: meses`)
      const out: string[] = []
      diff(c.aviso, avaliarEstagio(c.stage as never, c.plantio, c.agora), `estágio ${i}`, out)
      falhas.push(...out)
    })
    expect(falhas).toEqual([])
  })
})

// Garantias dos adubos do golden (nomes do Kotlin) nas chaves do plano.
function garantiasDoGolden(nome: string, chosen: ChosenProduct[]): Record<string, number> | null {
  const c = chosen.find((x) => x[0] === nome)
  if (!c) return null
  const g = c[1]
  const out: Record<string, number> = {}
  for (const [k, src] of [['N', 'N'], ['P', 'P2O5'], ['K', 'K2O'], ['S', 'S'], ['CA', 'Ca'], ['MG', 'Mg'], ['B', 'B'], ['ZN', 'ZN'], ['CU', 'CU'], ['MN', 'MN'], ['FE', 'FE']]) {
    if ((g[src] ?? 0) > 0) out[k] = g[src]
  }
  return out
}

describe('planejador igual ao do app Android (golden)', () => {
  it(`tem casos suficientes (${golden.plano.length})`, () => {
    expect(golden.plano.length).toBeGreaterThanOrEqual(500)
  })

  it('parcelas do plano e saldo batem em todos os casos', () => {
    const falhas: string[] = []
    golden.plano.forEach((c, i) => {
      const { input } = c
      const rec = recommend(input.sample, { chosenProducts: input.chosen, alreadyApplied: input.applied })
      const parcelas = gerarPlano({
        talhaoId: 't', safraId: 's', commercial: rec.commercial, numParcelas: input.numParcelas, startDateMillis: input.start,
        intervalDays: input.intervalDays, parcelasJaAplicadas: input.jaPorNutriente,
        parcelasJaAplicadasPorProduto: input.jaPorProduto, ordemInicial: input.ordemInicial,
      })
      const out: string[] = []
      diff(c.output.parcelas, parcelas.map((p) => ({
        ordem: p.ordem, dateMillis: p.dateMillis, insumoName: p.insumoName, nutrientType: p.nutrientType, doseKgHa: p.doseKgHa,
      })), `plano ${i} parcelas`, out)
      const comMarca: PlanoParcela[] = parcelas.map((p, k) => ({ ...p, applied: input.feitas[k] }))
      const saldo = calcularSaldo(
        necessidadeDe(rec), input.applied, comMarca,
        (p) => (p.insumoName === input.desconhecido ? null : garantiasDoGolden(p.insumoName, input.chosen)),
        parcelasPrevistas(rec),
        input.diasAplicados ?? {},
      )
      diff(c.output.necessidade, necessidadeDe(rec), `plano ${i} necessidade`, out)
      diff(c.output.previstas, parcelasPrevistas(rec), `plano ${i} previstas`, out)
      diff(c.output.saldo, {
        linhas: saldo.linhas.map((l) => ({
          ...l, falta: falta(l), excesso: excesso(l), passou: passou(l), completo: completo(l), parcelasQueFaltam: parcelasQueFaltam(l),
        })),
        semCadastro: saldo.semCadastro,
      }, `plano ${i} saldo`, out)
      diff(c.output.sugerida, { N: doseSugerida(linhaDe(saldo, 'N'), 45), K: doseSugerida(linhaDe(saldo, 'K'), 60) }, `plano ${i} sugerida`, out)
      // Complementar o que falta
      const adubos: AduboC[] = Object.keys(PRODUTOS_GOLDEN).map((nome) => ({ insumoId: null, nome, garantias: garantiasDoCatalogo(nome) }))
      const escolha = input.automatico
        ? escolhaAutomatica(saldo, adubos)
        : Object.fromEntries(Object.entries(input.escolhaManual ?? {}).map(([n, nome]) => [n, nome ? adubos.find((a) => a.nome === nome)! : null]))
      const nAplic = aplicacoesSugeridas(saldo)
      const ultima = parcelas.length ? Math.max(...parcelas.map((p) => p.dateMillis)) : null
      const datas = datasSugeridas(ultima, input.start, nAplic, input.intervalDays === 0 ? 30 : input.intervalDays)
      const prop = propor(saldo, escolha, datas, 't', 's', parcelas.length + 1)
      diff(c.output.complemento, {
        faltas: faltas(saldo),
        escolha: Object.fromEntries(Object.entries(escolha).map(([n, a]) => [n, a ? a.nome : null])),
        aplicacoes: nAplic,
        datas,
        itens: prop.itens.map((it) => ({ adubo: it.adubo.nome, alvos: it.alvos, doseTotalKgHa: it.doseTotalKgHa, aplicacoes: it.aplicacoes })),
        parcelas: prop.parcelas.map((p) => ({ ordem: p.ordem, dateMillis: p.dateMillis, insumoName: p.insumoName, nutrientType: p.nutrientType, doseKgHa: p.doseKgHa })),
        aindaFalta: prop.aindaFalta,
        avisos: prop.avisos,
      }, `plano ${i} complemento`, out)
      if (out.length && falhas.length < 30) falhas.push(...out.slice(0, 3))
    })
    expect(falhas).toEqual([])
  })

  it('as garantias dos insumos padrão têm as chaves do plano', () => {
    const ureia = defaultInsumos().find((i) => i.name === 'Ureia')!
    expect(garantiasDoInsumo(ureia)).toEqual({ N: 45 })
  })
})
