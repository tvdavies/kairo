import { withBoard } from "../board/board.ts";
import { getRepoRoot } from "../git/exec.ts";
import { removeWorktree } from "../git/worktree.ts";

export async function failCommand(args: string[]) {
  const reasonIdx = args.indexOf("--reason");
  const reason = reasonIdx !== -1 ? args[reasonIdx + 1] : "unknown";
  const agentId = process.env.KAIRO_AGENT_ID ?? `agent-${process.pid}`;

  const result = await withBoard(async (board) => {
    const task = board.tasks.find(
      (t) => t.column === "in-progress" && t.agent === agentId,
    );

    if (!task) {
      return { error: `No in-progress task found for agent ${agentId}` };
    }

    const repoRoot = await getRepoRoot();

    // Clean up worktree without merging
    if (task.worktree && task.branch) {
      await removeWorktree(task.worktree, task.branch, repoRoot);
    }

    task.column = "failed";
    task.completedAt = new Date().toISOString();
    task.agent = null;
    task.worktree = null;
    task.branch = null;

    return { taskId: task.id, title: task.title };
  });

  if (result.error) {
    console.error(result.error);
    process.exit(1);
  }

  console.log(`Failed task: ${result.taskId} — ${result.title} (reason: ${reason})`);
}
