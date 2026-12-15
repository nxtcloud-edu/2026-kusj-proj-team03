import type { CardId } from '../../backend/shared/tarot/majorArcana'

/**
 * 메이저 아르카나 카드 앞면 이미지. 파일은 `public/tarot/00_Major/`에 있고(1200x2000 JPEG, 3:5 비율),
 * 파일 이름 앞의 두 자리 번호가 카드 번호(0..21)와 같다. 카드 번호로 파일을 찾는 규칙은 이 표 하나뿐이다.
 */
export const TAROT_IMAGE_DIR = '/tarot/00_Major'

/** 이미지 가로세로 비율(높이 / 너비). 카드 뒷면도 같은 비율로 그려 앞뒤가 어긋나지 않게 한다. */
export const TAROT_IMAGE_ASPECT = 2000 / 1200

export const TAROT_IMAGE_FILES: Readonly<Record<CardId, string>> = {
  0: '00_The_Fool.jpg',
  1: '01_The_Magician.jpg',
  2: '02_The_High_Priestess.jpg',
  3: '03_The_Empress.jpg',
  4: '04_The_Emperor.jpg',
  5: '05_The_Hierophant.jpg',
  6: '06_The_Lovers.jpg',
  7: '07_The_Chariot.jpg',
  8: '08_Strength.jpg',
  9: '09_The_Hermit.jpg',
  10: '10_Wheel_of_Fortune.jpg',
  11: '11_Justice.jpg',
  12: '12_The_Hanged_Man.jpg',
  13: '13_Death.jpg',
  14: '14_Temperance.jpg',
  15: '15_The_Devil.jpg',
  16: '16_The_Tower.jpg',
  17: '17_The_Star.jpg',
  18: '18_The_Moon.jpg',
  19: '19_The_Sun.jpg',
  20: '20_Judgement.jpg',
  21: '21_The_World.jpg',
}

export function tarotImageUrl(id: CardId): string {
  const file = TAROT_IMAGE_FILES[id]
  if (file === undefined) throw new Error('invalid card')
  return `${TAROT_IMAGE_DIR}/${file}`
}
