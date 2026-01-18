import { spawn } from "child_process";
import path from "path";
import { config } from "../../env";

export type PythonRunResult = {
  code: number;
  stdout: string;
  stderr: string;
  command: string;
};

export async function runPythonScript(opts: {
  scriptPath: string;
  args: string[];
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  timeoutMs?: number;
}): Promise<PythonRunResult> {
  const pythonBin = config.pythonBin;
  const scriptAbs = path.resolve(opts.cwd || process.cwd(), opts.scriptPath);
  const args = [scriptAbs, ...opts.args];
  const command = `${pythonBin} ${args.map((a) => JSON.stringify(a)).join(" ")}`;

  return await new Promise((resolve, reject) => {
    const child = spawn(pythonBin, args, {
      cwd: opts.cwd || process.cwd(),
      env: { ...process.env, ...opts.env },
      stdio: ["ignore", "pipe", "pipe"],
    });

    let stdout = "";
    let stderr = "";

    const timeout = opts.timeoutMs
      ? setTimeout(() => {
          child.kill("SIGKILL");
        }, opts.timeoutMs)
      : null;

    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");

    child.stdout.on("data", (d) => {
      stdout += String(d);
    });
    child.stderr.on("data", (d) => {
      stderr += String(d);
    });

    child.on("error", (err) => {
      if (timeout) clearTimeout(timeout);
      reject(err);
    });

    child.on("close", (code) => {
      if (timeout) clearTimeout(timeout);
      resolve({ code: code ?? -1, stdout, stderr, command });
    });
  });
}
