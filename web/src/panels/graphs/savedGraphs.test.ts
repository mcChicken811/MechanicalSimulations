import { describe, expect, it } from 'vitest';
import { beamOf, unmeasured, validGraphs } from './savedGraphs';

const x = { kind: 'link', id: 2, key: 'xG', sym: 'x<sub>G</sub>', name: 'centre of mass, x', unit: 'm' };
const graph = { at: [0.5, -1], zoom: 170, width: 400, height: 300, collapsed: true, series: [x, { ...x, key: 'th', angle: true }] };

describe('the graph panels in a project file', () => {
  it('reads a good graph as it is, through JSON', () => {
    expect(validGraphs(JSON.parse(JSON.stringify([graph])))).toEqual([graph]);
    expect(validGraphs([{ at: [0, 0], zoom: 1, series: [x] }])).toEqual([{ at: [0, 0], zoom: 1, width: undefined, height: undefined, collapsed: false, series: [x] }]);
  });

  it('leaves out what is not a graph, and the rest stays', () => {
    const bad = [null, 3, {}, { ...graph, at: [0] }, { ...graph, at: [0, null] }, { ...graph, zoom: 0 }, { ...graph, zoom: 'x' }, { ...graph, series: [] }, { ...graph, series: 'x' }, ...[null, { ...x, kind: 'chip' }, { ...x, id: 1.5 }, { ...x, key: 4 }].map((s) => ({ ...graph, series: [s] }))];
    expect(validGraphs([...bad, graph])).toEqual([graph]);
    for (const v of [undefined, null, {}, 'graphs']) expect(validGraphs(v)).toEqual([]);
  });

  it('bounds sizes, quantities and panels, and keeps no markup but subscripts and superscripts', () => {
    const [g] = validGraphs([{ ...graph, width: 1e9, height: -1, series: [{ ...x, sym: 'F<sub>a</sub><img src=x onerror=alert(1)><b>', name: 5 }, x, x, x] }]);
    expect([g.width, g.height, g.series.length, g.series[0].name]).toEqual([4000, undefined, 3, '']);
    expect(g.series[0].sym).toBe('F<sub>a</sub>&lt;img src=x onerror=alert(1)>&lt;b>');
    expect(validGraphs(Array(80).fill(graph))).toHaveLength(50);
  });

  it('a quantity with no value yet; a bar’s diagram told from its key', () => {
    expect(unmeasured(validGraphs([graph])[0].series[1])).toMatchObject({ key: 'th', unit: 'm', angle: true });
    expect(unmeasured(validGraphs([graph])[0].series[0]).value(null as never)).toBeNaN();
    expect([beamOf({ ...x, key: 'B:M' } as never), beamOf(x as never), beamOf({ ...x, kind: 'gear', key: 'B:M' } as never)]).toEqual(['M', null, null]);
  });
});
