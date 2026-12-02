using System.Drawing.Imaging;
using System.Security.Cryptography;
using System.Text.Json;
using DrGero.IO;
using DrGero;
using DrGero.Config;
using DrGero.Engine;
using DrGero.Rendering;
using DrGero.Types;

// Calls read-only APIs in the separately obtained, pinned Legacy binaries.
// No upstream source is incorporated and no ROM save/import/patch API is called.
if (args.Length < 3) { Console.Error.WriteLine("ROM OUTPUT inventory|sprite ID|map INDEX"); return 2; }
var bytes = File.ReadAllBytes(args[0]);
const string expected = "6e6c370c339ec9171cb1956adf837a0d342a197f78964882ef46c3086656ff75";
string Hash(byte[] data) => Convert.ToHexString(SHA256.HashData(data)).ToLowerInvariant();
if (Hash(bytes) != expected) throw new InvalidDataException("Gate 1B input hash mismatch");
var rom = ROM.FromBytes(bytes);
var game = DrGero.Loader.GameLibrary.FindByCode(Path.Combine(AppContext.BaseDirectory, "games"), "ALFE")
    ?? throw new InvalidDataException("ALFE profile absent");
var output = Path.GetFullPath(args[1]);
Directory.CreateDirectory(output);
var options = new JsonSerializerOptions { WriteIndented = true, IncludeFields = true };
void Json(string name, object value) => File.WriteAllText(Path.Combine(output, name), JsonSerializer.Serialize(value, options));
var log2 = new Bulma.LOG2.DBZLOG2(game);
log2.Load(rom);
if (args[2] == "inventory") {
    Json("form_assignments.json", DrGero.Quests.ScriptScan.FormAssignments(rom).Select(a => new { slot = a.Slot, sprite = a.Sprite, where = a.Where }));
    Json("maps.json", log2.MapEntries.Select((e, i) => new { index = i, entry = e,
        map_offset = BitConverter.ToUInt32(bytes, e.VariationArray) & 0xffffff,
        spawns = EntityReader.ReadMapScripts(rom, e, game).Select(s => new { kind = s.Kind.ToString(), s.TypeId, s.X, s.Y, s.StatIndex }) }));
    Json("display_rows.json", RosterTables.ReadDisplayRows(rom).Select((r, i) => new { index = i, row = r }));
    var ids = SpriteDump.SpriteIds(rom, game);
    var sprites = new List<object>();
    Directory.CreateDirectory(Path.Combine(output, "icons"));
    foreach (var id in ids) {
        var icon = CharacterIconReader.GetIcon(rom, game, id);
        if (icon != null) { using var copy = new Bitmap(icon); copy.Save(Path.Combine(output, "icons", $"{id:D3}.png"), ImageFormat.Png); }
        sprites.Add(new { id, name = ScouterNames.ForSprite(rom, game, id), record = BitConverter.ToUInt32(bytes, FrameImport.IndexAddress(rom, game) + id * 4) & 0xffffff,
            groups = FrameImport.GroupsIn(rom, id, game), icon = icon != null });
    }
    Json("sprites.json", sprites);
    Console.WriteLine($"Inventory: {ids.Count} sprite records, {log2.MapEntries.Count} maps");
} else if (args[2] == "sprite") {
    int id = int.Parse(args[3]);
    int record = (int)(BitConverter.ToUInt32(bytes, FrameImport.IndexAddress(rom, game) + id * 4) & 0xffffff);
    int groups = FrameImport.GroupsIn(rom, id, game);
    var records = new List<object>();
    var slots = new List<object>();
    for (int group = 0; group < groups; group++) for (int slot = 0; slot < 4; slot++) {
        int slotAddress = record + FrameImport.FirstGroup + group * FrameImport.GroupSize + slot * 4;
        uint pointer = BitConverter.ToUInt32(bytes, slotAddress);
        var frames = FrameImport.ReadStockArray(rom, record, pointer);
        slots.Add(new { group, slot, direction = FrameImport.SlotNames[slot], slotAddress, pointer, frame_count = frames.Count });
        for (int frame = 0; frame < frames.Count; frame++) {
            var descriptor = frames[frame];
            records.Add(new { group, slot, frame, descriptor_address = (pointer & 0xffffff) + 12 * frame,
                descriptor_hex = Convert.ToHexString(descriptor), resource_address = BitConverter.ToUInt32(descriptor, 8) & 0xffffff,
                source_x = (sbyte)descriptor[0], source_y = (sbyte)descriptor[1], width = descriptor[2], height = descriptor[3],
                flip_x = (descriptor[7] & 0x10) != 0, duration_ticks = (int?)null });
        }
    }
    int exported = SpriteDump.DumpSprite(rom, id, output);
    var remap = FrameImport.ColourRemap(rom, record);
    string folder = Path.Combine(output, SpriteDump.FolderName(id));
    File.WriteAllBytes(Path.Combine(folder, "record.bin"), rom.ReadBytesAt(record, FrameImport.RecordExtent(rom, record)));
    if (remap != null) File.WriteAllBytes(Path.Combine(folder, "colour_remap.bin"), remap);
    Json($"{SpriteDump.FolderName(id)}/source.json", new { sprite_id = id, record_address = record, group_count = groups,
        exported, expected_descriptors = records.Count, colour_remap = remap != null, slots, frames = records,
        enumeration_limit = "Pinned Legacy ReadStockArray: at most 8 descriptors, stopped at next slot pointer/invalid descriptor" });
    if (exported != records.Count) throw new InvalidDataException($"Missing sprite frames: {exported}/{records.Count}");
    foreach (var (name, address) in new[] { ("obj_palette", game.OBJPaletteOffset), ("bg_palette", game.BGPaletteOffset) })
        File.WriteAllBytes(Path.Combine(output, name + ".rgb555le.bin"), rom.ReadBytesAt(address, 512));
    Console.WriteLine($"Sprite {id}: {exported}/{records.Count} descriptors, {groups} groups; remap={remap != null}");
} else if (args[2] == "scripts") {
    string prefix = $"Zone {args[3]} Area {args[4]} ";
    var lines = new List<string>();
    foreach (var (label, address) in DrGero.Quests.ScriptScan.EnumerateScripts(bytes).Where(s => s.Label.StartsWith(prefix))) {
        lines.Add($"// {label} ROM 0x{address:X8}");
        lines.Add(Legacy.Zenkai.ZenkaiDisassembler.Disassemble(bytes[(int)(address & 0xffffff)..]));
    }
    File.WriteAllLines(Path.Combine(output, "scripts.txt"), lines);
    Console.WriteLine($"{lines.Count / 2} scripts for {prefix}");
} else if (args[2] == "map") {
    int index = int.Parse(args[3]);
    int variation = args.Length > 4 ? int.Parse(args[4]) : 0;
    var entry = log2.MapEntries[index];
    if (variation < 0 || variation >= entry.Variation) throw new ArgumentOutOfRangeException("variation");
    int Pointer(int address) => (int)(BitConverter.ToUInt32(bytes, address) & 0xffffff);
    int map = Pointer(entry.VariationArray + variation * 4);
    var size = MapResizer.ReadSize(rom, map);
    var rendered = MapRenderer.RenderMap(rom, game, map, new MapRenderOptions());
    using (rendered.bitmap) rendered.bitmap.Save(Path.Combine(output, "upstream_editor_composite.png"), ImageFormat.Png);
    File.WriteAllBytes(Path.Combine(output, "map_header.bin"), rom.ReadBytesAt(map, 0x50));
    var ranges = new List<object>();
    foreach (var (range, sheet) in rendered.tilesets.OrderBy(kv => kv.Key.Start.Value)) {
        string file = $"tileset_{range.Start.Value}_{range.End.Value}.png";
        sheet.Save(Path.Combine(output, file), ImageFormat.Png);
        ranges.Add(new { start = range.Start.Value, end = range.End.Value, file, width = sheet.Width, height = sheet.Height });
    }
    var animations = new List<object>();
    int sequenceCount = BitConverter.ToInt32(bytes, map + 12), sequenceTable = Pointer(map + 16);
    Directory.CreateDirectory(Path.Combine(output, "animated_tiles"));
    for (int i = 0; i < sequenceCount; i++) {
        int header = Pointer(sequenceTable + i * 4);
        int strips = bytes[header], tiles = bytes[header + 1], start = BitConverter.ToUInt16(bytes, header + 2);
        var phases = new List<object>();
        for (int phase = 0; phase < strips; phase++) {
            int resource = Pointer(header + 4 + phase * 4);
            string name = $"animated_tiles/sequence{i}_phase{phase}.bin";
            byte[] decoded = JCALG1.DecompressUnknownHeader(rom, resource);
            File.WriteAllBytes(Path.Combine(output, name), decoded);
            phases.Add(new { phase, resource_address = resource, file = name, decoded_length = decoded.Length });
        }
        animations.Add(new { index = i, header_address = header, tile_start = start, tile_count = tiles, phases, duration_ticks = (int?)null });
    }
    Json("animated_tiles.json", animations);
    var tileIds = TilesetTable.ReadAtlasIndices(rom, map);
    Json("tileset_slots.json", tileIds.Select((id, slot) => new { slot, atlas_id = id, bank = id >> 8, tile = id & 255 }));
    Directory.CreateDirectory(Path.Combine(output, "atlas"));
    foreach (int bank in tileIds.Select(id => id >> 8).Distinct().Order()) {
        int resource = Pointer(game.TileAtlasOffset + bank * 4);
        File.WriteAllBytes(Path.Combine(output, "atlas", $"bank_{bank:D3}.bin"), JCALG1.Decompress(rom, resource));
        using var copy = new Bitmap(MapRenderer.GetTilesetImage(rom, game, bank * 256, MapRenderer.ReadBGPalette(rom, game)));
        copy.Save(Path.Combine(output, "atlas", $"bank_{bank:D3}.png"), ImageFormat.Png);
    }
    var resources = new List<object>();
    foreach (var (name, field) in new[] { ("decoration_graphics", 0x2c), ("collision", 0x34), ("projectile_mask", 0x38), ("tileset_table", 0x48) }) {
        int resource = Pointer(map + field);
        if (resource == 0) continue;
        byte[] decoded = JCALG1.Decompress(rom, resource);
        File.WriteAllBytes(Path.Combine(output, name + ".bin"), decoded);
        resources.Add(new { name, pointer_field = map + field, resource_address = resource, decoded_length = decoded.Length,
            resource_header_hex = Convert.ToHexString(rom.ReadBytesAt(resource, 8)) });
    }
    var layers = new List<object>();
    for (int i = 0; i < 4; i++) {
        int address = Pointer(map + 0x14 + i * 4);
        var layer = MapRenderer.DrawLayer(rom, game, address, rendered.tilesets, rendered.usedTilesets);
        layer.bitmap.Save(Path.Combine(output, $"layer{i}.png"), ImageFormat.Png);
        var tiled = TileLayerEditor.Open(rom, address, game);
        if (tiled != null) File.WriteAllBytes(Path.Combine(output, $"layer{i}_tilemap.u16le.bin"), tiled.ExportTilemap());
        layers.Add(new { index = i, address, handler = address == 0 ? 0 : Pointer(address), unsupported = layer.unsupported,
            priority = bytes[map + 4 + i] & 3, width = layer.bitmap.Width, height = layer.bitmap.Height,
            cols = tiled?.NumCols * TileLayerEditor.ChunkTiles, rows = tiled?.NumRows * TileLayerEditor.ChunkTiles,
            offset_x = tiled?.OffX, offset_y = tiled?.OffY });
    }
    var entities = EntityReader.ReadMapScripts(rom, entry, game)
        .Concat(EntityReader.ReadObjectArray(rom, entry)).Concat(EntityReader.ReadLevelGates(rom, entry))
        .Concat(EntityReader.ReadMapTriggers(rom, entry)).Concat(EntityReader.ReadMapItems(rom, entry, map))
        .Concat(EntityReader.ReadVariationTriggers(rom, map))
        .Concat(EntityReader.ReadGraphicObjects(rom, map)).ToList();
    Json("entities.json", entities.Select(e => new { kind = e.Kind.ToString(), data = e,
        name = e.Kind == MapEntry.EntityKind.Enemy ? ScouterNames.ForEnemy(rom, game, e.StatIndex, e.TypeId) : null }));
    Directory.CreateDirectory(Path.Combine(output, "decorations"));
    foreach (var (address, sprite) in MapRenderer.RenderGraphicObjectSprites(rom, game, map))
        using (sprite) sprite.Save(Path.Combine(output, "decorations", $"{address:X6}.png"), ImageFormat.Png);
    Json("map.json", new { index, variation_index = variation, entry, map_address = map, pixel_width = size.Width, pixel_height = size.Height,
        bg_blend_config = BitConverter.ToUInt32(bytes, map), unsupported = rendered.hasUnsupportedLayer, layers, tilesets = ranges, resources,
        warning = "Upstream editor composite includes a void-filler tint; compare raw layers and an independent reconstruction against mGBA." });
    foreach (var (name, address) in new[] { ("obj_palette", game.OBJPaletteOffset), ("bg_palette", game.BGPaletteOffset) })
        File.WriteAllBytes(Path.Combine(output, name + ".rgb555le.bin"), rom.ReadBytesAt(address, 512));
    Console.WriteLine($"Map {index} variation {variation}, Z{entry.Zone}A{entry.Area}: {size.Width}x{size.Height}, {entities.Count} entities; unsupported={rendered.hasUnsupportedLayer}");
} else if (args[2] == "portrait") {
    // Dialogue portrait: Portrait_Table 0x083EC9D4 (115 pointers) -> JCALG1 -> 64x64 8bpp; palette 0x081DA6C8.
    // Table and palette addresses come from DBZKit DialogPreview.cs (Character_GetPortraitResource decompile).
    const int table = 0x3EC9D4, entries = 115, palette = 0x1DA6C8;
    int index = int.Parse(args[3]);
    if (index < 0 || index >= entries) throw new ArgumentOutOfRangeException("index");
    int resource = (int)(BitConverter.ToUInt32(bytes, table + index * 4) & 0xffffff);
    byte[] decoded = JCALG1.Decompress(rom, resource);
    string folder = Path.Combine(output, "portraits");
    Directory.CreateDirectory(folder);
    File.WriteAllBytes(Path.Combine(folder, $"portrait_{index:D3}.8bpp.bin"), decoded);
    File.WriteAllBytes(Path.Combine(folder, "portrait_palette.rgb555le.bin"), rom.ReadBytesAt(palette, 512));
    Json($"portraits/portrait_{index:D3}.json", new { index, table_address = 0x08000000 + table, resource_address = resource,
        resource_header_hex = Convert.ToHexString(rom.ReadBytesAt(resource, 8)), decoded_length = decoded.Length,
        width = 64, height = 64, layout = "8bpp linear, row-major (as DialogPreview GBA.Render8bpp)", palette_address = 0x08000000 + palette });
    Console.WriteLine($"Portrait {index}: resource 0x{resource:X6}, {decoded.Length} bytes");
} else throw new ArgumentException("Unknown operation");
if (Hash(File.ReadAllBytes(args[0])) != expected) throw new IOException("Source ROM changed");
Console.WriteLine("Source SHA-256 unchanged");
return 0;
