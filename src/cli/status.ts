import { readBoard } from "../board/board.ts";
import type { Column } from "../types.ts";

const COLUMN_LABELS: Record<Column, string> = {
  "backlog": "Backlog",
  "in-progress": "In Progress",
  "done": "Done",
  "failed": "Failed",
};

export async function statusCommand() {
  const board = await readBoard();

  console.log(`\n  ${board.project} — kairo board\n`);

  for (const col of board.columns) {
    const tasks = board.tasks.filter((t) => t.column === col);
    const label = COLUMN_LABELS[col] ?? col;

    console.log(`  ${label} (${tasks.length})`);
    console.log(`  ${"─".repeat(40)}`);

    if (tasks.length === 0) {
      console.log(`    (empty)`);
    } else {
      for (const task of tasks) {
        let line = `    ${task.id}  ${task.title}`;
        if (task.agent) line += `  [${task.agent}]`;
        console.log(line);
      }
    }
    console.log();
  }

  const done = board.tasks.filter((t) => t.column === "done").length;
  const total = board.tasks.length;
  const inProgress = board.tasks.filter((t) => t.column === "in-progress").length;
  console.log(`  Progress: ${done}/${total} done, ${inProgress} in progress\n`);
}
