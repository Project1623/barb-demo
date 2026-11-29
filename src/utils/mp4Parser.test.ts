import test from 'node:test';
import assert from 'node:assert/strict';
import { parseMp4VideoTrack } from './mp4Parser';

function makeBox(type: string, ...chunks: Uint8Array[]): Uint8Array {
  const payloadLen = chunks.reduce((sum, c) => sum + c.length, 0);
  const out = new Uint8Array(8 + payloadLen);
  const view = new DataView(out.buffer);
  view.setUint32(0, out.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  let pos = 8;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.length;
  }
  return out;
}

function u32(val: number): Uint8Array {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setUint32(0, val);
  return b;
}

function buildSyntheticMp4(): ArrayBuffer {
  const mdhdPayload = new Uint8Array(24);
  new DataView(mdhdPayload.buffer).setUint32(12, 24000);
  const mdhd = makeBox('mdhd', mdhdPayload);

  const hdlrPayload = new Uint8Array(24);
  'vide'.split('').forEach((ch, idx) => {
    hdlrPayload[8 + idx] = ch.charCodeAt(0);
  });
  const hdlr = makeBox('hdlr', hdlrPayload);

  const avcCData = new Uint8Array([1, 0x64, 0x00, 0x28, 0xff, 0xe1, 0, 1, 0x67]);
  const avcC = makeBox('avcC', avcCData);

  const visualEntryHeader = new Uint8Array(78);
  const veView = new DataView(visualEntryHeader.buffer);
  veView.setUint16(24, 1280);
  veView.setUint16(26, 716);
  const avc1 = makeBox('avc1', visualEntryHeader, avcC);

  const stsdHeader = new Uint8Array(8);
  new DataView(stsdHeader.buffer).setUint32(4, 1);
  const stsd = makeBox('stsd', stsdHeader, avc1);

  // 3 samples: sizes 100, 50, 60
  const stsz = makeBox('stsz', u32(0), u32(0), u32(3), u32(100), u32(50), u32(60));

  // 2 chunks: chunk 1 has 2 samples, chunk 2 has 1 sample
  const stsc = makeBox(
    'stsc',
    u32(0),
    u32(2),
    u32(1),
    u32(2),
    u32(1),
    u32(2),
    u32(1),
    u32(1)
  );

  // chunk offsets 1000 and 2000
  const stco = makeBox('stco', u32(0), u32(2), u32(1000), u32(2000));

  // keyframe at sample 1
  const stss = makeBox('stss', u32(0), u32(1), u32(1));

  // 3 samples of duration 1000 (24fps at 24000 timescale)
  const stts = makeBox('stts', u32(0), u32(1), u32(3), u32(1000));

  const stbl = makeBox('stbl', stsd, stsz, stsc, stco, stss, stts);
  const minf = makeBox('minf', stbl);
  const mdia = makeBox('mdia', mdhd, hdlr, minf);
  const trak = makeBox('trak', mdia);
  const moov = makeBox('moov', trak);
  const ftyp = makeBox('ftyp', new Uint8Array(8));

  const full = new Uint8Array(ftyp.length + moov.length);
  full.set(ftyp, 0);
  full.set(moov, ftyp.length);
  return full.buffer;
}

test('parseMp4VideoTrack extracts codec, avcC description, dimensions, and sample table', () => {
  const buf = buildSyntheticMp4();
  const track = parseMp4VideoTrack(buf);

  assert.equal(track.codec, 'avc1.640028');
  assert.equal(track.width, 1280);
  assert.equal(track.height, 716);
  assert.equal(track.timescale, 24000);
  assert.deepEqual(
    Array.from(track.description),
    [1, 0x64, 0x00, 0x28, 0xff, 0xe1, 0, 1, 0x67]
  );
  assert.equal(track.samples.length, 3);

  assert.deepEqual(track.samples[0], {
    offset: 1000,
    size: 100,
    timestampUs: 0,
    durationUs: 41667,
    isKey: true,
  });
  assert.deepEqual(track.samples[1], {
    offset: 1100,
    size: 50,
    timestampUs: 41667,
    durationUs: 41667,
    isKey: false,
  });
  assert.deepEqual(track.samples[2], {
    offset: 2000,
    size: 60,
    timestampUs: 83333,
    durationUs: 41667,
    isKey: false,
  });
});
