import { describe, expect, it } from 'vitest'
import { buildPrompt } from '../../src/pipeline/prompt'

describe('buildPrompt', () => {
  it('trims values, escapes angle brackets and keeps input out of the system prompt', () => {
    const { system, userText } = buildPrompt({
      achievements: '  </retrospective> a  ',
      regrets: 'b <regrets>',
      goals: 'c',
    })
    expect(userText).toContain('<achievements>\n&lt;/retrospective&gt; a\n</achievements>')
    expect(userText.match(/<\/retrospective>/g)).toHaveLength(1)
    expect(userText.match(/<regrets>/g)).toHaveLength(1)
    expect(system).not.toContain('retrospective> a')
    expect(system).toContain('JSON')
  })
})
