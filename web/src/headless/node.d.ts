// The few Node APIs the headless entry uses, declared here rather than with @types/node, whose
// globals (timers returning objects, `process`) would change the browser code's types too.

declare module 'node:fs/promises' {
  export function readFile(path: string): Promise<Uint8Array>;
  export function readFile(path: string, encoding: 'utf8'): Promise<string>;
  export function writeFile(path: string, data: Uint8Array | string): Promise<void>;
  export function mkdir(path: string, options?: { recursive?: boolean }): Promise<string | undefined>;
}

declare module 'node:path' {
  export function resolve(...paths: string[]): string;
}

declare module 'node:url' {
  export function pathToFileURL(path: string): URL;
}

declare module 'node:process' {
  const process: {
    argv: string[];
    env: Record<string, string | undefined>;
    stdin: AsyncIterable<Uint8Array>;
    stdout: { write(chunk: Uint8Array | string): boolean };
    stderr: { write(chunk: string): boolean };
    exitCode: number | undefined;
  };
  export default process;
}

declare module 'node:child_process' {
  interface Child {
    stdout: { on(event: 'data', f: (chunk: Uint8Array) => void): void };
    stderr: { on(event: 'data', f: (chunk: Uint8Array) => void): void };
    kill(signal?: string): boolean;
  }
  export function spawn(command: string, args: string[], options?: { cwd?: string }): Child;
}

declare module 'node:fs' {
  export function existsSync(path: string): boolean;
  export function readFileSync(path: string | URL, encoding: 'utf8'): string;
  export function mkdirSync(path: string, options?: { recursive?: boolean }): void;
  export function cpSync(from: string, to: string, options?: { recursive?: boolean }): void;
}

declare module 'node:buffer' {
  export class Buffer extends Uint8Array {
    static from(s: string | Uint8Array): Buffer;
    static alloc(n: number): Buffer;
  }
}
