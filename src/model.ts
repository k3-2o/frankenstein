export interface PlannedCommit {
  repoName: string;
  position: number;
  originalHash: string;
  treeHash: string;
  parentHash: string | null;
  authorName: string;
  authorEmail: string;
  authorTimestamp: number;
  committerName: string;
  committerEmail: string;
  committerTimestamp: number;
  message: string;
}

export interface CommitChain {
  repoName: string;
  commits: PlannedCommit[];
}
