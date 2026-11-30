// Build-time list of optional CC0 ground photographs (src/assets/textures/ground/{grass,soil,rock,gravel}.*).
// Using import.meta.glob means a missing file costs nothing: no probing requests, no console errors.
const files = import.meta.glob('../assets/textures/ground/*.{jpg,jpeg,png,webp}', { eager: true, query: '?url', import: 'default' });

export const GROUND_PHOTOS = {};
for (const [path, url] of Object.entries(files)) {
  const name = path.split('/').pop().replace(/\.[^.]+$/, '').toLowerCase();
  GROUND_PHOTOS[name] = url;
}
