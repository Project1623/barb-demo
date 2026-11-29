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

interface BoxHeader {
  type: string;
  start: number;
  headerSize: number;
  end: number;
}

function readAscii(view: DataView, offset: number, length: number): string {
  let out = '';
  for (let i = 0; i < length; i++) {
    out += String.fromCharCode(view.getUint8(offset + i));
  }
  return out;
}

function readUint64(view: DataView, offset: number): number {
  const hi = view.getUint32(offset);
  const lo = view.getUint32(offset + 4);
  return hi * 4294967296 + lo;
}

function iterateBoxes(
  view: DataView,
  start: number,
  end: number
): BoxHeader[] {
  const boxes: BoxHeader[] = [];
  let pos = start;
  while (pos + 8 <= end) {
    const size32 = view.getUint32(pos);
    const type = readAscii(view, pos + 4, 4);
    let headerSize = 8;
    let size = size32;

    if (size32 === 1) {
      if (pos + 16 > end) break;
      size = readUint64(view, pos + 8);
      headerSize = 16;
    } else if (size32 === 0) {
      size = end - pos;
    }

    if (size < headerSize || pos + size > end) {
      break;
    }

    boxes.push({
      type,
      start: pos,
      headerSize,
      end: pos + size,
    });
    pos += size;
  }
  return boxes;
}

function findBox(
  view: DataView,
  start: number,
  end: number,
  type: string
): BoxHeader | undefined {
  return iterateBoxes(view, start, end).find((b) => b.type === type);
}

function toHex2(n: number): string {
  return n.toString(16).padStart(2, '0');
}

/**
 * Parses an ISO BMFF (MP4) buffer by hand to extract the video track's
 * avcC decoder configuration record, codec string, and full sample table.
 */
export function parseMp4VideoTrack(buffer: ArrayBuffer): ParsedMp4VideoTrack {
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);
  const moov = findBox(view, 0, buffer.byteLength, 'moov');
  if (!moov) {
    throw new Error('MP4 moov box not found');
  }

  const traks = iterateBoxes(view, moov.start + moov.headerSize, moov.end).filter(
    (b) => b.type === 'trak'
  );

  for (const trak of traks) {
    const mdia = findBox(view, trak.start + trak.headerSize, trak.end, 'mdia');
    if (!mdia) continue;

    const hdlr = findBox(view, mdia.start + mdia.headerSize, mdia.end, 'hdlr');
    if (!hdlr) continue;
    const handlerType = readAscii(view, hdlr.start + hdlr.headerSize + 8, 4);
    if (handlerType !== 'vide') continue;

    const mdhd = findBox(view, mdia.start + mdia.headerSize, mdia.end, 'mdhd');
    let timescale = 24000;
    if (mdhd) {
      const mdhdBody = mdhd.start + mdhd.headerSize;
      const version = view.getUint8(mdhdBody);
      timescale =
        version === 1
          ? view.getUint32(mdhdBody + 20)
          : view.getUint32(mdhdBody + 12);
    }

    const minf = findBox(view, mdia.start + mdia.headerSize, mdia.end, 'minf');
    if (!minf) continue;
    const stbl = findBox(view, minf.start + minf.headerSize, minf.end, 'stbl');
    if (!stbl) continue;

    const stblStart = stbl.start + stbl.headerSize;
    const stblEnd = stbl.end;

    const stsd = findBox(view, stblStart, stblEnd, 'stsd');
    const stsz = findBox(view, stblStart, stblEnd, 'stsz');
    const stsc = findBox(view, stblStart, stblEnd, 'stsc');
    const stco = findBox(view, stblStart, stblEnd, 'stco');
    const co64 = findBox(view, stblStart, stblEnd, 'co64');
    const stss = findBox(view, stblStart, stblEnd, 'stss');
    const stts = findBox(view, stblStart, stblEnd, 'stts');
    const ctts = findBox(view, stblStart, stblEnd, 'ctts');

    if (!stsd || !stsz || !stsc || (!stco && !co64)) {
      throw new Error('MP4 video track missing required sample tables');
    }

    // Parse stsd -> sample entry -> avcC
    const stsdBody = stsd.start + stsd.headerSize;
    const sampleEntryBoxes = iterateBoxes(view, stsdBody + 8, stsd.end);
    const visualEntry = sampleEntryBoxes[0];
    if (!visualEntry) {
      throw new Error('MP4 stsd has no sample entry');
    }

    const visualEntryBody = visualEntry.start + visualEntry.headerSize;
    const width = view.getUint16(visualEntryBody + 24);
    const height = view.getUint16(visualEntryBody + 26);

    // VisualSampleEntry fixed payload is 78 bytes after box header
    const avcC = findBox(view, visualEntryBody + 78, visualEntry.end, 'avcC');
    if (!avcC) {
      throw new Error('MP4 avcC box not found');
    }

    const avcCStart = avcC.start + avcC.headerSize;
    const description = bytes.slice(avcCStart, avcC.end);
    if (description.length < 4) {
      throw new Error('MP4 avcC box too short');
    }
    const codec = `avc1.${toHex2(description[1])}${toHex2(description[2])}${toHex2(description[3])}`;

    // Parse stsz
    const stszBody = stsz.start + stsz.headerSize;
    const constantSampleSize = view.getUint32(stszBody + 4);
    const sampleCount = view.getUint32(stszBody + 8);
    const sampleSizes = new Uint32Array(sampleCount);
    if (constantSampleSize !== 0) {
      sampleSizes.fill(constantSampleSize);
    } else {
      for (let i = 0; i < sampleCount; i++) {
        sampleSizes[i] = view.getUint32(stszBody + 12 + i * 4);
      }
    }

    // Parse chunk offsets (stco or co64)
    const chunkOffsets: number[] = [];
    if (stco) {
      const stcoBody = stco.start + stco.headerSize;
      const count = view.getUint32(stcoBody + 4);
      for (let i = 0; i < count; i++) {
        chunkOffsets.push(view.getUint32(stcoBody + 8 + i * 4));
      }
    } else if (co64) {
      const co64Body = co64.start + co64.headerSize;
      const count = view.getUint32(co64Body + 4);
      for (let i = 0; i < count; i++) {
        chunkOffsets.push(readUint64(view, co64Body + 8 + i * 8));
      }
    }

    // Parse stsc
    const stscBody = stsc.start + stsc.headerSize;
    const stscCount = view.getUint32(stscBody + 4);
    const stscEntries: Array<{ firstChunk: number; samplesPerChunk: number }> =
      [];
    for (let i = 0; i < stscCount; i++) {
      const base = stscBody + 8 + i * 12;
      stscEntries.push({
        firstChunk: view.getUint32(base),
        samplesPerChunk: view.getUint32(base + 4),
      });
    }

    // Parse stss (1-based keyframe sample numbers)
    const keySamples = new Set<number>();
    if (stss) {
      const stssBody = stss.start + stss.headerSize;
      const count = view.getUint32(stssBody + 4);
      for (let i = 0; i < count; i++) {
        keySamples.add(view.getUint32(stssBody + 8 + i * 4));
      }
    }

    // Parse stts (decoding durations)
    const sampleDurations = new Uint32Array(sampleCount);
    if (stts) {
      const sttsBody = stts.start + stts.headerSize;
      const entryCount = view.getUint32(sttsBody + 4);
      let idx = 0;
      for (let i = 0; i < entryCount && idx < sampleCount; i++) {
        const count = view.getUint32(sttsBody + 8 + i * 8);
        const delta = view.getUint32(sttsBody + 12 + i * 8);
        for (let j = 0; j < count && idx < sampleCount; j++) {
          sampleDurations[idx++] = delta;
        }
      }
    } else {
      sampleDurations.fill(Math.round(timescale / 24));
    }

    // Parse ctts (composition time offsets)
    const sampleCts = new Int32Array(sampleCount);
    if (ctts) {
      const cttsBody = ctts.start + ctts.headerSize;
      const version = view.getUint8(cttsBody);
      const entryCount = view.getUint32(cttsBody + 4);
      let idx = 0;
      for (let i = 0; i < entryCount && idx < sampleCount; i++) {
        const count = view.getUint32(cttsBody + 8 + i * 8);
        const offset =
          version === 1
            ? view.getInt32(cttsBody + 12 + i * 8)
            : view.getUint32(cttsBody + 12 + i * 8);
        for (let j = 0; j < count && idx < sampleCount; j++) {
          sampleCts[idx++] = offset;
        }
      }
    }

    // Map samples to offsets & timestamps
    const samples: Mp4Sample[] = [];
    let sampleIdx = 0;
    let dts = 0;

    for (
      let chunkIdx = 0;
      chunkIdx < chunkOffsets.length && sampleIdx < sampleCount;
      chunkIdx++
    ) {
      const chunkNum1 = chunkIdx + 1;
      let samplesInChunk = 1;
      for (let e = stscEntries.length - 1; e >= 0; e--) {
        if (chunkNum1 >= stscEntries[e].firstChunk) {
          samplesInChunk = stscEntries[e].samplesPerChunk;
          break;
        }
      }

      let offset = chunkOffsets[chunkIdx];
      for (let s = 0; s < samplesInChunk && sampleIdx < sampleCount; s++) {
        const size = sampleSizes[sampleIdx];
        const dur = sampleDurations[sampleIdx] || Math.round(timescale / 24);
        const pts = dts + sampleCts[sampleIdx];
        const timestampUs = Math.round((pts * 1_000_000) / timescale);
        const durationUs = Math.round((dur * 1_000_000) / timescale);
        const isKey = stss ? keySamples.has(sampleIdx + 1) : sampleIdx === 0;

        samples.push({
          offset,
          size,
          timestampUs,
          durationUs,
          isKey,
        });

        offset += size;
        dts += dur;
        sampleIdx++;
      }
    }

    return {
      codec,
      description,
      width,
      height,
      timescale,
      samples,
    };
  }

  throw new Error('MP4 video track not found');
}
