import { AdminDeleteUserCommand, CognitoIdentityProviderClient } from '@aws-sdk/client-cognito-identity-provider'

/**
 * 계정 삭제가 쓰는 Cognito 관리 포트 (design 9.6.4 COGNITO 단계). **`AdminDeleteUser` 하나만** 호출한다.
 * 다른 관리 작업(조회, 로그아웃, 속성 변경 등)은 이 모듈에 두지 않는다 (요구사항 14.12).
 *
 * 사용자 이름으로 `sub`를 넘긴다. 이메일을 로그인 이름으로 쓰는 사용자 풀에서는 내부 사용자 이름이 `sub`와 같은 UUID이며,
 * 이 가정은 배포 후 통합 테스트에서 확인한다.
 */
export interface CognitoAdmin {
  /** 이미 없는 사용자(`UserNotFoundException`)는 성공이다. 그 밖의 오류는 이름만 가진 오류로 던진다. */
  deleteUser(sub: string): Promise<void>
}

/** `send`만 요구하는 클라이언트 최소 모양. 테스트는 가짜를 넘긴다. */
export type CognitoClientLike = { send(command: unknown): Promise<unknown> }

function errorNameOf(error: unknown): string {
  const name = typeof error === 'object' && error !== null ? (error as { name?: unknown }).name : undefined
  return typeof name === 'string' && name.length > 0 && name.length <= 80 ? name : 'UnknownError'
}

/** 첫 `deleteUser` 호출에서 SDK 클라이언트를 만든다. 모듈을 불러올 때는 만들지 않는다. */
export function createCognitoAdmin(options: { userPoolId: string; client?: CognitoClientLike }): CognitoAdmin {
  if (options.userPoolId.trim() === '') throw new Error('InvalidCognitoConfig')
  let client: CognitoClientLike | undefined = options.client
  return {
    async deleteUser(sub) {
      client ??= new CognitoIdentityProviderClient({}) as unknown as CognitoClientLike
      try {
        await client.send(new AdminDeleteUserCommand({ UserPoolId: options.userPoolId, Username: sub }))
      } catch (error) {
        const name = errorNameOf(error)
        if (name === 'UserNotFoundException') return
        // 원본 메시지와 요청 내용을 옮기지 않고 이름만 남긴다 (design 9.4)
        const named = new Error(name)
        named.name = name
        throw named
      }
    },
  }
}
