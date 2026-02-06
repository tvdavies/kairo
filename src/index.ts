#!/usr/bin/env bun

const [, , command, ...args] = process.argv;

const HELP = `
  kairo — AI agent task orchestrator

  Usage:
    kairo init <plan-file>    Decompose a plan into tasks, bootstrap .kairo/
    kairo run [--agents N]    Start agents and web dashboard
    kairo tasks [--json]      List available tasks
    kairo pull                Claim the next available task
    kairo done [--message M]  Mark current task as complete
    kairo fail [--reason R]   Mark current task as failed
    kairo status              Print board summary

  Environment:
    KAIRO_AGENT_ID            Agent identifier (set automatically by supervisor)
`;

async function main() {
  switch (command) {
    case "init": {
      const { initCommand } = await import("./cli/init.ts");
      await initCommand(args);
      break;
    }
    case "run": {
      const { runCommand } = await import("./cli/run.ts");
      await runCommand(args);
      break;
    }
    case "tasks": {
      const { tasksCommand } = await import("./cli/tasks.ts");
      await tasksCommand(args);
      break;
    }
    case "pull": {
      const { pullCommand } = await import("./cli/pull.ts");
      await pullCommand();
      break;
    }
    case "done": {
      const { doneCommand } = await import("./cli/done.ts");
      await doneCommand(args);
      break;
    }
    case "fail": {
      const { failCommand } = await import("./cli/fail.ts");
      await failCommand(args);
      break;
    }
    case "status": {
      const { statusCommand } = await import("./cli/status.ts");
      await statusCommand();
      break;
    }
    case "help":
    case "--help":
    case "-h":
    case undefined: {
      console.log(HELP);
      break;
    }
    default: {
      console.error(`Unknown command: ${command}`);
      console.log(HELP);
      process.exit(1);
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
