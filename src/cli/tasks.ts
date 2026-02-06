import { readBoard, getAvailableTasks } from "../board/board.ts";

export async function tasksCommand(args: string[]) {
  const json = args.includes("--json");
  const board = await readBoard();
  const available = getAvailableTasks(board);

  if (json) {
    console.log(JSON.stringify(available, null, 2));
    return;
  }

  if (available.length === 0) {
    console.log("No tasks available.");
    return;
  }

  console.log(`Available tasks (${available.length}):\n`);
  for (const task of available) {
    console.log(`  ${task.id}  ${task.title}`);
    if (task.dependencies.length > 0) {
      console.log(`         depends on: ${task.dependencies.join(", ")}`);
    }
  }
}
