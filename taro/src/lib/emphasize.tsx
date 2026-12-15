import type { ReactNode } from 'react'

export interface EmphasisRule {
  /** 강조할 단어. 문장에 없으면 무시된다. */
  words: readonly string[]
  /** 강조 단어에 붙일 클래스 (예: 'text-gold') */
  className: string
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * 문장 속 핵심 단어에만 색을 입힌다. 글자 내용은 그대로이므로
 * 스크린 리더는 평소와 같은 문장으로 읽는다.
 */
export function emphasize(text: string, rules: readonly EmphasisRule[]): ReactNode {
  const words = rules.flatMap((rule) => rule.words)
  if (words.length === 0) return text
  const pattern = new RegExp(`(${words.map(escapeRegExp).join('|')})`)
  return text.split(pattern).map((part, index) => {
    const rule = rules.find((r) => r.words.includes(part))
    return rule ? (
      <span key={index} className={rule.className}>
        {part}
      </span>
    ) : (
      part
    )
  })
}
