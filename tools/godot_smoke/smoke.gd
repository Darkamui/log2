# B0 smoke test: render a synthetic toon-lit scene with Forward+ and save one frame.
# usage: godot --path tools/godot_smoke --script smoke.gd -- <out.png> [<out.json>]
# Writes the frame and a JSON report (adapter, API, renderer, frame timing). No game assets.
extends SceneTree

const WARMUP := 30
const TIMED := 240

var _out_png := ""
var _out_json := ""
var _frames := 0
var _t0 := 0


func _initialize() -> void:
	var args := OS.get_cmdline_user_args()
	_out_png = args[0] if args.size() > 0 else "user://smoke.png"
	_out_json = args[1] if args.size() > 1 else _out_png.get_basename() + ".json"
	var root3d := Node3D.new()
	get_root().add_child(root3d)

	var env := WorldEnvironment.new()
	env.environment = Environment.new()
	env.environment.background_mode = Environment.BG_COLOR
	env.environment.background_color = Color(0.12, 0.14, 0.18)
	env.environment.ambient_light_color = Color(0.4, 0.45, 0.5)
	env.environment.ssao_enabled = true
	env.environment.glow_enabled = true
	root3d.add_child(env)

	var sun := DirectionalLight3D.new()
	sun.rotation_degrees = Vector3(-50, 30, 0)
	sun.shadow_enabled = true
	root3d.add_child(sun)

	var ground := MeshInstance3D.new()
	ground.mesh = PlaneMesh.new()
	(ground.mesh as PlaneMesh).size = Vector2(12, 12)
	var gmat := StandardMaterial3D.new()
	gmat.albedo_color = Color(0.35, 0.55, 0.25)
	ground.material_override = gmat
	root3d.add_child(ground)

	# A small grid of toon-shaded capsules stands in for characters (shadow + outline-free toon path).
	for i in 25:
		var m := MeshInstance3D.new()
		m.mesh = CapsuleMesh.new()
		var mat := StandardMaterial3D.new()
		mat.albedo_color = Color.from_hsv(i / 25.0, 0.6, 0.9)
		mat.diffuse_mode = BaseMaterial3D.DIFFUSE_TOON
		mat.specular_mode = BaseMaterial3D.SPECULAR_TOON
		m.material_override = mat
		m.position = Vector3((i % 5) * 2.0 - 4.0, 1.0, int(i / 5) * 2.0 - 4.0)
		root3d.add_child(m)

	var cam := Camera3D.new()
	cam.position = Vector3(0, 9, 9)
	cam.rotation_degrees = Vector3(-45, 0, 0)
	root3d.add_child(cam)
	cam.make_current()


func _process(_delta: float) -> bool:
	_frames += 1
	if _frames == WARMUP:
		_t0 = Time.get_ticks_usec()
	if _frames < WARMUP + TIMED:
		return false
	var ms := (Time.get_ticks_usec() - _t0) / 1000.0 / TIMED
	var img := get_root().get_texture().get_image()
	var err := img.save_png(_out_png)
	var report := {
		"godot": Engine.get_version_info().string,
		"adapter": RenderingServer.get_video_adapter_name(),
		"vendor": RenderingServer.get_video_adapter_vendor(),
		"api": RenderingServer.get_video_adapter_api_version(),
		"method": ProjectSettings.get_setting("rendering/renderer/rendering_method"),
		"frame_ms_mean": ms,
		"vsync": DisplayServer.window_get_vsync_mode(),
		"image": [img.get_width(), img.get_height()],
		"save_error": err,
	}
	var f := FileAccess.open(_out_json, FileAccess.WRITE)
	f.store_string(JSON.stringify(report, " "))
	f.close()
	print(JSON.stringify(report))
	return true
