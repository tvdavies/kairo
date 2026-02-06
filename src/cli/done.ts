import { withBoard } from "../board/board.ts";
import { getKairoDir } from "../board/resolve.ts";
import { getRepoRoot } from "../git/exec.ts";
import { mergeWorktree, removeWorktree } from "../git/worktree.ts";

export async function doneCommand(args: string[]) {
  const messageIdx = args.indexOf("--message");
  const message = messageIdx !== -1 ? args[messageIdx + 1] : undefined;
  const agentId = process.env.KAIRO_AGENT_ID ?? `agent-${process.pid}`;
  const kairoDir = getKairoDir();

  const result = await withBoard(async (board) => {
    const task = board.tasks.find(
      (t) => t.column === "in-progress" && t.agent === agentId,
    );

    if (!task) {
      return { error: `No in-progress task found for agent ${agentId}` };
    }

    const repoRoot = await getRepoRoot();

    // Merge worktree into integration branch
    if (task.worktree && task.branch) {
      const mergeResult = await mergeWorktree(
        task.worktree,
        task.branch,
        board.integrationBranch,
        repoRoot,
        kairoDir,
      );

      if (!mergeResult.success) {
        task.column = "failed";
        task.completedAt = new Date().toISOString();
        return { error: `Merge conflict: ${mergeResult.error}`, taskId: task.id };
      }

      // Clean up worktree
      await removeWorktree(task.worktree, task.branch, repoRoot);
    }

    task.column = "done";
    task.completedAt = new Date().toISOString();
    task.worktree = null;

    return { taskId: task.id, title: task.title };
  });

  if (result.error) {
    console.error(result.error);
    process.exit(1);
  }

  console.log(`Completed task: ${result.taskId} — ${result.title}`);
}
