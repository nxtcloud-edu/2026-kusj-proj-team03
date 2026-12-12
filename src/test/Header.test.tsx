import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it } from 'vitest'
import Header from '../components/Header'

const PATHS = ['/', '/archetype', '/mission', '/report', '/fortune']
const LABELS = [
  '나의 운명 아키타입',
  '오늘의 운명 미션',
  'AI 신년 리포트',
  '타로 운세',
]

function renderHeader(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Header />
    </MemoryRouter>,
  )
}

function getNavLinks() {
  return screen.getAllByRole('link').filter((a) => a.textContent !== 'ARCANA')
}

afterEach(cleanup)

describe('Header', () => {
  // Feature: arcana-main-site, Property 7: 활성 네비게이션 링크는 정확히 하나이며 현재 경로와 일치
  // **Validates: Requirements 1.1, 1.2, 1.3, 1.5, 1.7, 1.8, 1.9, 1.10**
  it.each(PATHS)('활성 링크가 현재 경로 %s 와 일치한다', (path) => {
    renderHeader(path)
    const active = screen
      .getAllByRole('link')
      .filter((a) => a.getAttribute('aria-current') === 'page')
    if (path === '/') {
      expect(active).toHaveLength(0)
    } else {
      expect(active).toHaveLength(1)
      expect(active[0]).toHaveAttribute('href', path)
    }
  })

  it('로고 링크는 "/" 로 이동한다', () => {
    renderHeader('/mission')
    expect(screen.getByRole('link', { name: 'ARCANA' })).toHaveAttribute(
      'href',
      '/',
    )
  })

  it('네비게이션 링크 4개가 순서대로 표시된다', () => {
    renderHeader('/')
    expect(getNavLinks().map((a) => a.textContent)).toEqual(LABELS)
  })

  it('모바일 버튼의 aria-expanded가 토글되고 메뉴 링크 순서가 유지된다', async () => {
    const user = userEvent.setup()
    renderHeader('/')
    const button = screen.getByRole('button', { name: '메뉴 열기' })
    expect(button).toHaveAttribute('aria-expanded', 'false')
    expect(document.getElementById('mobile-menu')).toBeNull()

    await user.click(button)
    expect(button).toHaveAttribute('aria-expanded', 'true')
    const menu = document.getElementById('mobile-menu') as HTMLElement
    expect(
      within(menu)
        .getAllByRole('link')
        .map((a) => a.textContent),
    ).toEqual(LABELS)

    await user.click(button)
    expect(button).toHaveAttribute('aria-expanded', 'false')
    expect(document.getElementById('mobile-menu')).toBeNull()
  })

  it('메뉴에서 링크를 선택하면 메뉴가 닫힌다', async () => {
    const user = userEvent.setup()
    renderHeader('/')
    await user.click(screen.getByRole('button', { name: '메뉴 열기' }))
    const menu = document.getElementById('mobile-menu') as HTMLElement
    await user.click(within(menu).getByRole('link', { name: '타로 운세' }))
    expect(document.getElementById('mobile-menu')).toBeNull()
    expect(screen.getByRole('button', { name: '메뉴 열기' })).toHaveAttribute(
      'aria-expanded',
      'false',
    )
  })

  it('Esc 키를 누르면 메뉴가 닫힌다', async () => {
    const user = userEvent.setup()
    renderHeader('/')
    await user.click(screen.getByRole('button', { name: '메뉴 열기' }))
    expect(document.getElementById('mobile-menu')).not.toBeNull()
    await user.keyboard('{Escape}')
    expect(document.getElementById('mobile-menu')).toBeNull()
    expect(screen.getByRole('button', { name: '메뉴 열기' })).toHaveAttribute(
      'aria-expanded',
      'false',
    )
  })
})
