"""
Warhammer 40,000 Cogitator Hololith — Procedural Low-Poly 3D Asset Generator
Generates 5 Draco-compressed .glb models into `public/models/`.

Usage (from project root):
    blender --background --python scripts/generate_assets.py

Compatible with Blender 3.6 LTS and Blender 4.x.
"""

from __future__ import annotations

import math
import os
import random
from typing import Iterable, List, Optional, Tuple

import bmesh
import bpy
from mathutils import Euler, Matrix, Vector


SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
PROJECT_ROOT = os.path.dirname(SCRIPT_DIR)
OUTPUT_DIR = os.path.join(PROJECT_ROOT, "public", "models")


def clear_scene() -> None:
    """Remove all objects, meshes, and materials from the current Blender scene."""
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete(use_global=False)

    for collection in (bpy.data.meshes, bpy.data.materials, bpy.data.images):
        for item in list(collection):
            if item.users == 0:
                collection.remove(item)


def make_material(
    name: str,
    base_color: Tuple[float, float, float, float],
    metallic: float = 0.7,
    roughness: float = 0.4,
    emission_color: Optional[Tuple[float, float, float, float]] = None,
    emission_strength: float = 0.0,
) -> bpy.types.Material:
    """Create a Principled BSDF material compatible with Blender 3.6 and 4.x."""
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nodes = mat.node_tree.nodes
    bsdf = nodes.get("Principled BSDF")
    if bsdf is None:
        bsdf = nodes.new(type="ShaderNodeBsdfPrincipled")

    bsdf.inputs["Base Color"].default_value = base_color
    if "Metallic" in bsdf.inputs:
        bsdf.inputs["Metallic"].default_value = metallic
    if "Roughness" in bsdf.inputs:
        bsdf.inputs["Roughness"].default_value = roughness

    if emission_color is not None and emission_strength > 0.0:
        if "Emission Color" in bsdf.inputs:
            bsdf.inputs["Emission Color"].default_value = emission_color
        elif "Emission" in bsdf.inputs:
            bsdf.inputs["Emission"].default_value = emission_color
        if "Emission Strength" in bsdf.inputs:
            bsdf.inputs["Emission Strength"].default_value = emission_strength

    return mat


def create_object_from_bmesh(
    name: str,
    bm: bmesh.types.BMesh,
    material: bpy.types.Material,
    location: Tuple[float, float, float] = (0.0, 0.0, 0.0),
    rotation_euler: Tuple[float, float, float] = (0.0, 0.0, 0.0),
) -> bpy.types.Object:
    """Convert a BMesh into a Blender scene object with clean normals and material."""
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(f"{name}_Mesh")
    bm.to_mesh(mesh)
    bm.free()

    obj = bpy.data.objects.new(name, mesh)
    obj.location = location
    obj.rotation_euler = Euler(rotation_euler, "XYZ")
    obj.data.materials.append(material)
    bpy.context.collection.objects.link(obj)
    return obj


def add_torus_bmesh(
    bm: bmesh.types.BMesh,
    major_radius: float,
    minor_radius: float,
    major_segments: int = 32,
    minor_segments: int = 8,
    z_offset: float = 0.0,
) -> None:
    """Append a low-poly torus ring lying in the XY plane (Z-up in Blender)."""
    rings: List[List[bmesh.types.BMVert]] = []
    for i in range(major_segments):
        theta = (i / major_segments) * math.tau
        cos_t = math.cos(theta)
        sin_t = math.sin(theta)
        ring: List[bmesh.types.BMVert] = []
        for j in range(minor_segments):
            phi = (j / minor_segments) * math.tau
            r = major_radius + minor_radius * math.cos(phi)
            x = r * cos_t
            y = r * sin_t
            z = z_offset + minor_radius * math.sin(phi)
            ring.append(bm.verts.new((x, y, z)))
        rings.append(ring)

    for i in range(major_segments):
        next_i = (i + 1) % major_segments
        for j in range(minor_segments):
            next_j = (j + 1) % minor_segments
            v0 = rings[i][j]
            v1 = rings[next_i][j]
            v2 = rings[next_i][next_j]
            v3 = rings[i][next_j]
            bm.faces.new((v0, v1, v2, v3))


def add_annulus_extruded(
    bm: bmesh.types.BMesh,
    inner_r: float,
    outer_r: float,
    z_bottom: float,
    z_top: float,
    segments: int = 8,
    twist_rad: float = 0.0,
) -> None:
    """Append a hollow octagonal/polygonal ring prism between z_bottom and z_top."""
    bot_in: List[bmesh.types.BMVert] = []
    bot_out: List[bmesh.types.BMVert] = []
    top_in: List[bmesh.types.BMVert] = []
    top_out: List[bmesh.types.BMVert] = []

    for i in range(segments):
        angle = (i / segments) * math.tau + twist_rad
        c, s = math.cos(angle), math.sin(angle)
        bot_in.append(bm.verts.new((c * inner_r, s * inner_r, z_bottom)))
        bot_out.append(bm.verts.new((c * outer_r, s * outer_r, z_bottom)))
        top_in.append(bm.verts.new((c * inner_r, s * inner_r, z_top)))
        top_out.append(bm.verts.new((c * outer_r, s * outer_r, z_top)))

    for i in range(segments):
        ni = (i + 1) % segments
        # Top & Bottom caps
        bm.faces.new((top_in[i], top_out[i], top_out[ni], top_in[ni]))
        bm.faces.new((bot_in[ni], bot_out[ni], bot_out[i], bot_in[i]))
        # Outer & Inner walls
        bm.faces.new((bot_out[i], bot_out[ni], top_out[ni], top_out[i]))
        bm.faces.new((top_in[i], top_in[ni], bot_in[ni], bot_in[i]))


def export_selected_glb(objects: Iterable[bpy.types.Object], filepath: str) -> None:
    """Export the provided objects as a Draco-compressed binary .glb file."""
    os.makedirs(os.path.dirname(filepath), exist_ok=True)
    bpy.ops.object.select_all(action="DESELECT")
    for obj in objects:
        obj.select_set(True)

    bpy.ops.export_scene.gltf(
        filepath=filepath,
        export_format="GLB",
        use_selection=True,
        export_yup=True,
        export_apply=True,
        export_materials="EXPORT",
        export_draco_mesh_compression_enable=True,
        export_draco_mesh_compression_level=6,
        export_draco_position_quantization=14,
        export_draco_normal_quantization=10,
    )
    print(f"[HOLOLITH ASSETS] Exported: {filepath}")


# ---------------------------------------------------------------------------
# 1. hololith_table.glb — Gothic Octagonal Tactical Hololith Table
# ---------------------------------------------------------------------------
def build_hololith_table() -> None:
    clear_scene()
    objs: List[bpy.types.Object] = []

    mat_obsidian = make_material(
        "Mat_ObsidianIron", (0.04, 0.05, 0.06, 1.0), metallic=0.82, roughness=0.45
    )
    mat_gold = make_material(
        "Mat_ImperialGold", (0.77, 0.63, 0.35, 1.0), metallic=0.92, roughness=0.28
    )
    mat_glow_outer = make_material(
        "Mat_HololithGlow_Outer",
        (0.20, 1.0, 0.60, 1.0),
        metallic=0.1,
        roughness=0.2,
        emission_color=(0.20, 1.0, 0.60, 1.0),
        emission_strength=3.5,
    )
    mat_glow_inner = make_material(
        "Mat_HololithGlow_Inner",
        (0.92, 0.76, 0.42, 1.0),
        metallic=0.1,
        roughness=0.2,
        emission_color=(0.92, 0.76, 0.42, 1.0),
        emission_strength=3.2,
    )

    # Note: Normalized around radius ~90 world units (scale=1.0 in Three.js or auto-fitted)
    # Main octagonal gothic stepped rim & pedestal well
    bm_frame = bmesh.new()
    oct_twist = math.pi / 8.0
    add_annulus_extruded(bm_frame, 75.0, 91.0, -3.5, 0.2, segments=8, twist_rad=oct_twist)
    add_annulus_extruded(bm_frame, 68.0, 82.0, -6.5, -3.5, segments=8, twist_rad=oct_twist)
    add_annulus_extruded(bm_frame, 58.0, 72.0, -9.5, -6.5, segments=16, twist_rad=0.0)
    # Recessed dark base floor
    bmesh.ops.create_cone(
        bm_frame,
        cap_ends=True,
        cap_tris=False,
        segments=8,
        radius1=76.0,
        radius2=76.0,
        depth=1.4,
        matrix=Matrix.Translation((0.0, 0.0, -4.6)) @ Matrix.Rotation(oct_twist, 4, "Z"),
    )
    objs.append(create_object_from_bmesh("HololithFrame_Octagon", bm_frame, mat_obsidian))

    # Gold corner gothic buttresses, outer bevel trim, degree notches, and Mechanicus cog teeth
    bm_gold = bmesh.new()
    add_annulus_extruded(bm_gold, 88.2, 91.6, -0.3, 0.65, segments=8, twist_rad=oct_twist)
    add_annulus_extruded(bm_gold, 74.2, 76.2, -0.1, 0.55, segments=8, twist_rad=oct_twist)

    # 8 corner gothic buttress pylons
    for i in range(8):
        ang = (i / 8.0) * math.tau + oct_twist
        r = 86.5
        mat_p = (
            Matrix.Translation((math.cos(ang) * r, math.sin(ang) * r, -2.0))
            @ Matrix.Rotation(ang, 4, "Z")
        )
        bmesh.ops.create_cube(bm_gold, size=1.0, matrix=mat_p @ Matrix.Diagonal((7.5, 5.2, 9.2, 1.0)))

    # 36 outer degree calibration notches
    for i in range(36):
        ang = (i / 36.0) * math.tau
        r = 84.0
        is_major = i % 3 == 0
        mat_t = (
            Matrix.Translation((math.cos(ang) * r, math.sin(ang) * r, 0.55))
            @ Matrix.Rotation(ang, 4, "Z")
        )
        bmesh.ops.create_cube(
            bm_gold,
            size=1.0,
            matrix=mat_t @ Matrix.Diagonal((2.8 if is_major else 1.6, 0.75 if is_major else 0.45, 0.6, 1.0)),
        )

    # 24 Adeptus Mechanicus cog-gear teeth around outer lower rim
    for i in range(24):
        ang = (i / 24.0) * math.tau
        r = 92.5
        mat_g = (
            Matrix.Translation((math.cos(ang) * r, math.sin(ang) * r, -1.8))
            @ Matrix.Rotation(ang, 4, "Z")
        )
        bmesh.ops.create_cube(bm_gold, size=1.0, matrix=mat_g @ Matrix.Diagonal((3.2, 4.2, 2.2, 1.0)))

    objs.append(create_object_from_bmesh("HololithTrim_MechanicusGold", bm_gold, mat_gold))

    # Named audio-reactive emissive glow rings
    bm_glow_outer = bmesh.new()
    add_torus_bmesh(bm_glow_outer, major_radius=83.0, minor_radius=0.55, major_segments=64, minor_segments=8, z_offset=0.75)
    objs.append(create_object_from_bmesh("HololithGlowRing_Outer", bm_glow_outer, mat_glow_outer))

    bm_glow_inner = bmesh.new()
    add_torus_bmesh(bm_glow_inner, major_radius=71.0, minor_radius=0.45, major_segments=64, minor_segments=8, z_offset=-1.2)
    objs.append(create_object_from_bmesh("HololithGlowRing_Inner", bm_glow_inner, mat_glow_inner))

    export_selected_glb(objs, os.path.join(OUTPUT_DIR, "hololith_table.glb"))


# ---------------------------------------------------------------------------
# 2. landmark_terra.glb — Holy Terra Imperial Aquila & Golden Throne
# ---------------------------------------------------------------------------
def build_landmark_terra() -> None:
    clear_scene()
    objs: List[bpy.types.Object] = []

    mat_obsidian = make_material(
        "Mat_TerraPedestal", (0.05, 0.06, 0.08, 1.0), metallic=0.8, roughness=0.4
    )
    mat_gold = make_material(
        "Mat_ImperialAquilaGold",
        (0.92, 0.76, 0.36, 1.0),
        metallic=0.95,
        roughness=0.22,
        emission_color=(0.85, 0.68, 0.30, 1.0),
        emission_strength=0.65,
    )
    mat_beacon = make_material(
        "Mat_AstronomicanCore",
        (1.0, 0.96, 0.82, 1.0),
        metallic=0.0,
        roughness=0.1,
        emission_color=(1.0, 0.95, 0.78, 1.0),
        emission_strength=4.5,
    )

    # Stepped Golden Throne dais
    bm_base = bmesh.new()
    for step, (r, h, z) in enumerate([(2.1, 0.45, 0.22), (1.55, 0.45, 0.68), (1.05, 0.5, 1.15)]):
        bmesh.ops.create_cone(
            bm_base,
            cap_ends=True,
            segments=8,
            radius1=r,
            radius2=r * 0.92,
            depth=h,
            matrix=Matrix.Translation((0.0, 0.0, z)) @ Matrix.Rotation(math.pi / 8.0, 4, "Z"),
        )
    objs.append(create_object_from_bmesh("Terra_GoldenThroneDais", bm_base, mat_obsidian))

    # Stylized twin-headed Imperial Aquila wings + body
    bm_aquila = bmesh.new()
    # Central chest/torso
    bmesh.ops.create_cube(
        bm_aquila,
        size=1.0,
        matrix=Matrix.Translation((0.0, 0.0, 2.3)) @ Matrix.Diagonal((0.55, 0.35, 1.4, 1.0)),
    )
    # Two eagle heads facing left/right
    for side in (-1.0, 1.0):
        bmesh.ops.create_cone(
            bm_aquila,
            cap_ends=True,
            segments=6,
            radius1=0.22,
            radius2=0.04,
            depth=0.65,
            matrix=Matrix.Translation((side * 0.35, 0.0, 3.15))
            @ Matrix.Rotation(side * -1.1, 4, "Y"),
        )
        # Layered stepped Imperial Aquila wing feathers (4 feathers per side)
        for f in range(4):
            length = 1.65 - f * 0.25
            z_off = 2.75 - f * 0.28
            x_off = side * (0.65 + length * 0.42)
            bmesh.ops.create_cube(
                bm_aquila,
                size=1.0,
                matrix=Matrix.Translation((x_off, 0.0, z_off))
                @ Matrix.Rotation(side * 0.22, 4, "Y")
                @ Matrix.Diagonal((length, 0.16, 0.2, 1.0)),
            )
    # Tail feathers
    bmesh.ops.create_cone(
        bm_aquila,
        cap_ends=True,
        segments=4,
        radius1=0.45,
        radius2=0.1,
        depth=0.7,
        matrix=Matrix.Translation((0.0, 0.0, 1.45)) @ Matrix.Rotation(math.pi, 4, "X"),
    )
    objs.append(create_object_from_bmesh("Terra_ImperialAquila", bm_aquila, mat_gold))

    # Astronomican Emitter Crown
    bm_core = bmesh.new()
    bmesh.ops.create_icosphere(
        bm_core, subdivisions=1, radius=0.42, matrix=Matrix.Translation((0.0, 0.0, 3.8))
    )
    objs.append(create_object_from_bmesh("Terra_AstronomicanEmitter", bm_core, mat_beacon))

    export_selected_glb(objs, os.path.join(OUTPUT_DIR, "landmark_terra.glb"))


# ---------------------------------------------------------------------------
# 3. landmark_cadia_intact.glb — Intact Fortress World Cadia
# ---------------------------------------------------------------------------
def build_landmark_cadia_intact() -> None:
    clear_scene()
    objs: List[bpy.types.Object] = []

    mat_steel = make_material("Mat_CadiaArmor", (0.24, 0.27, 0.31, 1.0), metallic=0.78, roughness=0.38)
    mat_gold = make_material("Mat_CadiaBrass", (0.76, 0.62, 0.34, 1.0), metallic=0.88, roughness=0.3)
    mat_pylon = make_material(
        "Mat_BlackstonePylon",
        (0.12, 0.85, 0.65, 1.0),
        metallic=0.3,
        roughness=0.25,
        emission_color=(0.15, 1.0, 0.72, 1.0),
        emission_strength=3.2,
    )

    bm_core = bmesh.new()
    bmesh.ops.create_icosphere(bm_core, subdivisions=2, radius=1.55)
    objs.append(create_object_from_bmesh("Cadia_Core", bm_core, mat_steel))

    # Kasr equatorial bastion ring & 8 orbital defense bastions
    bm_fort = bmesh.new()
    add_annulus_extruded(bm_fort, 1.5, 2.05, -0.25, 0.25, segments=8)
    for i in range(8):
        ang = (i / 8.0) * math.tau
        mat_b = Matrix.Translation((math.cos(ang) * 1.85, math.sin(ang) * 1.85, 0.15)) @ Matrix.Rotation(ang, 4, "Z")
        bmesh.ops.create_cube(bm_fort, size=1.0, matrix=mat_b @ Matrix.Diagonal((0.45, 0.45, 0.75, 1.0)))
    objs.append(create_object_from_bmesh("Cadia_KasrBastions", bm_fort, mat_gold))

    # 4 Blackstone Pylons stabilizing the Cadian Gate
    bm_pylons = bmesh.new()
    for i in range(4):
        ang = (i / 4.0) * math.tau + math.pi / 4.0
        r = 1.45
        mat_p = (
            Matrix.Translation((math.cos(ang) * r, math.sin(ang) * r, 0.85))
            @ Matrix.Rotation(ang, 4, "Z")
            @ Matrix.Rotation(0.35, 4, "Y")
        )
        bmesh.ops.create_cone(
            bm_pylons, cap_ends=True, segments=4, radius1=0.2, radius2=0.04, depth=1.6, matrix=mat_p
        )
    objs.append(create_object_from_bmesh("Cadia_BlackstonePylons", bm_pylons, mat_pylon))

    export_selected_glb(objs, os.path.join(OUTPUT_DIR, "landmark_cadia_intact.glb"))


# ---------------------------------------------------------------------------
# 4. landmark_cadia_shattered.glb — Shattered Floating Cadia
# ---------------------------------------------------------------------------
def build_landmark_cadia_shattered() -> None:
    clear_scene()
    objs: List[bpy.types.Object] = []

    mat_rock = make_material("Mat_CadiaShatteredRock", (0.16, 0.14, 0.17, 1.0), metallic=0.65, roughness=0.55)
    mat_warp_core = make_material(
        "Mat_CadiaRuptureCore",
        (0.95, 0.12, 0.25, 1.0),
        metallic=0.1,
        roughness=0.2,
        emission_color=(1.0, 0.14, 0.30, 1.0),
        emission_strength=5.0,
    )

    rng = random.Random(41999)

    # Glowing crimson core rupture
    bm_rupture = bmesh.new()
    bmesh.ops.create_icosphere(bm_rupture, subdivisions=1, radius=0.85)
    objs.append(create_object_from_bmesh("Cadia_RuptureCore", bm_rupture, mat_warp_core))

    # 7 separated jagged planetary crust chunks
    for idx in range(7):
        bm_chunk = bmesh.new()
        bmesh.ops.create_icosphere(bm_chunk, subdivisions=1, radius=0.55 + (idx % 3) * 0.16)
        for v in bm_chunk.verts:
            v.co.x *= 0.85 + rng.uniform(0.0, 0.45)
            v.co.y *= 0.85 + rng.uniform(0.0, 0.45)
            v.co.z *= 0.75 + rng.uniform(0.0, 0.45)

        ang = (idx / 7.0) * math.tau + 0.3
        dist = 1.35 + (idx % 2) * 0.55
        z_off = (idx % 3 - 1) * 0.55
        objs.append(
            create_object_from_bmesh(
                f"CadiaChunk_{idx}",
                bm_chunk,
                mat_rock,
                location=(math.cos(ang) * dist, math.sin(ang) * dist, z_off),
                rotation_euler=(rng.uniform(0, 3), rng.uniform(0, 3), rng.uniform(0, 3)),
            )
        )

    export_selected_glb(objs, os.path.join(OUTPUT_DIR, "landmark_cadia_shattered.glb"))


# ---------------------------------------------------------------------------
# 5. landmark_the_rock.glb — The Rock (Dark Angels Fortress-Monastery)
# ---------------------------------------------------------------------------
def build_landmark_the_rock() -> None:
    clear_scene()
    objs: List[bpy.types.Object] = []

    mat_basalt = make_material("Mat_RockBasalt", (0.11, 0.13, 0.12, 1.0), metallic=0.4, roughness=0.72)
    mat_caliban = make_material("Mat_DarkAngelsGreen", (0.11, 0.44, 0.26, 1.0), metallic=0.75, roughness=0.35)
    mat_gold = make_material("Mat_RockGold", (0.77, 0.63, 0.35, 1.0), metallic=0.9, roughness=0.28)
    mat_plasma = make_material(
        "Mat_RockPlasmaVents",
        (0.20, 1.0, 0.60, 1.0),
        metallic=0.1,
        roughness=0.2,
        emission_color=(0.20, 1.0, 0.60, 1.0),
        emission_strength=3.8,
    )

    rng = random.Random(42100)

    # Jagged dark basalt Caliban asteroid base
    bm_asteroid = bmesh.new()
    bmesh.ops.create_icosphere(bm_asteroid, subdivisions=2, radius=1.9)
    for v in bm_asteroid.verts:
        if v.co.z > 0.2:
            v.co.z *= 0.45
        else:
            v.co.z *= 1.15
        jitter = 0.82 + rng.uniform(0.0, 0.36)
        v.co.x *= jitter
        v.co.y *= jitter
    objs.append(create_object_from_bmesh("TheRock_AsteroidHull", bm_asteroid, mat_basalt))

    # Gothic fortress-monastery cathedral spires
    bm_fort = bmesh.new()
    # Main keep hall
    bmesh.ops.create_cube(
        bm_fort,
        size=1.0,
        matrix=Matrix.Translation((0.0, 0.0, 1.15)) @ Matrix.Diagonal((1.4, 1.8, 1.25, 1.0)),
    )
    # Central spire
    bmesh.ops.create_cone(
        bm_fort,
        cap_ends=True,
        segments=6,
        radius1=0.48,
        radius2=0.05,
        depth=2.2,
        matrix=Matrix.Translation((0.0, 0.0, 2.55)),
    )
    # 4 flanking watchtowers
    for sx in (-0.65, 0.65):
        for sy in (-0.75, 0.75):
            bmesh.ops.create_cone(
                bm_fort,
                cap_ends=True,
                segments=6,
                radius1=0.22,
                radius2=0.03,
                depth=1.45,
                matrix=Matrix.Translation((sx, sy, 1.95)),
            )
    objs.append(create_object_from_bmesh("TheRock_CathedralKeep", bm_fort, mat_caliban))

    # Golden gothic buttress crown
    bm_trim = bmesh.new()
    add_annulus_extruded(bm_trim, 1.05, 1.35, 0.55, 0.85, segments=6)
    objs.append(create_object_from_bmesh("TheRock_GoldCrown", bm_trim, mat_gold))

    # Underside plasma drive thrusters
    bm_vents = bmesh.new()
    for i in range(3):
        ang = (i / 3.0) * math.tau
        bmesh.ops.create_cone(
            bm_vents,
            cap_ends=True,
            segments=6,
            radius1=0.32,
            radius2=0.14,
            depth=0.55,
            matrix=Matrix.Translation((math.cos(ang) * 0.75, math.sin(ang) * 0.75, -1.75))
            @ Matrix.Rotation(math.pi, 4, "X"),
        )
    objs.append(create_object_from_bmesh("TheRock_PlasmaThrusters", bm_vents, mat_plasma))

    export_selected_glb(objs, os.path.join(OUTPUT_DIR, "landmark_the_rock.glb"))


# ---------------------------------------------------------------------------
# 6..13. Faction 3D Fleet Formations (Draco .glb for optional FleetModels override)
# Note: export_yup=True maps Blender (X, Y, Z) -> glTF (X, Z, -Y), so ship
# prows point along Blender -Y (Three.js +Z) and dorsal spires point along +Z.
# ---------------------------------------------------------------------------
def build_fleet_imperium() -> None:
    clear_scene()
    objs: List[bpy.types.Object] = []

    mat_hull = make_material("ImperiumFleetHull", (0.32, 0.35, 0.40, 1.0), metallic=0.82, roughness=0.35)
    mat_gold = make_material(
        "ImperiumFleetGold",
        (0.85, 0.69, 0.28, 1.0),
        metallic=0.88,
        roughness=0.28,
        emission_color=(0.72, 0.52, 0.16, 1.0),
        emission_strength=0.4,
    )
    mat_eng = make_material(
        "ImperiumFleetPlasma",
        (0.55, 0.88, 1.0, 1.0),
        metallic=0.2,
        roughness=0.2,
        emission_color=(0.35, 0.80, 1.0, 1.0),
        emission_strength=1.2,
    )

    def add_battleship(offset: Tuple[float, float, float], sc: float, spires: int) -> None:
        ox, oy, oz = offset
        bm_h = bmesh.new()
        bmesh.ops.create_cube(
            bm_h,
            size=1.0,
            matrix=Matrix.Translation((ox, oy, oz))
            @ Matrix.Diagonal((0.34 * sc, 1.55 * sc, 0.26 * sc, 1.0)),
        )
        objs.append(create_object_from_bmesh(f"Imp_Hull_{spires}_{ox:.1f}", bm_h, mat_hull))

        bm_g = bmesh.new()
        # Wedge armored prow pointing Blender -Y
        bmesh.ops.create_cone(
            bm_g,
            cap_ends=True,
            segments=4,
            radius1=0.22 * sc,
            radius2=0.02 * sc,
            depth=0.55 * sc,
            matrix=Matrix.Translation((ox, oy - 1.02 * sc, oz))
            @ Matrix.Rotation(math.pi * 0.5, 4, "X")
            @ Matrix.Rotation(math.pi * 0.25, 4, "Z"),
        )
        for i in range(spires):
            bmesh.ops.create_cone(
                bm_g,
                cap_ends=True,
                segments=4,
                radius1=0.09 * sc,
                radius2=0.01 * sc,
                depth=(0.48 - i * 0.08) * sc,
                matrix=Matrix.Translation((ox, oy + (-0.25 + i * 0.4) * sc, oz + 0.30 * sc)),
            )
        objs.append(create_object_from_bmesh(f"Imp_Gold_{spires}_{ox:.1f}", bm_g, mat_gold))

        bm_e = bmesh.new()
        bmesh.ops.create_cone(
            bm_e,
            cap_ends=True,
            segments=6,
            radius1=0.11 * sc,
            radius2=0.02 * sc,
            depth=0.28 * sc,
            matrix=Matrix.Translation((ox, oy + 0.88 * sc, oz))
            @ Matrix.Rotation(-math.pi * 0.5, 4, "X"),
        )
        objs.append(create_object_from_bmesh(f"Imp_Eng_{spires}_{ox:.1f}", bm_e, mat_eng))

    add_battleship((0.0, 0.0, 0.0), 1.05, 3)
    add_battleship((-1.02, 0.78, -0.06), 0.55, 1)
    add_battleship((1.02, 0.78, -0.06), 0.55, 1)
    export_selected_glb(objs, os.path.join(OUTPUT_DIR, "fleet_imperium.glb"))


def build_fleet_chaos() -> None:
    clear_scene()
    objs: List[bpy.types.Object] = []

    mat_hull = make_material("ChaosFleetHull", (0.16, 0.08, 0.10, 1.0), metallic=0.75, roughness=0.42)
    mat_trim = make_material(
        "ChaosFleetCrimson",
        (0.86, 0.12, 0.22, 1.0),
        metallic=0.68,
        roughness=0.34,
        emission_color=(0.70, 0.08, 0.16, 1.0),
        emission_strength=0.55,
    )
    mat_warp = make_material(
        "ChaosFleetWarp",
        (1.0, 0.26, 0.38, 1.0),
        metallic=0.2,
        roughness=0.2,
        emission_color=(1.0, 0.14, 0.28, 1.0),
        emission_strength=1.25,
    )

    def add_raider(offset: Tuple[float, float, float], sc: float) -> None:
        ox, oy, oz = offset
        bm_h = bmesh.new()
        bmesh.ops.create_cube(
            bm_h,
            size=1.0,
            matrix=Matrix.Translation((ox, oy, oz))
            @ Matrix.Diagonal((0.30 * sc, 1.50 * sc, 0.22 * sc, 1.0)),
        )
        objs.append(create_object_from_bmesh(f"Chaos_Hull_{ox:.1f}", bm_h, mat_hull))

        bm_t = bmesh.new()
        for sx in (-0.17 * sc, 0.17 * sc):
            bmesh.ops.create_cone(
                bm_t,
                cap_ends=True,
                segments=4,
                radius1=0.07 * sc,
                radius2=0.01 * sc,
                depth=0.72 * sc,
                matrix=Matrix.Translation((ox + sx, oy - 0.96 * sc, oz + 0.02 * sc))
                @ Matrix.Rotation(math.pi * 0.52, 4, "X"),
            )
        for i in range(3):
            bmesh.ops.create_cone(
                bm_t,
                cap_ends=True,
                segments=4,
                radius1=0.07 * sc,
                radius2=0.01 * sc,
                depth=0.42 * sc,
                matrix=Matrix.Translation((ox, oy + (-0.25 + i * 0.36) * sc, oz + 0.25 * sc))
                @ Matrix.Rotation(-0.35, 4, "X"),
            )
        objs.append(create_object_from_bmesh(f"Chaos_Trim_{ox:.1f}", bm_t, mat_trim))

        bm_w = bmesh.new()
        bmesh.ops.create_cone(
            bm_w,
            cap_ends=True,
            segments=6,
            radius1=0.11 * sc,
            radius2=0.02 * sc,
            depth=0.34 * sc,
            matrix=Matrix.Translation((ox, oy + 0.90 * sc, oz))
            @ Matrix.Rotation(-math.pi * 0.5, 4, "X"),
        )
        objs.append(create_object_from_bmesh(f"Chaos_Warp_{ox:.1f}", bm_w, mat_warp))

    add_raider((0.0, 0.0, 0.0), 1.05)
    add_raider((-1.05, 0.58, 0.06), 0.56)
    add_raider((1.05, 0.58, 0.06), 0.56)
    export_selected_glb(objs, os.path.join(OUTPUT_DIR, "fleet_chaos.glb"))


def build_fleet_tyranids() -> None:
    clear_scene()
    objs: List[bpy.types.Object] = []

    mat_chitin = make_material("TyranidChitin", (0.30, 0.12, 0.44, 1.0), metallic=0.3, roughness=0.52)
    mat_sac = make_material(
        "TyranidBioSac",
        (0.87, 0.60, 1.0, 1.0),
        metallic=0.18,
        roughness=0.28,
        emission_color=(0.67, 0.22, 0.96, 1.0),
        emission_strength=1.05,
    )

    bm_c = bmesh.new()
    for y_pos, sx, sy, sz in ((-0.42, 0.34, 0.52, 0.28), (0.05, 0.42, 0.58, 0.34), (0.52, 0.28, 0.48, 0.24)):
        bmesh.ops.create_icosphere(
            bm_c,
            subdivisions=1,
            radius=1.0,
            matrix=Matrix.Translation((0.0, y_pos, 0.0)) @ Matrix.Diagonal((sx, sy, sz, 1.0)),
        )
    for mx, mz in ((-0.22, 0.14), (0.22, 0.14), (-0.20, -0.14), (0.20, -0.14)):
        bmesh.ops.create_cone(
            bm_c,
            cap_ends=True,
            segments=6,
            radius1=0.06,
            radius2=0.01,
            depth=0.66,
            matrix=Matrix.Translation((mx, -0.94, mz)) @ Matrix.Rotation(math.pi * 0.48, 4, "X"),
        )
    for dx, dy, dz, sc in (
        (-0.85, -0.25, 0.22, 0.55),
        (0.88, -0.15, -0.16, 0.52),
        (-0.72, 0.65, -0.28, 0.46),
        (0.75, 0.70, 0.26, 0.48),
        (-0.36, 0.95, 0.42, 0.42),
        (0.34, 1.05, -0.35, 0.44),
    ):
        bmesh.ops.create_icosphere(
            bm_c,
            subdivisions=1,
            radius=0.35 * sc,
            matrix=Matrix.Translation((dx, dy, dz)) @ Matrix.Diagonal((1.0, 2.0, 0.85, 1.0)),
        )
    objs.append(create_object_from_bmesh("Tyranids_SwarmBody", bm_c, mat_chitin))

    bm_s = bmesh.new()
    for y_sac in (-0.18, 0.24):
        bmesh.ops.create_icosphere(
            bm_s,
            subdivisions=1,
            radius=0.18,
            matrix=Matrix.Translation((0.0, y_sac, 0.22)) @ Matrix.Diagonal((0.9, 1.3, 0.8, 1.0)),
        )
    objs.append(create_object_from_bmesh("Tyranids_VenomSacs", bm_s, mat_sac))
    export_selected_glb(objs, os.path.join(OUTPUT_DIR, "fleet_tyranids.glb"))


def build_fleet_orks() -> None:
    clear_scene()
    objs: List[bpy.types.Object] = []

    mat_scrap = make_material("OrkScrap", (0.36, 0.26, 0.17, 1.0), metallic=0.60, roughness=0.65)
    mat_plate = make_material(
        "OrkEvilSunz",
        (0.95, 0.39, 0.10, 1.0),
        metallic=0.50,
        roughness=0.45,
        emission_color=(0.66, 0.21, 0.02, 1.0),
        emission_strength=0.35,
    )
    mat_rok = make_material("OrkAttackRok", (0.29, 0.27, 0.25, 1.0), metallic=0.25, roughness=0.85)
    mat_burn = make_material(
        "OrkBurna",
        (1.0, 0.58, 0.21, 1.0),
        metallic=0.15,
        roughness=0.25,
        emission_color=(1.0, 0.35, 0.08, 1.0),
        emission_strength=1.2,
    )

    bm_s = bmesh.new()
    bmesh.ops.create_cube(bm_s, size=1.0, matrix=Matrix.Diagonal((0.50, 1.38, 0.34, 1.0)))
    bmesh.ops.create_cone(
        bm_s,
        cap_ends=True,
        segments=6,
        radius1=0.07,
        radius2=0.07,
        depth=0.38,
        matrix=Matrix.Translation((-0.10, 0.25, 0.32)),
    )
    objs.append(create_object_from_bmesh("Ork_Kroozer", bm_s, mat_scrap))

    bm_p = bmesh.new()
    bmesh.ops.create_cube(
        bm_p,
        size=1.0,
        matrix=Matrix.Translation((-0.28, -0.15, 0.05)) @ Matrix.Diagonal((0.18, 0.92, 0.24, 1.0)),
    )
    bmesh.ops.create_cube(
        bm_p,
        size=1.0,
        matrix=Matrix.Translation((0.03, -0.84, -0.08)) @ Matrix.Diagonal((0.42, 0.45, 0.18, 1.0)),
    )
    bmesh.ops.create_cube(
        bm_p,
        size=1.0,
        matrix=Matrix.Translation((-0.92, 0.72, -0.12)) @ Matrix.Diagonal((0.28, 0.72, 0.22, 1.0)),
    )
    objs.append(create_object_from_bmesh("Ork_Plates", bm_p, mat_plate))

    bm_r = bmesh.new()
    bmesh.ops.create_icosphere(
        bm_r,
        subdivisions=1,
        radius=0.38,
        matrix=Matrix.Translation((0.95, 0.45, 0.18)),
    )
    objs.append(create_object_from_bmesh("Ork_AttackRok", bm_r, mat_rok))

    bm_b = bmesh.new()
    for ex, ey in ((-0.14, 0.82), (0.16, 0.82), (0.95, 0.90)):
        bmesh.ops.create_cone(
            bm_b,
            cap_ends=True,
            segments=6,
            radius1=0.11,
            radius2=0.02,
            depth=0.36,
            matrix=Matrix.Translation((ex, ey, 0.0)) @ Matrix.Rotation(-math.pi * 0.5, 4, "X"),
        )
    objs.append(create_object_from_bmesh("Ork_Thrusters", bm_b, mat_burn))
    export_selected_glb(objs, os.path.join(OUTPUT_DIR, "fleet_orks.glb"))


def build_fleet_aeldari() -> None:
    clear_scene()
    objs: List[bpy.types.Object] = []

    mat_bone = make_material("AeldariWraithbone", (0.80, 0.86, 0.96, 1.0), metallic=0.38, roughness=0.30)
    mat_sail = make_material(
        "AeldariCobaltSail",
        (0.20, 0.44, 1.0, 1.0),
        metallic=0.55,
        roughness=0.22,
        emission_color=(0.27, 0.53, 1.0, 1.0),
        emission_strength=0.75,
    )

    def add_craft(offset: Tuple[float, float, float], sc: float) -> None:
        ox, oy, oz = offset
        bm_b = bmesh.new()
        bmesh.ops.create_cone(
            bm_b,
            cap_ends=True,
            segments=6,
            radius1=0.10 * sc,
            radius2=0.01 * sc,
            depth=1.15 * sc,
            matrix=Matrix.Translation((ox, oy - 0.45 * sc, oz))
            @ Matrix.Rotation(math.pi * 0.5, 4, "X"),
        )
        bmesh.ops.create_cone(
            bm_b,
            cap_ends=True,
            segments=6,
            radius1=0.10 * sc,
            radius2=0.01 * sc,
            depth=0.75 * sc,
            matrix=Matrix.Translation((ox, oy + 0.48 * sc, oz))
            @ Matrix.Rotation(-math.pi * 0.5, 4, "X"),
        )
        objs.append(create_object_from_bmesh(f"Aeldari_Hull_{ox:.1f}", bm_b, mat_bone))

        bm_s = bmesh.new()
        # Dorsal & Ventral curved solar sail fins
        bmesh.ops.create_cone(
            bm_s,
            cap_ends=True,
            segments=4,
            radius1=0.24 * sc,
            radius2=0.02 * sc,
            depth=0.92 * sc,
            matrix=Matrix.Translation((ox, oy + 0.14 * sc, oz + 0.46 * sc))
            @ Matrix.Diagonal((0.25, 1.0, 1.0, 1.0)),
        )
        bmesh.ops.create_cone(
            bm_s,
            cap_ends=True,
            segments=4,
            radius1=0.18 * sc,
            radius2=0.02 * sc,
            depth=0.62 * sc,
            matrix=Matrix.Translation((ox, oy + 0.14 * sc, oz - 0.32 * sc))
            @ Matrix.Rotation(math.pi, 4, "X")
            @ Matrix.Diagonal((0.25, 1.0, 1.0, 1.0)),
        )
        objs.append(create_object_from_bmesh(f"Aeldari_Sail_{ox:.1f}", bm_s, mat_sail))

    add_craft((0.0, 0.0, 0.0), 1.05)
    add_craft((-0.96, 0.82, 0.02), 0.56)
    add_craft((0.96, 0.82, 0.02), 0.56)
    export_selected_glb(objs, os.path.join(OUTPUT_DIR, "fleet_aeldari.glb"))


def build_fleet_necrons() -> None:
    clear_scene()
    objs: List[bpy.types.Object] = []

    mat_metal = make_material("NecronNecrodermis", (0.09, 0.14, 0.15, 1.0), metallic=0.88, roughness=0.24)
    mat_gauss = make_material(
        "NecronGaussCore",
        (0.40, 1.0, 0.96, 1.0),
        metallic=0.20,
        roughness=0.15,
        emission_color=(0.0, 0.90, 0.85, 1.0),
        emission_strength=1.25,
    )

    def add_scythe(offset: Tuple[float, float, float], sc: float) -> None:
        ox, oy, oz = offset
        bm_m = bmesh.new()
        # Swept forward horizontal crescent arms
        for sx in (-1.0, 1.0):
            bmesh.ops.create_cube(
                bm_m,
                size=1.0,
                matrix=Matrix.Translation((ox + sx * 0.45 * sc, oy - 0.12 * sc, oz))
                @ Matrix.Rotation(sx * -0.55, 4, "Z")
                @ Matrix.Diagonal((0.85 * sc, 0.22 * sc, 0.10 * sc, 1.0)),
            )
        bmesh.ops.create_cube(
            bm_m,
            size=1.0,
            matrix=Matrix.Translation((ox, oy + 0.14 * sc, oz + 0.06 * sc))
            @ Matrix.Diagonal((0.24 * sc, 0.65 * sc, 0.18 * sc, 1.0)),
        )
        objs.append(create_object_from_bmesh(f"Necron_Hull_{ox:.1f}", bm_m, mat_metal))

        bm_g = bmesh.new()
        bmesh.ops.create_icosphere(
            bm_g,
            subdivisions=0,
            radius=0.18 * sc,
            matrix=Matrix.Translation((ox, oy - 0.28 * sc, oz + 0.05 * sc)),
        )
        objs.append(create_object_from_bmesh(f"Necron_Core_{ox:.1f}", bm_g, mat_gauss))

    add_scythe((0.0, 0.0, 0.0), 1.05)
    add_scythe((-1.12, 0.85, 0.0), 0.54)
    add_scythe((1.12, 0.85, 0.0), 0.54)
    export_selected_glb(objs, os.path.join(OUTPUT_DIR, "fleet_necrons.glb"))


def build_fleet_tau() -> None:
    clear_scene()
    objs: List[bpy.types.Object] = []

    mat_ceramic = make_material("TauCeramic", (0.86, 0.91, 0.95, 1.0), metallic=0.45, roughness=0.34)
    mat_ion = make_material(
        "TauIon",
        (0.44, 0.95, 1.0, 1.0),
        metallic=0.18,
        roughness=0.20,
        emission_color=(0.21, 0.88, 1.0, 1.0),
        emission_strength=1.15,
    )

    def add_manta(offset: Tuple[float, float, float], sc: float) -> None:
        ox, oy, oz = offset
        bm_c = bmesh.new()
        bmesh.ops.create_cube(
            bm_c,
            size=1.0,
            matrix=Matrix.Translation((ox, oy, oz))
            @ Matrix.Diagonal((1.45 * sc, 0.72 * sc, 0.14 * sc, 1.0)),
        )
        bmesh.ops.create_cube(
            bm_c,
            size=1.0,
            matrix=Matrix.Translation((ox, oy - 0.62 * sc, oz + 0.02 * sc))
            @ Matrix.Diagonal((0.54 * sc, 0.18 * sc, 0.10 * sc, 1.0)),
        )
        objs.append(create_object_from_bmesh(f"Tau_Hull_{ox:.1f}", bm_c, mat_ceramic))

        bm_i = bmesh.new()
        bmesh.ops.create_cube(
            bm_i,
            size=1.0,
            matrix=Matrix.Translation((ox, oy + 0.42 * sc, oz))
            @ Matrix.Diagonal((0.55 * sc, 0.10 * sc, 0.08 * sc, 1.0)),
        )
        objs.append(create_object_from_bmesh(f"Tau_Ion_{ox:.1f}", bm_i, mat_ion))

    add_manta((0.0, 0.0, 0.0), 1.05)
    add_manta((-1.08, 0.70, -0.02), 0.52)
    add_manta((1.08, 0.70, -0.02), 0.52)
    export_selected_glb(objs, os.path.join(OUTPUT_DIR, "fleet_tau.glb"))


def build_fleet_lion() -> None:
    clear_scene()
    objs: List[bpy.types.Object] = []

    mat_caliban = make_material("LionCalibanGreen", (0.10, 0.56, 0.27, 1.0), metallic=0.72, roughness=0.34)
    mat_gold = make_material(
        "LionWingGold",
        (0.90, 0.76, 0.40, 1.0),
        metallic=0.86,
        roughness=0.26,
        emission_color=(0.77, 0.63, 0.35, 1.0),
        emission_strength=0.45,
    )
    mat_emerald = make_material(
        "LionEmeraldPlasma",
        (0.40, 1.0, 0.67, 1.0),
        metallic=0.18,
        roughness=0.20,
        emission_color=(0.20, 1.0, 0.53, 1.0),
        emission_strength=1.15,
    )

    def add_vanguard(offset: Tuple[float, float, float], sc: float, flagship: bool) -> None:
        ox, oy, oz = offset
        bm_h = bmesh.new()
        bmesh.ops.create_cube(
            bm_h,
            size=1.0,
            matrix=Matrix.Translation((ox, oy, oz))
            @ Matrix.Diagonal((0.32 * sc, 1.50 * sc, 0.24 * sc, 1.0)),
        )
        objs.append(create_object_from_bmesh(f"Lion_Hull_{ox:.1f}", bm_h, mat_caliban))

        bm_g = bmesh.new()
        bmesh.ops.create_cone(
            bm_g,
            cap_ends=True,
            segments=4,
            radius1=0.18 * sc,
            radius2=0.01 * sc,
            depth=0.68 * sc,
            matrix=Matrix.Translation((ox, oy - 1.00 * sc, oz))
            @ Matrix.Rotation(math.pi * 0.5, 4, "X")
            @ Matrix.Rotation(math.pi * 0.25, 4, "Z"),
        )
        for sx in (-0.22 * sc, 0.22 * sc):
            bmesh.ops.create_cube(
                bm_g,
                size=1.0,
                matrix=Matrix.Translation((ox + sx, oy - 0.46 * sc, oz + 0.06 * sc))
                @ Matrix.Rotation(0.45 if sx > 0 else -0.45, 4, "Z")
                @ Matrix.Diagonal((0.28 * sc, 0.36 * sc, 0.07 * sc, 1.0)),
            )
        if flagship:
            bmesh.ops.create_cone(
                bm_g,
                cap_ends=True,
                segments=4,
                radius1=0.12 * sc,
                radius2=0.01 * sc,
                depth=0.42 * sc,
                matrix=Matrix.Translation((ox, oy + 0.05 * sc, oz + 0.28 * sc)),
            )
        objs.append(create_object_from_bmesh(f"Lion_Gold_{ox:.1f}", bm_g, mat_gold))

        bm_e = bmesh.new()
        bmesh.ops.create_cone(
            bm_e,
            cap_ends=True,
            segments=6,
            radius1=0.10 * sc,
            radius2=0.02 * sc,
            depth=0.32 * sc,
            matrix=Matrix.Translation((ox, oy + 0.88 * sc, oz))
            @ Matrix.Rotation(-math.pi * 0.5, 4, "X"),
        )
        objs.append(create_object_from_bmesh(f"Lion_Eng_{ox:.1f}", bm_e, mat_emerald))

    add_vanguard((0.0, 0.0, 0.0), 1.05, True)
    add_vanguard((-0.92, 0.68, -0.04), 0.55, False)
    add_vanguard((0.92, 0.68, -0.04), 0.55, False)
    export_selected_glb(objs, os.path.join(OUTPUT_DIR, "fleet_lion.glb"))


def main() -> None:
    os.makedirs(OUTPUT_DIR, exist_ok=True)
    build_hololith_table()
    build_landmark_terra()
    build_landmark_cadia_intact()
    build_landmark_cadia_shattered()
    build_landmark_the_rock()
    build_fleet_imperium()
    build_fleet_chaos()
    build_fleet_tyranids()
    build_fleet_orks()
    build_fleet_aeldari()
    build_fleet_necrons()
    build_fleet_tau()
    build_fleet_lion()
    print("[HOLOLITH ASSETS] All 13 Draco-compressed .glb models generated successfully.")


if __name__ == "__main__":
    main()
