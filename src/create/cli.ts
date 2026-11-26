// Argument parsing shared by `t3-linear-task` and `t3-linear-epic`.

/** Splits `"positional" --flag value --switch` into the positional words and the flags. */
export const parse = (argv: string[], valued: string[], switches: string[] = []) => {
  const words: string[] = [];
  const flags: Record<string, string | true> = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (!arg.startsWith("--")) {
      words.push(arg);
      continue;
    }
    const name = arg.slice(2);
    if (switches.includes(name)) flags[name] = true;
    else if (valued.includes(name) && argv[i + 1] !== undefined && !argv[i + 1]!.startsWith("--")) flags[name] = argv[++i]!;
    else throw new Error(`unknown or incomplete option ${arg}`);
  }
  return { words, flags };
};
