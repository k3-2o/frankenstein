import type { CommitChain, PlannedCommit } from "./model.ts";

interface Cursor {
  chainIndex: number;
  commitIndex: number;
}

function assertChainIsMonotonic(chain: CommitChain): void {
  if (chain.commits.length === 0) {
    throw new Error(`repo '${chain.repoName}' has an empty chain on main`);
  }

  for (let position = 1; position < chain.commits.length; position += 1) {
    const parent = chain.commits[position - 1];
    const commit = chain.commits[position];

    if (commit.committerTimestamp < parent.committerTimestamp) {
      throw new Error(
        `repo '${chain.repoName}' has a non-monotonic chain: ` +
          `commit '${commit.originalHash}' (${commit.committerTimestamp}) ` +
          `is older than its parent '${parent.originalHash}' (${parent.committerTimestamp})`,
      );
    }
  }
}

function sortKey(chain: CommitChain, commit: PlannedCommit): string {
  return `${commit.committerTimestamp} ${chain.repoName} ${commit.position}`;
}

function earliestCursor(
  cursors: Cursor[],
  chains: CommitChain[],
): Cursor | null {
  let best: Cursor | null = null;
  let bestKey: string | null = null;

  for (const cursor of cursors) {
    const chain = chains[cursor.chainIndex];
    if (cursor.commitIndex >= chain.commits.length) continue;

    const commit = chain.commits[cursor.commitIndex];
    const key = sortKey(chain, commit);

    if (bestKey === null || key < bestKey) {
      best = cursor;
      bestKey = key;
    }
  }

  return best;
}

export function interleave(chains: CommitChain[]): PlannedCommit[] {
  for (const chain of chains) {
    assertChainIsMonotonic(chain);
  }

  const cursors: Cursor[] = chains.map((_, chainIndex) => ({
    chainIndex,
    commitIndex: 0,
  }));
  const plan: PlannedCommit[] = [];

  while (true) {
    const cursor = earliestCursor(cursors, chains);
    if (cursor === null) return plan;

    plan.push(chains[cursor.chainIndex].commits[cursor.commitIndex]);
    cursor.commitIndex += 1;
  }
}
