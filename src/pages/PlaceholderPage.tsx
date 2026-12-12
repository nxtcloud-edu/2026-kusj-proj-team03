import { Link } from 'react-router-dom'
import CardArt from '../components/CardArt'
import { ArrowRightIcon } from '../components/Icons'
import {
  FEATURES,
  FORTUNE_CATEGORIES,
  type FeatureKey,
} from '../data/features'

interface PlaceholderPageProps {
  featureKey: FeatureKey
}

function PlaceholderPage({ featureKey }: PlaceholderPageProps) {
  const feature = FEATURES[featureKey]
  return (
    <div className="mx-auto grid w-full max-w-6xl gap-12 px-4 py-16 sm:px-6 sm:py-24 md:grid-cols-12 md:items-center lg:px-10">
      <section className="flex min-w-0 flex-col items-start gap-6 md:col-span-7">
        <h1 className="font-display text-4xl leading-tight font-semibold break-keep text-ivory sm:text-6xl">
          {feature.pageTitle}
        </h1>
        <div className="flex flex-col items-start gap-5 border-t border-ivory/20 pt-5">
          <p className="max-w-xl text-base leading-relaxed break-keep text-ivory-muted">
            {feature.placeholderDescription}
          </p>
          <p className="font-display text-xl font-semibold text-ivory">
            이 기능은 준비 중입니다.
          </p>
          {featureKey === 'fortune' && (
            <ul className="flex flex-wrap gap-2">
              {FORTUNE_CATEGORIES.map((name) => (
                <li
                  key={name}
                  className="rounded-sm border border-ivory/25 px-3 py-1 text-sm text-ivory"
                >
                  {name}
                </li>
              ))}
            </ul>
          )}
          <Link to="/" className="btn-gold mt-2">
            메인으로 돌아가기
            <ArrowRightIcon />
          </Link>
        </div>
      </section>
      <div className="flex md:col-span-5 md:justify-end">
        <CardArt
          name={feature.art.name}
          label={feature.art.label}
          size="lg"
          className="drop-shadow-[0_16px_22px_rgba(0,0,0,0.45)]"
        />
      </div>
    </div>
  )
}

export default PlaceholderPage