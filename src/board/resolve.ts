import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

const KAIRO_DIR = ".kairo";
const BOARD_FILE = "board.json";

export function findKairoDir(from?: string): string | null {
  let dir = resolve(from ?? process.cwd());
  const root = resolve("/");

  while (true) {
    const candidate = join(dir, KAIRO_DIR);
    if (existsSync(candidate)) return candidate;
    if (dir === root) return null;
    dir = dirname(dir);
  }
}

export function getKairoDir(from?: string): string {
  const dir = findKairoDir(from);
  if (!dir) {
    console.error("Not a kairo project (no .kairo/ directory found). Run 'kairo init' first.");
    process.exit(1);
  }
  return dir;
}

export function getBoardPath(from?: string): string {
  return join(getKairoDir(from), BOARD_FILE);
}

export function getLockPath(from?: string): string {
  return join(getKairoDir(from), `${BOARD_FILE}.lock`);
}
