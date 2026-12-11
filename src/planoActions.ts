/**
 * Operações do Planejador e do Caderno de campo sobre os dados do app. Mesmas regras do
 * `PlanoAdubacaoRepository` e do `PlanejadorViewModel` do Android: marcar uma parcela como feita
 * registra a adubação no Caderno (uma por nutriente do adubo) e desmarcar desfaz.
 */
import { type ChosenProduct, type LimeApplication } from './domain/calculator'
import { type Insumo, defaultSelection, sortInsumos, toChosenProducts } from './domain/insumos'
import { uid } from './domain/model'
import {
  type Adubacao, type PlanoParcela, adubacoesDaParcela, ehAdubacaoDaParcela, gerarPlano, nutrientesFornecidos,
  saldoAplicado,
} from './domain/plano'
import { recommend } from './domain/recommendation'
import { activeSafraId, adubacoesDo, amostrasDo, data, parcelasDo, prefsFor, save, talhaoById } from './store'

export function insumoDaParcela(p: PlanoParcela): Insumo | undefined {
  return data.insumos.find((i) => p.insumoId !== null && p.insumoId !== undefined && i.id === p.insumoId) ??
    data.insumos.find((i) => i.name === p.insumoName)
}

// ---------- Parcelas ----------
function trocarAdubacoesDaParcela(p: PlanoParcela, novas: Adubacao[]): void {
  data.extra.adubacoes = data.extra.adubacoes.filter((a) => !ehAdubacaoDaParcela(a.id, p.id)).concat(novas)
}

function gravarParcela(p: PlanoParcela): void {
  const i = data.extra.parcelas.findIndex((x) => x.id === p.id)
  if (i >= 0) data.extra.parcelas[i] = p
  else data.extra.parcelas.push(p)
}

/** Salva a parcela (nova ou editada). Parcela já aplicada atualiza a adubação que registrou. */
export function salvarParcela(p: PlanoParcela): string | null {
  const existe = data.extra.parcelas.some((x) => x.id === p.id)
  const ordem = existe ? p.ordem : Math.max(0, ...parcelasDo(p.talhaoId, p.safraId).map((x) => x.ordem)) + 1
  const salva = { ...p, ordem }
  if (salva.applied) return registrarAplicada(salva)
  gravarParcela(salva)
  save()
  return null
}

/** Acrescenta parcelas novas (pendentes) ao plano: as do "Complementar o que falta". */
export function adicionarParcelas(novas: PlanoParcela[]): void {
  for (const p of novas) gravarParcela({ ...p, applied: false })
  save()
}

/** Exclui a parcela e as adubações que ela registrou ao ser marcada como aplicada. */
export function excluirParcela(id: string): void {
  data.extra.parcelas = data.extra.parcelas.filter((p) => p.id !== id)
  data.extra.adubacoes = data.extra.adubacoes.filter((a) => !ehAdubacaoDaParcela(a.id, id))
  save()
}

function registrarAplicada(p: PlanoParcela): string | null {
  const { adubacoes, aviso } = adubacoesDaParcela(p, insumoDaParcela(p), Date.now())
  gravarParcela({ ...p, applied: true })
  trocarAdubacoesDaParcela(p, adubacoes)
  save()
  return aviso
}

/** Marca ou desmarca a parcela como feita; devolve um aviso curto quando o saldo não é afetado. */
export function marcarAplicada(p: PlanoParcela, aplicada: boolean): string | null {
  if (!aplicada) {
    gravarParcela({ ...p, applied: false })
    trocarAdubacoesDaParcela(p, [])
    save()
    return null
  }
  return registrarAplicada(p)
}

/** Troca só as parcelas PENDENTES do plano (talhão + safra); as já aplicadas ficam. */
export function substituirPendentes(talhaoId: string, safraId: string | null, novas: PlanoParcela[]): void {
  data.extra.parcelas = data.extra.parcelas
    .filter((p) => !(p.talhaoId === talhaoId && (p.safraId ?? null) === safraId && !p.applied))
    .concat(novas)
  save()
}

// ---------- Plano automático ----------
export interface GerarOpcoes {
  numParcelas: number
  startDateMillis: number
  intervalDays: number
  /** alvo ("N", "P", "K", "S", "ZN"...) -> id do insumo; "" = nenhum. */
  selection: Record<string, string>
}

/** A escolha de fontes que a Recomendação já usa para a amostra (padrão + o que o produtor mexeu). */
export function selecaoInicial(sampleId: string, rec: ReturnType<typeof recommend>): Record<string, string> {
  const insumos = sortInsumos(data.insumos)
  const sel: Record<string, string> = { ...defaultSelection(insumos, rec) }
  for (const [k, v] of Object.entries(prefsFor(sampleId).selection ?? {})) {
    if (v === '') delete sel[k]
    else if (insumos.some((i) => i.id === v)) sel[k] = v
  }
  return sel
}

const nome = (k: string): string => ({ P: 'P₂O₅', K: 'K₂O', ZN: 'Zn', CU: 'Cu', MN: 'Mn', FE: 'Fe' } as Record<string, string>)[k] ?? k
const kg = (v: number): string => new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 0 }).format(v)

/** Gera o plano a partir da amostra mais recente e devolve a mensagem para o produtor. */
export function gerarAutomatico(talhaoId: string, o: GerarOpcoes): string {
  const t = talhaoById(talhaoId)
  const latest = amostrasDo(talhaoId)[0]
  if (!t || !latest) return 'Este talhão ainda não tem amostra de solo. Cadastre uma para gerar o plano.'
  const safraId = activeSafraId()
  // Mesma base do Resumo: o que o Caderno já mostra como aplicado desde a amostra sai da necessidade.
  const aplicado = saldoAplicado(adubacoesDo(talhaoId), safraId, latest.dateMillis)
  const insumos = sortInsumos(data.insumos)
  const chosen: ChosenProduct[] = toChosenProducts(o.selection, insumos)
  const prefs = prefsFor(latest.id)
  const base = {
    vDesired: prefs.vDesired, prnt: prefs.prnt, useOrganicMatterCredit: prefs.useOm,
    limeApplication: (prefs.limeApplication ?? undefined) as LimeApplication | undefined,
  }
  const rec = recommend(latest, { ...base, chosenProducts: chosen, alreadyApplied: aplicado })
  if (rec.commercial.products.length === 0) {
    const semNecessidade = Object.keys(aplicado).length > 0 &&
      recommend(latest, { ...base, chosenProducts: chosen }).commercial.products.length > 0
    if (semNecessidade) {
      substituirPendentes(talhaoId, safraId, [])
      return 'O que a recomendação pede já foi aplicado (conforme o Caderno). Nada a planejar.'
    }
    return 'Nenhuma dose para calcular com os adubos escolhidos. Escolha as fontes de N, P e K (ou cadastre em Insumos). O plano atual foi mantido.'
  }
  // As parcelas deste plano já feitas contam para dividir o que sobra.
  const feitas = parcelasDo(talhaoId, safraId).filter((p) => p.applied)
  const contar = (chave: (p: PlanoParcela) => string): Record<string, number> => {
    const m: Record<string, number> = {}
    for (const p of feitas) m[chave(p)] = (m[chave(p)] ?? 0) + 1
    return m
  }
  const geradas = gerarPlano({
    talhaoId, safraId, commercial: rec.commercial, numParcelas: o.numParcelas, startDateMillis: o.startDateMillis,
    intervalDays: o.intervalDays, parcelasJaAplicadas: contar((p) => p.nutrientType),
    parcelasJaAplicadasPorProduto: contar((p) => p.insumoName),
    ordemInicial: Math.max(0, ...feitas.map((p) => p.ordem)) + 1,
  })
  substituirPendentes(talhaoId, safraId, geradas)

  const descontado = ['N', 'P', 'K', 'S'].filter((n) => (aplicado[n] ?? 0) >= 0.5).map((n) => `${n} ${kg(aplicado[n])}`)
  const falta = Object.entries(rec.commercial.remaining).map(([k, v]) => `${nome(k)} ${kg(v)}`).join(' · ')
  const excesso = Object.entries(rec.commercial.excess).map(([k, v]) => `${nome(k)} +${kg(v)}`).join(' · ')
  return `Plano gerado: ${geradas.length} parcelas.` +
    (descontado.length ? ` Já descontado o que foi aplicado (${descontado.join(' · ')} kg/ha).` : '') +
    (falta ? ` Sem fonte para: ${falta} kg/ha (escolha um adubo).` : '') +
    (excesso ? ` Passa do necessário: ${excesso} kg/ha.` : '')
}

// ---------- Caderno de campo ----------
/** Registra a aplicação de um adubo: um lançamento por nutriente que ele fornece (formulado = N, P e K). */
export function registrarAdubacao(talhaoId: string, insumo: Insumo, quantityKgHa: number, dateMillis: number): void {
  const nutrientes = nutrientesFornecidos(insumo)
  // Adubo sem N/P/K/... cadastrado ainda entra no histórico, sem contribuir para o saldo.
  const entradas: [string, number][] = nutrientes.length ? nutrientes : [['N', 0]]
  const safraId = activeSafraId()
  for (const [type, concentration] of entradas) {
    data.extra.adubacoes.push({
      id: uid(), talhaoId, dateMillis, productName: insumo.name, type, concentration, quantityKgHa, safraId,
    })
  }
  save()
}

export function excluirAdubacoes(ids: string[]): void {
  const set = new Set(ids)
  data.extra.adubacoes = data.extra.adubacoes.filter((a) => !set.has(a.id))
  save()
}
