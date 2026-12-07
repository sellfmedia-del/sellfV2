import test from 'node:test'
import assert from 'node:assert/strict'
import {assessMarketFit, buildPriceStrategies, calculatePrice, calculateSalesPlan, defaultCosts, derivePositioning, summarizeMarket} from './engine.ts'

const close = (actual, expected, tolerance = .01) => assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} ≠ ${expected}`)

test('target price is solved backwards through VAT, commission, returns and margin', () => {
  const input = {...defaultCosts, production: 200, packaging: 0, inboundLogistics: 0, outboundLogistics: 0, operations: 0, otherVariable: 0, returnHandling: 0, marketingPerOrder: 0, vatRate: 20, commissionRate: 10, paymentRate: 0, returnRate: 0, targetMargin: 20, plannedDiscountRate: 0}
  const result = calculatePrice(input)
  close(result.targetSalePrice, 352.94117647)
  close(result.breakEvenSalePrice, 272.72727272)
})

test('planned discount is grossed up into the recommended list price', () => {
  const result = calculatePrice({...defaultCosts, plannedDiscountRate: 20})
  assert.ok(result.recommendedListPrice > result.targetSalePrice)
  close(result.recommendedListPrice * .8, result.targetSalePrice)
})

test('high fees and margin can make a target mathematically impossible', () => {
  const result = calculatePrice({...defaultCosts, commissionRate: 80, targetMargin: 40})
  assert.equal(result.targetSalePrice, null)
  assert.ok(result.warnings.some((item) => item.includes('uygulanabilir')))
})

test('returns reduce recognized revenue and increase the required gross volume', () => {
  const scenario = {id: 'base', name: 'Base', listPrice: 1000, discountRate: 0, shippingCost: 0, commissionRate: 0, returnRate: 20, cac: 0, conversionRate: 2, unitsPerOrder: 1}
  const target = {targetType: 'units', targetValue: 100, existingCustomerShare: 0, repeatOrdersPerNewCustomer: 0, organicNewCustomerShare: 0, fixedPeriodCosts: 0, cacRangeLow: 0, cacRangeHigh: 0}
  const result = calculateSalesPlan({...defaultCosts, vatRate: 0, production: 0, packaging: 0, inboundLogistics: 0, outboundLogistics: 0, distribution: 0, operations: 0, otherVariable: 0, returnHandling: 0, marketingPerOrder: 0, paymentRate: 0}, target, scenario)
  close(result.requiredOrders, 125)
  close(result.requiredGrossUnits, 125)
  close(result.revenue, 100000)
})

test('repeat purchases reduce required new customers', () => {
  const scenario = {id: 'base', name: 'Base', listPrice: 1000, discountRate: 0, shippingCost: 0, commissionRate: 0, returnRate: 0, cac: 100, conversionRate: 2, unitsPerOrder: 1}
  const target = {targetType: 'units', targetValue: 100, existingCustomerShare: 20, repeatOrdersPerNewCustomer: 1, organicNewCustomerShare: 25, fixedPeriodCosts: 0, cacRangeLow: 80, cacRangeHigh: 120}
  const result = calculateSalesPlan(defaultCosts, target, scenario)
  close(result.requiredNewCustomers, 40)
  close(result.requiredPaidCustomers, 30)
  close(result.requiredVisits, 1500)
})

test('market summary uses quartiles and never invents data', () => {
  const empty = summarizeMarket([])
  assert.equal(empty.confidence, 'unavailable')
  assert.equal(empty.median, null)
  const summary = summarizeMarket([100, 200, 300, 400, 500].map((price, index) => ({title: `P${index}`, source: 'manual', price})), 450)
  assert.equal(summary.confidence, 'medium')
  assert.equal(summary.median, 300)
  assert.equal(summary.positioning, 'premium')
})

test('package quantity normalizes comparable unit prices', () => {
  const summary = summarizeMarket([
    {title: 'Single', source: 'manual', price: 100, packageQuantity: 1},
    {title: 'Triple', source: 'manual', price: 240, packageQuantity: 3},
    {title: 'Double', source: 'manual', price: 180, packageQuantity: 2},
  ])
  assert.equal(summary.minimum, 80)
  assert.equal(summary.maximum, 100)
})

test('weight and volume evidence is normalized while incompatible units are excluded', () => {
  const summary = summarizeMarket([
    {title: '250 g', source: 'manual', price: 100, unitAmount: 250, unitLabel: 'g'},
    {title: '500 g', source: 'manual', price: 180, unitAmount: 500, unitLabel: 'g'},
    {title: '1 kg', source: 'manual', price: 350, unitAmount: 1, unitLabel: 'kg'},
    {title: 'single', source: 'manual', price: 90},
  ])
  assert.equal(summary.comparisonUnit, '100 g')
  assert.equal(summary.comparableCount, 3)
  assert.equal(summary.excludedCount, 1)
  close(summary.minimum, 35)
  close(summary.maximum, 40)
})

test('extreme price outliers do not distort a sufficiently sized corridor', () => {
  const summary = summarizeMarket([100, 105, 110, 115, 120, 9999].map((price) => ({title: `${price}`, source: 'manual', price})))
  assert.equal(summary.maximum, 120)
  assert.equal(summary.excludedCount, 1)
})

test('physical retail allocates monthly fixed cost to each unit', () => {
  const channel = {channel: 'store', monthlyFixedCost: 10000, expectedMonthlyUnits: 100, tradeMarginRate: 0, paymentTermDays: 0, annualFinancingRate: 0, minimumOrderUnits: 1}
  const base = calculatePrice({...defaultCosts, marketingPerOrder: 0}, undefined, undefined)
  const store = calculatePrice({...defaultCosts, marketingPerOrder: 0}, undefined, undefined, channel)
  assert.ok(store.targetSalePrice > base.targetSalePrice)
  assert.ok(store.expectedNonMarketingCost >= base.expectedNonMarketingCost + 99)
})

test('B2B price includes buyer margin and payment-term financing', () => {
  const channel = {channel: 'b2b', monthlyFixedCost: 0, expectedMonthlyUnits: 0, tradeMarginRate: 25, paymentTermDays: 60, annualFinancingRate: 45, minimumOrderUnits: 50}
  const base = calculatePrice(defaultCosts)
  const b2b = calculatePrice(defaultCosts, undefined, undefined, channel)
  assert.ok(b2b.targetSalePrice > base.targetSalePrice)
})

test('B2B sales plan enforces minimum order quantity', () => {
  const channel = {channel: 'b2b', monthlyFixedCost: 0, expectedMonthlyUnits: 0, tradeMarginRate: 20, paymentTermDays: 30, annualFinancingRate: 30, minimumOrderUnits: 50}
  const scenario = {id: 'b2b', name: 'B2B', listPrice: 1000, discountRate: 0, shippingCost: 0, commissionRate: 0, returnRate: 0, cac: 0, conversionRate: 10, unitsPerOrder: 1}
  const target = {targetType: 'units', targetValue: 100, existingCustomerShare: 0, repeatOrdersPerNewCustomer: 0, organicNewCustomerShare: 0, fixedPeriodCosts: 0, cacRangeLow: 0, cacRangeHigh: 0}
  const result = calculateSalesPlan({...defaultCosts, marketingPerOrder: 0}, target, scenario, channel)
  close(result.requiredOrders, 2)
  close(result.requiredGrossUnits, 100)
})

test('revenue targets account for every unit in a multi-unit order', () => {
  const scenario = {id: 'multi', name: 'Multi', listPrice: 100, discountRate: 0, shippingCost: 20, commissionRate: 0, returnRate: 0, cac: 0, conversionRate: 10, unitsPerOrder: 10}
  const target = {targetType: 'revenue', targetValue: 10000, existingCustomerShare: 0, repeatOrdersPerNewCustomer: 0, organicNewCustomerShare: 0, fixedPeriodCosts: 0, cacRangeLow: 0, cacRangeHigh: 0}
  const result = calculateSalesPlan({...defaultCosts, marketingPerOrder: 0}, target, scenario)
  close(result.requiredOrders, 10)
  close(result.requiredGrossUnits, 100)
  close(result.revenue, 10000)
})

test('per-order shipping and marketing are allocated across order units', () => {
  const single = {id: 'single', name: 'Single', listPrice: 1000, discountRate: 0, shippingCost: 100, commissionRate: 0, returnRate: 0, cac: 0, conversionRate: 1, unitsPerOrder: 1}
  const multi = {...single, id: 'multi', unitsPerOrder: 10}
  const costs = {...defaultCosts, marketingPerOrder: 100, vatRate: 0, targetMargin: 0}
  const singlePrice = calculatePrice(costs, single.listPrice, single)
  const multiPrice = calculatePrice(costs, multi.listPrice, multi)
  assert.ok(multiPrice.expectedNonMarketingCost < singlePrice.expectedNonMarketingCost)
  assert.ok(multiPrice.breakEvenSalePrice < singlePrice.breakEvenSalePrice)
})

test('pricing strategies preserve ordered target prices', () => {
  const strategies = buildPriceStrategies(defaultCosts)
  assert.equal(strategies.length, 3)
  assert.ok(strategies[0].result.targetSalePrice < strategies[1].result.targetSalePrice)
  assert.ok(strategies[1].result.targetSalePrice < strategies[2].result.targetSalePrice)
})

test('market fit reports a gap when profitable price exceeds observed corridor', () => {
  const summary = summarizeMarket([100, 110, 120, 130, 140].map((price) => ({title: `${price}`, source: 'manual', price})))
  const assessment = assessMarketFit(summary, {...calculatePrice(defaultCosts), targetSalePrice: 200})
  assert.equal(assessment.status, 'gap')
  assert.ok(assessment.gap > 0)
})

test('positioning advice is derived from price tier, channel and repeated product language', () => {
  const evidence = [100, 120, 140, 160, 180].map((price, index) => ({title: `${index < 3 ? 'Doğal ' : ''}yüz temizleme jeli`, source: 'manual', price}))
  const advice = derivePositioning(evidence, summarizeMarket(evidence), 200, 'marketplace', 'tr')
  assert.equal(advice.position, 'premium')
  assert.equal(advice.territory, 'Kanıtlanabilir üstünlük')
  assert.ok(advice.commonTerms.includes('temizleme'))
})

test('a plan requiring paid buyers cannot be feasible without a conversion rate or with all orders refunded', () => {
  const scenario = {id: 'base', name: 'Base', listPrice: 1000, discountRate: 0, shippingCost: 0, commissionRate: 0, returnRate: 0, cac: 0, conversionRate: 0, unitsPerOrder: 1}
  const target = {targetType: 'revenue', targetValue: 10000, existingCustomerShare: 0, repeatOrdersPerNewCustomer: 0, organicNewCustomerShare: 0, fixedPeriodCosts: 0, cacRangeLow: 0, cacRangeHigh: 0}
  const noConversion = calculateSalesPlan(defaultCosts, target, scenario, undefined, 'en')
  assert.equal(noConversion.requiredVisits, null)
  assert.equal(noConversion.feasible, false)
  assert.match(noConversion.warnings.join(' '), /positive conversion rate/)
  const fullyReturned = calculateSalesPlan(defaultCosts, target, {...scenario, conversionRate: 2, returnRate: 100})
  assert.equal(fullyReturned.feasible, false)
  assert.equal(fullyReturned.requiredVisits, null)
  assert.equal(fullyReturned.revenue, 0)
  const organic = calculateSalesPlan(defaultCosts, {...target, organicNewCustomerShare: 100}, scenario)
  assert.equal(organic.requiredVisits, 0)
  assert.equal(organic.feasible, true)
})

test('an unfunded fixed-cost shortfall is not feasible even at zero CAC', () => {
  const scenario = {id: 'base', name: 'Base', listPrice: 1000, discountRate: 0, shippingCost: 0, commissionRate: 0, returnRate: 0, cac: 0, conversionRate: 2, unitsPerOrder: 1}
  const target = {targetType: 'units', targetValue: 1, existingCustomerShare: 0, repeatOrdersPerNewCustomer: 0, organicNewCustomerShare: 0, fixedPeriodCosts: 10000, cacRangeLow: 40, cacRangeHigh: 20}
  const result = calculateSalesPlan(defaultCosts, target, scenario)
  assert.ok(result.estimatedProfit < 0)
  assert.equal(result.feasible, false)
  assert.equal(result.marketingBudgetLow, 20)
  assert.equal(result.marketingBudgetHigh, 40)
})

test('a profitable floor below the corridor is correctly described as below it', () => {
  const summary = summarizeMarket([100, 110, 120].map((price) => ({title: String(price), source: 'manual', price})))
  const assessment = assessMarketFit(summary, calculatePrice(defaultCosts), 50, 'en')
  assert.equal(assessment.status, 'fit')
  assert.match(assessment.message, /below the market range/)
})
