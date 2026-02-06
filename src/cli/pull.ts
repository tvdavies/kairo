import { withBoard, getAvailableTasks } from "../board/board.ts";
import { findKairoDir, getKairoDir } from "../board/resolve.ts";
import { getRepoRoot } from "../git/exec.ts";
import { createWorktree, ensureIntegrationBranch } from "../git/worktree.ts";

export async function pullCommand() {
  const kairoDir = getKairoDir();
  const agentId = process.env.KAIRO_AGENT_ID ?? `agent-${process.pid}`;

  const task = await withBoard(async (board) => {
    const available = getAvailableTasks(board);
    if (available.length === 0) return null;

    const task = available[0]!;
    const repoRoot = await getRepoRoot();

    // Ensure integration branch exists
    await ensureIntegrationBranch(board.integrationBranch, board.baseBranch, repoRoot);

    // Create worktree
    const { worktreePath, branchName } = await createWorktree(
      kairoDir,
      task.id,
      board.integrationBranch,
      repoRoot,
    );

    // Update task
    task.column = "in-progress";
    task.agent = agentId;
    task.worktree = worktreePath;
    task.branch = branchName;
    task.startedAt = new Date().toISOString();

    return { ...task };
  });

  if (!task) {
    console.log("No tasks available.");
    process.exit(0);
  }

  console.log(`Pulled task: ${task.id}`);
  console.log(`Title: ${task.title}`);
  console.log(`Worktree: ${task.worktree}`);
  console.log(`Branch: ${task.branch}`);
  console.log(`\nDescription:\n${task.description}`);
}
