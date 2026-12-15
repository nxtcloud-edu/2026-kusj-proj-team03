import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import ReflectionNotice from '../../components/ReflectionNotice'
import { REFLECTION_NOTICE } from '../../data/notice'

afterEach(cleanup)

describe('ReflectionNotice', () => {
  it('자기 성찰을 위한 참고라는 문구를 보여 준다', () => {
    render(<ReflectionNotice />)
    expect(screen.getByRole('complementary', { name: '이용 안내' })).toHaveTextContent(REFLECTION_NOTICE)
    expect(REFLECTION_NOTICE).toMatch(/돌아보기 위한 참고/)
  })

  it('색 클래스는 토큰 이름만 쓰고 임의 색값이 없다', () => {
    const { container } = render(<ReflectionNotice />)
    expect(container.innerHTML).not.toMatch(/#[0-9a-fA-F]{3,8}\b|\[#|rgb\(|hsl\(/)
    expect(container.innerHTML).toMatch(/text-ivory-muted/)
  })
})
