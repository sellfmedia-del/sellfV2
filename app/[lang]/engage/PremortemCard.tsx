import styles from './premortem.module.css'

type Locale = 'tr' | 'en'

const cards = {
  tr: {
    title: 'Ön-Otopsi Kartı',
    format: 'Doldurulabilir PDF · 1 sayfa',
    prompt: 'Aralık 2027. Plan tutmadı. Neden? Her neden için ilk sinyali, görüleceği ayı, sorumlusunu ve ilk hamleyi belirleyin.',
    language: 'Türkçe',
    href: '/tr/engage/tools/Sellf_On_Otopsi_Karti_TR.pdf',
  },
  en: {
    title: 'Premortem Card',
    format: 'Fillable PDF · 1 page',
    prompt: 'It’s December 2027. The plan failed. Why? For each cause, record the first signal, when it appears, who will spot it and what they’ll do.',
    language: 'English',
    href: '/en/engage/tools/Sellf_Premortem_Card_EN.pdf',
  },
} as const

export default function PremortemCard({lang}: {lang: Locale}) {
  const t = cards[lang]
  const order: Locale[] = lang === 'tr' ? ['tr', 'en'] : ['en', 'tr']
  return (
    <article className={styles.sheet} id="premortem" aria-labelledby="premortem-title">
      <div>
        <small>{t.format}</small>
        <h2 id="premortem-title">{t.title}</h2>
        <p>{t.prompt}</p>
      </div>
      <div className={styles.actions}>
        {order.map(locale => (
          <a key={locale} href={cards[locale].href} hrefLang={locale} type="application/pdf" download
            aria-label={lang === 'tr' ? `Ön-Otopsi Kartı PDF indir · ${cards[locale].language}` : `Download Premortem Card PDF · ${cards[locale].language}`}>
            <span lang={locale}>{cards[locale].language}</span>
            <svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4" />
            </svg>
          </a>
        ))}
      </div>
    </article>
  )
}
