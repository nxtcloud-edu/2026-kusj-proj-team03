function RouteErrorPage() {
  return (
    <div className="mx-auto flex min-h-screen w-full max-w-3xl flex-col items-center justify-center gap-6 px-4 py-12 text-center break-words">
      <h1 className="font-display text-3xl font-semibold text-ivory">
        문제가 발생했습니다
      </h1>
      <p className="text-base text-ivory-muted">
        화면을 표시하는 중 오류가 발생했습니다. 메인 화면으로 돌아가 다시 시도해
        주세요.
      </p>
      <a
        href="/"
        className="btn-gold"
      >
        메인으로 돌아가기
      </a>
    </div>
  )
}

export default RouteErrorPage
