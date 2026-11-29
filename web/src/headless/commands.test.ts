import { describe, expect, test } from 'vitest';
import { unpackPackage as readPackage } from '../mechanics/run/package';
import { presets } from '../ui/presets';
import { type CommandIO, packageSettings, runCommand, USAGE } from './commands';

/** A command's input and output in memory. */
function memory(files: Record<string, string> = {}) {
  const written = new Map<string, Uint8Array>();
  const io: CommandIO & { stdout: string; stderr: string; served: number } = {
    stdout: '',
    stderr: '',
    served: 0,
    readText: async (p) => files[p] ?? Promise.reject(new Error(`no ${p}`)),
    readBytes: async (p) => written.get(p) ?? Promise.reject(new Error(`no ${p}`)),
    writeBytes: async (p, d) => void written.set(p, d),
    out: (t) => (io.stdout += t),
    err: (t) => (io.stderr += t),
    serve: async () => void io.served++,
  };
  return { io, written };
}

describe('the headless commands', () => {
  test('the examples, an example’s design, serving, and the usage for anything else', async () => {
    const { io } = memory();
    expect(await runCommand('examples', [], io)).toBe(0);
    expect(io.stdout.split('\n')[0]).toBe(presets[0].name);
    io.stdout = '';
    await runCommand('design', [presets[0].name], io);
    expect(JSON.parse(io.stdout).points.length).toBeGreaterThan(0);
    await expect(runCommand('design', ['nothing'], io)).rejects.toThrow('no example named nothing');
    await runCommand('serve', [], io);
    expect(io.served).toBe(1);
    expect(await runCommand('fly', [], io)).toBe(2);
    expect(await runCommand(undefined, [], io)).toBe(2);
    expect(io.stderr).toContain(USAGE);
  });

  test('exports an example, by its name or part of it, with the flags given', async () => {
    const { io, written } = memory();
    await runCommand('export', ['--example', 'pendulum to swing', 'out.llpkg', '--integrator', 'rk45', '--friction', 'on', '--gravity', '3'], io);
    const pkg = await readPackage(written.get('out.llpkg')!);
    expect(pkg.settings).toMatchObject({ integrator: 'rk45', gravity: 3, friction: { enabled: true } });
    expect(io.stderr).toMatch(/^wrote out\.llpkg: \d+ KB, fingerprint/);
    await expect(runCommand('export', ['--example', 'nope', 'x.llpkg'], io)).rejects.toThrow('no example named nope');
    await expect(runCommand('export', ['--example', 'pendulum to swing'], io)).rejects.toThrow('give the package file');
    await expect(runCommand('export', [], io)).rejects.toThrow('give a design or project file');
    await expect(runCommand('export', ['--example', 'pendulum to swing', 'x', '--integrator', 'magic'], io)).rejects.toThrow('no integrator magic');
  });

  test('exports a project with the settings it was saved with, a design file with the defaults', async () => {
    const design = presets.find((p) => p.name.startsWith('Pendulum to swing'))!.build();
    const project = { format: 'linkage-lab-project', version: 1, savedAt: '', design, controls: { gravity: false, damping: '0.2', integrator: 'verlet', friction: true, fpin: '0.1' } };
    const { io, written } = memory({ 'p.json': JSON.stringify(project), 'd.json': JSON.stringify(design), 'bad.json': '{"hello": 1}' });
    await runCommand('export', ['p.json', 'p.llpkg'], io);
    expect((await readPackage(written.get('p.llpkg')!)).settings).toMatchObject({ gravity: 0, damping: 0.2, integrator: 'verlet', friction: { enabled: true, pin: 0.1 } });
    await runCommand('export', ['d.json', 'd.llpkg'], io);
    expect((await readPackage(written.get('d.llpkg')!)).settings).toMatchObject({ gravity: 9.81, integrator: 'rk4', friction: { enabled: false } });
    await expect(runCommand('export', ['bad.json', 'x.llpkg'], io)).rejects.toThrow('bad.json is not a Linkage Lab design or project');
  });

  test('a saved control that is not a number falls back to the default', () => {
    const s = packageSettings({ controls: { 'step-size': 'fast', tolerance: '1e-7' } } as never, ['--damping', '0.5']);
    expect([s.step, s.tolerance, s.damping]).toEqual([0.001, 1e-7, 0.5]);
  });
});
