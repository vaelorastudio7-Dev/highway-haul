# Optional CC0 photo textures

Drop seamless (tileable) photographs here and rebuild / restart `npm run dev`. Anything missing keeps its
procedural stand-in, so you can add files one at a time.

## Ground  (`src/assets/textures/ground/`)
| file name (jpg, png or webp) | content                              | suggested size |
|------------------------------|--------------------------------------|----------------|
| `grass.*`                    | short meadow grass, top-down         | 1024 (2048 Ultra) |
| `soil.*`                     | dry soil / dirt / forest-floor litter| 1024 |
| `rock.*`                     | rock face or rocky ground            | 1024 |
| `gravel.*`                   | gravel / crushed stone               | 1024 |

Only the **albedo/colour** map is needed. The game converts each photo to a detail layer (lighting removed,
contrast normalised) and takes the colour from the terrain palette, so the sunset grade is unaffected.
Use CC0 sources (e.g. Poly Haven, ambientCG) so no attribution is required.
