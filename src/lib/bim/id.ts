/** Collision-safe id generator that also works on non-secure (http) origins. */
export function uid(prefix = ""): string {
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID === "function") return prefix + c.randomUUID();
  return (
    prefix +
    Math.random().toString(36).slice(2) +
    Date.now().toString(36) +
    Math.random().toString(36).slice(2, 6)
  );
}
