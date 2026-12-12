Cogitator Hololith — Blender 3D Assets (`public/models/`)

Generate all 5 Draco-compressed `.glb` models from the project root with Blender:
  blender --background --python scripts/generate_assets.py

Expected files:
  - hololith_table.glb           (Gothic octagonal hololith tactical table base)
  - landmark_terra.glb           (Holy Terra Imperial Aquila / Golden Throne)
  - landmark_cadia_intact.glb    (Fortress World Cadia — intact)
  - landmark_cadia_shattered.glb (Fortress World Cadia — shattered & drifting)
  - landmark_the_rock.glb        (The Rock — Dark Angels fortress-monastery)

If these `.glb` files are not yet generated, the Three.js scene automatically renders low-poly procedural fallback geometry so the application launches cleanly without errors.
