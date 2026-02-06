import { existsSync } from "node:fs";
import { join } from "node:path";
import { branchExists, gitExec, hasUncommittedChanges } from "./exec.ts";

export async function createWorktree(
  kairoDir: string,
  taskId: string,
  integrationBranch: string,
  repoRoot: string,
): Promise<{ worktreePath: string; branchName: string }> {
  const worktreePath = join(kairoDir, "worktrees", taskId);
  const branchName = `kairo/${taskId}`;

  // If branch already exists (resumed task), use it
  if (await branchExists(branchName, repoRoot)) {
    if (existsSync(worktreePath)) {
      return { worktreePath, branchName };
    }
    await gitExec(["worktree", "add", worktreePath, branchName], repoRoot);
  } else {
    await gitExec(
      ["worktree", "add", worktreePath, "-b", branchName, integrationBranch],
      repoRoot,
    );
  }

  return { worktreePath, branchName };
}

export async function removeWorktree(
  worktreePath: string,
  branchName: string,
  repoRoot: string,
): Promise<void> {
  if (existsSync(worktreePath)) {
    await gitExec(["worktree", "remove", worktreePath, "--force"], repoRoot);
  }
  // Clean up branch
  if (await branchExists(branchName, repoRoot)) {
    try {
      await gitExec(["branch", "-D", branchName], repoRoot);
    } catch {
      // Branch may be checked out elsewhere
    }
  }
}

export async function mergeWorktree(
  worktreePath: string,
  branchName: string,
  integrationBranch: string,
  repoRoot: string,
  kairoDir: string,
): Promise<{ success: boolean; error?: string }> {
  // Safety net: commit any uncommitted changes in the worktree
  if (await hasUncommittedChanges(worktreePath)) {
    try {
      await gitExec(["add", "-A"], worktreePath);
      await gitExec(["commit", "-m", `[kairo] auto-commit for ${branchName}`], worktreePath);
    } catch {
      // May fail if nothing to commit after add
    }
  }

  // Ensure we have a dedicated integration worktree for merges
  const integrationWorktree = join(kairoDir, "integration");
  if (!existsSync(integrationWorktree)) {
    await gitExec(
      ["worktree", "add", integrationWorktree, integrationBranch],
      repoRoot,
    );
  }

  // Merge task branch into integration branch via the integration worktree
  try {
    await gitExec(
      ["merge", branchName, "--no-ff", "-m", `Merge ${branchName}`],
      integrationWorktree,
    );
    return { success: true };
  } catch (err) {
    // Abort the failed merge
    try {
      await gitExec(["merge", "--abort"], integrationWorktree);
    } catch {
      // May not be in merge state
    }
    return { success: false, error: String(err) };
  }
}

export async function parkWorktree(
  worktreePath: string,
  branchName: string,
): Promise<void> {
  if (!existsSync(worktreePath)) return;

  if (await hasUncommittedChanges(worktreePath)) {
    try {
      await gitExec(["add", "-A"], worktreePath);
      await gitExec(["commit", "-m", `[kairo-wip] parked ${branchName}`], worktreePath);
    } catch {
      // Nothing to commit
    }
  }
}

export async function ensureIntegrationBranch(
  integrationBranch: string,
  baseBranch: string,
  repoRoot: string,
): Promise<void> {
  if (!(await branchExists(integrationBranch, repoRoot))) {
    await gitExec(["branch", integrationBranch, baseBranch], repoRoot);
  }
}
