import { EventEmitter } from 'node:events'
import { beforeEach, describe, expect, it, vi } from 'vitest'

// child_process를 모킹한다. 이 파일의 어떤 테스트도 실제 프로세스(SAM 포함)를 실행하지 않는다.
const state = vi.hoisted(() => ({
  spawned: [] as { file: string; args: string[]; options: Record<string, unknown> }[],
  exitCode: 0 as number | null,
  emitError: false,
}))

vi.mock('node:child_process', async () => {
  const { EventEmitter: Emitter } = await import('node:events')
  return {
    execFileSync: vi.fn(),
    execFile: vi.fn(),
    spawn: (file: string, args: string[], options: Record<string, unknown>) => {
      state.spawned.push({ file, args, options })
      const child = new Emitter() as EventEmitter & { kill: () => void }
      child.kill = () => undefined
      setTimeout(() => {
        if (state.emitError) child.emit('error', new Error('secret spawn failure'))
        else child.emit('close', state.exitCode)
      }, 0)
      return child
    },
  }
})

import { createSamRunner, samDeployArgs } from '../../scripts/deploy'

beforeEach(() => {
  state.spawned.length = 0
  state.exitCode = 0
  state.emitError = false
})

const options = { cwd: 'C:\\backend', env: { PYTHONUTF8: '1', Path: 'C:\\x' } }

describe('createSamRunner (프로세스 모킹)', () => {
  it('쉘 없이 인자 배열로 실행하고 출력은 읽지 않는다', async () => {
    const args = samDeployArgs('arcana-dev-backend', [
      'ParameterKey=ModelId,ParameterValue=amazon.nova-lite-v1:0',
      'ParameterKey=AlertEmail,ParameterValue=team@example.com',
    ])
    const runner = createSamRunner({ file: 'C:\\sam\\runtime\\python.exe', prefixArgs: ['-m', 'samcli'] })
    expect(await runner(args, options)).toEqual({ ok: true })

    expect(state.spawned).toHaveLength(1)
    const [call] = state.spawned
    expect(call.file).toBe('C:\\sam\\runtime\\python.exe')
    // 실행 인자: 런처 접두사 + SAM 인자. 파라미터마다 별도 원소이고 하나로 합쳐지지 않는다.
    expect(call.args).toEqual([
      '-m',
      'samcli',
      'deploy',
      '--stack-name',
      'arcana-dev-backend',
      '--region',
      'us-east-1',
      '--parameter-overrides',
      'ParameterKey=ModelId,ParameterValue=amazon.nova-lite-v1:0',
      'ParameterKey=AlertEmail,ParameterValue=team@example.com',
    ])
    // 쉘을 쓰지 않는다(shell 옵션이 없거나 false). 출력은 읽지 않는다(stdio ignore).
    expect(call.options.shell === undefined || call.options.shell === false).toBe(true)
    expect(call.options.stdio).toBe('ignore')
    expect(call.options.cwd).toBe('C:\\backend')
    expect(call.options.env).toEqual(options.env)
  })

  it('종료 코드가 0이 아니면 ok가 false이고 오류 메시지를 전달하지 않는다', async () => {
    state.exitCode = 1
    const runner = createSamRunner({ file: 'sam', prefixArgs: [] })
    expect(await runner(['build'], options)).toEqual({ ok: false })

    state.emitError = true
    expect(await runner(['build'], options)).toEqual({ ok: false })
  })

  it('실행 파일을 찾지 못한 런처(null)는 프로세스를 만들지 않는다', async () => {
    expect(await createSamRunner(null)(['build'], options)).toEqual({ ok: false })
    expect(state.spawned).toHaveLength(0)
  })
})
