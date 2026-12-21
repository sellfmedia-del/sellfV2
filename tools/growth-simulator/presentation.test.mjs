import test from 'node:test'
import assert from 'node:assert/strict'
import {getSector, sectors} from './config.ts'
import {compareScenarios, calculateScenario, calculateTimeline} from './engine.ts'
import {atCpcFloor, healthTone, metricChange, sliderStep, validInput} from './presentation.ts'

const shop = getSector('ecommerce')
const fmt = new Intl.NumberFormat('tr-TR', {maximumFractionDigits: 1}).format

test('2% paid conversion shows signed decreases and a single break-even warning', () => {
  const {baseline, scenario} = compareScenarios('ecommerce', shop.baseline, {...shop.scenario, paidConversion: 2})
  assert.equal(metricChange(scenario.ebitdaMargin - baseline.ebitdaMargin, 1, fmt).text, '↓ −10,6')
  assert.equal(metricChange(scenario.roas - baseline.roas, 1, fmt).text, '↓ −1,5')
  assert.equal(scenario.warnings.filter((item) => item.includes('başabaş')).length, 1)
  assert.equal(healthTone(scenario, false), 'critical')
  assert.equal(metricChange(1.52, 1, fmt).text, '↑ +1,5')
  assert.equal(metricChange(-0.01, 1, fmt).text, '→ 0')
})

test('invalid inputs cannot silently become a valid minimum', () => {
  for (const sector of sectors) {
    for (const field of sector.fields) {
      for (const value of [NaN, Infinity, field.min - 1, field.max + 1]) assert.equal(validInput(field, value), false)
      for (const value of [sector.baseline[field.key], sector.scenario[field.key]]) assert.ok(validInput(field, value), field.key)
    }
  }
  assert.equal(validInput(shop.fields.find((f) => f.key === 'cpc'), 0), false)
  assert.equal(validInput(getSector('retail').fields.find((f) => f.key === 'storeCount'), 2.5), false)
})

test('explicit CPC floor flags either side of a comparison when there is ad spend', () => {
  const floor = {...shop.scenario, cpc: 0.1}
  const result = calculateScenario('ecommerce', floor)
  assert.ok(atCpcFloor(shop.fields, floor, shop.scenario))
  assert.ok(atCpcFloor(shop.fields, shop.baseline, floor))
  assert.equal(atCpcFloor(shop.fields, shop.baseline, {...floor, adSpend: 0}), false)
  assert.equal(healthTone(result, true), 'watch')
})

test('sliders represent every example value and off-grid manual amounts exactly', () => {
  for (const {fields, scenario} of sectors) {
    for (const field of fields) {
      const value = scenario[field.key]
      const step = sliderStep(field, value)
      if (step === 'any') continue
      const ticks = (value - field.min) / step
      assert.ok(Math.abs(ticks - Math.round(ticks)) < 1e-8, field.key)
    }
  }
  const rent = getSector('retail').fields.find((f) => f.key === 'rentPerStore')
  assert.equal(sliderStep(rent, 255000), 1)
  assert.equal(sliderStep(rent, 255000.25), 'any')
})

test('B2B warning preserves the Turkish decimal separator and trailing zero', () => {
  assert.match(calculateScenario('b2b', getSector('b2b').scenario).warnings[0], /3,0 iş/)
})

test('construction finance input affects pre-tax profit and break-even only, with cash estimated separately', () => {
  const {baseline, scenario} = getSector('realEstate')
  const cost = (s) => calculateTimeline('realEstate', baseline, s).summary.derivedFinanceCost
  const base = calculateScenario('realEstate', scenario)
  const higher = {...scenario, financeCost: scenario.financeCost + 1000000}
  const changed = calculateScenario('realEstate', higher)
  assert.equal(base.ebitda, changed.ebitda)
  assert.equal(changed.breakEvenRevenue - base.breakEvenRevenue, 1000000)
  assert.equal(base.secondary[0].value - changed.secondary[0].value, 1000000)
  assert.equal(Math.round(cost(scenario)), 16596549)
  assert.equal(cost(scenario), cost(higher))
  assert.equal(cost({...scenario, annualFinanceRate: 0}), 0)
})
