/** Minimal ID3 fixtures for the plugin's metadata tests (no player internals). */

export function synchsafe(size) {
  return Uint8Array.of((size >>> 21) & 127, (size >>> 14) & 127, (size >>> 7) & 127, size & 127);
}

export function id3Frame(id, ...parts) {
  const encoder = new TextEncoder();
  const bodies = parts.map((part) =>
    typeof part === 'string' ? encoder.encode(part) : Buffer.from(part),
  );
  const body = Buffer.concat(bodies.map((part) => Buffer.from(part)));
  const frame = Buffer.alloc(10 + body.length);
  frame.write(id, 0, 4, 'ascii');
  Buffer.from(synchsafe(body.length)).copy(frame, 4);
  body.copy(frame, 10);
  return frame;
}

export function syltFrame(lines) {
  const encoder = new TextEncoder();
  const body = [
    Uint8Array.of(3),
    encoder.encode('zho'),
    Uint8Array.of(2, 1, 0),
  ];
  for (const [text, timestamp] of lines) {
    const time = Buffer.alloc(4);
    time.writeUInt32BE(timestamp);
    body.push(encoder.encode(`${text}\0`), time);
  }
  return id3Frame('SYLT', ...body);
}

export function usltFrame(text, language = 'zho') {
  const encoder = new TextEncoder();
  // encoding, language, empty descriptor, UTF-8 text
  return id3Frame('USLT', Uint8Array.of(3), encoder.encode(language), '\0', encoder.encode(text));
}

export function wavWithTags(frames) {
  const tag = Buffer.concat([
    Buffer.from('ID3', 'ascii'),
    Buffer.from([4, 0, 0]),
    Buffer.from(synchsafe(frames.reduce((size, frame) => size + frame.length, 0))),
    ...frames,
  ]);
  const sampleRate = 8000;
  const format = Buffer.alloc(16);
  format.writeUInt16LE(1, 0);
  format.writeUInt16LE(1, 2);
  format.writeUInt32LE(sampleRate, 4);
  format.writeUInt32LE(sampleRate, 8);
  format.writeUInt16LE(8, 12);
  format.writeUInt16LE(8, 14);
  const body = Buffer.concat([
    Buffer.from('WAVE', 'ascii'),
    chunk('fmt ', format),
    chunk('id3 ', tag),
    chunk('data', Buffer.alloc(sampleRate)),
  ]);
  const header = Buffer.alloc(8);
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(body.length, 4);
  return Buffer.concat([header, body]);
}

function chunk(id, data) {
  const result = Buffer.alloc(8 + data.length + (data.length % 2));
  result.write(id, 0, 'ascii');
  result.writeUInt32LE(data.length, 4);
  data.copy(result, 8);
  return result;
}

/** Authorized-source stand-in backed by bytes, with the same reader contract. */
export function sourceApiFor(bytes) {
  return {
    async open() {
      let closed = false;
      return {
        async size() {
          if (closed) throw new Error('closed');
          return bytes.length;
        },
        async read(offset, length) {
          if (closed) throw new Error('closed');
          return new Uint8Array(bytes.subarray(offset, Math.min(offset + length, bytes.length)));
        },
        close() {
          closed = true;
        },
      };
    },
  };
}
