import test from 'node:test'
import assert from 'node:assert/strict'
import {deduplicateEvidence, extractProducts, parseManualEvidence} from './evidence.ts'
import {summarizeMarket} from './engine.ts'

const url = 'https://example.com/cleanser'
const scan = (html) => extractProducts(html, 'competitor-url', url, 'en')
const product = (offers) => `<script nonce="fixture" type="application/ld+json">
  ${JSON.stringify({'@context': 'https://schema.org', '@type': 'Product', name: 'Cleanser', offers})}
</script>`

test('an explicitly USD product is counted in USD but never labeled as TRY', () => {
  const evidence = scan(product({'@type': 'Offer', price: '21.00', priceCurrency: 'USD'}))
  assert.equal(evidence[0].currency, 'USD')
  assert.equal(summarizeMarket(evidence, undefined, {currency: 'USD'}).median, 21)
  const trySummary = summarizeMarket(evidence, undefined, {currency: 'TRY', locale: 'en'})
  assert.equal(trySummary.median, null)
  assert.equal(trySummary.currencyMismatchCount, 1)
  assert.equal(trySummary.comparableCount, 0)
  assert.match(trySummary.confidenceReasons.join(' '), /different currency/)
})

test('matching Offer and price-specification currency metadata are preserved', () => {
  const evidence = scan(product([
    {'@type': 'Offer', price: '21', priceCurrency: 'USD'},
    {'@type': 'Offer', priceSpecification: {'@type': 'UnitPriceSpecification', price: '24.99', priceCurrency: 'GBP'}},
  ]))
  assert.deepEqual(evidence.map(({price, currency}) => [price, currency]), [[21, 'USD'], [24.99, 'GBP']])
})

test('price and currency meta tags work even when content is the first attribute', () => {
  const evidence = scan('<title>Test cleanser</title><meta content="29.95" property="product:price:amount"><meta content="EUR" property="product:price:currency">')
  assert.equal(evidence[0].price, 29.95)
  assert.equal(evidence[0].currency, 'EUR')
})

test('unknown currency is excluded and unrelated price metadata does not supply it', () => {
  const html = product({'@type': 'Offer', price: '21'}) + '<meta property="product:price:amount" content="39"><meta property="product:price:currency" content="TRY">'
  const evidence = scan(html)
  assert.equal(evidence[0].currency, undefined)
  const summary = summarizeMarket(evidence, undefined, {currency: 'TRY'})
  assert.equal(summary.unknownCurrencyCount, 1)
  assert.equal(summary.suggestedHigh, null)
})

test('same numeric prices in different currencies survive deduplication', () => {
  const rows = deduplicateEvidence([
    ...parseManualEvidence('Cleanser | 21', 'TRY'),
    ...scan(product({'@type': 'Offer', price: 21, priceCurrency: 'USD'})),
  ])
  assert.equal(rows.length, 2)
  const summary = summarizeMarket(rows, undefined, {currency: 'TRY'})
  assert.equal(summary.comparableCount, 1)
  assert.equal(summary.excludedCount, 1)
})

test('manual prices are assigned the submitted currency, with explicit yes/no and valid dates only', () => {
  const rows = parseManualEvidence('A | 1,299.99 | 1,500 | 4.5 | 20 | yes | 1 | 200 | ml | 2026-12-07\nB | 1.299,99 | | | | no | | | | 2026-02-30', 'USD', 'en')
  assert.deepEqual(rows.map(({price, currency, freeShipping, observedAt}) => [price, currency, freeShipping, observedAt]), [
    [1299.99, 'USD', true, '2026-12-07'], [1299.99, 'USD', false, undefined],
  ])
})
