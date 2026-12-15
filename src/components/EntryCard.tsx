import type { ReactNode } from 'react'
import { motion } from 'motion/react'
import { Link } from 'react-router-dom'
import type { CardArtName } from '../data/features'
import { emphasize, type EmphasisRule } from '../lib/emphasize'
import CardArt from './CardArt'
import { ArrowRightIcon } from './Icons'
import MotionBoundary from './MotionBoundary'

type EntryCardVariant = 'core' | 'secondary'

interface EntryCardProps {
  variant: EntryCardVariant
  title: string
  description: string
  to: string
  art: { name: CardArtName; label: string }
  children?: ReactNode
}

// 카드 전체가 눌리도록 링크를 카드 크기로 늘린다. 키보드 포커스는 링크 하나다.
const STRETCH = 'after:absolute after:inset-0 after:content-[""]'
const ARROW_MOVE =
  'transition-transform duration-200 group-hover:translate-x-1 motion-reduce:transition-none motion-reduce:group-hover:translate-x-0'
const SOFT_SHADOW = 'drop-shadow-[0_16px_22px_rgba(0,0,0,0.45)]'
// 위쪽 가장자리에 맺히는 가는 빛과 아래로 깔리는 그림자: 면에 깊이를 준다
const TOP_LIGHT =
  'shadow-[inset_0_1px_0_color-mix(in_srgb,var(--color-ivory)_16%,transparent),0_24px_48px_-28px_rgba(0,0,0,0.7)]'

// 제목, 본문, 링크의 크기와 굵기를 분명하게 나눈다
const CORE_TITLE =
  'font-display text-[2.25rem] leading-[1.12] font-bold tracking-[-0.025em] break-keep text-ivory sm:text-5xl'
const CORE_BODY =
  'max-w-md text-[0.9375rem] leading-[1.8] tracking-[-0.003em] break-keep text-ivory-muted sm:text-base'
const SUB_TITLE =
  'font-display text-2xl leading-[1.2] font-bold tracking-[-0.02em] break-keep text-ivory sm:text-[1.75rem]'
const SUB_BODY =
  'text-[0.9375rem] leading-[1.75] tracking-[-0.003em] break-keep text-ivory-muted'

// 글자 색상 역할: 제목은 Ivory, 핵심 단어와 중요한 숫자는 Gold, 본문 속 강조어는 Ivory, 나머지는 Ivory Muted
const GOLD = 'text-gold'
const GOLD_NUMBER = 'font-semibold text-gold'
const LIGHT = 'font-semibold text-ivory'

const TITLE_RULES: Partial<Record<CardArtName, EmphasisRule[]>> = {
  archetype: [{ words: ['아키타입'], className: GOLD }],
  mission: [{ words: ['미션'], className: GOLD }],
  report: [{ words: ['AI'], className: GOLD }],
}

const BODY_RULES: Partial<Record<CardArtName, EmphasisRule[]>> = {
  archetype: [{ words: ['22장'], className: GOLD_NUMBER }],
  mission: [{ words: ['한 장', '난이도'], className: LIGHT }],
  report: [{ words: ['AI'], className: LIGHT }],
  fortune: [{ words: ['다섯 분야'], className: GOLD_NUMBER }],
}

function Title({ text, name }: { text: string; name: CardArtName }) {
  return <>{emphasize(text, TITLE_RULES[name] ?? [])}</>
}

function Body({ text, name }: { text: string; name: CardArtName }) {
  return <>{emphasize(text, BODY_RULES[name] ?? [])}</>
}

// 핵심 카드의 순서 표시: 로마 숫자는 보조 정보이므로 Ivory Muted
function Ordinal({ numeral }: { numeral: string }) {
  return (
    <span
      aria-hidden="true"
      className="flex items-center gap-3 font-logo text-base tracking-[0.3em] text-ivory-muted"
    >
      {numeral}
      <span className="h-px w-8 bg-ivory-muted/40" />
    </span>
  )
}

// 아키타입 전용 모서리 장식: 깎은 모서리, 안쪽 이중선, 작은 마름모
function Corner({ className }: { className: string }) {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      viewBox="0 0 28 28"
      fill="none"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={`pointer-events-none absolute h-7 w-7 ${className}`}
    >
      <path d="M1 27V10L10 1H27" className="stroke-gold/85" strokeWidth="1.2" />
      <path d="M5 27V13L13 5H27" className="stroke-gold/35" strokeWidth="0.8" />
      <path d="M13 13l3 3-3 3-3-3Z" className="fill-gold/75 stroke-none" />
    </svg>
  )
}

// 운세 패널 전용 장식: 대각선 두 모서리에만 놓는 직각 괄호
function Bracket({ className }: { className: string }) {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      viewBox="0 0 16 16"
      fill="none"
      strokeLinecap="round"
      className={`pointer-events-none absolute h-4 w-4 ${className}`}
    >
      <path d="M1 15V1H15" className="stroke-gold/70" strokeWidth="1.2" />
    </svg>
  )
}

// 아키타입: 뒤집힌 카드 곁에 뽑힌 한 장이 드러난다. 가장 정교한 프레임으로 감싼다.
function ArchetypeCard({ title, description, to, art }: EntryCardProps) {
  return (
    <article
      data-variant="core"
      className={`surface-archetype group relative h-full rounded-[2.5rem_0.5rem_0.5rem_0.5rem] text-ivory ${TOP_LIGHT}`}
    >
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-3 rounded-[calc(2.5rem-0.75rem)_0.25rem_0.25rem_0.25rem] border border-gold/25"
      />
      {/* 프레임 윗변 가운데의 작은 인장 */}
      <span
        aria-hidden="true"
        className="pointer-events-none absolute top-3 left-1/2 h-2 w-2 -translate-x-1/2 -translate-y-1/2 rotate-45 bg-gold"
      />
      <Corner className="top-3 right-3 rotate-90" />
      <Corner className="bottom-3 left-3 -rotate-90" />
      <Corner className="right-3 bottom-3 rotate-180" />
      <div className="relative flex h-full flex-col gap-8 p-8 pt-10 sm:p-10 md:flex-row md:items-center md:gap-6 lg:p-12">
        <div className="relative order-first flex justify-center md:order-last md:w-[52%] md:shrink-0">
          {/* 뽑힌 카드 뒤의 은은한 빛과 가는 고리 */}
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-[radial-gradient(closest-side,color-mix(in_srgb,var(--color-ivory)_14%,transparent),transparent)]"
          />
          <svg
            aria-hidden="true"
            focusable="false"
            viewBox="0 0 100 100"
            fill="none"
            strokeWidth="0.4"
            className="pointer-events-none absolute top-1/2 left-1/2 w-[118%] max-w-none -translate-x-1/2 -translate-y-1/2"
          >
            <circle cx="50" cy="50" r="48" className="stroke-gold/25" />
            <circle cx="50" cy="50" r="42" className="stroke-ivory-muted/20" strokeDasharray="0.6 1.6" />
          </svg>
          <CardArt
            name={art.name}
            label={art.label}
            size="lg"
            className={`relative ${SOFT_SHADOW}`}
          />
        </div>
        <div className="flex min-w-0 flex-col items-start gap-4 md:flex-1">
          <Ordinal numeral="I" />
          <h3 className={CORE_TITLE}>
            <Title text={title} name={art.name} />
          </h3>
          <p className={CORE_BODY}>
            <Body text={description} name={art.name} />
          </p>
          <Link
            to={to}
            className={`mt-3 inline-flex min-h-12 items-center gap-3 rounded-sm bg-ivory px-5 text-sm font-bold tracking-[0.02em] text-deep-navy transition-colors hover:bg-gold ${STRETCH}`}
          >
            바로 가기<span className="sr-only">: {title}</span>
            <ArrowRightIcon className={`h-4 w-4 ${ARROW_MOVE}`} />
          </Link>
        </div>
      </div>
    </article>
  )
}

// 미션: 왼쪽 가장자리의 금빛 선과 오른쪽 위로 뻗는 사선으로 움직임을 만든다. 버튼은 Gold 면.
function MissionCard({ title, description, to, art }: EntryCardProps) {
  return (
    <article
      data-variant="core"
      className={`surface-mission group relative h-full rounded-[0.5rem_2.5rem_0.5rem_0.5rem] text-ivory ${TOP_LIGHT}`}
    >
      <span
        aria-hidden="true"
        className="pointer-events-none absolute top-12 bottom-12 left-0 w-0.5 bg-linear-to-b from-gold via-gold/40 to-transparent"
      />
      <svg
        aria-hidden="true"
        focusable="false"
        viewBox="0 0 100 100"
        fill="none"
        strokeWidth="0.6"
        className="pointer-events-none absolute right-0 bottom-0 w-44 max-w-none"
      >
        <path d="M0 100L100 0M-20 100L80 0M-40 100L60 0" className="stroke-gold/20" />
      </svg>
      <div className="relative flex h-full flex-col gap-7 p-6 sm:p-8 lg:p-10">
        <div className="flex flex-col items-start gap-4">
          <Ordinal numeral="II" />
          <h3 className={CORE_TITLE}>
            <Title text={title} name={art.name} />
          </h3>
          {/* 오른쪽을 향해 뻗는 금빛 선과 화살촉 */}
          <span
            aria-hidden="true"
            className="flex w-full max-w-40 items-center text-gold"
          >
            <span className="h-px flex-1 bg-linear-to-r from-gold/20 to-gold" />
            <span className="-ml-px h-2 w-2 rotate-45 border-t border-r border-gold" />
          </span>
          <p className={CORE_BODY}>
            <Body text={description} name={art.name} />
          </p>
        </div>
        <div className="relative mt-auto">
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-[radial-gradient(closest-side,color-mix(in_srgb,var(--color-ivory)_8%,transparent),transparent)]"
          />
          <CardArt name={art.name} label={art.label} size="lg" className="relative" />
        </div>
        <Link
          to={to}
          className={`inline-flex min-h-12 w-fit items-stretch overflow-hidden rounded-sm border border-gold bg-gold text-sm font-bold tracking-[0.02em] text-deep-navy ${STRETCH}`}
        >
          <span className="flex items-center px-5">
            바로 가기<span className="sr-only">: {title}</span>
          </span>
          <span
            aria-hidden="true"
            className="grid w-12 place-items-center bg-deep-navy text-gold"
          >
            <ArrowRightIcon className={`h-4 w-4 ${ARROW_MOVE}`} />
          </span>
        </Link>
      </div>
    </article>
  )
}

function TextLink({ to, title }: { to: string; title: string }) {
  return (
    <Link
      to={to}
      className={`mt-2 inline-flex min-h-11 items-center gap-2 text-sm font-bold tracking-[0.02em] text-ivory underline decoration-gold decoration-2 underline-offset-[6px] ${STRETCH}`}
    >
      바로 가기<span className="sr-only">: {title}</span>
      <ArrowRightIcon className={`h-4 w-4 ${ARROW_MOVE}`} />
    </Link>
  )
}

// 리포트: 장부처럼 이중 괘선 아래에 놓인 글, 점검 목록에서 목표로 이어지는 그림, 과거-현재-목표 점
function ReportCard({ title, description, to, art, children }: EntryCardProps) {
  return (
    <article
      data-variant="secondary"
      className="surface-report group relative h-full border-t-4 border-double border-ivory/25 pt-7 pb-8"
    >
      <svg
        aria-hidden="true"
        focusable="false"
        viewBox="0 0 56 12"
        fill="none"
        strokeWidth="1"
        className="pointer-events-none absolute top-4 right-0 w-14"
      >
        <path d="M6 6H28M34 6H46" className="stroke-ivory-muted/40" />
        <circle cx="4" cy="6" r="2.5" className="fill-ivory-muted/50 stroke-none" />
        <circle cx="31" cy="6" r="2.5" className="fill-ivory-muted/50 stroke-none" />
        <circle cx="50" cy="6" r="4" className="stroke-gold" />
        <circle cx="50" cy="6" r="1.4" className="fill-gold stroke-none" />
      </svg>
      <div className="flex flex-col items-start gap-5 sm:flex-row sm:gap-8">
        <div className="relative">
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-[radial-gradient(closest-side,color-mix(in_srgb,var(--color-ivory)_7%,transparent),transparent)]"
          />
          <CardArt name={art.name} label={art.label} size="sm" className="relative sm:mt-1" />
        </div>
        <div className="flex min-w-0 flex-1 flex-col items-start gap-3">
          <h3 className={SUB_TITLE}>
            <Title text={title} name={art.name} />
          </h3>
          <p className={SUB_BODY}>
            <Body text={description} name={art.name} />
          </p>
          {children}
          <TextLink to={to} title={title} />
        </div>
      </div>
    </article>
  )
}

// 운세: 대각선 모서리에 괄호 장식을 둔 패널. 안의 다섯 분야는 작은 카드 타일.
function FortuneCard({ title, description, to, art, children }: EntryCardProps) {
  return (
    <article
      data-variant="secondary"
      className="surface-fortune group relative h-full rounded-md p-5 sm:p-6"
    >
      <Bracket className="top-2 left-2" />
      <Bracket className="right-2 bottom-2 rotate-180" />
      <div className="flex min-w-0 flex-col items-start gap-4">
        <div className="flex w-full items-start justify-between gap-4">
          <h3 className={SUB_TITLE}>
            <Title text={title} name={art.name} />
          </h3>
          <CardArt name={art.name} label={art.label} size="sm" />
        </div>
        <p className={SUB_BODY}>
          <Body text={description} name={art.name} />
        </p>
        {children}
        <TextLink to={to} title={title} />
      </div>
    </article>
  )
}

function EntryCardContent(props: EntryCardProps) {
  if (props.variant === 'core') {
    return props.art.name === 'mission' ? (
      <MissionCard {...props} />
    ) : (
      <ArchetypeCard {...props} />
    )
  }
  return props.art.name === 'fortune' ? (
    <FortuneCard {...props} />
  ) : (
    <ReportCard {...props} />
  )
}

function EntryCard(props: EntryCardProps) {
  // scale은 이웃 카드와 겹치므로 쓰지 않는다. 핵심 카드만 살짝 떠오른다.
  const hover = props.variant === 'core' ? { y: -4 } : undefined

  return (
    <MotionBoundary fallback={<EntryCardContent {...props} />}>
      <motion.div
        initial={{ opacity: 0 }}
        whileInView={{ opacity: 1 }}
        viewport={{ amount: 0.1, once: true }}
        whileHover={hover}
        transition={{ duration: 0.25 }}
        className="h-full max-w-full"
      >
        <EntryCardContent {...props} />
      </motion.div>
    </MotionBoundary>
  )
}

export default EntryCard
