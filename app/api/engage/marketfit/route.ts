import {NextResponse} from 'next/server'
import {scanMarket} from '@/tools/sellf-marketfit/scanner'
import type {B2BModel, Currency, Marketplace, MarketScanRequest, SalesChannel, StoreFormat} from '@/tools/sellf-marketfit/types'

export const runtime = 'nodejs'
export const maxDuration = 45

const channels = new Set<SalesChannel>(['marketplace', 'own-site', 'store', 'b2b'])
const marketplaces = new Set<Marketplace>(['trendyol', 'hepsiburada', 'amazon-tr', 'n11', 'other'])
const storeFormats = new Set<StoreFormat>(['own-store', 'chain', 'department-store', 'pop-up'])
const b2bModels = new Set<B2BModel>(['wholesale', 'distributor', 'dealer', 'corporate'])
const currencies = new Set<Currency>(['TRY', 'USD', 'EUR', 'GBP'])
const rateBuckets = new Map<string, number[]>()

function rateLimited(request: Request) {
  const key = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown'
  const now = Date.now()
  const recent = (rateBuckets.get(key) || []).filter((stamp) => now - stamp < 10 * 60 * 1000)
  if (recent.length >= 8) return true
  recent.push(now)
  rateBuckets.set(key, recent)
  return false
}

function cleanUrl(value: unknown) {
  return typeof value === 'string' ? value.trim().slice(0, 2048) : ''
}

export async function POST(request: Request) {
  let tr = true
  try {
    const body = await request.json() as Partial<MarketScanRequest> | null
    tr = body?.locale !== 'en'
    if (rateLimited(request)) return NextResponse.json({error: tr ? 'Tarama limiti aşıldı. Lütfen birkaç dakika sonra tekrar deneyin.' : 'Scan limit reached. Please try again in a few minutes.'}, {status: 429})
    const category = typeof body?.category === 'string' ? body.category.trim().slice(0, 120) : ''
    const productType = typeof body?.productType === 'string' ? body.productType.trim().slice(0, 160) : ''
    if (!body || !category || !productType) return NextResponse.json({error: tr ? 'Kategori ve ürün tipi gereklidir.' : 'Enter a product category and product type.'}, {status: 400})
    if (!body.currency || !currencies.has(body.currency)) {
      return NextResponse.json({error: tr ? 'Geçerli bir para birimi seçin.' : 'Select a supported currency.'}, {status: 400})
    }
    const payload: MarketScanRequest = {
      category, productType, productUrl: cleanUrl(body.productUrl),
      competitorUrls: Array.isArray(body.competitorUrls) ? body.competitorUrls.map(cleanUrl).filter(Boolean).slice(0, 8) : [],
      channel: channels.has(body.channel as SalesChannel) ? body.channel as SalesChannel : 'own-site',
      marketplace: marketplaces.has(body.marketplace as Marketplace) ? body.marketplace as Marketplace : undefined,
      storeFormat: storeFormats.has(body.storeFormat as StoreFormat) ? body.storeFormat as StoreFormat : undefined,
      b2bModel: b2bModels.has(body.b2bModel as B2BModel) ? body.b2bModel as B2BModel : undefined,
      marketArea: typeof body.marketArea === 'string' ? body.marketArea.trim().slice(0, 120) : '',
      currency: body.currency,
      locale: tr ? 'tr' : 'en',
      example: body.example === true,
      manualEvidence: typeof body.manualEvidence === 'string' ? body.manualEvidence.slice(0, 50_000) : '',
    }
    return NextResponse.json(await scanMarket(payload), {headers: {'cache-control': 'no-store'}})
  } catch {
    return NextResponse.json({error: tr ? 'Pazar analizi isteği işlenemedi.' : 'The market analysis could not be completed.'}, {status: 400})
  }
}
