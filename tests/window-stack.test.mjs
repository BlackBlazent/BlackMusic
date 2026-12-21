import assert from "node:assert/strict";
import { registerWindow, raiseWindow, unregisterWindow, isTopWindow, openWindowCount } from "../.build/windowStack.mjs";

const a = registerWindow(), b = registerWindow(), c = registerWindow();
assert.ok(a.z < b.z && b.z < c.z, "each new window gets a higher stacking index");
assert.ok(isTopWindow(c.id) && !isTopWindow(a.id));
const za = raiseWindow(a.id);                       // clicking a window brings it to the front…
assert.ok(za > c.z && isTopWindow(a.id) && !isTopWindow(c.id));
assert.equal(openWindowCount(), 3);                 // …and the others stay open behind it
unregisterWindow(a.id);                             // closing the top one hands the front to the next
assert.ok(isTopWindow(c.id) && openWindowCount() === 2);
unregisterWindow(b.id); unregisterWindow(c.id);
assert.equal(openWindowCount(), 0);
console.log("✓ window-stack.test.mjs — central stacking order (§8.13)");
