import { describe, expect, it } from 'vitest';
import { engineering } from './measure';

const eng = (v: number, unit: string) => {
  const r = engineering(v, unit);
  return `${r.num} ${r.unit}`;
};

describe('engineering notation for the inspector', () => {
  it('picks the prefix that leaves 1 to 3 figures before the point, with three decimals', () => {
    expect(eng(0.01234, 'm')).toBe('12.340 mm');
    expect(eng(1.5, 'm/s')).toBe('1.500 m/s');
    expect(eng(-2500, 'N')).toBe('-2.500 kN');
    expect(eng(3.2e6, 'J')).toBe('3.200 MJ');
    expect(eng(4.2e-5, 'N·m')).toBe('42.000 µN·m');
    expect(eng(999, 'N·s')).toBe('999.000 N·s');
    expect(eng(1000, 'N·m·s')).toBe('1.000 kN·m·s');
  });

  it('moves to the next prefix when rounding reaches 1000', () => {
    expect(eng(999.9996, 'N')).toBe('1.000 kN');
    expect(eng(-0.9999996, 'm')).toBe('-1.000 m');
  });

  it('rescales a unit that is already prefixed', () => {
    expect(eng(0.0042, 'mm')).toBe('4.200 µm');
    expect(eng(1500, 'mm')).toBe('1.500 m');
  });

  it('reads round-off as zero in the base unit, never -0', () => {
    expect(eng(0, 'm')).toBe('0.000 m');
    expect(eng(-1e-14, 'm/s')).toBe('0.000 m/s');
    expect(eng(-1e-14, 'mm')).toBe('0.000 m');
  });

  it('keeps units that take no prefix, giving up decimals instead', () => {
    expect(eng(45.5, '°')).toBe('45.500 °');
    expect(eng(-12345.678, '°')).toBe('-12345.7 °');
    expect(eng(3000, 'rpm')).toBe('3000.00 rpm');
    expect(eng(-0.0001, '°/s')).toBe('0.000 °/s');
    expect(eng(2.5e9, '°')).toBe('2.50e+9 °');
  });

  it('never writes more than 8 characters', () => {
    for (const unit of ['m', 'mm', 'N·m', '°', 'rpm'])
      for (let e = -12; e <= 16; e += 0.37)
        for (const sign of [1, -1]) expect(engineering(sign * 10 ** e, unit).num.length).toBeLessThanOrEqual(8);
  });

  it('shows a dash for what cannot be worked out', () => {
    expect(engineering(NaN, 'N')).toEqual({ num: '–', unit: 'N' });
  });
});
