/** One timestamped line to stdout, which launchd writes to the log file. Never pass secrets. */
export const log = (line: string) => console.log(`${new Date().toISOString()} ${line}`);
