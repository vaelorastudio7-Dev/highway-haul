export async function resolve(specifier, context, next) {
  if (specifier === 'three') return { url: new URL('./three-stub.mjs', import.meta.url).href, shortCircuit: true };
  if (specifier === 'three/examples/jsm/utils/BufferGeometryUtils.js')
    return { url: new URL('./bgu-stub.mjs', import.meta.url).href, shortCircuit: true };
  return next(specifier, context);
}
