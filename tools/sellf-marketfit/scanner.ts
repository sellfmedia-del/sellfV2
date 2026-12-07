import 'server-only'

import {lookup} from 'node:dns/promises'
import {isIP} from 'node:net'
import {summarizeMarket} from './engine'
import {deduplicateEvidence, extractProducts, parseManualEvidence} from './evidence'
import type {Locale, Marketplace, MarketScanRequest, MarketScanResult} from './types'

const MAX_BYTES = 1_500_000
const USER_AGENT = 'SellfMarketFit/1.0 (+https://www.sellfmedia.com/engage)'

function isPrivateIp(address: string) {
  const value = address.toLowerCase()
  if (isIP(value) === 4) {
    const [a, b] = value.split('.').map(Number)
    return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || a >= 224
  }
  if (isIP(value) === 6) return value === '::' || value === '::1' || value.startsWith('fc') || value.startsWith('fd') || /^fe[89ab]/.test(value)
  return true
}

function normalizeUrl(raw: string) {
  const url = new URL(/^https?:\/\//i.test(raw.trim()) ? raw.trim() : `https://${raw.trim()}`)
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('invalid_url')
  url.hash = ''
  return url
}

async function assertPublic(url: URL) {
  const host = url.hostname.toLowerCase()
  if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) throw new Error('private_host')
  if (isIP(host)) {
    if (isPrivateIp(host)) throw new Error('private_host')
    return
  }
  const records = await lookup(host, {all: true, verbatim: true})
  if (!records.length || records.some((record) => isPrivateIp(record.address))) throw new Error('private_host')
}

async function readLimited(response: Response) {
  const declared = Number(response.headers.get('content-length') || 0)
  if (declared > MAX_BYTES) throw new Error('too_large')
  if (!response.body) return ''
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let size = 0
  let text = ''
  while (true) {
    const {done, value} = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > MAX_BYTES) {
      await reader.cancel()
      throw new Error('too_large')
    }
    text += decoder.decode(value, {stream: true})
  }
  return text + decoder.decode()
}

async function safeFetch(initial: URL) {
  let current = new URL(initial)
  const signal = AbortSignal.timeout(12_000)
  for (let redirect = 0; redirect <= 4; redirect += 1) {
    await assertPublic(current)
    const response = await fetch(current, {redirect: 'manual', cache: 'no-store', signal, headers: {'user-agent': USER_AGENT, accept: 'text/html,application/xhtml+xml'}})
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get('location')
      if (!location) throw new Error('invalid_redirect')
      current = new URL(location, current)
      continue
    }
    if (!response.ok) throw new Error(`http_${response.status}`)
    return {html: await readLimited(response), finalUrl: current.toString()}
  }
  throw new Error('too_many_redirects')
}

function discoveryUrl(marketplace: Marketplace | undefined, query: string) {
  const q = encodeURIComponent(query.trim())
  if (marketplace === 'trendyol') return `https://www.trendyol.com/sr?q=${q}`
  if (marketplace === 'hepsiburada') return `https://www.hepsiburada.com/ara?q=${q}`
  if (marketplace === 'amazon-tr') return `https://www.amazon.com.tr/s?k=${q}`
  if (marketplace === 'n11') return `https://www.n11.com/arama?q=${q}`
  return undefined
}

async function scanOne(raw: string, source: string, locale: Locale) {
  try {
    const url = normalizeUrl(raw)
    const fetched = await safeFetch(url)
    return extractProducts(fetched.html, source, fetched.finalUrl, locale)
  } catch { return [] }
}

export async function scanMarket(request: MarketScanRequest): Promise<MarketScanResult> {
  const {currency, locale = 'tr'} = request
  const manual = parseManualEvidence(request.manualEvidence || '', currency, locale)
  const competitors = (request.competitorUrls || []).slice(0, 8)
  const searchUrl = !request.example && request.channel === 'marketplace' ? discoveryUrl(request.marketplace, `${request.category} ${request.productType}`) : undefined

  const [productItems, batches, discovered] = await Promise.all([
    request.productUrl ? scanOne(request.productUrl, 'product-url', locale) : [],
    Promise.all(competitors.map((url) => scanOne(url, 'competitor-url', locale))),
    searchUrl ? scanOne(searchUrl, request.marketplace || 'marketplace-search', locale) : [],
  ])
  const currentProduct = productItems.find((item) => item.currency === currency)
  const automatic = [...batches.flat(), ...discovered]
  const unique = deduplicateEvidence([...manual, ...automatic])
  const summary = summarizeMarket(unique, undefined, {locale, currency})
  const evidence = unique.filter((item) => item.currency === currency)
  const tr = locale === 'tr'
  const hasAutomatic = automatic.some((item) => item.currency === currency)
  const unavailableNotes: Record<MarketScanRequest['channel'], [string, string]> = {
    marketplace: ['Pazaryerinden seçilen para biriminde fiyat doğrulanamadı. Ürün linki veya manuel fiyat ekleyin.', 'No marketplace prices could be verified in the selected currency. Add product links or manual prices.'],
    'own-site': ['Rakip sitelerden seçilen para biriminde fiyat doğrulanamadı. Doğrudan ürün linki veya manuel fiyat ekleyin.', 'No competitor prices could be verified in the selected currency. Add direct product links or manual prices.'],
    store: ['Doğrulanmış mağaza fiyatı bulunamadı. Manuel raf fiyatı veya ürün linki ekleyin.', 'No verified retail prices were found. Add manual shelf prices or product links.'],
    b2b: ['Doğrulanmış B2B fiyatı bulunamadı. Manuel teklif, fiyat listesi veya ürün linki ekleyin.', 'No verified B2B prices were found. Add manual quotes, price lists or product links.'],
  }
  const note = !summary.comparableCount ? unavailableNotes[request.channel][tr ? 0 : 1]
    : request.example && manual.length && !hasAutomatic ? (tr ? 'Analiz, gerçek piyasa verisi olmayan örnek fiyatlara dayanıyor.' : 'This example uses illustrative prices for demonstration.')
    : hasAutomatic && manual.length ? (tr ? 'Doğrulanmış sayfa fiyatları ve manuel fiyatlar değerlendirildi.' : 'Verified page prices and manual prices were evaluated.')
    : hasAutomatic ? (tr ? 'Doğrulanmış sayfa fiyatları değerlendirildi.' : 'Verified page prices were evaluated.')
    : (tr ? 'Analiz, seçilen para biriminde girilen manuel fiyatlara dayanıyor.' : 'This analysis is based on manual prices entered in the selected currency.')

  return {
    currency, evidence: evidence.slice(0, 40), currentProduct, summary,
    discovery: {
      attempted: Boolean(searchUrl || request.productUrl || competitors.length || manual.length), sourceUrl: searchUrl,
      status: summary.comparableCount >= 5 ? 'completed' : summary.comparableCount > 0 ? 'partial' : 'unavailable',
      note,
    },
  }
}
