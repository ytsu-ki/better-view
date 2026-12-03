import { openSync, readSync, closeSync, statSync } from 'node:fs';
import { StringDecoder } from 'node:string_decoder';

export class JsonlTailer {
  constructor(file) { Object.assign(this, { file, offset: 0, partial: '', mtimeMs: 0, reset: false, decoder: new StringDecoder('utf8') }); }

  poll() {
    let st;
    try { st = statSync(this.file); } catch { return []; }
    if (st.size < this.offset) Object.assign(this, { offset: 0, partial: '', reset: true, decoder: new StringDecoder('utf8') });
    if (st.size === this.offset) return [];
    this.mtimeMs = st.mtimeMs;
    const fd = openSync(this.file, 'r'), buf = Buffer.alloc(st.size - this.offset);
    let read = 0;
    try {
      for (let n; read < buf.length && (n = readSync(fd, buf, read, buf.length - read, this.offset + read));) read += n;
    } finally { closeSync(fd); }
    this.offset += read;
    const lines = (this.partial + this.decoder.write(buf.subarray(0, read))).split('\n');
    this.partial = lines.pop();
    const rows = [];
    for (const l of lines) if (l.trim()) try { rows.push(JSON.parse(l)); } catch {}
    return rows;
  }
}
