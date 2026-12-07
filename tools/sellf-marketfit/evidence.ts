import {parse, type DefaultTreeAdapterTypes} from 'parse5'
import type {Currency, Locale, MarketEvidence} from './types.ts'

function text(value: unknown) {
  return typeof value === 'string' ? value.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim() : ''
}

function parseNumber(value: unknown) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0
  if (typeof value !== 'string') return 0
  let normalized = value.replace(/[\s\u00a0\u202f]/g, '')
  if (!/^-?\d[\d.,]*$/.test(normalized)) return 0
  if (normalized.includes(',') && normalized.includes('.')) {
    normalized = normalized.lastIndexOf(',') > normalized.lastIndexOf('.')
      ? normalized.replace(/\./g, '').replace(',', '.')
      : normalized.replace(/,/g, '')
  } else if (/^-?\d{1,3}(?:[.,]\d{3})+$/.test(normalized)) {
    normalized = normalized.replace(/[.,]/g, '')
  } else {
    normalized = normalized.replace(',', '.')
  }
  const parsed = Number(normalized)
  return Number.isFinite(parsed) ? parsed : 0
}

function structuredPrice(value: unknown) {
  // Structured metadata normally uses an ungrouped, locale-neutral decimal.
  const price = typeof value === 'string' && /^\d+(?:\.\d+)?$/.test(value.trim())
    ? Number(value)
    : parseNumber(value)
  return Number.isFinite(price) && price > 0 ? price : 0
}

function currencyCode(value: unknown) {
  if (typeof value !== 'string') return undefined
  const normalized = value.trim().toUpperCase()
  if (normalized === 'TL') return 'TRY'
  return /^[A-Z]{3}$/.test(normalized) ? normalized : undefined
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

function list(value: unknown): unknown[] {
  return Array.isArray(value) ? value : value === undefined || value === null ? [] : [value]
}

function browserMetadata(html: string) {
  const metadata = new Map<string, string>()
  const scripts: string[] = []
  let title = ''

  function visit(node: DefaultTreeAdapterTypes.Node) {
    if ('tagName' in node) {
      const attrs = Object.fromEntries(node.attrs.map(({name, value}) => [name, value]))
      if (node.tagName === 'meta' && attrs.content) {
        const key = (attrs.property || attrs.name || attrs.itemprop || '').toLowerCase()
        if (!metadata.has(key)) metadata.set(key, attrs.content)
      }
      if (node.tagName === 'title' || (node.tagName === 'script' && attrs.type?.toLowerCase().split(';')[0].trim() === 'application/ld+json')) {
        const contents = node.childNodes.map((child) => 'value' in child ? child.value : '').join('')
        if (node.tagName === 'title') title ||= contents
        else scripts.push(contents)
      }
    }
    if ('childNodes' in node) node.childNodes.forEach(visit)
  }

  visit(parse(html))
  const productPrice = structuredPrice(metadata.get('product:price:amount'))
  const productCurrency = currencyCode(metadata.get('product:price:currency'))
  const itemPrice = structuredPrice(metadata.get('price'))
  const itemCurrency = currencyCode(metadata.get('pricecurrency'))
  // Pair prices only with the currency from the same metadata vocabulary.
  const price = productPrice && productCurrency ? productPrice : itemPrice && itemCurrency ? itemPrice : productPrice || itemPrice
  const currency = productPrice && productCurrency ? productCurrency : itemPrice && itemCurrency ? itemCurrency : undefined
  return {scripts, title: text(metadata.get('og:title') || metadata.get('twitter:title') || title), price, currency}
}

export function extractProducts(html: string, source: string, url: string, locale: Locale = 'tr') {
  const output: MarketEvidence[] = []
  const page = browserMetadata(html)
  const productName = locale === 'tr' ? 'Ürün' : 'Product'

  function visit(value: unknown) {
    if (Array.isArray(value)) {
      value.forEach(visit)
      return
    }
    const item = record(value)
    if (list(item['@type']).some((type) => typeof type === 'string' && /^(?:https?:\/\/schema\.org\/)?product$/i.test(type))) {
      const offers = list(item.offers).map(record)
      offers.push(item)
      const seenCurrencies = new Set<string | undefined>()
      for (const offer of offers) {
        if (offer === item && seenCurrencies.size) break
        const specifications = list(offer.priceSpecification).map(record)
        const directPrice = structuredPrice(offer.price) || structuredPrice(offer.lowPrice)
        const specification = specifications.find((entry) => directPrice
          ? structuredPrice(entry.price) === directPrice && currencyCode(entry.priceCurrency)
          : structuredPrice(entry.price) > 0)
        const price = directPrice || structuredPrice(specification?.price)
        if (!price) continue

        const offerCurrency = currencyCode(offer.priceCurrency)
        const specificationCurrency = currencyCode(specification?.priceCurrency)
        const currency = offerCurrency && specificationCurrency && offerCurrency !== specificationCurrency
          ? undefined
          : offerCurrency || specificationCurrency || (page.price === price ? page.currency : undefined)
        if (seenCurrencies.has(currency)) continue
        seenCurrencies.add(currency)
        const aggregate = record(item.aggregateRating)
        const sizeMatch = text(item.size || item.weight).match(/([\d.,]+)\s*(kg|gr|g|lt|l|ml|adet|piece|pcs)\b/i)
        output.push({
          title: text(item.name) || productName, url: text(item.url || offer.url) || url, source, price, currency,
          listPrice: structuredPrice(offer.highPrice) || undefined, rating: parseNumber(aggregate.ratingValue) || undefined,
          reviewCount: parseNumber(aggregate.reviewCount || aggregate.ratingCount) || undefined,
          freeShipping: /free|ücretsiz/i.test(JSON.stringify(offer.shippingDetails || '')) || undefined,
          unitAmount: sizeMatch ? parseNumber(sizeMatch[1]) : undefined,
          unitLabel: sizeMatch?.[2],
        })
      }
    }
    Object.values(item).forEach((child) => {
      if (child && typeof child === 'object') visit(child)
    })
  }

  for (const script of page.scripts) {
    try { visit(JSON.parse(script)) } catch { /* Ignore malformed structured data. */ }
  }
  if (!output.length && page.price > 0) output.push({title: page.title || productName, url, source, price: page.price, currency: page.currency})
  return deduplicateEvidence(output)
}

export function deduplicateEvidence(items: MarketEvidence[]) {
  const unique = new Map<string, MarketEvidence>()
  for (const item of items) {
    const key = JSON.stringify([item.title.toLowerCase(), item.price, item.currency, item.packageQuantity ?? 1, item.unitAmount ?? 1, item.unitLabel ?? ''])
    const existing = unique.get(key)
    if (!existing || (!existing.url && item.url)) unique.set(key, item)
  }
  return [...unique.values()]
}

export function parseManualEvidence(value: string, currency: Currency, locale: Locale = 'tr'): MarketEvidence[] {
  return value.split(/\r?\n/).flatMap((line, index) => {
    const parts = line.split(/[|;\t]/).map((part) => part.trim())
    if (parts.length < 2) return []
    const price = parseNumber(parts[1])
    if (price <= 0) return []
    const listPrice = parseNumber(parts[2])
    const shipping = parts[5]?.toLowerCase()
    const date = parts[9]
    const timestamp = /^\d{4}-\d{2}-\d{2}$/.test(date || '') ? Date.parse(date) : NaN
    return [{
      title: parts[0] || `${locale === 'tr' ? 'Ürün' : 'Product'} ${index + 1}`, source: 'manual', price, currency,
      listPrice: listPrice > 0 ? listPrice : undefined, rating: parseNumber(parts[3]) || undefined,
      reviewCount: parseNumber(parts[4]) || undefined,
      freeShipping: /^(evet|yes|free|ücretsiz|1)$/.test(shipping) ? true : /^(hayır|hayir|no|0)$/.test(shipping) ? false : undefined,
      packageQuantity: parseNumber(parts[6]) || undefined, unitAmount: parseNumber(parts[7]) || undefined, unitLabel: parts[8] || undefined,
      observedAt: Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === date ? date : undefined,
    }]
  })
}
