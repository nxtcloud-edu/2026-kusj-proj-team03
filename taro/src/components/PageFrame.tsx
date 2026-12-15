import type { ReactNode } from 'react'

/** 기능 화면의 공통 틀: 제목, 설명, 본문. */
export default function PageFrame({ title, intro, children }: { title: string; intro: string; children: ReactNode }) {
  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-10 px-4 py-16 sm:px-6 sm:py-24 lg:px-10">
      <div className="flex flex-col items-start gap-5">
        <h1 className="font-display text-4xl leading-tight font-semibold break-keep text-ivory sm:text-6xl">{title}</h1>
        <p className="max-w-2xl border-t border-ivory/20 pt-5 text-base leading-relaxed break-keep text-ivory-muted">{intro}</p>
      </div>
      {children}
    </div>
  )
}
