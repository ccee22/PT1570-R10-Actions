// SPDX-License-Identifier: GPL-2.0-only
/*
 * regtool - minimal userspace diagnostic for Realtek rtw89 PCIe WiFi chips
 * (RTL8852C / RTL8192XB family as used on RTL9617C ONTs).
 *
 * It maps BAR0 of the PCIe function and provides raw 32-bit MAC/BB register
 * access plus a physical eFuse dump using the same DDV sequence as the
 * rtw89 kernel driver (see rtw89 efuse.c).  Read-only by default; the only
 * commands that write are "w" / "wm" and the eFuse read sequence itself.
 *
 *   regtool <bdf> r <addr> [count]
 *   regtool <bdf> dump <start> <end>        (32-bit words, inclusive)
 *   regtool <bdf> w <addr> <value>
 *   regtool <bdf> wm <addr> <mask> <value>   (read-modify-write)
 *   regtool <bdf> efuse [start] [len]        (physical eFuse dump, hex)
 *   regtool <bdf> txpwr                       (TX power related registers)
 *
 * <bdf> is a PCI domain:bus:dev.fn string, e.g. 0000:01:00.0
 */
#define _GNU_SOURCE
#include <errno.h>
#include <fcntl.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/mman.h>
#include <time.h>
#include <unistd.h>

#define BIT(n) (1u << (n))
#define BIT16(n) ((uint16_t)(1u << (n)))

#define R_AX_SYS_ISO_CTRL	0x0000
#define B_AX_PWC_EV2EF_B15	BIT16(15)
#define B_AX_PWC_EV2EF_B14	BIT16(14)
#define B_AX_ISO_EB2CORE	BIT16(8)
#define R_AX_SYS_WL_EFUSE_CTRL	0x000A
#define B_AX_AUTOLOAD_SUS	BIT16(5)
#define R_AX_EFUSE_CTRL		0x0030
#define B_AX_EF_RDY		BIT(29)
#define B_AX_EF_ADDR_MASK	0x07FF0000
#define R_AX_PMC_DBG_CTRL2	0x00CC
#define B_AX_SYSON_DIS_PMCR_AX_WRMSK 0x04
#define R_AX_CK_EN		0xC004

static volatile uint8_t *base;
static size_t map_len;

static void die(const char *msg)
{
	fprintf(stderr, "regtool: %s: %s\n", msg, strerror(errno));
	exit(1);
}

static inline uint32_t rd32_raw(uint32_t addr)
{
	return *(volatile uint32_t *)(base + (addr & ~3u));
}

static inline uint16_t rd16_raw(uint32_t addr)
{
	return *(volatile uint16_t *)(base + (addr & ~1u));
}

static inline uint8_t rd8_raw(uint32_t addr)
{
	return *(volatile uint8_t *)(base + addr);
}

static inline void wr32_raw(uint32_t addr, uint32_t val)
{
	*(volatile uint32_t *)(base + (addr & ~3u)) = val;
}

static inline void wr16_raw(uint32_t addr, uint16_t val)
{
	*(volatile uint16_t *)(base + (addr & ~1u)) = val;
}

static inline void wr8_raw(uint32_t addr, uint8_t val)
{
	*(volatile uint8_t *)(base + addr) = val;
}

/* mirror rtw89_pci_ops_read32_cmac(): retry once clocks are (re)enabled */
static uint32_t rd32(uint32_t addr)
{
	uint32_t val;
	int i;

	for (i = 0; i < 8; i++) {
		val = rd32_raw(addr);
		if (val != 0xdeadbeef)
			return val;
		wr32_raw(R_AX_CK_EN, 0xffffffff);
		usleep(10);
	}
	return val;
}

static int parse_u32(const char *s, uint32_t *out)
{
	char *end = NULL;
	unsigned long long v;

	errno = 0;
	v = strtoull(s, &end, 0);
	if (errno || !end || end == s || *end)
		return -1;
	*out = (uint32_t)v;
	return 0;
}

static void usage(const char *p)
{
	fprintf(stderr,
		"usage: %s <bdf> r <addr> [count]\n"
		"       %s <bdf> dump <start> <end>\n"
		"       %s <bdf> w <addr> <value>\n"
		"       %s <bdf> wm <addr> <mask> <value>\n"
		"       %s <bdf> efuse [start] [len]\n"
		"       %s <bdf> txpwr\n",
		p, p, p, p, p, p);
	exit(2);
}

static int efuse_dump(uint32_t start, uint32_t len)
{
	uint8_t *buf;
	uint32_t addr, ctl = 0;
	int ret = 0;
	int i;

	buf = malloc(len);
	if (!buf)
		die("malloc");

	/* same power-up sequence as rtw89_enable_efuse_pwr_cut_ddv() */
	wr8_raw(R_AX_PMC_DBG_CTRL2,
	       rd8_raw(R_AX_PMC_DBG_CTRL2) | B_AX_SYSON_DIS_PMCR_AX_WRMSK);
	wr16_raw(R_AX_SYS_ISO_CTRL, rd16_raw(R_AX_SYS_ISO_CTRL) | B_AX_PWC_EV2EF_B14);
	usleep(1000);
	wr16_raw(R_AX_SYS_ISO_CTRL, rd16_raw(R_AX_SYS_ISO_CTRL) | B_AX_PWC_EV2EF_B15);
	wr16_raw(R_AX_SYS_ISO_CTRL, rd16_raw(R_AX_SYS_ISO_CTRL) & ~B_AX_ISO_EB2CORE);

	for (addr = start; addr < start + len; addr++) {
		wr32_raw(R_AX_EFUSE_CTRL, (addr << 16) & B_AX_EF_ADDR_MASK);
		for (i = 0; i < 1000000; i++) {
			ctl = rd32_raw(R_AX_EFUSE_CTRL);
			if (ctl & B_AX_EF_RDY)
				break;
		}
		if (!(ctl & B_AX_EF_RDY)) {
			fprintf(stderr, "efuse: read timeout at addr %u\n", addr);
			ret = -1;
			break;
		}
		buf[addr - start] = (uint8_t)(ctl & 0xff);
	}

	/* rtw89_disable_efuse_pwr_cut_ddv() */
	wr16_raw(R_AX_SYS_ISO_CTRL, rd16_raw(R_AX_SYS_ISO_CTRL) | B_AX_ISO_EB2CORE);
	wr16_raw(R_AX_SYS_ISO_CTRL, rd16_raw(R_AX_SYS_ISO_CTRL) & ~B_AX_PWC_EV2EF_B15);
	usleep(1000);
	wr16_raw(R_AX_SYS_ISO_CTRL, rd16_raw(R_AX_SYS_ISO_CTRL) & ~B_AX_PWC_EV2EF_B14);
	wr8_raw(R_AX_PMC_DBG_CTRL2,
		rd8_raw(R_AX_PMC_DBG_CTRL2) & ~B_AX_SYSON_DIS_PMCR_AX_WRMSK);

	if (ret)
		goto out;

	for (i = 0; i < (int)len; i++) {
		if (i % 16 == 0)
			printf("%04x:", start + i);
		printf(" %02x", buf[i]);
		if (i % 16 == 15)
			putchar('\n');
	}
	if (len % 16)
		putchar('\n');
out:
	free(buf);
	return ret;
}

static void cmd_txpwr(void)
{
	static const struct {
		uint32_t addr;
		const char *name;
	} regs[] = {
		{ 0x000A, "SYS_WL_EFUSE_CTRL" },
		{ 0x00F4, "SYS_STATUS1" },
		{ 0xC004, "CK_EN" },
		{ 0xD200, "PWR_RATE_CTRL" },
		{ 0xD204, "PWR_RATE_OFST_CTRL" },
		{ 0xD208, "PWR_0xD208" },
		{ 0xD20C, "PWR_0xD20C" },
		{ 0xD210, "PWR_0xD210" },
		{ 0xD214, "PWR_0xD214" },
		{ 0xD218, "PWR_0xD218" },
		{ 0xD21C, "PWR_0xD21C" },
		{ 0xD220, "PWR_COEXT_CTRL" },
		{ 0xD224, "PWR_0xD224" },
		{ 0xD228, "PWR_0xD228" },
		{ 0xD22C, "PWR_0xD22C" },
		{ 0xD230, "PWR_SWING_OTHER_CTRL0" },
		{ 0xD240, "PWR_UL_CTRL0" },
		{ 0xD248, "PWR_UL_CTRL2" },
		{ 0xD260, "PWR_NORM_FORCE1" },
		{ 0xD288, "PWR_UL_TB_CTRL" },
		{ 0xD28C, "PWR_UL_TB_1T" },
		{ 0xD290, "PWR_UL_TB_2T" },
	};
	uint32_t a;
	unsigned int i;

	for (i = 0; i < sizeof(regs) / sizeof(regs[0]); i++)
		printf("%05x %-22s %08x\n", regs[i].addr, regs[i].name, rd32(regs[i].addr));

	puts("-- byrate table (D2C0..D2E8)");
	for (a = 0xD2C0; a <= 0xD2E8; a += 4)
		printf("%05x %08x\n", a, rd32(a));
	puts("-- limit table (D2EC..D338)");
	for (a = 0xD2EC; a <= 0xD338; a += 4)
		printf("%05x %08x\n", a, rd32(a));
	puts("-- RU limit table (D33C..D368)");
	for (a = 0xD33C; a <= 0xD368; a += 4)
		printf("%05x %08x\n", a, rd32(a));
}

static int map_bar(const char *bdf, int *bar, size_t *len)
{
	char path[256], line[128];
	int want = getenv("REGTOOL_BAR") ? atoi(getenv("REGTOOL_BAR")) : -1;
	unsigned long long start, end;
	FILE *f;

	int idx;

	/* On RTL9617C boards BAR0 is a 256-byte PCI I/O window; the MAC MMIO
	 * window used by rtw89 (pci_iomap()) is BAR2 (1 MiB memory).  Pick the
	 * first memory BAR of at least 64 KiB, or honour REGTOOL_BAR.
	 */
	snprintf(path, sizeof(path), "/sys/bus/pci/devices/%s/resource", bdf);
	f = fopen(path, "r");
	if (!f)
		die(path);
	*bar = -1;
	for (idx = 0; idx < 6 && fgets(line, sizeof(line), f); idx++) {
		unsigned long long flags;

		if (sscanf(line, "%llx %llx %llx", &start, &end, &flags) != 3)
			continue;
		if (flags & 0x100) /* IORESOURCE_IO */
			continue;
		if (idx == want)
			goto found;
		if (want < 0 && *bar < 0 && end > start && end - start + 1 >= 0x10000)
			goto found;
		continue;
found:
		*bar = idx;
		*len = (size_t)(end - start + 1);
		break;
	}
	fclose(f);
	if (*bar < 0)
		die("no memory BAR found");
	snprintf(path, sizeof(path), "/sys/bus/pci/devices/%s/resource%d", bdf, *bar);
	return open(path, O_RDWR | O_SYNC);
}

int main(int argc, char **argv)
{
	int fd, bar;
	void *p;
	uint32_t a, b, c;

	if (argc < 3)
		usage(argv[0]);

	fd = map_bar(argv[1], &bar, &map_len);
	if (fd < 0)
		die("open resourceN");
	p = mmap(NULL, map_len, PROT_READ | PROT_WRITE, MAP_SHARED, fd, 0);
	if (p == MAP_FAILED)
		die("mmap resourceN");
	base = p;

	if (!strcmp(argv[2], "r")) {
		if (argc < 4 || parse_u32(argv[3], &a))
			usage(argv[0]);
		c = (argc > 4 && !parse_u32(argv[4], &b)) ? b : 1;
		if (c > 65536)
			c = 65536;
		for (; c; c--, a += 4)
			printf("%05x %08x\n", a, rd32(a));
	} else if (!strcmp(argv[2], "dump")) {
		if (argc < 5 || parse_u32(argv[3], &a) || parse_u32(argv[4], &b))
			usage(argv[0]);
		for (; a <= b; a += 4)
			printf("%05x %08x\n", a, rd32(a));
	} else if (!strcmp(argv[2], "w")) {
		if (argc < 5 || parse_u32(argv[3], &a) || parse_u32(argv[4], &b))
			usage(argv[0]);
		wr32_raw(a, b);
		printf("%05x %08x\n", a, rd32(a));
	} else if (!strcmp(argv[2], "wm")) {
		if (argc < 6 || parse_u32(argv[3], &a) || parse_u32(argv[4], &b) ||
		    parse_u32(argv[5], &c))
			usage(argv[0]);
		wr32_raw(a, (rd32(a) & ~b) | (c & b));
		printf("%05x %08x\n", a, rd32(a));
	} else if (!strcmp(argv[2], "efuse")) {
		a = 0;
		b = 1536;
		if (argc > 3 && parse_u32(argv[3], &a))
			usage(argv[0]);
		if (argc > 4 && parse_u32(argv[4], &b))
			usage(argv[0]);
		if (b > 4096)
			b = 4096;
		return efuse_dump(a, b) ? 1 : 0;
	} else if (!strcmp(argv[2], "txpwr")) {
		cmd_txpwr();
	} else {
		usage(argv[0]);
	}

	munmap(p, map_len);
	close(fd);
	return 0;
}
