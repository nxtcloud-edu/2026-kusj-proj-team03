import type { RecordKind } from '../../shared/memberContract'
import { idToSk } from './keys'
import type { DeleteResult } from './recordStore'
import type { MetaFailureResponse } from './transact'

/**
 * `deleteRecord`의 순수 부분 (design 3.7.4, 3.7.5). 두 저장소 구현이 같은 키 해석과 같은 실패 해석을 쓴다.
 * DynamoDB를 호출하지 않는다.
 */

/**
 * 경로의 `{id}`를 정렬 키로 바꾼다. 형식이 맞지 않으면 `null`이며 호출자는 쓰지 않고 성공으로 응답한다.
 * 없는 항목과 구별되지 않아야 하므로 형식 오류도 같은 `204`다 (존재 여부를 알리지 않는다).
 */
export function deleteTargetSk(kind: RecordKind, id: string): string | null {
  return idToSk(kind, id)
}

/** `META` 조건(`ACTIVE_GUARD`) 실패의 응답 선택을 `deleteRecord`의 결과로 바꾼다. */
export function deleteResultFromMeta(response: MetaFailureResponse): DeleteResult {
  switch (response.kind) {
    case 'NOTHING_TO_DELETE':
      // `META`와 `TOMB`가 모두 없다. 지울 기록이 없으므로 성공이다
      return { ok: true }
    case 'ACCOUNT_DELETING':
      return { ok: false, reason: 'ACCOUNT_DELETING' }
    case 'UNAUTHORIZED':
      return { ok: false, reason: 'UNAUTHORIZED' }
    case 'CONSENT_REQUIRED':
    case 'CONFLICT':
      // `ACTIVE_GUARD`는 동의를 보지 않으므로 `CONSENT_REQUIRED`는 나오지 않는다. 나오면 안전한 쪽(재시도 가능)으로 응답한다
      return { ok: false, reason: 'CONFLICT' }
  }
}
