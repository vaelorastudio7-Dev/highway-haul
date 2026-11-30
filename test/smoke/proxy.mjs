// A permissive stand-in object: any property read gives another stand-in, calls return themselves, and
// arithmetic on it yields 0. It lets us execute game code paths without a GPU. It does NOT validate
// Three.js API usage - only that our own code runs (no undefined variables, bad `this`, typos).
export function makeProxy(label = 'stub') {
  const store = new Map();
  const target = function () {};
  const p = new Proxy(target, {
    get(_, k) {
      if (k === Symbol.toPrimitive) return () => 0;
      if (k === 'then') return undefined;
      if (typeof k === 'symbol') return undefined;
      if (store.has(k)) return store.get(k);
      if (k === 'count' || k === 'length') return 0;
      const child = makeProxy(`${label}.${k}`);
      store.set(k, child);
      return child;
    },
    set(_, k, v) {
      store.set(k, v);
      return true;
    },
    apply() {
      return p;
    },
    construct() {
      return p;
    },
  });
  return p;
}
