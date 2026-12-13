/* Zero-dependency STORE ZIP builder (UTF-8 filenames + CRC32) & Direct Folder Export */
(function (global) {
  'use strict';

  const CRC_TABLE = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let j = 0; j < 8; j++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    CRC_TABLE[i] = c >>> 0;
  }

  function crc32(bytes) {
    let c = 0xFFFFFFFF;
    for (let i = 0; i < bytes.length; i++) {
      c = CRC_TABLE[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8);
    }
    return (c ^ 0xFFFFFFFF) >>> 0;
  }

  function toDosDateTime(ms) {
    const d = new Date(ms || Date.now());
    const year = Math.max(1980, d.getFullYear()) - 1980;
    const dosTime = ((d.getHours() & 0x1F) << 11) | ((d.getMinutes() & 0x3F) << 5) | ((d.getSeconds() >> 1) & 0x1F);
    const dosDate = ((year & 0x7F) << 9) | (((d.getMonth() + 1) & 0x0F) << 5) | (d.getDate() & 0x1F);
    return { dosTime, dosDate };
  }

  async function buildZipBlob(files, onProgress) {
    const encoder = new TextEncoder();
    const parts = [];
    const central = [];
    let offset = 0;
    const usedNames = new Set();

    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      let name = file.name || `photo_${i + 1}.jpg`;
      if (usedNames.has(name.toLowerCase())) {
        const dotIdx = name.lastIndexOf('.');
        const base = dotIdx > 0 ? name.slice(0, dotIdx) : name;
        const ext = dotIdx > 0 ? name.slice(dotIdx) : '';
        let suffix = 2;
        while (usedNames.has(`${base}_${suffix}${ext}`.toLowerCase())) suffix++;
        name = `${base}_${suffix}${ext}`;
      }
      usedNames.add(name.toLowerCase());

      const nameBytes = encoder.encode(name);
      const buf = await file.arrayBuffer();
      const data = new Uint8Array(buf);
      const crc = crc32(data);
      const size = data.byteLength;
      const { dosTime, dosDate } = toDosDateTime(file.lastModified);

      // Local File Header (30 bytes + filename)
      const lh = new ArrayBuffer(30 + nameBytes.length);
      const lhv = new DataView(lh);
      lhv.setUint32(0, 0x04034B50, true);
      lhv.setUint16(4, 20, true);      // version needed
      lhv.setUint16(6, 0x0800, true);  // UTF-8 filename flag
      lhv.setUint16(8, 0, true);       // STORE (no recompression)
      lhv.setUint16(10, dosTime, true);
      lhv.setUint16(12, dosDate, true);
      lhv.setUint32(14, crc, true);
      lhv.setUint32(18, size, true);
      lhv.setUint32(22, size, true);
      lhv.setUint16(26, nameBytes.length, true);
      lhv.setUint16(28, 0, true);
      new Uint8Array(lh, 30).set(nameBytes);

      parts.push(lh, data);

      // Central Directory Entry (46 bytes + filename)
      const ch = new ArrayBuffer(46 + nameBytes.length);
      const chv = new DataView(ch);
      chv.setUint32(0, 0x02014B50, true);
      chv.setUint16(4, 20, true);
      chv.setUint16(6, 20, true);
      chv.setUint16(8, 0x0800, true);
      chv.setUint16(10, 0, true);
      chv.setUint16(12, dosTime, true);
      chv.setUint16(14, dosDate, true);
      chv.setUint32(16, crc, true);
      chv.setUint32(20, size, true);
      chv.setUint32(24, size, true);
      chv.setUint16(28, nameBytes.length, true);
      chv.setUint16(30, 0, true);
      chv.setUint16(32, 0, true);
      chv.setUint16(34, 0, true);
      chv.setUint16(36, 0, true);
      chv.setUint32(38, 0, true);
      chv.setUint32(42, offset, true);
      new Uint8Array(ch, 46).set(nameBytes);
      central.push(ch);

      offset += lh.byteLength + size;
      if (onProgress) onProgress(i + 1, files.length);
    }

    const cdOffset = offset;
    let cdSize = 0;
    for (const c of central) {
      parts.push(c);
      cdSize += c.byteLength;
    }

    // End of Central Directory (22 bytes)
    const eocd = new ArrayBuffer(22);
    const ev = new DataView(eocd);
    ev.setUint32(0, 0x06054B50, true);
    ev.setUint16(4, 0, true);
    ev.setUint16(6, 0, true);
    ev.setUint16(8, files.length, true);
    ev.setUint16(10, files.length, true);
    ev.setUint32(12, cdSize, true);
    ev.setUint32(16, cdOffset, true);
    ev.setUint16(20, 0, true);
    parts.push(eocd);

    return new Blob(parts, { type: 'application/zip' });
  }

  async function saveFilesToDirectory(files, subfolderName, onProgress) {
    if (typeof window.showDirectoryPicker !== 'function') {
      throw new Error('Direct folder saving requires Chrome, Edge, or Opera. Use "Download ZIP" instead.');
    }
    const rootHandle = await window.showDirectoryPicker({ mode: 'readwrite' });
    let targetHandle = rootHandle;
    if (subfolderName) {
      targetHandle = await rootHandle.getDirectoryHandle(subfolderName, { create: true });
    }
    const usedNames = new Set();
    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      let name = file.name || `photo_${i + 1}.jpg`;
      if (usedNames.has(name.toLowerCase())) {
        const dotIdx = name.lastIndexOf('.');
        const base = dotIdx > 0 ? name.slice(0, dotIdx) : name;
        const ext = dotIdx > 0 ? name.slice(dotIdx) : '';
        let suffix = 2;
        while (usedNames.has(`${base}_${suffix}${ext}`.toLowerCase())) suffix++;
        name = `${base}_${suffix}${ext}`;
      }
      usedNames.add(name.toLowerCase());

      const fh = await targetHandle.getFileHandle(name, { create: true });
      const writable = await fh.createWritable();
      await writable.write(file);
      await writable.close();
      if (onProgress) onProgress(i + 1, files.length);
    }
    return targetHandle.name;
  }

  global.PhotoExport = {
    buildZipBlob,
    saveFilesToDirectory
  };
})(window);
