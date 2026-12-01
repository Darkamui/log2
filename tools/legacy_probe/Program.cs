using System.Reflection;
using System.Security.Cryptography;
using System.Text.Json;

// Run beside the pinned DBZKit binaries so its unmodified LoadProfile method
// resolves the same games/ directory as the GUI. No export or decoder is called.
if (args.Length != 1)
{
    Console.Error.WriteLine("Usage: LegacyProbe.exe ROM | --self-test");
    return 2;
}
var assembly = Assembly.LoadFrom(Path.Combine(AppContext.BaseDirectory, "DBZKit.dll"));
var method = assembly.GetType("DBZKit.RomBrowser", throwOnError: true)!
    .GetMethod("LoadProfile", BindingFlags.Public | BindingFlags.Static)!;
string? Problem(byte[] data)
{
    var value = method.Invoke(null, new object[] { data })!;
    return (string?)value.GetType().GetField("Item2")!.GetValue(value);
}
if (args[0] == "--self-test")
{
    int failed = 0;
    foreach (var (code, expected) in new[] { ("ALFE", true), ("ZZZZ", false) })
    {
        var synthetic = new byte[0xc0];
        System.Text.Encoding.ASCII.GetBytes(code).CopyTo(synthetic, 0xac);
        bool ok = (Problem(synthetic) is null) == expected;
        Console.WriteLine($"{(ok ? "PASS" : "FAIL")}: synthetic {code} profile presence == {expected}");
        if (!ok) failed++;
    }
    Console.WriteLine("Synthetic profile-selection checks only; not ROM or decoder validation.");
    return failed == 0 ? 0 : 1;
}
var bytes = File.ReadAllBytes(args[0]);
var before = Convert.ToHexString(SHA256.HashData(bytes));
var problem = Problem(bytes);
// Exercise the separate game factory as well. Source-reviewed constructor stores
// configuration only; no map, image, animation, or audio decoder is called.
var drGero = Assembly.LoadFrom(Path.Combine(AppContext.BaseDirectory, "DrGero.dll"));
var bulma = Assembly.LoadFrom(Path.Combine(AppContext.BaseDirectory, "Bulma.dll"));
var romObject = drGero.GetType("DrGero.IO.ROM", true)!.GetMethod("FromBytes")!
    .Invoke(null, new object[] { bytes });
var profiles = drGero.GetType("DrGero.Loader.GameLibrary", true)!.GetMethod("LoadAll")!
    .Invoke(null, new object[] { Path.Combine(AppContext.BaseDirectory, "games") });
var game = bulma.GetType("Bulma.GameFactory", true)!.GetMethod("Detect")!
    .Invoke(null, new[] { romObject, profiles });
var after = Convert.ToHexString(SHA256.HashData(File.ReadAllBytes(args[0])));
Console.WriteLine(JsonSerializer.Serialize(new {
    method = "DBZKit.RomBrowser.LoadProfile",
    assembly = assembly.Location,
    sha256_before = before.ToLowerInvariant(),
    sha256_after = after.ToLowerInvariant(),
    problem,
    profile_found = problem is null,
    game_factory_type = game?.GetType().FullName,
    note = "Profile selection only; no decoding, extraction, or ROM writes."
}, new JsonSerializerOptions { WriteIndented = true }));
return before != after ? 3 : problem is null && game is not null ? 0 : 1;
