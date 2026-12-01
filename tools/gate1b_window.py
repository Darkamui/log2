"""Targeted Win32 input/capture for the isolated Gate 1B mGBA process."""
import argparse
import ctypes as C
from ctypes import wintypes as W
import json
from pathlib import Path
import time

from PIL import Image


def main():
    p = argparse.ArgumentParser(__doc__)
    p.add_argument('--state', default='reviews/1B/mgba-process.json')
    p.add_argument('--title', default='mGBA - DBZ')
    p.add_argument('--hwnd', type=int, help='Select one of this process\'s enumerated windows')
    p.add_argument('--activate', action='store_true')
    p.add_argument('--native-key', action='store_true', help='Requires target foreground; for Qt shortcuts')
    p.add_argument('--key', type=int)
    p.add_argument('--hold', type=float, default=.1)
    p.add_argument('--text')
    p.add_argument('--click', type=int, nargs=2)
    p.add_argument('--wait', type=float, default=.3)
    p.add_argument('--capture')
    a = p.parse_args()
    state = json.loads(Path(a.state).read_text(encoding='utf-8-sig'))
    u, g, k = C.windll.user32, C.windll.gdi32, C.windll.kernel32
    u.SetProcessDPIAware()
    k.OpenProcess.restype = W.HANDLE
    process = k.OpenProcess(0x1000, False, state['pid'])
    if not process:
        raise RuntimeError('Recorded mGBA process is not running')
    k.QueryFullProcessImageNameW.argtypes = [W.HANDLE, W.DWORD, W.LPWSTR, C.POINTER(W.DWORD)]
    path, size = C.create_unicode_buffer(32768), W.DWORD(32768)
    if not k.QueryFullProcessImageNameW(process, 0, path, C.byref(size)):
        raise C.WinError()
    k.CloseHandle.argtypes = [W.HANDLE]
    k.CloseHandle(process)
    if Path(path.value).resolve() != Path(state['executable']).resolve():
        raise RuntimeError('Process identity changed')
    windows = []
    callback = C.WINFUNCTYPE(W.BOOL, W.HWND, W.LPARAM)
    @callback
    def visit(hwnd, _):
        owner = W.DWORD()
        u.GetWindowThreadProcessId(hwnd, C.byref(owner))
        if owner.value == state['pid']:
            title = C.create_unicode_buffer(512)
            u.GetWindowTextW(hwnd, title, 512)
            if title.value:
                windows.append((hwnd, title.value))
        return True
    u.EnumWindows(visit, 0)
    print(json.dumps({'windows': windows}))
    matches = [(h, t) for h, t in windows if (h == a.hwnd if a.hwnd else a.title in t)]
    if len(matches) != 1:
        raise RuntimeError(f'Expected one target window for {a.title!r}: {matches}')
    hwnd, title = matches[0]
    if a.activate:
        u.SetForegroundWindow.argtypes = [W.HWND]
        u.SetForegroundWindow(hwnd)
        time.sleep(.2)
    u.PostMessageW.argtypes = [W.HWND, W.UINT, W.WPARAM, W.LPARAM]
    if a.click:
        xy = a.click[0] | (a.click[1] << 16)
        u.PostMessageW(hwnd, 0x201, 1, xy)
        u.PostMessageW(hwnd, 0x202, 0, xy)
    if a.text:
        for ch in a.text:
            u.PostMessageW(hwnd, 0x102, ord(ch), 1)
    if a.key:
        if a.native_key:
            u.GetForegroundWindow.restype = W.HWND
            if u.GetForegroundWindow() != hwnd:
                raise RuntimeError('Refusing native input: target is not foreground')
            u.keybd_event(a.key, 0, 0, 0)
            time.sleep(a.hold)
            u.keybd_event(a.key, 0, 2, 0)
        else:
            u.PostMessageW(hwnd, 0x100, a.key, 1)
            time.sleep(a.hold)
            u.PostMessageW(hwnd, 0x101, a.key, 0xC0000001)
    time.sleep(a.wait)
    if a.capture:
        rect = W.RECT()
        u.GetWindowRect(hwnd, C.byref(rect))
        width, height = rect.right - rect.left, rect.bottom - rect.top
        u.GetWindowDC.restype = W.HDC
        u.GetWindowDC.argtypes = [W.HWND]
        g.CreateCompatibleDC.restype = W.HDC
        g.CreateCompatibleDC.argtypes = [W.HDC]
        g.CreateCompatibleBitmap.restype = W.HBITMAP
        g.CreateCompatibleBitmap.argtypes = [W.HDC, C.c_int, C.c_int]
        g.SelectObject.restype = W.HANDLE
        g.SelectObject.argtypes = [W.HDC, W.HANDLE]
        u.PrintWindow.argtypes = [W.HWND, W.HDC, W.UINT]
        dc = u.GetWindowDC(hwnd)
        memory = g.CreateCompatibleDC(dc)
        bitmap = g.CreateCompatibleBitmap(dc, width, height)
        old = g.SelectObject(memory, bitmap)
        try:
            if not u.PrintWindow(hwnd, memory, 2):
                raise RuntimeError('PrintWindow failed')
            class Info(C.Structure):
                _fields_ = [('size', W.DWORD), ('width', W.LONG), ('height', W.LONG),
                            ('planes', W.WORD), ('bits', W.WORD), ('compression', W.DWORD),
                            ('image_size', W.DWORD), ('xppm', W.LONG), ('yppm', W.LONG),
                            ('used', W.DWORD), ('important', W.DWORD)]
            info = Info(C.sizeof(Info), width, -height, 1, 32, 0, 0, 0, 0, 0, 0)
            data = C.create_string_buffer(width * height * 4)
            g.SelectObject(memory, old)
            g.GetDIBits.argtypes = [W.HDC, W.HBITMAP, W.UINT, W.UINT, C.c_void_p, C.c_void_p, W.UINT]
            if g.GetDIBits(memory, bitmap, 0, height, data, C.byref(info), 0) != height:
                raise RuntimeError('GetDIBits failed')
            Image.frombytes('RGB', (width, height), data.raw, 'raw', 'BGRX').save(a.capture)
        finally:
            g.SelectObject(memory, old)
            g.DeleteObject.argtypes = [W.HANDLE]
            g.DeleteDC.argtypes = [W.HDC]
            u.ReleaseDC.argtypes = [W.HWND, W.HDC]
            g.DeleteObject(bitmap)
            g.DeleteDC(memory)
            u.ReleaseDC(hwnd, dc)
        print(json.dumps({'capture': a.capture, 'title': title}))


if __name__ == '__main__':
    main()
