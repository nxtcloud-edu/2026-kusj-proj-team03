import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import IntroSection from '../components/IntroSection'

const scrollIntoView = vi.fn()

beforeEach(() => {
  scrollIntoView.mockClear()
  Element.prototype.scrollIntoView = scrollIntoView
})

afterEach(() => {
  cleanup()
  document.body.innerHTML = ''
})

describe('IntroSection 내용', () => {
  // **Validates: Requirements 2.2, 2.3**
  it('소개 문구는 60자 이하, 목적 문구는 100자 이하이다', () => {
    const { container } = render(<IntroSection />)
    const paragraphs = Array.from(container.querySelectorAll('p'))
    expect(paragraphs).toHaveLength(2)
    const [intro, purpose] = paragraphs.map((p) => p.textContent ?? '')
    expect(intro.length).toBeGreaterThan(0)
    expect(intro.length).toBeLessThanOrEqual(60)
    expect(purpose.length).toBeGreaterThan(0)
    expect(purpose.length).toBeLessThanOrEqual(100)
  })

  // **Validates: Requirements 2.4**
  it('카드 그림은 1~4개이고 각각 role="img"와 비어 있지 않은 aria-label을 가진다', () => {
    render(<IntroSection />)
    const arts = screen.getAllByRole('img')
    expect(arts.length).toBeGreaterThanOrEqual(1)
    expect(arts.length).toBeLessThanOrEqual(4)
    for (const art of arts) {
      expect(art.getAttribute('aria-label')?.trim()).toBeTruthy()
    }
  })

  // **Validates: Requirements 2.5**
  it('CTA 버튼은 정확히 1개이고 라벨은 20자 이하이다', () => {
    render(<IntroSection />)
    const buttons = screen.getAllByRole('button')
    expect(buttons).toHaveLength(1)
    const label = buttons[0].textContent ?? ''
    expect(label.length).toBeGreaterThan(0)
    expect(label.length).toBeLessThanOrEqual(20)
  })
})

describe('IntroSection CTA 클릭', () => {
  // **Validates: Requirements 2.6**
  it('archetype-entry 요소가 있으면 scrollIntoView를 호출한다', async () => {
    const user = userEvent.setup()
    const target = document.createElement('div')
    target.id = 'archetype-entry'
    document.body.appendChild(target)
    render(<IntroSection />)
    await user.click(screen.getByRole('button'))
    expect(scrollIntoView).toHaveBeenCalledTimes(1)
    expect(scrollIntoView.mock.contexts[0]).toBe(target)
  })

  // **Validates: Requirements 2.7**
  it('archetype-entry 요소가 없으면 호출하지 않고 오류도 없다', async () => {
    const user = userEvent.setup()
    render(<IntroSection />)
    await expect(user.click(screen.getByRole('button'))).resolves.not.toThrow()
    expect(scrollIntoView).not.toHaveBeenCalled()
  })
})
