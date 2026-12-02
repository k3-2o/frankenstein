import { execSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeFileSync } from "node:fs";

export interface FixtureCommit {
  message: string;
  files?: Record<string, string>;
  authorName?: string;
  authorEmail?: string;
  committerName?: string;
  committerEmail?: string;
  authorDate?: string;
  committerDate?: string;
}

export function createGitRepo(commits: FixtureCommit[]): string {
  const repoPath = mkdtempSync(join(tmpdir(), "frankenstein-test-"));
  const git = (command: string, env: Record<string, string> = {}): string =>
    execSync(`git ${command}`, {
      cwd: repoPath,
      env: { ...process.env, ...env },
      encoding: "utf8",
    });

  git("init -b main");
  git("config user.name Fixture");
  git("config user.email fixture@example.com");

  for (const commit of commits) {
    for (const [path, content] of Object.entries(
      commit.files ?? { "file.txt": commit.message },
    )) {
      execSync(`mkdir -p "$(dirname "${path}")"`, {
        cwd: repoPath,
        shell: "/bin/bash",
      });
      writeFileSync(join(repoPath, path), content);
    }
    git(`add -A`);
    const authorEnv = {
      ...(commit.authorName ? { GIT_AUTHOR_NAME: commit.authorName } : {}),
      ...(commit.authorEmail ? { GIT_AUTHOR_EMAIL: commit.authorEmail } : {}),
      ...(commit.authorDate ? { GIT_AUTHOR_DATE: commit.authorDate } : {}),
      ...(commit.committerName
        ? { GIT_COMMITTER_NAME: commit.committerName }
        : {}),
      ...(commit.committerEmail
        ? { GIT_COMMITTER_EMAIL: commit.committerEmail }
        : {}),
      ...(commit.committerDate
        ? { GIT_COMMITTER_DATE: commit.committerDate }
        : {}),
    };
    git(`commit -m ${shellQuote(commit.message)}`, authorEnv);
  }

  return repoPath;
}

function shellQuote(value: string): string {
  return `'${value.replaceAll("'", `'\\''`)}'`;
}
