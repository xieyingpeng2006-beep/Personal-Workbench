// Child-only bounded data helpers; no module loader, I/O or account access.
(function (codec, md5, digest) {
  'use strict';
  const LIMIT = 262144;
  const missing = name => {
    const error = new Error('Unsupported API: ' + name);
    error.name = 'UnsupportedAPIError';
    throw error;
  };
  const size = n => {
    if (!Number.isInteger(n) || n < 0 || n > LIMIT) throw new RangeError('buffer_limit (262144 bytes)');
    return n;
  };
  const encoding = value => {
    const name = String(value || 'utf8').toLowerCase();
    if (name === 'utf-8') return 'utf8';
    if (['utf8','hex','base64','latin1','binary','ascii'].includes(name)) return name;
    return missing('Buffer encoding ' + name);
  };
  // JS strings may contain lone surrogates. Web/Node UTF-8 replaces them.
  const usv = value => {
    const input = String(value);
    size(input.length);
    let output = '';
    for (const char of input) {
      const cp = char.codePointAt(0);
      output += cp >= 0xd800 && cp <= 0xdfff ? '\ufffd' : char;
    }
    return output;
  };
  const encode = (value, format) => {
    const input = String(value); size(input.length);
    if (['latin1','binary','ascii'].includes(format)) {
      const data = new Uint8Array(input.length);
      for (let i=0; i<input.length; i++) data[i] = input.charCodeAt(i) & 255;
      return data;
    }
    return Uint8Array.from(JSON.parse(codec('from',format === 'utf8' ? usv(input) : input,format)));
  };
  const bytes = value => {
    if (value instanceof ArrayBuffer) { size(value.byteLength); return new Uint8Array(value); }
    if (ArrayBuffer.isView(value)) { size(value.byteLength); return new Uint8Array(value.buffer,value.byteOffset,value.byteLength); }
    throw new TypeError('Expected ArrayBuffer or typed array');
  };
  class Buffer extends Uint8Array {
    constructor(value = 0, offset, length) {
      if (typeof value === 'number') super(size(value));
      else if (value instanceof ArrayBuffer) {
        const start = offset === undefined ? 0 : offset;
        if (!Number.isInteger(start) || start < 0 || start > value.byteLength) throw new RangeError('Buffer offset');
        const count = size(length === undefined ? value.byteLength - start : length);
        super(value,start,count);
      } else { size(value?.length); super(value); }
    }
    static from(value, format, length) {
      if (typeof value === 'string') return new Buffer(encode(value,encoding(format)));
      if (value instanceof ArrayBuffer) return new Buffer(value,format,length);
      if (Array.isArray(value) || value instanceof Uint8Array) return new Buffer(value);
      throw new TypeError('Buffer.from expects string, array, Uint8Array or ArrayBuffer');
    }
    static alloc(length, fill = 0, format) {
      const result = new Buffer(size(length));
      if (typeof fill === 'number') return result.fill(fill);
      const pattern = typeof fill === 'string' ? Buffer.from(fill,format) : bytes(fill);
      if (!pattern.length && result.length) throw new TypeError('Buffer fill is empty');
      for (let i = 0; i < result.length; i++) result[i] = pattern[i % pattern.length];
      return result;
    }
    static isBuffer(value) { return value instanceof Buffer; }
    static byteLength(value, format) { return typeof value === 'string' ? Buffer.from(value,format).length : bytes(value).length; }
    static concat(list, length) {
      if (!Array.isArray(list) || list.length > LIMIT) throw new TypeError('Buffer.concat expects bounded array');
      let total = 0;
      for (const value of list) {
        if (!(value instanceof Uint8Array)) throw new TypeError('Buffer.concat expects Uint8Array entries');
        total = size(total + value.length);
      }
      const output = new Buffer(length === undefined ? total : size(length));
      let offset = 0;
      for (const value of list) {
        const count = Math.min(value.length,output.length-offset);
        output.set(value.subarray(0,count),offset); offset += count;
        if (offset === output.length) break;
      }
      return output;
    }
    toString(format = 'utf8', start = 0, end = this.length) {
      const normalized = encoding(format);
      const clamp = value => Math.min(this.length,Math.max(0,Math.trunc(Number(value)) || 0));
      const data = this.subarray(clamp(start),clamp(end));
      if (['latin1','binary','ascii'].includes(normalized)) {
        let output = ''; const mask = normalized === 'ascii' ? 127 : 255;
        for (const byte of data) output += String.fromCharCode(byte & mask);
        return output;
      }
      return codec('to',JSON.stringify(Array.from(data)),normalized);
    }
    slice(start, end) { return this.subarray(start,end); }
    toJSON() { return {type:'Buffer',data:Array.from(this)}; }
  }
  class TextEncoder {
    get encoding() { return 'utf-8'; }
    encode(input = '') { return Uint8Array.from(encode(input,'utf8')); }
    encodeInto(input, destination) {
      if (!(destination instanceof Uint8Array)) throw new TypeError('TextEncoder destination must be Uint8Array');
      size(destination.length);
      const value = String(input); size(value.length);
      let read = 0, written = 0;
      for (const char of value) {
        const encoded = this.encode(char);
        if (written + encoded.length > destination.length) break;
        destination.set(encoded,written); written += encoded.length; read += char.length;
      }
      return {read,written};
    }
  }
  class TextDecoder {
    constructor(label = 'utf-8', options = {}) {
      if (!['utf8','utf-8'].includes(String(label).trim().toLowerCase())) missing('TextDecoder encoding ' + label);
      this.fatal = !!options.fatal; this.ignoreBOM = !!options.ignoreBOM;
    }
    get encoding() { return 'utf-8'; }
    decode(input = new Uint8Array(), options = {}) {
      if (options.stream) missing('TextDecoder stream');
      const output = codec('to',JSON.stringify(Array.from(bytes(input))),this.fatal ? 'utf8-fatal' : 'utf8');
      return !this.ignoreBOM && output.startsWith('\ufeff') ? output.slice(1) : output;
    }
  }
  const cryptoApi = {md5};
  for (const name of ['aesEncrypt','aesDecrypt','rsaEncrypt','rsaDecrypt','randomBytes']) {
    cryptoApi[name] = () => missing('lx.utils.crypto.' + name);
  }
  const subtle = {
    async digest(algorithm, data) {
      const name = String(typeof algorithm === 'string' ? algorithm : algorithm?.name).toUpperCase();
      if (!['SHA-256','SHA-384','SHA-512'].includes(name)) missing('crypto.subtle.digest ' + name);
      return Uint8Array.from(JSON.parse(digest(name,JSON.stringify(Array.from(bytes(data)))))).buffer;
    },
  };
  for (const name of ['encrypt','decrypt','sign','verify','importKey','exportKey','generateKey','deriveKey','deriveBits','wrapKey','unwrapKey']) {
    subtle[name] = async () => missing('crypto.subtle.' + name);
  }
  Object.defineProperties(globalThis,{
    Buffer:{value:Buffer}, TextEncoder:{value:TextEncoder}, TextDecoder:{value:TextDecoder},
    crypto:{value:Object.freeze({subtle:Object.freeze(subtle),
      getRandomValues:()=>missing('crypto.getRandomValues'),randomUUID:()=>missing('crypto.randomUUID')})},
  });
  return Object.freeze(cryptoApi);
})
