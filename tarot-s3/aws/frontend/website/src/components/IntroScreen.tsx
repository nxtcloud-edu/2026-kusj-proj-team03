import { ASSETS } from '../assets';
export function IntroScreen({ onStart }: { onStart: () => void }) {
  return (
    <section aria-label="TAROT.GG 시작 화면" className="relative flex min-h-screen items-end justify-center overflow-hidden">
      <img src={ASSETS + '/intro-bg.jpg'} alt="" className="absolute inset-0 h-full w-full object-cover" onError={(e) => e.currentTarget.remove()} />
      <div className="absolute inset-0 bg-gradient-to-t from-ink via-ink/30 to-transparent" />
      <div className="relative z-10 mb-[12vh] px-4 text-center">
        <h1 className="sr-only">TAROT.GG</h1>{/* 로고는 배경 이미지에 그려져 있다 */}
        <button
          type="button"
          onClick={onStart}
          className="rounded-full bg-gold px-8 py-3 text-lg font-bold text-ink shadow-lg transition hover:brightness-110 focus-visible:brightness-110"
        >
          <span aria-hidden="true">✦ </span>타로 보러 가기<span aria-hidden="true"> ✦</span>
        </button>
        <nav className="mt-4 flex justify-center gap-5 rounded-full bg-ink/80 px-5 py-2 text-sm text-cream">
          <a href="#classic" className="hover:text-gold">클래식 타로</a>
          <a href="#about" className="hover:text-gold">서비스 소개</a>
        </nav>
      </div>
    </section>
  );
}
