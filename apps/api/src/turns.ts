export interface ActiveTurn {
  assistantMessageId: string;
  stop: () => Promise<void>;
  done: Promise<void>;
}

export interface TurnRegistry {
  has(userId: string, conversationId: string): boolean;
  get(userId: string, conversationId: string): ActiveTurn | undefined;
  set(userId: string, conversationId: string, turn: ActiveTurn): void;
  delete(userId: string, conversationId: string, expected?: ActiveTurn): void;
  abortUser(userId: string): Promise<void>;
  abortAll(): Promise<void>;
}

function turnKey(userId: string, conversationId: string): string {
  return `${userId}:${conversationId}`;
}

export function createTurnRegistry(): TurnRegistry {
  const turns = new Map<string, ActiveTurn>();
  return {
    has(userId, conversationId) {
      return turns.has(turnKey(userId, conversationId));
    },
    get(userId, conversationId) {
      return turns.get(turnKey(userId, conversationId));
    },
    set(userId, conversationId, turn) {
      turns.set(turnKey(userId, conversationId), turn);
    },
    delete(userId, conversationId, expected) {
      const key = turnKey(userId, conversationId);
      if (expected && turns.get(key) !== expected) return;
      turns.delete(key);
    },
    async abortUser(userId) {
      const prefix = `${userId}:`;
      const entries = [...turns.entries()].filter(([key]) => key.startsWith(prefix));
      await Promise.allSettled(
        entries.map(async ([key, turn]) => {
          await turn.stop().catch(() => undefined);
          await turn.done;
          turns.delete(key);
        }),
      );
    },
    async abortAll() {
      const active = [...turns.values()];
      await Promise.allSettled(
        active.map(async (turn) => {
          await turn.stop().catch(() => undefined);
          await turn.done;
        }),
      );
    },
  };
}
