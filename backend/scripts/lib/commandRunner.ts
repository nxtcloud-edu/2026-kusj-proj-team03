import { execFile } from 'node:child_process'
import type { CommandRunner } from '../predeploy'

/**
 * 실패 원인 분류. 호출자가 "리소스가 없음"과 그 밖의 모든 실패(권한, 네트워크, 알 수 없는 오류)를 구분해야 할 때만 쓴다.
 * 분류는 stderr에서 고정된 패턴을 찾은 결과일 뿐이고, stderr 내용은 오류에 담지 않는다.
 */
export type CommandFailureReason = 'DOES_NOT_EXIST'

export type CommandFailure = Error & { reason?: CommandFailureReason }

/** CloudFormation `describe-stacks`가 없는 스택에 대해 내는 검증 오류(`Stack with id X does not exist`)인지 판별한다. */
export function classifyFailure(stderr: string): CommandFailureReason | undefined {
  if (/ValidationError/.test(stderr) && /Stack with id .+ does not exist/.test(stderr)) return 'DOES_NOT_EXIST'
  return undefined
}

/**
 * 실제 명령 실행기. 쉘을 거치지 않고 실행 파일을 직접 부른다.
 * 실패하면 원본 오류(명령줄, stderr, 환경)를 버리고 고정 이름의 오류만 던진다.
 * 권한 부족, 네트워크 오류, 알 수 없는 오류는 `reason`이 없다.
 */
export const execCommandRunner: CommandRunner = (file, args) =>
  new Promise((resolve, reject) => {
    execFile(
      file,
      args,
      { windowsHide: true, maxBuffer: 5_000_000, timeout: 60_000, encoding: 'utf8' },
      (error, stdout, stderr) => {
        if (error) {
          const failure: CommandFailure = new Error('COMMAND_FAILED')
          const reason = classifyFailure(String(stderr ?? ''))
          if (reason !== undefined) failure.reason = reason
          reject(failure)
        } else {
          resolve({ stdout: String(stdout) })
        }
      },
    )
  })
