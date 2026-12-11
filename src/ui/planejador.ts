/** Planejador de adubação e Caderno de campo do talhão (equivalentes das telas do app Android). */
import { microSymbol } from '../domain/calculator'
import { concentration, sortInsumos, type Insumo } from '../domain/insumos'
import { type SoilSample, type Talhao, isFormation, plantsPerHaOf, uid } from '../domain/model'
import {
  type LinhaSaldo, type PlanoParcela, type ResultadoSaldo, NUTRIENTES_DO_PLANO, SALDO_MIN_KG_HA, aplicadoSemParcela, calcularSaldo,
  completo, contribuicao, doseSugerida, excesso, falta, foraDoPeriodoChuvoso, garantiasDoInsumo, linhaDe, necessidadeDe,
  nutrientAppliedKgHa, nutrientePrincipal, outros, parcelasPrevistas, parcelasQueFaltam, passou, principais, saldoAplicado,
  startOfDay, ehAdubacaoDoPlano, trazPorNutriente,
} from '../domain/plano'
import { type Recommendation, recommend } from '../domain/recommendation'
import { MIN_SPLITS } from '../domain/tables'
import {
  excluirAdubacoes, excluirParcela, gerarAutomatico, insumoDaParcela, marcarAplicada, registrarAdubacao, salvarParcela,
  selecaoInicial, substituirPendentes,
} from '../planoActions'
import { activeSafraId, adubacoesDo, amostrasDo, data, parcelasDo, prefsFor, safraNome, talhaoById } from '../store'
import { confirmDialog, dateBR, esc, fieldValue, fromDateInput, g, numField, parseNum, readNumbers, segmented, toDateInput, toast } from './dom'
import type { Screen } from './screens'

const NOME: Record<string, string> = {
  N: 'N', P: 'P₂O₅', K: 'K₂O', S: 'S', CA: 'Ca', MG: 'Mg', B: 'B', ZN: 'Zn', CU: 'Cu', MN: 'Mn', FE: 'Fe',
}
const nome = (k: string): string => NOME[k.toUpperCase()] ?? k
const DIA = 86_400_000

const situacao = (l: LinhaSaldo): string =>
  passou(l) ? `passa +${g(excesso(l), 0)} kg/ha` : completo(l) ? 'completo' : `falta ${g(falta(l), 0)} kg/ha`

// ---------- Contexto do talhão ----------
interface Ctx {
  t: Talhao
  latest: SoilSample | undefined
  safraId: string | null
  parcelas: PlanoParcela[]
  aplicado: Record<string, number>
  rec: Recommendation | null
  /** Plantas/ha para converter kg/ha em g/planta (0 = sem espaçamento válido). */
  plantas: number
  saldoCom: (ignorarId?: string | null, extra?: PlanoParcela | null) => ResultadoSaldo | null
}

const garantiasDe = (p: PlanoParcela): Record<string, number> | null => {
  const i = insumoDaParcela(p)
  return i ? garantiasDoInsumo(i) : null
}

/** "N 120 · K₂O 40 · S 15 kg/ha": tudo o que o adubo da parcela traz, não só o nutriente escolhido. */
const trazTexto = (p: PlanoParcela): string => {
  const gar = garantiasDe(p)
  const lista = gar ? trazPorNutriente(gar, p.doseKgHa) : []
  return lista.length
    ? `${lista.map(([n, v]) => `${nome(n)} ${g(v, v < 10 ? 1 : 0)}`).join(' · ')} kg/ha`
    : nome(p.nutrientType)
}

function contexto(t: Talhao): Ctx {
  const latest = amostrasDo(t.id)[0]
  const safraId = activeSafraId()
  const parcelas = parcelasDo(t.id, safraId)
  const aplicado = latest ? saldoAplicado(adubacoesDo(t.id), safraId, latest.dateMillis) : {}
  const prefs = latest ? prefsFor(latest.id) : null
  const rec = latest && prefs
    ? recommend(latest, {
      vDesired: prefs.vDesired, prnt: prefs.prnt, useOrganicMatterCredit: prefs.useOm,
      limeApplication: prefs.limeApplication ?? undefined,
    })
    : null
  const plantas = rec && rec.npk.plantsPerHa > 0 ? rec.npk.plantsPerHa : plantsPerHaOf(t)
  const saldoCom = (ignorarId: string | null = null, extra: PlanoParcela | null = null): ResultadoSaldo | null => {
    if (!rec) return null
    const ignorada = ignorarId ? parcelas.find((p) => p.id === ignorarId) : undefined
    let ap = aplicado
    // Parcela já aplicada está no Caderno: ignorá-la também tira a dose de "aplicado".
    if (ignorada?.applied) {
      const gar = garantiasDe(ignorada)
      if (gar) ap = aplicadoSemParcela(aplicado, gar, ignorada.doseKgHa)
    }
    return calcularSaldo(
      necessidadeDe(rec), ap, parcelas.filter((p) => p.id !== ignorarId).concat(extra ? [extra] : []),
      garantiasDe, parcelasPrevistas(rec),
    )
  }
  return { t, latest, safraId, parcelas, aplicado, rec, plantas, saldoCom }
}

// ---------- Saldo no topo ----------
function saldoLinhaHtml(l: LinhaSaldo): string {
  const base = Math.max(l.necessario, l.aplicado + l.planejado, 1e-9)
  const feito = Math.min(100, (l.aplicado / base) * 100)
  const plan = Math.min(100 - feito, (l.planejado / base) * 100)
  const cor = passou(l) ? 'warn' : completo(l) ? 'ok' : ''
  const falt = parcelasQueFaltam(l)
  const textoParcelas = l.parcelasPrevistas !== null
    ? `${l.parcelas} de ${l.parcelasPrevistas} parcelas`
    : l.parcelas > 0 ? (l.parcelas === 1 ? '1 parcela' : `${l.parcelas} parcelas`) : ''
  // Poucas parcelas de N ou K: o Incaper pede no mínimo 3, no período chuvoso.
  const poucas = l.parcelasPrevistas !== null && l.parcelas >= 1 && l.parcelas < MIN_SPLITS
  return `<div class="saldo-line">
    <div class="saldo-head">
      <b class="saldo-nome">${esc(nome(l.nutriente))}</b>
      <span class="saldo-sit ${cor}">${esc(situacao(l))}</span>
      ${textoParcelas ? `<span class="chip ${falt !== null && falt > 0 ? 'chip-warn' : 'chip-ok'}">${esc(textoParcelas)}</span>` : ''}
    </div>
    <div class="saldo-bar ${passou(l) ? 'warn' : ''}" role="img" aria-label="${esc(nome(l.nutriente))}: ${esc(situacao(l))}"><i class="a" style="width:${feito.toFixed(2)}%"></i><i class="p" style="width:${plan.toFixed(2)}%"></i></div>
    <div class="muted small">${l.necessario >= SALDO_MIN_KG_HA ? `necessário ${g(l.necessario, 0)}` : 'sem necessidade'} · aplicado ${g(l.aplicado, 0)} · planejado ${g(l.planejado, 0)} kg/ha</div>
    ${poucas ? `<div class="small warn-text">${esc(nome(l.nutriente))} em só ${l.parcelas} parcela${l.parcelas === 1 ? '' : 's'}: o Incaper pede no mínimo ${MIN_SPLITS}.</div>` : ''}
  </div>`
}

function saldoCardHtml(saldo: ResultadoSaldo | null): string {
  if (!saldo) {
    return `<section class="card saldo"><h2 class="saldo-titulo">Saldo por hectare</h2>
      <p class="muted small">Cadastre uma amostra de solo neste talhão para ver quanto cada nutriente precisa.</p></section>`
  }
  const faltamOutros = outros(saldo).filter((l) => falta(l) >= SALDO_MIN_KG_HA)
  return `<section class="card saldo" aria-live="polite">
    <h2 class="saldo-titulo">Saldo por hectare</h2>
    <p class="muted small">necessário − aplicado − planejado (barra: aplicado escuro, planejado claro)</p>
    ${principais(saldo).map(saldoLinhaHtml).join('')}
    ${faltamOutros.length ? `<p class="small muted">Também faltam: ${esc(faltamOutros.map((l) => `${nome(l.nutriente)} ${g(falta(l), 0)}`).join(' · '))} kg/ha</p>` : ''}
    ${saldo.semCadastro.length ? `<p class="small warn-text">Fora dos Insumos, sem entrar no saldo: ${esc(saldo.semCadastro.join(', '))}.</p>` : ''}
  </section>`
}

// ---------- Diálogos ----------
function abrirDialogo(html: string): HTMLDialogElement {
  const d = document.createElement('dialog')
  d.className = 'dialog sheet'
  d.innerHTML = html
  document.body.appendChild(d)
  d.addEventListener('close', () => d.remove())
  d.showModal()
  return d
}

const opcoesInsumos = (insumos: Insumo[], sel: string, vazio: string): string =>
  `<option value="">${esc(vazio)}</option>` +
  insumos.map((i) => `<option value="${esc(i.id)}" ${i.id === sel ? 'selected' : ''}>${esc(i.name)}</option>`).join('')

const INSUMO_FILTRO: Record<string, (i: Insumo) => boolean> = {
  N: (i) => i.n > 0, P: (i) => i.p2o5 > 0, K: (i) => i.k2o > 0, S: (i) => i.s > 0,
}

/** Nova parcela / editar parcela: adubo, nutriente, quantidade por hectare ou por planta, data. */
function abrirParcela(c: Ctx, existente: PlanoParcela | null, aoSalvar: () => void): void {
  const insumos = sortInsumos(data.insumos)
  const inicial = existente ? insumoDaParcela(existente) : undefined
  const nutrIni = existente?.nutrientType ?? 'N'
  const hoje = startOfDay(Date.now())
  const nuts = [...NUTRIENTES_DO_PLANO, 'Outro']
  const d = abrirDialogo(`<form class="stack" novalidate>
    <h2 class="display">${existente ? 'Editar parcela' : 'Nova parcela'}</h2>
    <label class="field"><span class="field-label">Adubo</span>
      <span class="field-box"><select name="produto">${opcoesInsumos(insumos, inicial?.id ?? '', 'Nenhum')}</select></span></label>
    <fieldset class="field"><legend class="field-label">Nutriente</legend>
      <div class="chips-pick">${nuts.map((n) => `<label><input type="radio" name="nut" value="${esc(n)}" ${n.toUpperCase() === nutrIni.toUpperCase() ? 'checked' : ''}><span>${esc(n === 'Outro' ? n : nome(n))}</span></label>`).join('')}</div></fieldset>
    ${segmented('unidade', 'Quantidade por', [['ha', 'Hectare (kg/ha)'], ['pl', 'Planta (g/planta)']], 'ha')}
    ${c.plantas <= 0 ? '<p class="field-help">Sem espaçamento válido no talhão: por planta indisponível.</p>' : ''}
    ${numField('dose', 'Dose do adubo', existente?.doseKgHa ?? 0, { unit: 'kg/ha', min: 0, max: 5000 })}
    <p class="small muted" data-conv hidden></p>
    <button type="button" class="btn text" data-sug hidden></button>
    <p class="small" data-traz hidden></p>
    <p class="small ok-text" data-depois hidden></p>
    <label class="field"><span class="field-label">Data</span><span class="field-box"><input type="date" name="data" value="${esc(toDateInput(existente?.dateMillis ?? hoje))}"></span></label>
    ${existente?.applied ? '<p class="note">Parcela já aplicada: ao salvar, a adubação registrada no talhão também é atualizada.</p>' : ''}
    <div class="dialog-actions">
      ${existente ? '<button type="button" class="btn text danger" data-excluir>Excluir</button><span style="flex:1"></span>' : ''}
      <button type="button" class="btn text" data-cancelar>Cancelar</button>
      <button type="submit" class="btn primary">Salvar</button>
    </div></form>`)
  const form = d.querySelector('form') as HTMLFormElement
  const el = <T extends HTMLElement>(sel: string): T => d.querySelector(sel) as T
  const produto = el<HTMLSelectElement>('select[name=produto]')
  const dose = el<HTMLInputElement>('input[name=dose]')
  const unitEl = el<HTMLElement>('.unit')
  const portaPlanta = (): boolean => (form.elements.namedItem('unidade') as RadioNodeList).value === 'pl'
  const nutriente = (): string => (form.elements.namedItem('nut') as RadioNodeList).value
  const insumoAtual = (): Insumo | undefined => data.insumos.find((i) => i.id === produto.value)
  const radioPl = d.querySelector<HTMLInputElement>('input[name=unidade][value=pl]') as HTMLInputElement
  if (c.plantas <= 0) radioPl.disabled = true

  const doseKgHa = (): number => {
    const v = parseNum(dose.value)
    const n = Number.isNaN(v) ? 0 : v
    return portaPlanta() ? (c.plantas > 0 ? (n * c.plantas) / 1000 : 0) : n
  }
  const parcelaPrevia = (): PlanoParcela => ({
    id: existente?.id ?? 'previa', talhaoId: c.t.id, safraId: c.safraId, ordem: 0,
    dateMillis: fromDateInput((form.elements.namedItem('data') as HTMLInputElement).value) ?? hoje,
    insumoId: insumoAtual()?.id ?? null, insumoName: insumoAtual()?.name ?? existente?.insumoName ?? 'Produto',
    nutrientType: nutriente(), doseKgHa: doseKgHa(), applied: false, notes: '',
  })

  const mostrar = (sel: string, texto: string): void => {
    const e = el<HTMLElement>(sel)
    e.hidden = texto === ''
    e.textContent = texto
  }
  const atualizar = (): void => {
    const kgHa = doseKgHa()
    unitEl.textContent = portaPlanta() ? 'g/planta' : 'kg/ha'
    // conversão e total no talhão
    const partes: string[] = []
    if (kgHa > 0) {
      if (portaPlanta()) partes.push(`= ${g(kgHa, 1)} kg/ha`)
      else if (c.plantas > 0) partes.push(`= ${g((kgHa * 1000) / c.plantas, 0)} g/planta`)
      if (c.t.areaHa > 0) partes.push(`${g(kgHa * c.t.areaHa, 0)} kg no talhão (${g(c.t.areaHa, 2)} ha)`)
    }
    mostrar('[data-conv]', partes.join(' · '))
    // sugestão: o que falta ÷ parcelas que restam
    const ins = insumoAtual()
    const gar = ins ? garantiasDoInsumo(ins) : {}
    const chave = nutriente().toUpperCase()
    const base = c.saldoCom(existente?.id ?? null)
    const sug = doseSugerida(linhaDe(base, chave), gar[chave] ?? 0)
    const sugBtn = el<HTMLButtonElement>('[data-sug]')
    if (sug !== null) {
      const naUnidade = portaPlanta() && c.plantas > 0 ? (sug * 1000) / c.plantas : sug
      const restantes = parcelasQueFaltam(linhaDe(base, chave) as LinhaSaldo)
      sugBtn.hidden = false
      sugBtn.dataset.valor = String(naUnidade)
      sugBtn.textContent = `Completar o que falta: ${g(naUnidade, portaPlanta() ? 1 : 0)} ${portaPlanta() ? 'g/planta' : 'kg/ha'}` +
        (restantes !== null && restantes > 1 ? ` (÷ ${restantes} parcelas)` : '')
    } else sugBtn.hidden = true
    // o que a parcela traz e como fica o saldo
    const traz = ins && kgHa > 0 ? contribuicao(gar, kgHa) : {}
    const lista = NUTRIENTES_DO_PLANO.filter((n) => (traz[n] ?? 0) >= 0.05)
    mostrar('[data-traz]', lista.length ? `Esta parcela traz: ${lista.map((n) => `${nome(n)} ${g(traz[n], 1)}`).join(' · ')} kg/ha` : '')
    const previa = ins && kgHa > 0 ? c.saldoCom(existente?.id ?? null, parcelaPrevia()) : null
    const depois = previa ? previa.linhas.filter((l) => (traz[l.nutriente] ?? 0) >= 0.05) : []
    mostrar('[data-depois]', depois.length ? `Saldo depois: ${depois.map((l) => `${nome(l.nutriente)} ${situacao(l).replace(' kg/ha', '')}`).join(' · ')}` : '')
  }

  produto.addEventListener('change', () => {
    const ins = insumoAtual()
    const principal = ins ? nutrientePrincipal(garantiasDoInsumo(ins)) : null
    if (principal) {
      const r = d.querySelector<HTMLInputElement>(`input[name=nut][value="${principal}"]`)
      if (r) r.checked = true
    }
    atualizar()
  })
  d.querySelectorAll('input[name=unidade]').forEach((r) => r.addEventListener('change', () => {
    // converte o que já está digitado para a nova unidade
    const v = parseNum(dose.value)
    if (!Number.isNaN(v) && v > 0 && c.plantas > 0) {
      dose.value = fieldValue(Math.round((portaPlanta() ? (v * 1000) / c.plantas : (v * c.plantas) / 1000) * 100) / 100)
    }
    atualizar()
  }))
  form.addEventListener('input', atualizar)
  form.addEventListener('change', atualizar)
  el<HTMLButtonElement>('[data-sug]').addEventListener('click', (e) => {
    dose.value = fieldValue(Math.round(Number((e.currentTarget as HTMLElement).dataset.valor) * 100) / 100)
    atualizar()
  })
  el<HTMLButtonElement>('[data-cancelar]').addEventListener('click', () => d.close())
  d.querySelector('[data-excluir]')?.addEventListener('click', async () => {
    if (!existente) return
    d.close()
    const msg = existente.applied
      ? 'Esta parcela já foi aplicada. Ao excluir, a adubação registrada no talhão também é apagada e a dose volta a contar como não aplicada.'
      : `Remove ${existente.insumoName} (${g(existente.doseKgHa, 1)} kg/ha) do plano.`
    if (await confirmDialog(msg, 'Excluir', true)) { excluirParcela(existente.id); aoSalvar() }
  })
  form.addEventListener('submit', (e) => {
    e.preventDefault()
    const nums = readNumbers(form)
    if (!nums) return
    if (doseKgHa() <= 0) { toast('Informe a dose do adubo.'); return }
    const p = parcelaPrevia()
    const aviso = salvarParcela({ ...p, id: existente?.id ?? uid(), ordem: existente?.ordem ?? 0, applied: existente?.applied ?? false, notes: existente?.notes ?? '' })
    d.close()
    if (aviso) toast(aviso)
    aoSalvar()
  })
  atualizar()
}

/** Gerar plano automático: parcelas, primeira data, intervalo e a fonte de cada nutriente. */
function abrirGerar(c: Ctx, aoGerar: (msg: string) => void): void {
  if (!c.latest || !c.rec) { toast('Este talhão ainda não tem amostra de solo. Cadastre uma para gerar o plano.'); return }
  const rec = c.rec
  const insumos = sortInsumos(data.insumos)
  const sel = selecaoInicial(c.latest.id, rec)
  const pendentes = c.parcelas.filter((p) => !p.applied).length
  const feitas = c.parcelas.length - pendentes
  const descontado = ['N', 'P', 'K', 'S'].filter((n) => (c.aplicado[n] ?? 0) >= 0.5).map((n) => `${nome(n)} ${g(c.aplicado[n], 0)}`)
  // Só pede fonte do que ainda falta depois do que o Caderno já registrou.
  const alvos: [string, string][] = [['N', 'Fonte de N'], ['P', 'Fonte de P'], ['K', 'Fonte de K']]
  if (rec.sulfur.recommendationKgPerHa - (c.aplicado.S ?? 0) > 0) alvos.push(['S', 'Fonte de Enxofre (S)'])
  for (const m of rec.micronutrients) {
    const sym = microSymbol(m)
    if ((m.recKgHa ?? 0) - (c.aplicado[sym] ?? 0) > 0) {
      alvos.push([sym, `Fonte de ${m.nutrient}`])
    }
  }
  const d = abrirDialogo(`<form class="stack" novalidate>
    <h2 class="display">Gerar plano automático</h2>
    <p class="small muted">Divide a recomendação da última amostra igualmente entre as parcelas.</p>
    ${descontado.length ? `<p class="small ok-text">Já aplicado desde a amostra, descontado da dose: ${esc(descontado.join(' · '))} kg/ha.</p>` : ''}
    ${pendentes > 0 ? `<p class="small warn-text">As parcelas pendentes serão substituídas.${feitas > 0 ? ' As já aplicadas ficam no plano.' : ''}</p>` : ''}
    <label class="field"><span class="field-label">Primeira parcela</span><span class="field-box"><input type="date" name="inicio" value="${esc(toDateInput(startOfDay(Date.now())))}"></span></label>
    ${numField('num', 'Número de parcelas (para N e K)', isFormation(rec.sample.stage) ? 3 : 4, { min: 3, max: 20, required: true, help: 'De 3 a 20. O Incaper pede no mínimo 3 parcelas de N e K no período chuvoso.' })}
    ${numField('intervalo', 'Intervalo entre parcelas (dias)', 30, { min: 1, max: 365, required: true, help: 'De 1 a 365 dias' })}
    <p class="note warn" data-periodo hidden>Parte das parcelas de N e K cai de abril a setembro. O Incaper recomenda N e K no período chuvoso (outubro a março): ajuste a data ou o intervalo.</p>
    <h3 class="section-title">Selecione os adubos</h3>
    ${alvos.map(([t, rotulo]) => `<label class="field"><span class="field-label">${esc(rotulo)}</span><span class="field-box"><select data-fonte="${esc(t)}">${
      opcoesInsumos(insumos.filter(INSUMO_FILTRO[t] ?? ((i: Insumo) => concentration(i, t) > 0)), sel[t] ?? '', 'Nenhum')}</select></span></label>`).join('')}
    <div class="dialog-actions"><button type="button" class="btn text" data-cancelar>Cancelar</button><button type="submit" class="btn primary">Gerar</button></div>
  </form>`)
  const form = d.querySelector('form') as HTMLFormElement
  const aviso = d.querySelector('[data-periodo]') as HTMLElement
  const checarPeriodo = (): void => {
    const n = parseNum((form.elements.namedItem('num') as HTMLInputElement).value)
    const iv = parseNum((form.elements.namedItem('intervalo') as HTMLInputElement).value)
    const ini = fromDateInput((form.elements.namedItem('inicio') as HTMLInputElement).value)
    let fora = false
    if (ini !== null && n >= 3 && n <= 20 && iv >= 1 && iv <= 365) {
      for (let i = 0; i < n; i++) if (foraDoPeriodoChuvoso(ini + iv * DIA * i)) fora = true
    }
    aviso.hidden = !fora
  }
  form.addEventListener('input', checarPeriodo)
  checarPeriodo()
  d.querySelector('[data-cancelar]')?.addEventListener('click', () => d.close())
  form.addEventListener('submit', (e) => {
    e.preventDefault()
    const nums = readNumbers(form)
    if (!nums) return
    const inicio = fromDateInput((form.elements.namedItem('inicio') as HTMLInputElement).value) ?? startOfDay(Date.now())
    const selection: Record<string, string> = {}
    d.querySelectorAll<HTMLSelectElement>('select[data-fonte]').forEach((s) => { if (s.value) selection[s.dataset.fonte as string] = s.value })
    const msg = gerarAutomatico(c.t.id, {
      numParcelas: Math.min(20, Math.max(3, Math.round(nums.num))), startDateMillis: inicio,
      intervalDays: Math.min(365, Math.max(1, Math.round(nums.intervalo))), selection,
    })
    d.close()
    aoGerar(msg)
  })
}

// ---------- Tela do Planejador ----------
export function planejadorScreen(talhaoId: string): Screen {
  const t = talhaoById(talhaoId)
  if (!t) return { title: 'Não encontrado', back: '#/', html: '<div class="card empty"><p>Talhão não encontrado.</p></div>' }
  return {
    title: 'Planejador de Adubação', back: `#/talhao/${t.id}`,
    html: '<div class="stack" data-plan></div>',
    mount(root) {
      const box = root.querySelector('[data-plan]') as HTMLElement
      const draw = (): void => {
        const c = contexto(t)
        const hoje = startOfDay(Date.now())
        const pendentes = c.parcelas.filter((p) => !p.applied).length
        const aplicadas = c.parcelas.length - pendentes
        const totais = new Map<string, number>()
        for (const p of c.parcelas) totais.set(p.insumoName, (totais.get(p.insumoName) ?? 0) + p.doseKgHa)
        const dias = new Map<number, PlanoParcela[]>()
        for (const p of c.parcelas) {
          const k = startOfDay(p.dateMillis)
          dias.set(k, [...(dias.get(k) ?? []), p])
        }
        const gpp = (p: PlanoParcela): string => (c.plantas > 0 ? ` · ${g((p.doseKgHa * 1000) / c.plantas, 0)} g/planta` : '')
        box.innerHTML = `
          ${saldoCardHtml(c.saldoCom())}
          <section class="card">
            <h2 class="display">${esc(t.name)}</h2>
            ${safraNome(c.safraId) ? `<div class="muted small">Safra: ${esc(safraNome(c.safraId))}</div>` : ''}
            ${c.parcelas.length ? `
              <p class="small"><b>${aplicadas} de ${c.parcelas.length} parcelas aplicadas</b></p>
              <progress max="${c.parcelas.length}" value="${aplicadas}" class="prog"></progress>
              ${totais.size ? `<div class="muted small">Total do plano, em produto</div>
                <div class="small">${[...totais].filter(([, v]) => v > 0).map(([n, v]) => `${esc(n)} ${g(v, 0)} kg/ha${t.areaHa > 0 ? ` (${g(v * t.areaHa, 0)} kg)` : ''}`).join('<br>')}</div>` : ''}` : ''}
            <div class="actions-row">
              <button class="btn ${c.parcelas.length ? 'tonal' : 'primary'}" data-act="gerar">${c.parcelas.length ? 'Refazer automático' : 'Gerar plano automático'}</button>
              <button class="btn tonal" data-act="nova">+ Nova parcela</button>
              ${pendentes > 0 ? '<button class="btn text" data-act="limpar">Limpar pendentes</button>' : ''}
            </div>
          </section>
          ${c.parcelas.length ? [...dias].map(([dia, ps]) => {
    const todas = ps.every((p) => p.applied)
    const sit = todas ? '' : dia < hoje ? '<span class="chip chip-warn">Atrasada</span>' : dia === hoje ? '<span class="chip chip-ok">Hoje</span>' : ''
    return `<section class="card parcela-dia"><div class="eyebrow">${esc(dateBR(dia))} ${sit}</div>
              ${ps.map((p) => `<div class="parcela-row ${p.applied ? 'feita' : ''}">
                <input type="checkbox" data-aplicada="${esc(p.id)}" ${p.applied ? 'checked' : ''} aria-label="Aplicada: ${esc(p.insumoName)}">
                <button type="button" class="parcela-main" data-editar="${esc(p.id)}"><b>${esc(p.insumoName)}</b><br><span class="muted small">${g(p.doseKgHa, 1)} kg/ha${esc(gpp(p))}</span><br><span class="small parcela-traz">Traz: ${esc(trazTexto(p))}</span></button></div>`).join('')}</section>`
  }).join('') : '<p class="muted center">Nenhuma parcela no plano. Gere automaticamente a partir da recomendação ou adicione manualmente.</p>'}`

        const refrescar = (): void => draw()
        box.querySelector('[data-act=gerar]')?.addEventListener('click', () => abrirGerar(c, (msg) => { toast(msg); refrescar() }))
        box.querySelector('[data-act=nova]')?.addEventListener('click', () => abrirParcela(c, null, refrescar))
        box.querySelector('[data-act=limpar]')?.addEventListener('click', async () => {
          if (await confirmDialog(`Remove as ${pendentes} parcelas ainda não aplicadas.${aplicadas ? ` As ${aplicadas} já aplicadas ficam no plano e no histórico do talhão.` : ''}`, 'Limpar', true)) {
            substituirPendentes(t.id, c.safraId, [])
            refrescar()
          }
        })
        box.querySelectorAll<HTMLButtonElement>('[data-editar]').forEach((b) => b.addEventListener('click', () => {
          const p = c.parcelas.find((x) => x.id === b.dataset.editar)
          if (p) abrirParcela(c, p, refrescar)
        }))
        box.querySelectorAll<HTMLInputElement>('[data-aplicada]').forEach((cb) => cb.addEventListener('change', () => {
          const p = c.parcelas.find((x) => x.id === cb.dataset.aplicada)
          if (!p) return
          const aviso = marcarAplicada(p, cb.checked)
          if (aviso) toast(aviso)
          refrescar()
        }))
      }
      draw()
    },
  }
}

// ---------- Caderno de campo ----------
export function cadernoScreen(talhaoId: string): Screen {
  const t = talhaoById(talhaoId)
  if (!t) return { title: 'Não encontrado', back: '#/', html: '<div class="card empty"><p>Talhão não encontrado.</p></div>' }
  return {
    title: 'Caderno de campo', back: `#/talhao/${t.id}`,
    html: '<div class="stack" data-caderno></div>',
    mount(root) {
      const box = root.querySelector('[data-caderno]') as HTMLElement
      const draw = (): void => {
        const insumos = sortInsumos(data.insumos)
        const latest = amostrasDo(t.id)[0]
        const aplicado = latest ? saldoAplicado(adubacoesDo(t.id), activeSafraId(), latest.dateMillis) : {}
        const resumo = ['N', 'P', 'K', 'S', 'CA', 'MG', 'B', 'ZN', 'CU', 'MN', 'FE']
          .filter((n) => (aplicado[n] ?? 0) >= 0.05).map((n) => `${nome(n)} ${g(aplicado[n], 1)}`)
        // um lançamento por nutriente do mesmo adubo, no mesmo dia e dose: uma linha na lista
        const grupos = new Map<string, typeof data.extra.adubacoes>()
        for (const a of adubacoesDo(t.id)) {
          const k = `${startOfDay(a.dateMillis)}|${a.productName}|${a.quantityKgHa}|${a.safraId ?? ''}|${ehAdubacaoDoPlano(a.id) ? a.id.split(':')[1] : ''}`
          grupos.set(k, [...(grupos.get(k) ?? []), a])
        }
        const lista = [...grupos.values()].sort((x, y) => y[0].dateMillis - x[0].dateMillis)
        box.innerHTML = `
          <section class="card primary"><div class="eyebrow">${esc(t.name)}</div>
            <h2 class="display">Caderno de campo</h2>
            <p class="small">${latest ? (resumo.length ? `Aplicado desde a amostra de ${esc(dateBR(latest.dateMillis))}: <b>${esc(resumo.join(' · '))}</b> kg/ha` : `Nada aplicado desde a amostra de ${esc(dateBR(latest.dateMillis))}.`) : 'Cadastre uma amostra para ver o que já foi aplicado desde a coleta.'}</p>
          </section>
          <form class="card form-card stack" novalidate>
            <h3 class="section-title" style="margin-top:0">Registrar aplicação</h3>
            <label class="field"><span class="field-label">Adubo</span><span class="field-box"><select name="insumo">${opcoesInsumos(insumos, '', 'Escolha o adubo')}</select></span></label>
            ${numField('qtd', 'Quantidade do adubo', 0, { unit: 'kg/ha', min: 0.01, max: 20000, required: true })}
            <label class="field"><span class="field-label">Data</span><span class="field-box"><input type="date" name="data" value="${esc(toDateInput(startOfDay(Date.now())))}"></span></label>
            <p class="field-help">Cada nutriente do adubo entra no saldo (um formulado entra com N, P e K).</p>
            <div class="actions-row"><button class="btn primary" type="submit">Registrar</button></div>
          </form>
          <h3 class="section-title">Aplicações</h3>
          ${lista.length ? `<div class="list">${lista.map((gr) => {
    const a0 = gr[0]
    const nuts = gr.filter((a) => nutrientAppliedKgHa(a) >= 0.05).map((a) => `${nome(a.type)} ${g(nutrientAppliedKgHa(a), 1)}`)
    const doPlano = gr.some((a) => ehAdubacaoDoPlano(a.id))
    return `<div class="card row-card"><span><b>${esc(dateBR(a0.dateMillis))}</b> · ${esc(a0.productName)}
      ${doPlano ? ' <span class="chip">do Planejador</span>' : ''}${safraNome(a0.safraId) ? ` <span class="chip">${esc(safraNome(a0.safraId))}</span>` : ''}<br>
      <span class="muted small">${g(a0.quantityKgHa, 1)} kg/ha${nuts.length ? ' · ' + esc(nuts.join(' · ')) + ' kg/ha' : ''}</span>
      ${doPlano ? '<br><span class="muted small">Para desfazer, desmarque a parcela no Planejador.</span>' : ''}</span>
      ${doPlano ? '' : `<button class="btn text danger" data-del="${esc(gr.map((a) => a.id).join(','))}">Excluir</button>`}</div>`
  }).join('')}</div>` : '<div class="card empty"><p class="muted">Nenhuma aplicação registrada.</p></div>'}`
        const form = box.querySelector('form') as HTMLFormElement
        form.addEventListener('submit', (e) => {
          e.preventDefault()
          const nums = readNumbers(form)
          if (!nums) return
          const insumo = data.insumos.find((i) => i.id === (form.elements.namedItem('insumo') as HTMLSelectElement).value)
          if (!insumo) { toast('Escolha o adubo.'); return }
          const dt = fromDateInput((form.elements.namedItem('data') as HTMLInputElement).value) ?? startOfDay(Date.now())
          registrarAdubacao(t.id, insumo, nums.qtd, dt)
          toast('Aplicação registrada.')
          draw()
        })
        box.querySelectorAll<HTMLButtonElement>('[data-del]').forEach((b) => b.addEventListener('click', async () => {
          if (await confirmDialog('Excluir esta aplicação do caderno? O saldo do talhão volta a contar essa dose como não aplicada.', 'Excluir', true)) {
            excluirAdubacoes((b.dataset.del as string).split(','))
            draw()
          }
        }))
      }
      draw()
    },
  }
}
