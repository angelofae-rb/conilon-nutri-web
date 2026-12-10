/**
 * Backup compatível com o app Android, nos dois sentidos.
 * `android-backup.json` tem exatamente os campos e tipos que o BackupService do Android grava
 * (gerado por tools/backup/fixture-android.py, conferido contra o BackupService.kt).
 */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { data, exportBackup, importBackup } from '../../store'

const android = readFileSync(fileURLToPath(new URL('./android-backup.json', import.meta.url)), 'utf8')
type Rec = Record<string, unknown>
const TABELAS = ['talhoes', 'safras', 'insumos', 'amostras', 'adubacoes', 'parcelas'] as const

/** Campos que o BackupService do Android grava (e lê) em cada tabela. */
const CAMPOS_ANDROID: Record<(typeof TABELAS)[number], string[]> = {
  talhoes: ['id', 'name', 'producerName', 'stageCode', 'rowSpacing', 'plantSpacing', 'expectedYield', 'numSplits', 'createdAtMillis', 'areaHa'],
  safras: ['id', 'name', 'isActive'],
  insumos: ['id', 'name', 'n', 'p2o5', 'k2o', 'ca', 'mg', 's', 'b', 'cu', 'fe', 'mn', 'zn', 'mo', 'pricePerBag', 'bagWeightKg'],
  amostras: ['id', 'talhaoId', 'sampleNumber', 'dateMillis', 'stageCode', 'rowSpacing', 'plantSpacing', 'expectedYield', 'numSplits',
    'ph', 'organicMatter', 'pMehlich', 'pRem', 'k', 'ca', 'mg', 'hAl', 'al', 'sulfur', 'clay', 'b', 'cu', 'fe', 'mn', 'zn', 'safraId',
    'subCa', 'subMg', 'subK', 'subHAl', 'subAl'],
  adubacoes: ['id', 'talhaoId', 'dateMillis', 'productName', 'type', 'concentration', 'quantityKgHa', 'safraId'],
  parcelas: ['id', 'talhaoId', 'safraId', 'ordem', 'dateMillis', 'insumoId', 'insumoName', 'nutrientType', 'doseKgHa', 'applied', 'notes'],
}

const porId = (l: Rec[]): Record<string, Rec> => Object.fromEntries(l.map((o) => [o.id as string, o]))

describe('backup no formato do app Android', () => {
  it('importa o backup do Android e exporta igual, tabela por tabela', () => {
    const r = importBackup(android)
    expect(r).toEqual({ talhoes: 2, amostras: 3, insumos: 4 })
    expect(data.talhoes.find((t) => t.id === 't-novo')?.stage).toBe('FORMATION_YEAR_1')
    expect(data.talhoes.find((t) => t.id === 't-novo')?.plantingDateMillis).toBe(1754017200000)
    expect(data.amostras.find((a) => a.id === 'a-avulsa')?.talhaoId).toBeNull()
    const original = JSON.parse(android) as Record<string, Rec[]>
    const volta = JSON.parse(exportBackup()) as Record<string, Rec[]> & { formato: number }
    expect(volta.formato).toBe(1)
    for (const t of TABELAS) expect(porId(volta[t]), t).toEqual(porId(original[t]))
  })

  it('o que o web exporta tem todos os campos do Android, com o tipo certo', () => {
    importBackup(android)
    const out = JSON.parse(exportBackup()) as Record<string, Rec[]>
    for (const t of TABELAS) {
      for (const o of out[t]) {
        for (const c of CAMPOS_ANDROID[t]) {
          const v = o[c]
          // Opcionais que o Android aceita nulos: referências e o id do insumo da parcela.
          if (['talhaoId', 'safraId', 'insumoId'].includes(c) && v === null) continue
          expect(v, `${t}.${String(o.id)}.${c}`).not.toBeUndefined()
          if (['id', 'name', 'producerName', 'sampleNumber', 'productName', 'type', 'insumoName', 'nutrientType', 'notes', 'talhaoId', 'safraId', 'insumoId'].includes(c)) expect(typeof v, c).toBe('string')
          else if (['isActive', 'applied'].includes(c)) expect(typeof v, c).toBe('boolean')
          else {
            expect(typeof v, `${t}.${c}`).toBe('number')
            if (['stageCode', 'numSplits', 'ordem', 'dateMillis', 'createdAtMillis'].includes(c)) expect(Number.isInteger(v), c).toBe(true)
          }
        }
      }
    }
  })

  it('ida e volta no web não perde nada', () => {
    importBackup(android)
    const a = exportBackup()
    importBackup(a)
    const b = exportBackup()
    const sem = (s: string): unknown => { const o = JSON.parse(s); delete o.exportadoEmMillis; return o }
    expect(sem(b)).toEqual(sem(a))
  })

  it('recusa arquivo que não é backup', () => {
    expect(() => importBackup('{"talhoes": []}')).toThrow(/não é um backup/)
    expect(() => importBackup('isto não é json')).toThrow(/JSON ilegível/)
    expect(() => importBackup('{"formato": 2, "talhoes": []}')).toThrow(/versão mais nova/)
  })
})
