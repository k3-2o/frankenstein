# Frankenstein — design note

Merge multiple Git repos into one new monorepo whose single linear `main`
interleaves all commits by timestamp, as if the projects had always lived
together.

## Core mechanism

**Tree transplant, not diff replay.** Per placed commit:

1. `git read-tree` the current monorepo tree into a temp index
   (other projects frozen at their last placed commit).
2. `git read-tree --prefix <dir>/ <source commit tree>` — replaces only
   that project's subtree.
3. `git write-tree` → `git commit-tree`, parent = previous monorepo commit.
4. Author/committer name, email, and both dates copied verbatim →
   deterministic hashes.

No patch application anywhere: renames, binaries, symlinks need no special
handling, and cross-project conflicts are impossible by construction.

## Ordering

K-way merge of per-repo chains sorted by **committer date**.
Tie-break: timestamp → repo name → position in chain.
Hard-fail on non-monotonic source chains (v1).

## Verification

Final monorepo tree must byte-match every source repo's tip under its
prefix. `merge` runs verification automatically; `verify` re-checks any
monorepo.

## Interface

```
frankenstein plan   <repos...>                    # preview the interleaving
frankenstein merge  <repos...> -o <dir> [flags]   # build + auto-verify
frankenstein verify <monorepo>                    # re-check
```

- `--layout packages` — nest project dirs under `packages/` (default: root).
- `--as name=path` — per-repo prefix override.
- `--manifest` — record repo → prefix → tip hash for reproducibility.
- Sources are read-only, always.

## Layout of projects

Default: project dirs at monorepo root, inheriting repo names
(`pi-move/`, `pi-secrets/`, …). Prefixes are just strings; the pipeline
logic is layout-agnostic.

## Module structure

```
src/
  model.ts    # RepoSpec, PlannedCommit, Plan — shared vocabulary
  collect.ts  # read each repo's chain: hash, tree, metadata, parent
  order.ts    # k-way merge, tie-break, monotonicity guard (pure logic)
  replay.ts   # tree transplant via plumbing
  verify.ts   # final tree equality + order audit
  git.ts      # thin plumbing wrapper, temp-index aware
  cli.ts      # arg parsing, command dispatch
test/
```

Dependency direction: `cli → order/verify → collect/replay → git`;
`model` imported by all, imports nothing.

## Tradeoffs on the record

- **Frozen-snapshot illusion**: intermediate monorepo states show other
  projects at their most recent commit, not their true real-time state.
  Inherent to linearization; document in README.
- Original commit hashes die (inherent to any rewrite).
- Branches, tags, remotes evicted in v1; only `main`.

## v1 boundaries

Single-author inputs OK; linear `main`s only; no clamping of out-of-order
timestamps (hard error instead). Relaxations deferred to v2.
