import ArcaneWheel from './ArcaneWheel'

function Footer() {
  return (
    <footer className="relative isolate overflow-hidden border-t border-ivory/15 text-ivory-muted">
      {/* 푸터 오른쪽 아래에 절반만 걸쳐 보이는 아르카나 문양: 글자 뒤의 깊이 */}
      <ArcaneWheel className="pointer-events-none absolute -right-24 -bottom-40 -z-10 w-[26rem] max-w-none opacity-60" />
      <div className="mx-auto flex max-w-6xl flex-col gap-6 px-4 py-12 text-sm sm:px-6 md:flex-row md:items-end md:justify-between lg:px-10">
        <span
          aria-hidden="true"
          className="font-logo text-4xl font-medium tracking-[0.26em] text-ivory"
        >
          ARCANA
        </span>
        <div className="flex flex-col gap-1.5 text-[0.8125rem] tracking-[0.01em] md:text-right">
          <p>Korea University Sejong AI Team Project - Team 03</p>
          <p>© 2026 ARCANA</p>
        </div>
      </div>
    </footer>
  )
}

export default Footer
