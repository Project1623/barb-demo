export interface Mp4Sample {
  offset: number;
  size: number;
  timestampUs: number;
  durationUs: number;
  isKey: boolean;
}

export interface ParsedMp4VideoTrack {
  codec: string;
  description: Uint8Array;
  width: number;
  height: number;
  timescale: number;
  samples: Mp4Sample[];
}

interface Box {
  type: string;
  body: number;
  end: number;
}

const ascii = (v: DataView, off: number, len: number) =>
  Array.from({ length: len }, (_, i) => String.fromCharCode(v.getUint8(off + i))).join('');

const u64 = (v: DataView, off: number) => v.getUint32(off) * 4294967296 + v.getUint32(off + 4);

function boxes(v: DataView, start: number, end: number): Box[] {
  const list: Box[] = [];
  for (let pos = start; pos + 8 <= end; ) {
    const raw = v.getUint32(pos);
    const type = ascii(v, pos + 4, 4);
    const hdr = raw === 1 ? 16 : 8;
    const size = raw === 1 ? (pos + 16 <= end ? u64(v, pos + 8) : 0) : raw === 0 ? end - pos : raw;
    if (size < hdr || pos + size > end) break;
    list.push({ type, body: pos + hdr, end: pos + size });
    pos += size;
  }
  return list;
}

const findBox = (v: DataView, start: number, end: number, type: string) =>
  boxes(v, start, end).find((b) => b.type === type);

export function parseMp4VideoTrack(buffer: ArrayBuffer): ParsedMp4VideoTrack {
  const v = new DataView(buffer);
  const bytes = new Uint8Array(buffer);
  const moov = findBox(v, 0, buffer.byteLength, 'moov');
  if (!moov) throw new Error('MP4 moov box not found');

  for (const trak of boxes(v, moov.body, moov.end).filter((b) => b.type === 'trak')) {
    const mdia = findBox(v, trak.body, trak.end, 'mdia');
    const hdlr = mdia && findBox(v, mdia.body, mdia.end, 'hdlr');
    if (!mdia || !hdlr || ascii(v, hdlr.body + 8, 4) !== 'vide') continue;

    const mdhd = findBox(v, mdia.body, mdia.end, 'mdhd');
    const timescale = mdhd
      ? v.getUint32(mdhd.body + (v.getUint8(mdhd.body) === 1 ? 20 : 12))
      : 24000;

    const minf = findBox(v, mdia.body, mdia.end, 'minf');
    const stbl = minf && findBox(v, minf.body, minf.end, 'stbl');
    if (!stbl) continue;

    const get = (t: string) => findBox(v, stbl.body, stbl.end, t);
    const [stsd, stsz, stsc, stco, co64, stss, stts, ctts] = [
      'stsd', 'stsz', 'stsc', 'stco', 'co64', 'stss', 'stts', 'ctts',
    ].map(get);
    if (!stsd || !stsz || !stsc || (!stco && !co64)) {
      throw new Error('MP4 video track missing required sample tables');
    }

    const entry = boxes(v, stsd.body + 8, stsd.end)[0];
    if (!entry) throw new Error('MP4 stsd has no sample entry');
    const width = v.getUint16(entry.body + 24);
    const height = v.getUint16(entry.body + 26);

    const avcC = findBox(v, entry.body + 78, entry.end, 'avcC');
    if (!avcC) throw new Error('MP4 avcC box not found');
    const description = bytes.slice(avcC.body, avcC.end);
    if (description.length < 4) throw new Error('MP4 avcC box too short');
    const codec = `avc1.${[description[1], description[2], description[3]]
      .map((n) => n.toString(16).padStart(2, '0'))
      .join('')}`;

    const constSize = v.getUint32(stsz.body + 4);
    const sampleCount = v.getUint32(stsz.body + 8);
    const sizes = new Uint32Array(sampleCount);
    if (constSize) sizes.fill(constSize);
    else for (let i = 0; i < sampleCount; i++) sizes[i] = v.getUint32(stsz.body + 12 + i * 4);

    const chunkBox = stco ?? co64!;
    const chunkCount = v.getUint32(chunkBox.body + 4);
    const chunkOffsets = Array.from({ length: chunkCount }, (_, i) =>
      stco ? v.getUint32(chunkBox.body + 8 + i * 4) : u64(v, chunkBox.body + 8 + i * 8)
    );

    const stscEntries = Array.from({ length: v.getUint32(stsc.body + 4) }, (_, i) => ({
      firstChunk: v.getUint32(stsc.body + 8 + i * 12),
      samplesPerChunk: v.getUint32(stsc.body + 12 + i * 12),
    }));

    const keys = new Set<number>();
    if (stss) {
      const n = v.getUint32(stss.body + 4);
      for (let i = 0; i < n; i++) keys.add(v.getUint32(stss.body + 8 + i * 4));
    }

    const durations = new Uint32Array(sampleCount);
    if (stts) {
      const entries = v.getUint32(stts.body + 4);
      for (let i = 0, idx = 0; i < entries && idx < sampleCount; i++) {
        const c = v.getUint32(stts.body + 8 + i * 8);
        const d = v.getUint32(stts.body + 12 + i * 8);
        for (let j = 0; j < c && idx < sampleCount; j++) durations[idx++] = d;
      }
    } else durations.fill(Math.round(timescale / 24));

    const cts = new Int32Array(sampleCount);
    if (ctts) {
      const ver = v.getUint8(ctts.body);
      const entries = v.getUint32(ctts.body + 4);
      for (let i = 0, idx = 0; i < entries && idx < sampleCount; i++) {
        const c = v.getUint32(ctts.body + 8 + i * 8);
        const off = ver === 1 ? v.getInt32(ctts.body + 12 + i * 8) : v.getUint32(ctts.body + 12 + i * 8);
        for (let j = 0; j < c && idx < sampleCount; j++) cts[idx++] = off;
      }
    }

    const samples: Mp4Sample[] = [];
    const fallbackDur = Math.round(timescale / 24);
    for (let ci = 0, si = 0, dts = 0; ci < chunkOffsets.length && si < sampleCount; ci++) {
      let spc = 1;
      for (let e = stscEntries.length - 1; e >= 0; e--) {
        if (ci + 1 >= stscEntries[e].firstChunk) {
          spc = stscEntries[e].samplesPerChunk;
          break;
        }
      }
      for (let s = 0, off = chunkOffsets[ci]; s < spc && si < sampleCount; s++, si++) {
        const size = sizes[si];
        const dur = durations[si] || fallbackDur;
        samples.push({
          offset: off,
          size,
          timestampUs: Math.round(((dts + cts[si]) * 1_000_000) / timescale),
          durationUs: Math.round((dur * 1_000_000) / timescale),
          isKey: stss ? keys.has(si + 1) : si === 0,
        });
        off += size;
        dts += dur;
      }
    }

    return { codec, description, width, height, timescale, samples };
  }

  throw new Error('MP4 video track not found');
}
