/**
 * Small DOM helpers shared by the panels.
 *
 * @module
 */

/** The page's element matching a selector, which must exist. */
export const $ = <T extends HTMLElement>(sel: string) => document.querySelector(sel) as T;

/** Text made safe to put in HTML. */
export const esc = (t: string) => t.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
