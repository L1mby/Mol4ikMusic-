"""
Export the Nyaruko mascot (Blender) to a web-ready glTF binary.

Usage:
    MASCOT_BLEND=/path/to/nyaruko.blend blender -b --python scripts/export-mascot.py

Original model: "nyaruko" by cherrypie, Blend Swap #55112,
CC BY-SA 3.0, fan art (non-commercial). See ui/models/NYARUKO-LICENSE.txt.

The .blend was authored for Blender 2.63 with MMD shader nodes that the glTF
exporter cannot read, so this script rebuilds the materials as Principled BSDF
with a small hand-tuned palette, drops physics proxy meshes and widget bones,
decimates the heavy meshes and exports only the two animation clips the app
needs.
"""
import os
import bpy

OUT = os.environ.get(
    "MASCOT_OUT",
    os.path.join(os.path.dirname(__file__), "..", "ui", "models", "nyaruko.glb"),
)
BLEND = os.environ.get("MASCOT_BLEND", "")

# Meshes that are rig widgets, guides, cloth proxies or the render backdrop.
SKIP_PREFIXES = ("WGT", "VIS")
SKIP_NAMES = {
    "6.5 heads guide", "6.5 heads legs guide", "Plane", "Plane.001", "Plane.002",
    "look_at", "body_bake_fake_normal", "Icosphere",
}
SKIP_CONTAINS = ("physics",)

# Palette: legacy material name -> (hex, roughness). Colours follow the
# character (orange hair, green eyes, cream maid dress with charcoal ribbon)
# because the original texture set is mostly absent from the .blend.
PALETTE = {
    "skin": ("#f7ddc9", 0.72),
    "skin.001": ("#f7ddc9", 0.72),
    "eye.white": ("#fbf7f2", 0.45),
    "white.001": ("#f4efe4", 0.82),
    "Material": ("#f4efe4", 0.82),
    "Material.001": ("#f4efe4", 0.82),
    "Material.006": ("#f4efe4", 0.82),
    "Material.007": ("#f4efe4", 0.82),
    "Material.003": ("#d99a9f", 0.75),
    "opanchu": ("#e9b7c1", 0.7),
    "darkbrown": ("#2f2a33", 0.6),
    "black": ("#24212a", 0.55),
    "black.001": ("#24212a", 0.55),
    "black.002": ("#24212a", 0.55),
    "hair": ("#e8973f", 0.55),
    "hair.001": ("#e8973f", 0.55),
    "hair.002": ("#efa457", 0.55),
    "hair.003": ("#e8973f", 0.55),
    "hair.004": ("#df8b36", 0.55),
    "glay": ("#efe7f2", 0.8),
    "skart": ("#3b3247", 0.75),
    "Material.004": ("#e9e6ea", 0.5),
    "eye_node.L": ("#3fa34d", 0.35),
    "eye_node.R": ("#3fa34d", 0.35),
    "eye_tex.L": ("#3fa34d", 0.35),
    "eye_tex.R": ("#3fa34d", 0.35),
}
EYE_TEXTURES = {
    "eye_node.L": "eye_l.png",
    "eye_tex.L": "eye_l.png",
    "eye_node.R": "eye_r.png",
    "eye_tex.R": "eye_r.png",
}
# Decimate ratio for meshes above the threshold (keeps the silhouette, cuts
# the subsurf-heavy geometry down to a phone-friendly budget).
HEAVY_TRIS = 2500
DECIMATE = 0.55

def srgb_to_linear(c):
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4

def hex_rgba(value):
    value = value.lstrip("#")
    rgb = [int(value[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    return tuple(srgb_to_linear(c) for c in rgb) + (1.0,)

def rebuild_materials():
    for name, (color, rough) in PALETTE.items():
        mat = bpy.data.materials.get(name)
        if not mat:
            continue
        mat.use_nodes = True
        tree = mat.node_tree
        tree.nodes.clear()
        out = tree.nodes.new("ShaderNodeOutputMaterial")
        bsdf = tree.nodes.new("ShaderNodeBsdfPrincipled")
        bsdf.inputs["Base Color"].default_value = hex_rgba(color)
        bsdf.inputs["Roughness"].default_value = rough
        if name.startswith("eye_node") or name.startswith("eye_tex"):
            bsdf.inputs["Emission Color"].default_value = hex_rgba(color)
            bsdf.inputs["Emission Strength"].default_value = 0.18
        image_name = EYE_TEXTURES.get(name)
        image = bpy.data.images.get(image_name) if image_name else None
        if image is not None:
            tex = tree.nodes.new("ShaderNodeTexImage")
            tex.image = image
            tex.interpolation = "Cubic"
            tree.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
            bsdf.inputs["Emission Strength"].default_value = 0.25
        tree.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
        mat.blend_method = "OPAQUE"

def count_tris(obj):
    me = obj.evaluated_get(bpy.context.evaluated_depsgraph_get()).to_mesh()
    me.calc_loop_triangles()
    n = len(me.loop_triangles)
    obj.evaluated_get(bpy.context.evaluated_depsgraph_get()).to_mesh_clear()
    return n

def tune_meshes():
    heavy = []
    for obj in bpy.data.objects:
        if obj.type != "MESH":
            continue
        for mod in list(obj.modifiers):
            if mod.type == "SUBSURF":
                mod.levels = 1
                mod.render_levels = 1
        tris = count_tris(obj)
        if tris > HEAVY_TRIS:
            heavy.append((obj, tris))
    for obj, _ in heavy:
        mod = obj.modifiers.new("MascotDecimate", "DECIMATE")
        mod.ratio = DECIMATE
        mod.use_collapse_triangulate = True
        obj.modifiers.move(obj.modifiers.find(mod.name), 0)
    print("decimated:", [o.name for o, _ in heavy])

def select_export():
    rig = bpy.data.objects.get("rig")
    bpy.context.view_layer.objects.active = rig
    for obj in bpy.data.objects:
        obj.select_set(False)
    if rig:
        rig.select_set(True)
    n = 0
    for obj in bpy.data.objects:
        if obj.type != "MESH":
            continue
        if obj.name.startswith(SKIP_PREFIXES) or obj.name in SKIP_NAMES:
            continue
        if any(part in obj.name for part in SKIP_CONTAINS):
            continue
        obj.hide_set(False)
        obj.hide_viewport = False
        obj.hide_render = False
        obj.select_set(True)
        n += 1
    print("meshes selected:", n)

def prune_actions():
    keep = {"rigAction", "Action"}
    for action in list(bpy.data.actions):
        if action.name not in keep:
            bpy.data.actions.remove(action)
    print("actions left:", [a.name for a in bpy.data.actions])

def main():
    if not BLEND:
        raise SystemExit("Set MASCOT_BLEND to the .blend file")
    bpy.ops.wm.open_mainfile(filepath=os.path.abspath(BLEND))
    bpy.context.scene.frame_set(15)
    prune_actions()
    rebuild_materials()
    tune_meshes()
    select_export()
    bpy.ops.export_scene.gltf(
        filepath=os.path.abspath(OUT),
        export_format="GLB",
        use_selection=True,
        export_apply=True,
        export_animations=True,
        export_animation_mode="ACTIONS",
        export_optimize_animation_size=True,
        export_def_bones=True,
        export_yup=True,
        export_image_format="AUTO",
        export_texcoords=True,
        export_normals=True,
    )
    size = os.path.getsize(OUT)
    print(f"wrote {OUT} ({size/1024/1024:.2f} MiB)")


if __name__ == "__main__":
    main()
