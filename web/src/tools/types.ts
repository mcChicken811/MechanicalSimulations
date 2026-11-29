/**
 * Names shared by the tools and the rest of the app: which tool is in use, and what a part being
 * drawn will mesh with.
 *
 * @module
 */
import type { Vec } from '../render/render';

/** The tools, by name: the left toolbar's buttons and their keys. */
export type ToolName = 'select' | 'initial' | 'dimension' | 'bar' | 'rack' | 'spring' | 'gear' | 'wheel' | 'propeller' | 'mass' | 'lockGear' | 'motor' | 'lever' | 'pid' | 'join' | 'pin' | 'slider' | 'free' | 'delete' | 'chip' | 'wire';

/** The parts drawn by dragging (or clicking twice). */
export type DrawingKind = 'bar' | 'rack' | 'spring' | 'gear' | 'wheel' | 'propeller';

/** What a part being drawn will mesh with, and where. */
export type MeshTarget = { gear?: number; rack?: number; at: Vec; side?: 1 | -1 };
