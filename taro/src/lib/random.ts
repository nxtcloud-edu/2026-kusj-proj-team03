/** 0 이상 `count` 미만의 정수를 균등하게 뽑는다(치우침 없는 거부 표집). */
export function randomIndex(count: number, random: () => number = () => crypto.getRandomValues(new Uint32Array(1))[0]): number {
  if (!Number.isInteger(count) || count < 1 || count > 0x100000000) throw new Error('invalid count')
  const limit = Math.floor(0x100000000 / count) * count
  for (;;) {
    const v = random()
    if (v < limit) return v % count
  }
}
