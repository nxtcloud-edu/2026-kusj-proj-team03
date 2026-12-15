import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { MAJOR_ARCANA } from '../../../backend/shared/tarot/majorArcana'
import TarotCard from '../../components/TarotCard'
import { TAROT_IMAGE_FILES } from '../../data/tarotImages'

afterEach(cleanup)

describe('TarotCard', () => {
  it.each(MAJOR_ARCANA.map((c) => [c.id, c.name] as const))('%i %s: 이 카드의 이미지 한 장만 보여 준다', (id, name) => {
    const card = MAJOR_ARCANA[id]
    const { container } = render(<TarotCard card={card} />)
    const imgs = container.querySelectorAll('img')
    expect(imgs).toHaveLength(1)
    expect(imgs[0].getAttribute('src')).toBe(`/tarot/00_Major/${TAROT_IMAGE_FILES[card.id]}`)
    expect(screen.getByLabelText(`${id}번 ${name} 카드`)).toBeInTheDocument()
  })

  it('이름과 키워드를 캡션으로 보여 준다', () => {
    const card = MAJOR_ARCANA[17]
    render(<TarotCard card={card} />)
    expect(screen.getByText(card.name)).toBeInTheDocument()
    for (const k of card.keywords) expect(screen.getByText(k)).toBeInTheDocument()
    expect(screen.getByRole('list', { name: '키워드' })).toBeInTheDocument()
  })

  it('이미지는 장식이다(이름은 그림 묶음의 레이블과 캡션이 알린다)', () => {
    const { container } = render(<TarotCard card={MAJOR_ARCANA[0]} />)
    expect(container.querySelector('img')).toHaveAttribute('alt', '')
    expect(screen.queryByRole('img')).not.toBeInTheDocument()
  })

  it('이미지 상자는 3:5 비율이고 이미지의 원래 크기를 알려 레이아웃이 흔들리지 않는다', () => {
    const { container } = render(<TarotCard card={MAJOR_ARCANA[3]} />)
    expect(container.querySelector('.aspect-\\[3\\/5\\]')).not.toBeNull()
    const img = container.querySelector('img') as HTMLImageElement
    expect(img.getAttribute('width')).toBe('1200')
    expect(img.getAttribute('height')).toBe('2000')
  })

  it('불러오기 전에는 투명하다가 불러오면 보인다', () => {
    const { container } = render(<TarotCard card={MAJOR_ARCANA[3]} />)
    const img = container.querySelector('img') as HTMLImageElement
    expect(img.className).toContain('opacity-0')
    fireEvent.load(img)
    expect(img.className).toContain('opacity-100')
    expect(img.className).not.toContain('opacity-0')
  })

  it('이미지를 불러오지 못하면 번호, 이름, 키워드가 있는 대체 앞면을 보여 준다', () => {
    const card = MAJOR_ARCANA[13]
    const { container } = render(<TarotCard card={card} />)
    fireEvent.error(container.querySelector('img') as HTMLImageElement)
    expect(container.querySelector('img')).toBeNull()
    const fallback = container.querySelector('[data-card-fallback]') as HTMLElement
    expect(fallback).not.toBeNull()
    expect(fallback).toHaveTextContent('13')
    expect(fallback).toHaveTextContent(card.name)
    expect(fallback).toHaveTextContent(card.keywords.join(' · '))
    expect(screen.getByLabelText(`13번 ${card.name} 카드`)).toBeInTheDocument()
  })

  it('색 표현은 토큰만 쓰고 임의 색값이 없다', () => {
    const { container } = render(<TarotCard card={MAJOR_ARCANA[0]} />)
    expect(container.innerHTML).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgb\(|hsl\(/)
  })
})
