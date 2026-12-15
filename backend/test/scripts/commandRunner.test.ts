import { beforeEach, describe, expect, it, vi } from 'vitest'

// child_process를 모킹한다. 이 파일의 어떤 테스트도 실제 명령을 실행하지 않는다.
const state = vi.hoisted(() => ({
  calls: [] as { file: string; args: string[]; options: unknown }[],
  result: { error: null as unknown, stdout: '', stderr: '' },
}))

vi.mock('node:child_process', () => ({
  execFile: (file: string, args: string[], options: unknown, callback: (e: unknown, out: string, err: string) => void) => {
    state.calls.push({ file, args, options })
    callback(state.result.error, state.result.stdout, state.result.stderr)
  },
}))

import { classifyFailure, execCommandRunner } from '../../scripts/lib/commandRunner'
import type { CommandFailure } from '../../scripts/lib/commandRunner'

const SECRET = 'SECRET-VALUE-3318'

beforeEach(() => {
  state.calls.length = 0
  state.result = { error: null, stdout: '', stderr: '' }
})

async function failure(): Promise<CommandFailure> {
  return execCommandRunner('aws', ['x']).then(
    () => {
      throw new Error('expected failure')
    },
    (error: CommandFailure) => error,
  )
}

describe('classifyFailure', () => {
  it('없는 스택에 대한 검증 오류만 DOES_NOT_EXIST이다', () => {
    expect(
      classifyFailure('An error occurred (ValidationError) when calling the DescribeStacks operation: Stack with id arcana-dev-backend does not exist'),
    ).toBe('DOES_NOT_EXIST')
  })

  it.each([
    'An error occurred (AccessDenied) when calling the DescribeStacks operation: User is not authorized',
    'Could not connect to the endpoint URL: "https://cloudformation.us-east-1.amazonaws.com/"',
    'Unable to locate credentials. You can configure credentials by running "aws configure".',
    'An error occurred (ValidationError) when calling the DescribeStacks operation: Invalid stack name',
    'Stack with id x does not exist',
    'The config profile (x) could not be found',
    '',
  ])('%j는 분류하지 않는다', (stderr) => {
    expect(classifyFailure(stderr)).toBeUndefined()
  })
})

describe('execCommandRunner', () => {
  it('성공하면 stdout을 돌려주고 쉘 없이 실행 파일과 인자를 그대로 넘긴다', async () => {
    state.result = { error: null, stdout: '{"ok":true}', stderr: 'warning' }
    expect(await execCommandRunner('aws', ['sts', 'get-caller-identity'])).toEqual({ stdout: '{"ok":true}' })
    expect(state.calls[0]).toMatchObject({ file: 'aws', args: ['sts', 'get-caller-identity'] })
    expect((state.calls[0].options as { shell?: unknown }).shell).toBeUndefined()
  })

  it('없는 스택 오류는 reason만 붙고 stderr 내용은 담지 않는다', async () => {
    state.result = {
      error: new Error(`cmd failed ${SECRET}`),
      stdout: SECRET,
      stderr: `An error occurred (ValidationError) when calling the DescribeStacks operation: Stack with id ${SECRET} does not exist`,
    }
    const error = await failure()
    expect(error.message).toBe('COMMAND_FAILED')
    expect(error.reason).toBe('DOES_NOT_EXIST')
    expect(String(error.stack)).not.toContain(SECRET)
    expect(JSON.stringify(Object.getOwnPropertyNames(error))).not.toMatch(/stderr|stdout|cmd/)
  })

  it('권한 오류, 네트워크 오류, 알 수 없는 오류에는 reason이 없다', async () => {
    for (const stderr of ['AccessDenied ' + SECRET, 'Could not connect ' + SECRET, SECRET, '']) {
      state.result = { error: new Error(SECRET), stdout: '', stderr }
      const error = await failure()
      expect(error.message).toBe('COMMAND_FAILED')
      expect(error.reason).toBeUndefined()
      expect(String(error.stack)).not.toContain(SECRET)
    }
  })
})
