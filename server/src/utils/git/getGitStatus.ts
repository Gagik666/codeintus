import { execFileSync } from "node:child_process";

export type GitStatus =
  | "modified"   // изменён (unstaged)
  | "added"      // staged новый файл
  | "deleted"    // удалён
  | "renamed"    // переименован
  | "untracked"  // не отслеживается
  | "conflicted" // конфликт слияния
  | "clean";     // без изменений

// Результат: map { "src/App.tsx": "modified" }
export type GitStatusMap = Record<string, GitStatus>;

// Разбор одной строки porcelain v1: "XY path"
const parseCode = (xy: string): GitStatus => {
  const x = xy[0]; // staged
  const y = xy[1]; // unstaged

  if (x === "?" && y === "?") return "untracked";
  if (x === "U" || y === "U" || (x === "A" && y === "A") || (x === "D" && y === "D"))
    return "conflicted";
  if (x === "R" || y === "R") return "renamed";
  if (x === "A") return "added";
  if (x === "D" || y === "D") return "deleted";
  if (x === "M" || y === "M") return "modified";

  return "clean";
};

export const getGitStatusMap = (rootDir: string): GitStatusMap => {
  try {
    // NUL-delimited porcelain preserves spaces, Unicode and literal arrows.
    const output = execFileSync("git", ["status", "--porcelain=v1", "-z", "-u"], {
      cwd: rootDir, encoding: "utf-8", windowsHide: true, stdio: ["ignore", "pipe", "ignore"],
    });
    const map: GitStatusMap = {};
    const records = output.split("\0");
    for (let i = 0; i < records.length; i++) {
      if (!records[i]) continue;
      const xy = records[i].slice(0, 2);
      const file = records[i].slice(3);
      if (/[RC]/.test(xy)) i++; // old path follows destination with -z
      const status = parseCode(xy);
      if (status !== "clean") map[file] = status;
    }
    return map;
  } catch {
    // Не git-репозиторий или git не установлен — возвращаем пустой map
    return {};
  }
};
