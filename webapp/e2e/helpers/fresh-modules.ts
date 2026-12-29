/**
 * Takes the app's modules matching `pattern` out of the module cache, so a
 * spec gets them as a page that has just loaded has them. The specs of a
 * worker share that cache, and what is loaded already keeps the modules it
 * has. So call what comes back when the test ends: it puts the old ones back
 * and drops what was loaded in between.
 */
export function freshModules(pattern: RegExp): () => void {
  const app = () => Object.keys(require.cache).filter((id) => /[\\/]webapp[\\/]src[\\/]/.test(id));
  const before = new Map(app().map((id) => [id, require.cache[id]]));
  for (const id of before.keys()) if (pattern.test(id)) delete require.cache[id];
  return () => {
    for (const id of app()) delete require.cache[id];
    for (const [id, loaded] of before) require.cache[id] = loaded;
  };
}
