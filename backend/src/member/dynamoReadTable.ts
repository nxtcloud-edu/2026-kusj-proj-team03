import { GetCommand, QueryCommand } from '@aws-sdk/lib-dynamodb'
import type { Item, ItemKey, QueryParams, QueryResult } from './inMemoryRecordStore'
import type { ReadTable } from './readers'
import type { DocClientLike } from './transact'

/**
 * `ReadTable`의 DynamoDB 구현. 읽기만 하며 `GetItem`과 `Query`만 쓴다 (`Scan`과 인덱스는 쓰지 않는다).
 * 항상 파티션 키 조건을 포함한다.
 */
export function createDynamoReadTable(client: DocClientLike, tableName: string): ReadTable {
  return {
    async getItem(key: ItemKey, opts?: { consistentRead?: boolean }): Promise<Item | undefined> {
      const out = (await client.send(
        new GetCommand({ TableName: tableName, Key: { pk: key.pk, sk: key.sk }, ConsistentRead: opts?.consistentRead === true }),
      )) as { Item?: Item }
      return out.Item
    },

    async query(params: QueryParams & { consistentRead?: boolean }): Promise<QueryResult> {
      const names: Record<string, string> = { '#pk': 'pk' }
      const values: Record<string, unknown> = { ':pk': params.pk }
      let condition = '#pk = :pk'
      if (params.skPrefix !== undefined) {
        names['#sk'] = 'sk'
        values[':prefix'] = params.skPrefix
        condition += ' AND begins_with(#sk, :prefix)'
      } else if (params.skFrom !== undefined && params.skTo !== undefined) {
        names['#sk'] = 'sk'
        values[':from'] = params.skFrom
        values[':to'] = params.skTo
        condition += ' AND #sk BETWEEN :from AND :to'
      } else if (params.skFrom !== undefined) {
        names['#sk'] = 'sk'
        values[':from'] = params.skFrom
        condition += ' AND #sk >= :from'
      } else if (params.skTo !== undefined) {
        names['#sk'] = 'sk'
        values[':to'] = params.skTo
        condition += ' AND #sk <= :to'
      }
      const out = (await client.send(
        new QueryCommand({
          TableName: tableName,
          KeyConditionExpression: condition,
          ExpressionAttributeNames: names,
          ExpressionAttributeValues: values,
          ScanIndexForward: params.ascending !== false,
          ...(params.limit !== undefined ? { Limit: params.limit } : {}),
          ...(params.exclusiveStartKey ? { ExclusiveStartKey: params.exclusiveStartKey } : {}),
          ConsistentRead: params.consistentRead === true,
        }),
      )) as { Items?: Item[]; LastEvaluatedKey?: ItemKey }
      return {
        items: out.Items ?? [],
        ...(out.LastEvaluatedKey ? { lastEvaluatedKey: { pk: out.LastEvaluatedKey.pk, sk: out.LastEvaluatedKey.sk } } : {}),
      }
    },
  }
}
