/* log2probe: headless mGBA 0.10.5 harness driven by a line protocol on stdin.
 *
 * Every command answers with one line starting "ok" or "err". Commands:
 *   rom PATH                 load a ROM (read-only; the file is never written)
 *   load_save PATH           attach a battery save as *temporary* (never written back)
 *   reset                    reset the core
 *   loadstate PATH           load a savestate (raw or PNG-embedded .ss0)
 *   savestate PATH           write a savestate to PATH
 *   run N KEYS               run N frames holding KEYS (hex GBA key mask)
 *   read ADDR LEN            bus-read LEN bytes -> "ok <hex>"
 *   write ADDR HEX           bus-write bytes
 *   ioregs                   dump the 0x400-byte I/O register *shadow* (includes write-only regs)
 *   shot PATH                write the 240x160 frame as raw RGBX8888
 *   layers MASK              enable video layers by bit (0..3 = BG0..3, 4 = OBJ, 5/6 = WIN0/1)
 *   trace N KEYS SPEC        run N frames; after each frame print "f <frame> <hex>..." for
 *                            SPEC = comma-separated ADDR:LEN ranges, or "io:OFF:LEN" for the
 *                            I/O shadow; then "ok"
 *   frame                    print the core frame counter
 *   quit
 * Numbers accept 0x prefixes. Key mask bits: A=1 B=2 Sel=4 Start=8 Right=10 Left=20 Up=40
 * Down=80 R=100 L=200.
 */
#include <mgba/core/core.h>
#include <mgba/core/log.h>
#include <mgba/core/serialize.h>
#include <mgba/gba/core.h>
#include <mgba/internal/gba/gba.h>
#include <mgba-util/vfs.h>

#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#define WIDTH 240
#define HEIGHT 160
#define MAX_RANGES 32

static color_t videoBuffer[256 * HEIGHT];
static struct mCore* core;
static bool romLoaded;

static void quietLog(struct mLogger* logger, int category, enum mLogLevel level, const char* format, va_list args) {
	(void) logger;
	(void) category;
	if (level & (mLOG_FATAL | mLOG_ERROR)) {
		fprintf(stderr, "mgba: ");
		vfprintf(stderr, format, args);
		fprintf(stderr, "\n");
	}
}

static struct mLogger logger = { .log = quietLog };

static void printHex(const uint8_t* data, size_t len) {
	static const char digits[] = "0123456789abcdef";
	for (size_t i = 0; i < len; ++i) {
		putchar(digits[data[i] >> 4]);
		putchar(digits[data[i] & 15]);
	}
}

static uint8_t* ioShadow(void) {
	struct GBA* gba = core->board;
	return (uint8_t*) gba->memory.io;
}

struct Range {
	bool io;
	uint32_t addr;
	uint32_t len;
};

static int parseRanges(char* spec, struct Range* ranges) {
	int n = 0;
	for (char* tok = strtok(spec, ","); tok && n < MAX_RANGES; tok = strtok(NULL, ",")) {
		struct Range r = { 0 };
		if (strncmp(tok, "io:", 3) == 0) {
			r.io = true;
			tok += 3;
		}
		char* colon = strchr(tok, ':');
		if (!colon) {
			return -1;
		}
		*colon = '\0';
		r.addr = strtoul(tok, NULL, 0);
		r.len = strtoul(colon + 1, NULL, 0);
		if (!r.len || (r.io && r.addr + r.len > 0x400)) {
			return -1;
		}
		ranges[n++] = r;
	}
	return n;
}

static void emitRanges(const struct Range* ranges, int n) {
	uint8_t buf[4096];
	printf("f %u", core->frameCounter(core));
	for (int i = 0; i < n; ++i) {
		putchar(' ');
		if (ranges[i].io) {
			printHex(ioShadow() + ranges[i].addr, ranges[i].len);
			continue;
		}
		uint32_t left = ranges[i].len;
		uint32_t addr = ranges[i].addr;
		while (left) {
			uint32_t chunk = left > sizeof(buf) ? sizeof(buf) : left;
			for (uint32_t j = 0; j < chunk; ++j) {
				buf[j] = core->busRead8(core, addr + j);
			}
			printHex(buf, chunk);
			addr += chunk;
			left -= chunk;
		}
	}
	putchar('\n');
}

static bool needRom(void) {
	if (!romLoaded) {
		puts("err no rom loaded");
		return false;
	}
	return true;
}

static void handle(char* line) {
	char* cmd = strtok(line, " \t\r\n");
	if (!cmd) {
		return;
	}
	char* a1 = strtok(NULL, " \t\r\n");
	char* a2 = strtok(NULL, " \t\r\n");
	char* a3 = strtok(NULL, "\r\n");

	if (!strcmp(cmd, "rom")) {
		if (!a1 || !mCoreLoadFile(core, a1)) {
			puts("err cannot load rom");
			return;
		}
		romLoaded = true;
		core->reset(core);
		puts("ok");
	} else if (!strcmp(cmd, "load_save")) {
		if (!needRom()) return;
		if (!a1 || !mCoreLoadSaveFile(core, a1, true)) {
			puts("err cannot load save");
			return;
		}
		puts("ok");
	} else if (!strcmp(cmd, "reset")) {
		if (!needRom()) return;
		core->reset(core);
		puts("ok");
	} else if (!strcmp(cmd, "loadstate") || !strcmp(cmd, "savestate")) {
		if (!needRom()) return;
		/* Raw serialized core only (PNG wrappers are unwrapped by the Python client). */
		bool load = cmd[0] == 'l';
		size_t size = core->stateSize(core);
		void* state = calloc(1, size);
		FILE* f = a1 && state ? fopen(a1, load ? "rb" : "wb") : NULL;
		if (!f) {
			free(state);
			puts("err cannot open state file");
			return;
		}
		bool okay;
		if (load) {
			okay = fread(state, 1, size, f) == size && core->loadState(core, state);
		} else {
			okay = core->saveState(core, state) && fwrite(state, 1, size, f) == size;
		}
		fclose(f);
		free(state);
		puts(okay ? "ok" : "err state operation failed");
	} else if (!strcmp(cmd, "run")) {
		if (!needRom()) return;
		unsigned n = a1 ? strtoul(a1, NULL, 0) : 1;
		core->setKeys(core, a2 ? strtoul(a2, NULL, 16) : 0);
		for (unsigned i = 0; i < n; ++i) {
			core->runFrame(core);
		}
		printf("ok %u\n", core->frameCounter(core));
	} else if (!strcmp(cmd, "read")) {
		if (!needRom()) return;
		if (!a1 || !a2) {
			puts("err usage: read ADDR LEN");
			return;
		}
		uint32_t addr = strtoul(a1, NULL, 0);
		uint32_t len = strtoul(a2, NULL, 0);
		fputs("ok ", stdout);
		for (uint32_t i = 0; i < len; ++i) {
			uint8_t b = core->busRead8(core, addr + i);
			printHex(&b, 1);
		}
		putchar('\n');
	} else if (!strcmp(cmd, "write")) {
		if (!needRom()) return;
		if (!a1 || !a2 || strlen(a2) % 2) {
			puts("err usage: write ADDR HEX");
			return;
		}
		uint32_t addr = strtoul(a1, NULL, 0);
		for (size_t i = 0; a2[i * 2]; ++i) {
			char pair[3] = { a2[i * 2], a2[i * 2 + 1], 0 };
			core->busWrite8(core, addr + (uint32_t) i, (uint8_t) strtoul(pair, NULL, 16));
		}
		puts("ok");
	} else if (!strcmp(cmd, "ioregs")) {
		if (!needRom()) return;
		fputs("ok ", stdout);
		printHex(ioShadow(), 0x400);
		putchar('\n');
	} else if (!strcmp(cmd, "shot")) {
		if (!needRom()) return;
		FILE* f = a1 ? fopen(a1, "wb") : NULL;
		if (!f) {
			puts("err cannot open output");
			return;
		}
		for (int y = 0; y < HEIGHT; ++y) {
			fwrite(&videoBuffer[y * 256], sizeof(color_t), WIDTH, f);
		}
		fclose(f);
		puts("ok");
	} else if (!strcmp(cmd, "layers")) {
		if (!needRom()) return;
		unsigned mask = a1 ? strtoul(a1, NULL, 0) : 0x7F;
		const struct mCoreChannelInfo* info;
		size_t count = core->listVideoLayers(core, &info);
		for (size_t i = 0; i < count; ++i) {
			core->enableVideoLayer(core, info[i].id, (mask >> info[i].id) & 1);
		}
		puts("ok");
	} else if (!strcmp(cmd, "trace")) {
		if (!needRom()) return;
		if (!a1 || !a2 || !a3) {
			puts("err usage: trace N KEYS SPEC");
			return;
		}
		struct Range ranges[MAX_RANGES];
		int n = parseRanges(a3, ranges);
		if (n <= 0) {
			puts("err bad range spec");
			return;
		}
		unsigned frames = strtoul(a1, NULL, 0);
		core->setKeys(core, strtoul(a2, NULL, 16));
		for (unsigned i = 0; i < frames; ++i) {
			core->runFrame(core);
			emitRanges(ranges, n);
		}
		puts("ok");
	} else if (!strcmp(cmd, "frame")) {
		if (!needRom()) return;
		printf("ok %u\n", core->frameCounter(core));
	} else if (!strcmp(cmd, "quit")) {
		puts("ok");
		fflush(stdout);
		exit(0);
	} else {
		puts("err unknown command");
	}
}

int main(void) {
	mLogSetDefaultLogger(&logger);
	core = GBACoreCreate();
	if (!core || !core->init(core)) {
		fprintf(stderr, "cannot create core\n");
		return 1;
	}
	mCoreInitConfig(core, NULL);
	core->setVideoBuffer(core, videoBuffer, 256);
	puts("ok log2probe ready");
	fflush(stdout);

	char line[8192];
	while (fgets(line, sizeof(line), stdin)) {
		handle(line);
		fflush(stdout);
	}
	core->deinit(core);
	return 0;
}
