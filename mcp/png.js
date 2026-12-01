// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// PNG with node:zlib alone, no native packages: the map view's pictures out, and the texture library's swatches in (8-bit,
// not interlaced, as the engine writes them).

import { deflateSync, inflateSync } from 'node:zlib';

const SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

const CRC = new Uint32Array(256).map((_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c;
});

function crc32(bytes) {
    let c = 0xffffffff;
    for (const b of bytes) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
    const out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length, 0);
    out.write(type, 4, 'latin1');
    data.copy(out, 8);
    out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
    return out;
}

/** `rgb` (3 bytes a pixel, rows from the top) as a PNG file's bytes. */
export function encodePng(width, height, rgb) {
    if (rgb.length !== width * height * 3) throw new Error('encodePng: the pixels are not width × height × 3 bytes');
    const head = Buffer.alloc(13);
    head.writeUInt32BE(width, 0);
    head.writeUInt32BE(height, 4);
    head[8] = 8; // bits a channel
    head[9] = 2; // RGB
    const rows = Buffer.alloc((width * 3 + 1) * height);
    for (let y = 0; y < height; y++) {
        // (filter 0: none; zlib finds what repeats)
        rows.set(rgb.subarray(y * width * 3, (y + 1) * width * 3), y * (width * 3 + 1) + 1);
    }
    return Buffer.concat([SIGNATURE, chunk('IHDR', head), chunk('IDAT', deflateSync(rows, { level: 6 })), chunk('IEND', Buffer.alloc(0))]);
}

/** A PNG file's size and pixels as RGBA (4 bytes a pixel, rows from the top): 8-bit grey, grey and alpha, RGB, RGBA or a
 *  palette, not interlaced. */
export function decodePng(bytes) {
    const b = Buffer.from(bytes);
    if (!b.subarray(0, 8).equals(SIGNATURE)) throw new Error('not a PNG');
    let at = 8,
        width = 0,
        height = 0,
        type = 0,
        palette = null,
        alpha = null;
    const data = [];
    while (at < b.length) {
        const len = b.readUInt32BE(at),
            name = b.toString('latin1', at + 4, at + 8),
            body = b.subarray(at + 8, at + 8 + len);
        if (name === 'IHDR') {
            width = body.readUInt32BE(0);
            height = body.readUInt32BE(4);
            type = body[9];
            if (body[8] !== 8 || body[12] !== 0) throw new Error('only 8-bit PNGs without interlacing');
        } else if (name === 'PLTE') palette = body;
        else if (name === 'tRNS') alpha = body;
        else if (name === 'IDAT') data.push(body);
        else if (name === 'IEND') break;
        at += 12 + len;
    }
    const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[type];
    if (!channels) throw new Error(`PNG colour type ${type}`);
    const raw = inflateSync(Buffer.concat(data)),
        stride = width * channels,
        rows = Buffer.alloc(stride * height);
    for (let y = 0; y < height; y++) {
        const f = raw[y * (stride + 1)],
            line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)),
            out = rows.subarray(y * stride, (y + 1) * stride),
            up = y ? rows.subarray((y - 1) * stride, y * stride) : null;
        for (let x = 0; x < stride; x++) {
            const a = x >= channels ? out[x - channels] : 0,
                u = up ? up[x] : 0,
                c = up && x >= channels ? up[x - channels] : 0;
            let v = line[x];
            if (f === 1) v += a;
            else if (f === 2) v += u;
            else if (f === 3) v += (a + u) >> 1;
            else if (f === 4) {
                const p = a + u - c,
                    pa = Math.abs(p - a),
                    pb = Math.abs(p - u),
                    pc = Math.abs(p - c);
                v += pa <= pb && pa <= pc ? a : pb <= pc ? u : c;
            }
            out[x] = v & 0xff;
        }
    }
    const rgba = new Uint8Array(width * height * 4);
    for (let k = 0; k < width * height; k++) {
        const s = rows.subarray(k * channels, k * channels + channels);
        let px;
        if (type === 0) px = [s[0], s[0], s[0], 255];
        else if (type === 4) px = [s[0], s[0], s[0], s[1]];
        else if (type === 2) px = [s[0], s[1], s[2], 255];
        else if (type === 6) px = [s[0], s[1], s[2], s[3]];
        else px = [palette[s[0] * 3], palette[s[0] * 3 + 1], palette[s[0] * 3 + 2], alpha?.[s[0]] ?? 255];
        rgba.set(px, k * 4);
    }
    return { width, height, rgba };
}
