import { existsSync, mkdirSync, rmdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { getLockPath } from "./resolve.ts";

const LOCK_TIMEOUT_MS = 10_000;
const POLL_INTERVAL_MS = 50;

export async function withBoardLock<T>(
  fn: () => T | Promise<T>,
  from?: string,
): Promise<T> {
  const lockDir = getLockPath(from); // e.g., .kairo/board.json.lock
  const pidFile = join(lockDir, "pid");
  const deadline = Date.now() + LOCK_TIMEOUT_MS;

  // Acquire lock using mkdir (atomic on all filesystems)
  while (true) {
    try {
      mkdirSync(lockDir);
      // Write our PID for stale lock detection
      writeFileSync(pidFile, process.pid.toString());
      break;
    } catch (err: unknown) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
    }

    // Check for stale lock
    try {
      const ownerPid = parseInt(readFileSync(pidFile, "utf-8"), 10);
      if (!isNaN(ownerPid) && !isProcessAlive(ownerPid)) {
        // Stale lock — remove and retry
        try { rmdirSync(lockDir, { recursive: true } as any); } catch {}
        continue;
      }
    } catch {
      // PID file may not exist yet or lock was just released
    }

    if (Date.now() > deadline) {
      console.error(`Lock acquisition timed out after ${LOCK_TIMEOUT_MS}ms.`);
      console.error(`Lock dir: ${lockDir}`);
      console.error("If no other kairo process is running, remove it manually.");
      process.exit(1);
    }

    await Bun.sleep(POLL_INTERVAL_MS);
  }

  try {
    return await fn();
  } finally {
    try {
      rmdirSync(lockDir, { recursive: true } as any);
    } catch {
      // Already cleaned up
    }
  }
}

function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}
