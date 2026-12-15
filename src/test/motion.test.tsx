import { cleanup, render, screen } from '@testing-library/react'
import { MotionConfig } from 'motion/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import EntryCard from '../components/EntryCard'
import MotionBoundary from '../components/MotionBoundary'

const originalMatchMedia = window.matchMedia

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  window.matchMedia = originalMatchMedia
})

describe('MotionBoundary', () => {
  // **Validates: Requirements 7.5, 7.7**
  it('자식이 예외를 던지면 fallback을 표시한다', () => {
    function Boom(): never {
      throw new Error('boom')
    }
    render(
      <MotionBoundary fallback={<p>정적 대체</p>}>
        <Boom />
      </MotionBoundary>,
    )
    expect(screen.getByText('정적 대체')).toBeInTheDocument()
  })

  it('오류 이후 실패한 자식을 재렌더링(재시도)하지 않는다', () => {
    let renders = 0
    function Boom(): never {
      renders += 1
      throw new Error('boom')
    }
    const { rerender } = render(
      <MotionBoundary fallback={<p>정적 대체</p>}>
        <Boom />
      </MotionBoundary>,
    )
    const afterError = renders
    rerender(
      <MotionBoundary fallback={<p>정적 대체</p>}>
        <Boom />
      </MotionBoundary>,
    )
    expect(screen.getByText('정적 대체')).toBeInTheDocument()
    expect(renders).toBe(afterError)
  })

  it('fallback은 motion 컴포넌트 없이 일반 요소로만 구성된다', () => {
    function Boom(): never {
      throw new Error('boom')
    }
    const { container } = render(
      <MotionBoundary
        fallback={
          <div data-testid="fb">
            <span>정적</span>
          </div>
        }
      >
        <Boom />
      </MotionBoundary>,
    )
    const fb = screen.getByTestId('fb')
    const nodes = [fb, ...Array.from(fb.querySelectorAll('*'))]
    for (const el of nodes) {
      expect(el.getAttribute('style') ?? '').not.toMatch(
        /transform|opacity|scale|translate/,
      )
    }
    expect(container.querySelectorAll('[data-projection-id]')).toHaveLength(0)
  })
})

describe('reduced motion', () => {
  // **Validates: Requirements 7.5, 7.7**
  it('prefers-reduced-motion: reduce에서 EntryCard는 scale/translate transform 없이 렌더링된다', () => {
    window.matchMedia = ((query: string) => ({
      matches: query.includes('prefers-reduced-motion'),
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    })) as typeof window.matchMedia

    const { container } = render(
      <MemoryRouter>
        <MotionConfig reducedMotion="user">
          <EntryCard
            variant="core"
            title="나의 운명 아키타입"
            description="설명"
            to="/archetype"
            art={{ name: 'archetype', label: '아키타입' }}
          />
        </MotionConfig>
      </MemoryRouter>,
    )

    expect(screen.getByRole('heading', { name: '나의 운명 아키타입' })).toBeInTheDocument()
    for (const el of Array.from(container.querySelectorAll('*'))) {
      const style = el.getAttribute('style') ?? ''
      expect(style).not.toMatch(/scale|translate/)
    }
  })
})
