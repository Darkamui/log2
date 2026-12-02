"""Render a mesh (.glb/.obj/.ply) from four orthographic views into one contact sheet. Headless Blender.

usage:
  blender -b --factory-startup -P tools/blender/preview_mesh.py -- <mesh> <out.png> [--size 384]

Views: front, right, back, 3/4. The camera frames the mesh bounding box, Workbench engine, studio light,
neutral grey material, so only the shape is judged. Deterministic for a given mesh and Blender version.
"""
import math
import sys
from pathlib import Path

import bpy
from mathutils import Vector


def args():
    a = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    size = 384
    if "--size" in a:
        i = a.index("--size")
        size = int(a[i + 1])
        del a[i:i + 2]
    if len(a) != 2:
        raise SystemExit("usage: blender -b --factory-startup -P preview_mesh.py -- <mesh> <out.png> [--size N]")
    return Path(a[0]).resolve(), Path(a[1]).resolve(), size


def main():
    src, out, size = args()
    bpy.ops.wm.read_factory_settings(use_empty=True)
    ext = src.suffix.lower()
    if ext in (".glb", ".gltf"):
        bpy.ops.import_scene.gltf(filepath=str(src))
    elif ext == ".obj":
        bpy.ops.wm.obj_import(filepath=str(src))
    elif ext == ".ply":
        bpy.ops.wm.ply_import(filepath=str(src))
    else:
        raise SystemExit(f"unsupported mesh type {ext}")
    meshes = [o for o in bpy.context.scene.objects if o.type == "MESH"]
    if not meshes:
        raise SystemExit("no mesh objects imported")
    pts = [o.matrix_world @ Vector(c) for o in meshes for c in o.bound_box]
    lo = Vector((min(p.x for p in pts), min(p.y for p in pts), min(p.z for p in pts)))
    hi = Vector((max(p.x for p in pts), max(p.y for p in pts), max(p.z for p in pts)))
    centre, extent = (lo + hi) / 2, max((hi - lo).length, 1e-6)

    scene = bpy.context.scene
    scene.render.engine = "BLENDER_WORKBENCH"
    scene.display.shading.light = "STUDIO"
    scene.display.shading.color_type = "SINGLE"
    scene.display.shading.single_color = (0.7, 0.7, 0.7)
    scene.display.shading.show_cavity = True
    scene.render.resolution_x = scene.render.resolution_y = size
    scene.render.film_transparent = False
    scene.world = bpy.data.worlds.new("w")
    scene.world.color = (1, 1, 1)
    cam = bpy.data.objects.new("cam", bpy.data.cameras.new("cam"))
    cam.data.type = "ORTHO"
    cam.data.ortho_scale = extent * 1.05
    scene.collection.objects.link(cam)
    scene.camera = cam

    # glTF is Y-up; Blender's importer converts it to Z-up, so "front" looks along +Y.
    views = {"front": 0, "right": 90, "back": 180, "three_quarter": 35}
    tiles = []
    for name, yaw in views.items():
        a = math.radians(yaw)
        d = Vector((math.sin(a), -math.cos(a), 0))
        cam.location = centre + d * extent * 2
        cam.rotation_euler = (math.radians(90), 0, a)
        p = out.with_name(f"{out.stem}_{name}.png")
        scene.render.filepath = str(p)
        bpy.ops.render.render(write_still=True)
        tiles.append(p)

    # Contact sheet: 4 tiles side by side.
    sheet = bpy.data.images.new("sheet", size * len(tiles), size)
    px = [0.0] * (size * len(tiles) * size * 4)
    for i, p in enumerate(tiles):
        img = bpy.data.images.load(str(p))
        src_px = list(img.pixels)
        for y in range(size):
            row = y * size * 4
            dst = (y * size * len(tiles) + i * size) * 4
            px[dst:dst + size * 4] = src_px[row:row + size * 4]
        bpy.data.images.remove(img)
        p.unlink()
    sheet.pixels = px
    sheet.filepath_raw = str(out)
    sheet.file_format = "PNG"
    sheet.save()
    print(f"preview: {out}")


if __name__ == "__main__":
    main()
