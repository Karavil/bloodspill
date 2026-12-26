import { spawnSync } from "node:child_process";

/** Stands in for the module that Pi gives to extensions. */
export const createLocalBashOperations = () => ({
  async exec(command, cwd, { onData }) {
    const { status, stdout } = spawnSync("bash", ["-c", command], { cwd });
    onData(stdout);
    return { exitCode: status };
  },
});
