/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at http://mozilla.org/MPL/2.0/.
 *
 * Writes a file to the SD card of a Satiator (the Saturn's disc drive replacement). After James Laird-Wah's
 * libsatiator in the Satiator's menu (https://github.com/satiator/satiator-menu, MPL 2.0), cut down to what we need
 * and with a time limit on every wait. Afterwards the disc can't be read any more: the console must be turned off. */
#ifndef SS_SATIATOR_H
#define SS_SATIATOR_H
#include <stdbool.h>
#include <stdint.h>
#include <string.h>

#define SAT_REG(o)      (*(volatile uint16_t *)(0x25890000UL + (o)))
#define SAT_HIRQ        SAT_REG(0x08)
#define SAT_DATA        (*(volatile uint32_t *)0x25818000UL)
#define SAT_CMOK        0x0001
#define SAT_DRDY        0x0002
#define SAT_EHST        0x0080
#define SAT_EFLS        0x0200
#define SAT_MPED        0x0800

enum { SAT_OK = 0, SAT_TIMEOUT = -100, SAT_NONE = -101 };

static bool
_sat_wait(uint16_t flag)
{
        for (uint32_t i = 0; i < 4000000; i++) {                /* several seconds */
                if (SAT_HIRQ & flag) return true;
        }
        return false;
}

/* One command; res: its 4 result registers */
static int
_sat_cmd(uint16_t a, uint16_t b, uint16_t c, uint16_t d, uint16_t wait, uint16_t *res)
{
        SAT_HIRQ = (uint16_t)~(SAT_CMOK | wait);
        SAT_REG(0x18) = a; SAT_REG(0x1C) = b; SAT_REG(0x20) = c; SAT_REG(0x24) = d;
        if (!_sat_wait(SAT_CMOK)) return SAT_TIMEOUT;
        if (wait && !_sat_wait(wait)) return SAT_TIMEOUT;
        res[0] = SAT_REG(0x18); res[1] = SAT_REG(0x1C); res[2] = SAT_REG(0x20); res[3] = SAT_REG(0x24);
        return SAT_OK;
}

/* Data for the next file command, 2048 bytes at most */
static int
_sat_put(const void *data, uint32_t len)
{
        static uint32_t buf[512];
        uint16_t r[4];
        memset(buf, 0, sizeof(buf));
        memcpy(buf, data, len);
        const int e = _sat_cmd(0x9100, 0, 0, (uint16_t)len, SAT_EHST, r);
        if (e) return e;
        if (r[0]) return -90;
        if (!_sat_wait(SAT_DRDY)) return SAT_TIMEOUT;
        for (uint32_t i = 0; i < (len + 3) / 4; i++) SAT_DATA = buf[i];
        SAT_DATA = 0;                                           /* (needed, as in libsatiator) */
        SAT_DATA = 0;
        return SAT_OK;
}

/* A file command; a file error (FatFs's) comes back negative, else 0 and the handle or length in *val */
static int
_sat_file(uint8_t op, uint8_t fd, uint16_t flags, uint32_t len, uint32_t *val)
{
        uint16_t r[4];
        int e = _sat_cmd((uint16_t)(op << 8 | fd), flags, (uint16_t)(len >> 16), (uint16_t)len, SAT_MPED, r);
        if (e) return e;
        e = _sat_cmd(0x9000, 0, 0, 0, 0, r);
        if (e) return e;
        *val = (uint32_t)r[2] << 16 | r[3];
        return -(r[0] >> 8);
}

/* From the disc to the SD card: SAT_NONE if this isn't a Satiator */
static int
satiator_enter(void)
{
        uint16_t r[4];
        int e = _sat_cmd(0xE000, 0, 0x00C1, 0x05E7, SAT_EFLS, r);
        if (e) return e;
        e = _sat_cmd(0x0100, 0, 0, 0, 0, r);                    /* the MPEG card's version: 2 on a Satiator */
        if (e) return e;
        if ((r[2] & 0xFF) != 2) return SAT_NONE;
        e = _sat_cmd(0x0400, 1, 0, 0x040F, 0, r);               /* stop the drive */
        for (volatile uint32_t i = 0; i < 3000000; i++) { }
        return e;
}

static int
satiator_save(const char *name, const void *data, uint32_t len)
{
        uint32_t v, fd;
        int e = _sat_put(name, strlen(name));
        if (e) return e;
        e = _sat_file(0xA0, 0, 0x02 | 0x08, strlen(name), &fd); /* open: write, always a new file */
        if (e) return e;
        for (uint32_t at = 0; at < len && !e; at += 2048) {
                const uint32_t n = len - at < 2048 ? len - at : 2048;
                e = _sat_put((const uint8_t *)data + at, n);
                if (!e) e = _sat_file(0xA4, (uint8_t)fd, 0, n, &v);
                if (!e && v != n) e = -91;                      /* the card is full? */
        }
        const int c = _sat_file(0xA1, (uint8_t)fd, 0, 0, &v);   /* close */
        return e ? e : c;
}

#endif
