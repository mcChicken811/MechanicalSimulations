// The few Node APIs the headless entry uses, declared here rather than with @types/node, whose
// globals (timers returning objects, `process`) would change the browser code's types too.

declare module 'node:fs/promises' {
  export function readFile(path: string): Promise<Uint8Array>;
  export function readFile(path: string, encoding: 'utf8'): Promise<string>;
  export function writeFile(path: string, data: Uint8Array | string): Promise<void>;
}

declare module 'node:process' {
  const process: {
    argv: string[];
    stdin: AsyncIterable<Uint8Array>;
    stdout: { write(chunk: Uint8Array | string): boolean };
    stderr: { write(chunk: string): boolean };
    exitCode: number | undefined;
  };
  export default process;
}
