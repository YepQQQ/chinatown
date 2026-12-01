// Byte-mode QR, error correction M. Each row gives the data words per
// Reed–Solomon block followed by the number of parity words per block.
const configs = [
  [[16], 10], [[28], 16], [[44], 26], [[32, 32], 18],
  [[43, 43], 24], [[27, 27, 27, 27], 16],
];

function multiply(a, b) {
  let result = 0;
  while (b) {
    if (b & 1) result ^= a;
    b >>>= 1;
    a = (a << 1) ^ (a & 128 ? 0x11d : 0);
  }
  return result;
}

function parity(data, count) {
  let divisor = [1];
  let root = 1;
  for (let i = 0; i < count; i++) {
    const next = [...divisor, 0];
    divisor.forEach((value, j) => { next[j + 1] ^= multiply(value, root); });
    divisor = next;
    root = multiply(root, 2);
  }
  const remainder = [...data, ...Array(count).fill(0)];
  data.forEach((_, i) => {
    const factor = remainder[i];
    divisor.forEach((value, j) => { remainder[i + j] ^= multiply(value, factor); });
  });
  return remainder.slice(data.length);
}

function encode(bytes, lengths, correction, utf8) {
  const capacity = lengths.reduce((sum, length) => sum + length, 0) * 8;
  const bits = [];
  const append = (value, count) => {
    for (let i = count - 1; i >= 0; i--) bits.push((value >>> i) & 1);
  };
  if (utf8) {
    append(7, 4);
    append(26, 8);
  }
  append(4, 4);
  append(bytes.length, 8);
  bytes.forEach((byte) => append(byte, 8));
  append(0, Math.min(4, capacity - bits.length));
  while (bits.length % 8) bits.push(0);
  for (let pad = 0; bits.length < capacity; pad++) append(pad % 2 ? 0x11 : 0xec, 8);
  const words = [];
  for (let i = 0; i < bits.length; i += 8) {
    words.push(bits.slice(i, i + 8).reduce((value, bit) => (value << 1) | bit, 0));
  }
  let offset = 0;
  const blocks = lengths.map((length) => {
    const block = words.slice(offset, offset + length);
    offset += length;
    return block;
  });
  const result = [];
  for (const group of [blocks, blocks.map((block) => parity(block, correction))]) {
    for (let i = 0; i < Math.max(...group.map((block) => block.length)); i++) {
      group.forEach((block) => { if (i < block.length) result.push(block[i]); });
    }
  }
  return result;
}

function matrix(version, words) {
  const width = 17 + 4 * version;
  const modules = Array.from({ length: width }, () => Array(width).fill(null));
  const set = (x, y, dark) => {
    if (x >= 0 && x < width && y >= 0 && y < width) modules[y][x] = dark;
  };
  for (let i = 0; i < width; i++) {
    set(6, i, i % 2 === 0);
    set(i, 6, i % 2 === 0);
  }
  for (const [cx, cy] of [[3, 3], [width - 4, 3], [3, width - 4]]) {
    for (let dy = -4; dy <= 4; dy++) {
      for (let dx = -4; dx <= 4; dx++) {
        const distance = Math.max(Math.abs(dx), Math.abs(dy));
        set(cx + dx, cy + dy, distance !== 2 && distance !== 4);
      }
    }
  }
  if (version > 1) {
    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) {
        set(width - 7 + dx, width - 7 + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
      }
    }
  }
  // BCH-protected format word for level M and mask 0.
  const format = (i) => Boolean((0x5412 >>> i) & 1);
  for (let i = 0; i < 15; i++) {
    if (i < 6) set(8, i, format(i));
    else if (i < 8) set(8, i + 1, format(i));
    else set(i === 8 ? 7 : 14 - i, 8, format(i));
    if (i < 8) set(width - 1 - i, 8, format(i));
    else set(8, width - 15 + i, format(i));
  }
  set(8, width - 8, true);
  let bitIndex = 0;
  let upwards = true;
  for (let right = width - 1; right > 0; right -= 2) {
    if (right === 6) right--;
    for (let row = 0; row < width; row++) {
      const y = upwards ? width - 1 - row : row;
      for (const x of [right, right - 1]) {
        if (modules[y][x] !== null) continue;
        const bit = (words[bitIndex >>> 3] >>> (7 - (bitIndex & 7))) & 1;
        set(x, y, Boolean(bit ^ ((x + y) % 2 === 0)));
        bitIndex++;
      }
    }
    upwards = !upwards;
  }
  return modules;
}

export function renderQrToSvg(text, size = 240) {
  const bytes = new TextEncoder().encode(text);
  const utf8 = bytes.some((byte) => byte > 127);
  const index = configs.findIndex(([lengths]) =>
    lengths.reduce((sum, length) => sum + length, 0) >= bytes.length + (utf8 ? 3 : 2));
  if (index < 0) throw new RangeError("QR text exceeds version 6-M capacity");
  const [lengths, correction] = configs[index];
  const modules = matrix(index + 1, encode(bytes, lengths, correction, utf8));
  const width = modules.length + 8;
  const pixels = Number.isFinite(Number(size)) && Number(size) > 0 ? Number(size) : 240;
  const path = modules.flatMap((row, y) =>
    row.map((dark, x) => dark ? `M${x + 4} ${y + 4}h1v1h-1z` : "")).join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${pixels}" height="${pixels}" viewBox="0 0 ${width} ${width}" shape-rendering="crispEdges" role="img" aria-label="扫码入座"><rect width="${width}" height="${width}" fill="#fffdf6"/><path fill="#4d351d" d="${path}"/></svg>`;
}
