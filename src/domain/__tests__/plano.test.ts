import { beforeEach, describe, expect, it } from 'vitest'
import { newInsumo } from '../insumos'
import { newSample } from '../model'
import {
  type PlanoParcela, adubacoesDaParcela, calcularSaldo, doseSugerida, ehAdubacaoDaParcela, garantiasDoInsumo, linhaDe, saldoAplicado,
} from '../plano'
import { data, activeSafraId, adubacoesDo, parcelasDo, saveAmostra, saveTalhao, deleteTalhao } from '../../store'
import { excluirParcela, gerarAutomatico, marcarAplicada, registrarAdubacao, salvarParcela, selecaoInicial } from '../../planoActions'
import { recommend } from '../recommendation'

const DIA = 86_400_000
const ureia = newInsumo('Ureia', { id: 'ureia', n: 45 })
const kcl = newInsumo('Cloreto de Potássio', { id: 'kcl', k2o: 60 })
const f190419 = newInsumo('19-04-19', { id: 'f1', n: 19, p2o5: 4, k2o: 19 })

function parcela(over: Partial<PlanoParcela> = {}): PlanoParcela {
  return {
    id: 'p1', talhaoId: 't', safraId: null, ordem: 1, dateMillis: Date.UTC(2026, 9, 5, 12), insumoId: null,
    insumoName: 'Ureia', nutrientType: 'N', doseKgHa: 100, applied: false, notes: '', ...over,
  }
}

describe('saldo aplicado (Caderno)', () => {
  const ad = (over: object) => ({
    id: 'a', talhaoId: 't', dateMillis: Date.UTC(2026, 9, 10, 12), productName: 'Ureia', type: 'N', concentration: 45,
    quantityKgHa: 100, safraId: null, ...over,
  })
  it('só vale a safra ativa e do dia da amostra em diante', () => {
    const amostra = Date.UTC(2026, 9, 10, 12)
    const r = saldoAplicado([
      ad({}), ad({ id: 'b', dateMillis: amostra - 2 * DIA }), ad({ id: 'c', safraId: 'outra' }), ad({ id: 'd', type: 'k', concentration: 60 }),
    ], null, amostra)
    expect(r.N).toBeCloseTo(45, 9)
    expect(r.K).toBeCloseTo(60, 9)
  })
})

describe('adubações de uma parcela feita', () => {
  it('formulado registra N, P e K, com ids derivados da parcela', () => {
    const p = parcela({ insumoName: '19-04-19', nutrientType: 'N', doseKgHa: 1000 })
    const { adubacoes, aviso } = adubacoesDaParcela(p, f190419, Date.UTC(2030, 0, 1))
    expect(aviso).toBeNull()
    expect(adubacoes.map((a) => [a.type, a.concentration])).toEqual([['N', 19], ['P', 4], ['K', 19]])
    expect(adubacoes.map((a) => a.id)).toEqual(['plano:p1', 'plano:p1:P', 'plano:p1:K'])
    expect(adubacoes.every((a) => ehAdubacaoDaParcela(a.id, 'p1'))).toBe(true)
  })
  it('data futura vira hoje; adubo fora dos Insumos avisa e não altera o saldo', () => {
    const agora = Date.UTC(2026, 9, 1, 12)
    const p = parcela({ dateMillis: agora + 30 * DIA })
    const r = adubacoesDaParcela(p, undefined, agora)
    expect(r.adubacoes).toHaveLength(1)
    expect(r.adubacoes[0].dateMillis).toBe(agora)
    expect(r.adubacoes[0].concentration).toBe(0)
    expect(r.aviso).toContain('não altera o saldo')
  })
})

describe('Planejador sobre os dados do app', () => {
  const amostra = newSample({ id: 's1', talhaoId: 't1', dateMillis: Date.UTC(2026, 9, 1, 12), k: 90, pMehlich: 8, pRem: 25, ca: 1.8, mg: 0.6, hAl: 4, sulfur: 12 }) // N 440, P 75, K 340
  beforeEach(() => {
    data.talhoes = []; data.amostras = []; data.recPrefs = {}
    data.extra = { safras: [], adubacoes: [], parcelas: [] }
    data.insumos = [ureia, kcl, f190419, newInsumo('Super Simples', { id: 'ssp', p2o5: 18, s: 10, ca: 18 })]
    saveTalhao({ id: 't1', name: 'A', producerName: '', stage: 'PRODUCTION', rowSpacing: 3, plantSpacing: 1, expectedYield: 80, numSplits: 4, createdAtMillis: 0, areaHa: 2, plantingDateMillis: null })
    saveAmostra({ ...amostra, talhaoId: 't1' })
  })

  const geraN_K = () => gerarAutomatico('t1', { numParcelas: 4, startDateMillis: Date.UTC(2026, 9, 5, 12), intervalDays: 30, selection: { N: 'f1', K: 'f1', P: 'ssp' } })

  it('gera o plano com o formulado numa linha só e o saldo fecha', () => {
    const msg = geraN_K()
    expect(msg).toContain('Plano gerado')
    const ps = parcelasDo('t1', null)
    expect(ps.length).toBeGreaterThanOrEqual(4)
    const f = ps.filter((p) => p.insumoName === '19-04-19')
    expect(f).toHaveLength(4)
    const rec = recommend(data.amostras[0])
    const saldo = calcularSaldo({ N: rec.npk.nKgPerHa, P: rec.npk.p2o5KgPerHa, K: rec.npk.k2oKgPerHa }, {}, ps,
      (p) => { const i = data.insumos.find((x) => x.name === p.insumoName); return i ? garantiasDoInsumo(i) : null }, 4)
    // K₂O dentro da margem de 15%: o plano não passa do necessário
    expect(linhaDe(saldo, 'K')!.planejado).toBeGreaterThan(340 * 0.95)
    expect(linhaDe(saldo, 'K')!.planejado).toBeLessThanOrEqual(340 * 1.15 + 1e-6)
    expect(linhaDe(saldo, 'N')!.parcelas).toBe(4)
  })

  it('marcar como feita registra no Caderno; desmarcar e excluir desfazem', () => {
    geraN_K()
    const p = parcelasDo('t1', null).find((x) => x.insumoName === '19-04-19')!
    expect(marcarAplicada(p, true)).toBeNull()
    const ids = adubacoesDo('t1').map((a) => a.id).sort()
    expect(ids).toEqual([`plano:${p.id}`, `plano:${p.id}:K`, `plano:${p.id}:P`].sort())
    expect(parcelasDo('t1', null).find((x) => x.id === p.id)!.applied).toBe(true)
    // marcar de novo não duplica
    marcarAplicada(p, true)
    expect(adubacoesDo('t1')).toHaveLength(3)
    marcarAplicada(p, false)
    expect(adubacoesDo('t1')).toHaveLength(0)
    marcarAplicada(p, true)
    excluirParcela(p.id)
    expect(adubacoesDo('t1')).toHaveLength(0)
    expect(parcelasDo('t1', null).some((x) => x.id === p.id)).toBe(false)
  })

  it('refazer com 2 parcelas feitas mantém o total do plano inteiro', () => {
    geraN_K()
    const total = () => parcelasDo('t1', null).filter((p) => p.insumoName === '19-04-19').reduce((s, p) => s + p.doseKgHa, 0)
    const antes = total()
    parcelasDo('t1', null).filter((p) => p.insumoName === '19-04-19').slice(0, 2).forEach((p) => marcarAplicada(p, true))
    geraN_K()
    const f = parcelasDo('t1', null).filter((p) => p.insumoName === '19-04-19')
    expect(f).toHaveLength(4)
    expect(f.filter((p) => p.applied)).toHaveLength(2)
    expect(total()).toBeCloseTo(antes, 6)
  })

  it('tudo já aplicado: avisa e não deixa pendentes', () => {
    registrarAdubacao('t1', f190419, 5000, Date.UTC(2026, 9, 2, 12))
    const msg = gerarAutomatico('t1', { numParcelas: 4, startDateMillis: Date.UTC(2026, 9, 5, 12), intervalDays: 30, selection: { N: 'f1', K: 'f1', P: 'ssp' } })
    expect(msg).toMatch(/já foi aplicado|Plano gerado/)
    expect(parcelasDo('t1', null).filter((p) => !p.applied).every((p) => p.insumoName !== '19-04-19')).toBe(true)
  })

  it('sem amostra não gera e explica', () => {
    data.amostras = []
    expect(gerarAutomatico('t1', { numParcelas: 4, startDateMillis: 0, intervalDays: 30, selection: {} })).toContain('não tem amostra')
  })

  it('parcela manual nova ganha ordem e a unidade por planta vira kg/ha', () => {
    // 3 × 1 m = 3.333 plantas/ha: 150 g/planta = 499,95 kg/ha
    const kgHa = (150 * 3333) / 1000
    expect(salvarParcela({ ...parcela({ id: 'm1', talhaoId: 't1', doseKgHa: kgHa }) })).toBeNull()
    expect(parcelasDo('t1', null).find((p) => p.id === 'm1')!.doseKgHa).toBeCloseTo(499.95, 6)
  })

  it('excluir o talhão leva o caderno e o plano', () => {
    geraN_K()
    registrarAdubacao('t1', ureia, 100, Date.UTC(2026, 9, 2, 12))
    deleteTalhao('t1')
    expect(data.extra.parcelas).toHaveLength(0)
    expect(data.extra.adubacoes).toHaveLength(0)
  })

  it('a seleção inicial segue a da recomendação e a safra ativa vale para os registros novos', () => {
    data.extra.safras = [{ id: 'sf', name: '2026/27', isActive: true }]
    expect(activeSafraId()).toBe('sf')
    registrarAdubacao('t1', ureia, 100, Date.UTC(2026, 9, 2, 12))
    expect(adubacoesDo('t1')[0].safraId).toBe('sf')
    expect(selecaoInicial('s1', recommend(data.amostras[0])).N).toBeDefined()
  })

  it('doseSugerida usa o que falta dividido pelas parcelas que restam', () => {
    const s = calcularSaldo({ N: 440 }, {}, [], () => null, 4)
    expect(doseSugerida(linhaDe(s, 'N'), 45)).toBeCloseTo(440 / 4 / 0.45, 9)
  })
})

import { trazPorNutriente as _traz } from '../plano'
describe('trazPorNutriente', () => {
  it('lista todos os nutrientes do adubo na ordem do plano', () => {
    const l = _traz({ K: 20, N: 19, S: 5, B: 0.001 }, 500)
    expect(l.map((x) => x[0])).toEqual(['N', 'K', 'S'])
    expect(l[0][1]).toBeCloseTo(95, 9)
    expect(l[1][1]).toBeCloseTo(100, 9)
  })
})
