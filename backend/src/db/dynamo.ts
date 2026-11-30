import { ConditionalCheckFailedException, DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  DeleteCommand,
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
  type QueryCommandInput,
} from '@aws-sdk/lib-dynamodb';
import type { Item, Store } from './store';

export class DynamoStore implements Store {
  private doc: DynamoDBDocumentClient;

  constructor(private table: string) {
    this.doc = DynamoDBDocumentClient.from(new DynamoDBClient({}), {
      marshallOptions: { removeUndefinedValues: true },
    });
  }

  async get<T extends Item>(pk: string, sk: string): Promise<T | null> {
    const res = await this.doc.send(new GetCommand({ TableName: this.table, Key: { PK: pk, SK: sk } }));
    return (res.Item as T) ?? null;
  }

  async put(item: Item, opts?: { ifNotExists?: boolean }): Promise<boolean> {
    try {
      await this.doc.send(
        new PutCommand({
          TableName: this.table,
          Item: item,
          ...(opts?.ifNotExists ? { ConditionExpression: 'attribute_not_exists(PK)' } : {}),
        }),
      );
      return true;
    } catch (err) {
      if (err instanceof ConditionalCheckFailedException) return false;
      throw err;
    }
  }

  async delete<T extends Item>(pk: string, sk: string): Promise<T | null> {
    const res = await this.doc.send(
      new DeleteCommand({ TableName: this.table, Key: { PK: pk, SK: sk }, ReturnValues: 'ALL_OLD' }),
    );
    return (res.Attributes as T) ?? null;
  }

  async query<T extends Item>(pk: string, skPrefix?: string): Promise<T[]> {
    const input: QueryCommandInput = {
      TableName: this.table,
      KeyConditionExpression: skPrefix ? 'PK = :pk AND begins_with(SK, :sk)' : 'PK = :pk',
      ExpressionAttributeValues: skPrefix ? { ':pk': pk, ':sk': skPrefix } : { ':pk': pk },
    };
    const items: T[] = [];
    do {
      const res = await this.doc.send(new QueryCommand(input));
      items.push(...((res.Items as T[]) ?? []));
      input.ExclusiveStartKey = res.LastEvaluatedKey;
    } while (input.ExclusiveStartKey);
    return items;
  }
}
