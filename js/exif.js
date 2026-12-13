/* Pure-JS fast JPEG EXIF & filename metadata parser (reads only first 128 KB) */
(function (global) {
  'use strict';

  function parseExifDateStr(str) {
    if (!str) return 0;
    const m = str.trim().match(/^(\d{4}):(\d{2}):(\d{2})\s+(\d{2}):(\d{2}):(\d{2})/);
    if (!m) return 0;
    const y = +m[1], mo = +m[2], d = +m[3], h = +m[4], mi = +m[5], s = +m[6];
    if (y < 1970 || mo < 1 || mo > 12 || d < 1 || d > 31) return 0;
    return Math.floor(Date.UTC(y, mo - 1, d, h, mi, s) / 1000);
  }

  function parseFilenameDate(name) {
    if (!name) return 0;
    // Matches 20240115_143000, IMG_20240115_143000, PXL_20240115_143000, etc.
    let m = name.match(/(\d{4})(\d{2})(\d{2})[_-](\d{2})(\d{2})(\d{2})/);
    if (m) {
      const y = +m[1], mo = +m[2], d = +m[3], h = +m[4], mi = +m[5], s = +m[6];
      if (y >= 1990 && y <= 2100 && mo >= 1 && mo <= 12 && d >= 1 && d <= 31) {
        return Math.floor(Date.UTC(y, mo - 1, d, h, mi, s) / 1000);
      }
    }
    // Matches 2024-01-15 14.30.00 or 2024-01-15_14-30-00
    m = name.match(/(\d{4})-(\d{2})-(\d{2})[\s_T](\d{2})[.:-](\d{2})[.:-](\d{2})/);
    if (m) {
      const y = +m[1], mo = +m[2], d = +m[3], h = +m[4], mi = +m[5], s = +m[6];
      if (y >= 1990 && y <= 2100 && mo >= 1 && mo <= 12 && d >= 1 && d <= 31) {
        return Math.floor(Date.UTC(y, mo - 1, d, h, mi, s) / 1000);
      }
    }
    // Matches WhatsApp IMG-20240115-WA0001
    m = name.match(/IMG-(\d{4})(\d{2})(\d{2})-WA\d+/i);
    if (m) {
      const y = +m[1], mo = +m[2], d = +m[3];
      if (y >= 2000 && y <= 2100 && mo >= 1 && mo <= 12 && d >= 1 && d <= 31) {
        return Math.floor(Date.UTC(y, mo - 1, d, 12, 0, 0) / 1000);
      }
    }
    return 0;
  }

  function isMessagingCopy(name) {
    return /(-WA\d+|WhatsApp\s+Image)/i.test(name || '');
  }

  function readAscii(view, offset, length) {
    let out = '';
    const end = Math.min(view.byteLength, offset + length);
    for (let i = offset; i < end; i++) {
      const c = view.getUint8(i);
      if (c === 0) break;
      out += String.fromCharCode(c);
    }
    return out;
  }

  function parseJpegExifFromBuffer(buffer) {
    const view = new DataView(buffer);
    const len = view.byteLength;
    const result = { timestampSec: 0, hasExifTime: false, orientation: 1 };
    if (len < 12 || view.getUint16(0, false) !== 0xFFD8) return result;

    let offset = 2;
    while (offset + 4 < len) {
      const marker = view.getUint16(offset, false);
      offset += 2;
      if (marker === 0xFFE1) {
        const segLen = view.getUint16(offset, false);
        if (offset + 8 > len) break;
        if (readAscii(view, offset + 2, 4) === 'Exif') {
          const tiffStart = offset + 8;
          if (tiffStart + 8 > len) break;
          const byteOrder = view.getUint16(tiffStart, false);
          const little = byteOrder === 0x4949;
          if (!little && byteOrder !== 0x4D4D) break;
          if (view.getUint16(tiffStart + 2, little) !== 0x002A) break;

          const firstIfdOffset = view.getUint32(tiffStart + 4, little);
          let exifIfdOffset = 0;
          let dtMain = 0;
          let dtOrig = 0;
          let dtDig = 0;

          function parseIfd(ifdPos, isExifSub) {
            if (ifdPos <= 0 || ifdPos + 2 > len) return;
            const entries = view.getUint16(ifdPos, little);
            for (let i = 0; i < entries; i++) {
              const entry = ifdPos + 2 + i * 12;
              if (entry + 12 > len) break;
              const tag = view.getUint16(entry, little);
              const type = view.getUint16(entry + 2, little);
              const count = view.getUint32(entry + 4, little);

              if (!isExifSub && tag === 0x0112 && type === 3) {
                result.orientation = view.getUint16(entry + 8, little) || 1;
              } else if (!isExifSub && tag === 0x8769) {
                exifIfdOffset = view.getUint32(entry + 8, little);
              } else if (tag === 0x0132 || tag === 0x9003 || tag === 0x9004) {
                if (type === 2 && count >= 19) {
                  const valOff = tiffStart + view.getUint32(entry + 8, little);
                  if (valOff + 19 <= len) {
                    const ts = parseExifDateStr(readAscii(view, valOff, count));
                    if (ts > 0) {
                      if (tag === 0x9003) dtOrig = ts;
                      else if (tag === 0x9004) dtDig = ts;
                      else dtMain = ts;
                    }
                  }
                }
              }
            }
          }

          parseIfd(tiffStart + firstIfdOffset, false);
          if (exifIfdOffset > 0) parseIfd(tiffStart + exifIfdOffset, true);

          const chosen = dtOrig || dtDig || dtMain;
          if (chosen > 0) {
            result.timestampSec = chosen;
            result.hasExifTime = true;
          }
          break;
        }
        offset += segLen;
      } else if ((marker & 0xFF00) !== 0xFF00) {
        break;
      } else if (marker === 0xFFDA || marker === 0xFFD9) {
        break;
      } else {
        const segLen = view.getUint16(offset, false);
        if (segLen < 2) break;
        offset += segLen;
      }
    }
    return result;
  }

  async function extractMetadata(file) {
    const isWA = isMessagingCopy(file.name);
    let exif = { timestampSec: 0, hasExifTime: false, orientation: 1 };
    const lower = (file.name || '').toLowerCase();
    if (lower.endsWith('.jpg') || lower.endsWith('.jpeg') || file.type === 'image/jpeg') {
      try {
        const slice = file.slice(0, 131072);
        const buf = await slice.arrayBuffer();
        exif = parseJpegExifFromBuffer(buf);
      } catch (_) {}
    }

    let ts = exif.timestampSec;
    let timeSource = exif.hasExifTime ? 'exif' : '';
    if (!ts) {
      const fnTs = parseFilenameDate(file.name);
      if (fnTs > 0) {
        ts = fnTs;
        timeSource = 'filename';
      }
    }
    if (!ts && file.lastModified) {
      ts = Math.floor(file.lastModified / 1000);
      timeSource = 'mtime';
    }

    return {
      timestampSec: ts,
      hasExifTime: exif.hasExifTime,
      timeSource,
      orientation: exif.orientation,
      isWhatsApp: isWA
    };
  }

  global.PhotoExif = {
    extractMetadata,
    parseJpegExifFromBuffer,
    parseFilenameDate,
    isMessagingCopy
  };
})(window);
