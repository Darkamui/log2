-- mGBA 0.10.5 Lua: controller input and read-only evidence capture.
-- No emu:write*, cheats, ROM patches or state injection.
assert(gate1b_root, "Set gate1b_root to the repository root first")
local root = gate1b_root .. "/reviews/1B/"
local queue, remaining, current = {}, 0, nil
local function write(path, data)
    local file = assert(io.open(root .. path, "wb"))
    file:write(data)
    file:close()
end
local function capture(name)
    assert(name:match("^[a-zA-Z0-9_-]+$"), "Unsafe capture name")
    emu:screenshot(root .. name .. ".png")
    emu:saveStateFile(root .. name .. ".ss0")
    write(name .. "-ewram.bin", emu:readRange(0x02000000, 0x40000))
    write(name .. "-iwram.bin", emu:readRange(0x03000000, 0x8000))
    write(name .. "-vram.bin", emu:readRange(0x06000000, 0x18000))
    write(name .. "-palette.bin", emu:readRange(0x05000000, 0x400))
    write(name .. "-oam.bin", emu:readRange(0x07000000, 0x400))
    write(name .. "-registers.bin", emu:readRange(0x04000000, 0x60))
    write(name .. "-frame.txt", tostring(emu:currentFrame()))
end
callbacks:add("frame", function()
    local ok, problem = pcall(function()
        if current then
            remaining = remaining - 1
            if remaining <= 0 then
                emu:setKeys(0)
                if current.capture then capture(current.capture) end
                current = nil
            end
        end
        if not current and #queue == 0 then
            local file = io.open(root .. "command.lua", "r")
            if file then
                local code = file:read("*a")
                file:close()
                os.remove(root .. "command.lua")
                queue = assert(load(code, "gate1b-command", "t", {}))()
            end
        end
        if not current and #queue > 0 then
            current = table.remove(queue, 1)
            remaining = current.frames or 1
            emu:setKeys(current.keys or 0)
        end
        if not current and #queue == 0 then
            write("controller-idle.txt", tostring(emu:currentFrame()))
        else
            os.remove(root .. "controller-idle.txt")
        end
    end)
    if not ok then
        write("controller-error.txt", tostring(problem))
        emu:setKeys(0)
        queue, current = {}, nil
    end
end)
write("controller-loaded.txt", "mGBA " .. emu:getGameCode())
