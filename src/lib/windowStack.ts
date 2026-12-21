/**
 * 3.1.0 (Part VIII §8.13) — popup / window hierarchy. Floating windows stack by last interaction (click one and it comes to the front);
 * Escape closes only the TOPMOST. Layers above (modals, popovers, screensaver) keep their fixed order through the Overlay layer z-indexes,
 * so a window can never cover a modal that was opened after it.
 */
let counter = 0;
let zTop = 10;
const stack: number[] = [];

export function registerWindow(): { id: number; z: number } {
  const id = ++counter;
  stack.push(id);
  return { id, z: ++zTop };
}
export function raiseWindow(id: number): number {
  const i = stack.indexOf(id);
  if (i !== -1) { stack.splice(i, 1); stack.push(id); }
  return ++zTop;
}
export function unregisterWindow(id: number): void {
  const i = stack.indexOf(id);
  if (i !== -1) stack.splice(i, 1);
}
export const isTopWindow = (id: number): boolean => stack[stack.length - 1] === id;
export const openWindowCount = (): number => stack.length;
