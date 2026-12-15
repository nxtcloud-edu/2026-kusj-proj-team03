import { Link } from 'react-router-dom'
import { ArrowRightIcon } from '../components/Icons'

function NotFoundPage() {
  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col items-start gap-6 px-4 py-20 sm:px-6 sm:py-28 lg:px-10">
      <h1 className="font-display text-4xl leading-tight font-semibold break-keep text-ivory sm:text-6xl">
        페이지를 찾을 수 없음
      </h1>
      <p className="max-w-xl border-t border-ivory/20 pt-5 text-base leading-relaxed text-ivory-muted">
        주소가 잘못되었거나 존재하지 않는 페이지입니다.
      </p>
      <Link to="/" className="btn-gold mt-2">
        메인으로 돌아가기
        <ArrowRightIcon />
      </Link>
    </div>
  )
}

export default NotFoundPage