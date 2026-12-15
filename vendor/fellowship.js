(() => {
  var __defProp = Object.defineProperty;
  var __defNormalProp = (obj, key, value) => key in obj ? __defProp(obj, key, { enumerable: true, configurable: true, writable: true, value }) : obj[key] = value;
  var __publicField = (obj, key, value) => __defNormalProp(obj, typeof key !== "symbol" ? key + "" : key, value);

  // node_modules/@noble/hashes/utils.js
  function isBytes(a) {
    return a instanceof Uint8Array || ArrayBuffer.isView(a) && a.constructor.name === "Uint8Array";
  }
  function anumber(n, title = "") {
    if (!Number.isSafeInteger(n) || n < 0) {
      const prefix = title && `"${title}" `;
      throw new Error(`${prefix}expected integer >= 0, got ${n}`);
    }
  }
  function abytes(value, length, title = "") {
    const bytes = isBytes(value);
    const len = value?.length;
    const needsLen = length !== void 0;
    if (!bytes || needsLen && len !== length) {
      const prefix = title && `"${title}" `;
      const ofLen = needsLen ? ` of length ${length}` : "";
      const got = bytes ? `length=${len}` : `type=${typeof value}`;
      throw new Error(prefix + "expected Uint8Array" + ofLen + ", got " + got);
    }
    return value;
  }
  function ahash(h) {
    if (typeof h !== "function" || typeof h.create !== "function")
      throw new Error("Hash must wrapped by utils.createHasher");
    anumber(h.outputLen);
    anumber(h.blockLen);
  }
  function aexists(instance, checkFinished = true) {
    if (instance.destroyed)
      throw new Error("Hash instance has been destroyed");
    if (checkFinished && instance.finished)
      throw new Error("Hash#digest() has already been called");
  }
  function aoutput(out, instance) {
    abytes(out, void 0, "digestInto() output");
    const min = instance.outputLen;
    if (out.length < min) {
      throw new Error('"digestInto() output" expected to be of length >=' + min);
    }
  }
  function clean(...arrays) {
    for (let i3 = 0; i3 < arrays.length; i3++) {
      arrays[i3].fill(0);
    }
  }
  function createView(arr) {
    return new DataView(arr.buffer, arr.byteOffset, arr.byteLength);
  }
  function rotr(word, shift) {
    return word << 32 - shift | word >>> shift;
  }
  function rotl(word, shift) {
    return word << shift | word >>> 32 - shift >>> 0;
  }
  var hasHexBuiltin = /* @__PURE__ */ (() => (
    // @ts-ignore
    typeof Uint8Array.from([]).toHex === "function" && typeof Uint8Array.fromHex === "function"
  ))();
  var hexes = /* @__PURE__ */ Array.from({ length: 256 }, (_, i3) => i3.toString(16).padStart(2, "0"));
  function bytesToHex(bytes) {
    abytes(bytes);
    if (hasHexBuiltin)
      return bytes.toHex();
    let hex = "";
    for (let i3 = 0; i3 < bytes.length; i3++) {
      hex += hexes[bytes[i3]];
    }
    return hex;
  }
  var asciis = { _0: 48, _9: 57, A: 65, F: 70, a: 97, f: 102 };
  function asciiToBase16(ch) {
    if (ch >= asciis._0 && ch <= asciis._9)
      return ch - asciis._0;
    if (ch >= asciis.A && ch <= asciis.F)
      return ch - (asciis.A - 10);
    if (ch >= asciis.a && ch <= asciis.f)
      return ch - (asciis.a - 10);
    return;
  }
  function hexToBytes(hex) {
    if (typeof hex !== "string")
      throw new Error("hex string expected, got " + typeof hex);
    if (hasHexBuiltin)
      return Uint8Array.fromHex(hex);
    const hl = hex.length;
    const al = hl / 2;
    if (hl % 2)
      throw new Error("hex string expected, got unpadded hex of length " + hl);
    const array = new Uint8Array(al);
    for (let ai = 0, hi = 0; ai < al; ai++, hi += 2) {
      const n1 = asciiToBase16(hex.charCodeAt(hi));
      const n2 = asciiToBase16(hex.charCodeAt(hi + 1));
      if (n1 === void 0 || n2 === void 0) {
        const char = hex[hi] + hex[hi + 1];
        throw new Error('hex string expected, got non-hex character "' + char + '" at index ' + hi);
      }
      array[ai] = n1 * 16 + n2;
    }
    return array;
  }
  function utf8ToBytes(str) {
    if (typeof str !== "string")
      throw new Error("string expected");
    return new Uint8Array(new TextEncoder().encode(str));
  }
  function kdfInputToBytes(data, errorTitle = "") {
    if (typeof data === "string")
      return utf8ToBytes(data);
    return abytes(data, void 0, errorTitle);
  }
  function concatBytes(...arrays) {
    let sum = 0;
    for (let i3 = 0; i3 < arrays.length; i3++) {
      const a = arrays[i3];
      abytes(a);
      sum += a.length;
    }
    const res = new Uint8Array(sum);
    for (let i3 = 0, pad2 = 0; i3 < arrays.length; i3++) {
      const a = arrays[i3];
      res.set(a, pad2);
      pad2 += a.length;
    }
    return res;
  }
  function checkOpts(defaults, opts) {
    if (opts !== void 0 && {}.toString.call(opts) !== "[object Object]")
      throw new Error("options must be object or undefined");
    const merged = Object.assign(defaults, opts);
    return merged;
  }
  function createHasher(hashCons, info = {}) {
    const hashC = (msg, opts) => hashCons(opts).update(msg).digest();
    const tmp = hashCons(void 0);
    hashC.outputLen = tmp.outputLen;
    hashC.blockLen = tmp.blockLen;
    hashC.create = (opts) => hashCons(opts);
    Object.assign(hashC, info);
    return Object.freeze(hashC);
  }
  function randomBytes(bytesLength = 32) {
    const cr = typeof globalThis === "object" ? globalThis.crypto : null;
    if (typeof cr?.getRandomValues !== "function")
      throw new Error("crypto.getRandomValues must be defined");
    return cr.getRandomValues(new Uint8Array(bytesLength));
  }
  var oidNist = (suffix) => ({
    oid: Uint8Array.from([6, 9, 96, 134, 72, 1, 101, 3, 4, 2, suffix])
  });

  // node_modules/@noble/hashes/_md.js
  function Chi(a, b, c) {
    return a & b ^ ~a & c;
  }
  function Maj(a, b, c) {
    return a & b ^ a & c ^ b & c;
  }
  var HashMD = class {
    constructor(blockLen, outputLen, padOffset, isLE2) {
      __publicField(this, "blockLen");
      __publicField(this, "outputLen");
      __publicField(this, "padOffset");
      __publicField(this, "isLE");
      // For partial updates less than block size
      __publicField(this, "buffer");
      __publicField(this, "view");
      __publicField(this, "finished", false);
      __publicField(this, "length", 0);
      __publicField(this, "pos", 0);
      __publicField(this, "destroyed", false);
      this.blockLen = blockLen;
      this.outputLen = outputLen;
      this.padOffset = padOffset;
      this.isLE = isLE2;
      this.buffer = new Uint8Array(blockLen);
      this.view = createView(this.buffer);
    }
    update(data) {
      aexists(this);
      abytes(data);
      const { view, buffer, blockLen } = this;
      const len = data.length;
      for (let pos = 0; pos < len; ) {
        const take = Math.min(blockLen - this.pos, len - pos);
        if (take === blockLen) {
          const dataView = createView(data);
          for (; blockLen <= len - pos; pos += blockLen)
            this.process(dataView, pos);
          continue;
        }
        buffer.set(data.subarray(pos, pos + take), this.pos);
        this.pos += take;
        pos += take;
        if (this.pos === blockLen) {
          this.process(view, 0);
          this.pos = 0;
        }
      }
      this.length += data.length;
      this.roundClean();
      return this;
    }
    digestInto(out) {
      aexists(this);
      aoutput(out, this);
      this.finished = true;
      const { buffer, view, blockLen, isLE: isLE2 } = this;
      let { pos } = this;
      buffer[pos++] = 128;
      clean(this.buffer.subarray(pos));
      if (this.padOffset > blockLen - pos) {
        this.process(view, 0);
        pos = 0;
      }
      for (let i3 = pos; i3 < blockLen; i3++)
        buffer[i3] = 0;
      view.setBigUint64(blockLen - 8, BigInt(this.length * 8), isLE2);
      this.process(view, 0);
      const oview = createView(out);
      const len = this.outputLen;
      if (len % 4)
        throw new Error("_sha2: outputLen must be aligned to 32bit");
      const outLen = len / 4;
      const state = this.get();
      if (outLen > state.length)
        throw new Error("_sha2: outputLen bigger than state");
      for (let i3 = 0; i3 < outLen; i3++)
        oview.setUint32(4 * i3, state[i3], isLE2);
    }
    digest() {
      const { buffer, outputLen } = this;
      this.digestInto(buffer);
      const res = buffer.slice(0, outputLen);
      this.destroy();
      return res;
    }
    _cloneInto(to) {
      to || (to = new this.constructor());
      to.set(...this.get());
      const { blockLen, buffer, length, finished, destroyed, pos } = this;
      to.destroyed = destroyed;
      to.finished = finished;
      to.length = length;
      to.pos = pos;
      if (length % blockLen)
        to.buffer.set(buffer);
      return to;
    }
    clone() {
      return this._cloneInto();
    }
  };
  var SHA256_IV = /* @__PURE__ */ Uint32Array.from([
    1779033703,
    3144134277,
    1013904242,
    2773480762,
    1359893119,
    2600822924,
    528734635,
    1541459225
  ]);
  var SHA512_IV = /* @__PURE__ */ Uint32Array.from([
    1779033703,
    4089235720,
    3144134277,
    2227873595,
    1013904242,
    4271175723,
    2773480762,
    1595750129,
    1359893119,
    2917565137,
    2600822924,
    725511199,
    528734635,
    4215389547,
    1541459225,
    327033209
  ]);

  // node_modules/@noble/hashes/_u64.js
  var U32_MASK64 = /* @__PURE__ */ BigInt(2 ** 32 - 1);
  var _32n = /* @__PURE__ */ BigInt(32);
  function fromBig(n, le = false) {
    if (le)
      return { h: Number(n & U32_MASK64), l: Number(n >> _32n & U32_MASK64) };
    return { h: Number(n >> _32n & U32_MASK64) | 0, l: Number(n & U32_MASK64) | 0 };
  }
  function split(lst, le = false) {
    const len = lst.length;
    let Ah = new Uint32Array(len);
    let Al = new Uint32Array(len);
    for (let i3 = 0; i3 < len; i3++) {
      const { h, l } = fromBig(lst[i3], le);
      [Ah[i3], Al[i3]] = [h, l];
    }
    return [Ah, Al];
  }
  var shrSH = (h, _l, s) => h >>> s;
  var shrSL = (h, l, s) => h << 32 - s | l >>> s;
  var rotrSH = (h, l, s) => h >>> s | l << 32 - s;
  var rotrSL = (h, l, s) => h << 32 - s | l >>> s;
  var rotrBH = (h, l, s) => h << 64 - s | l >>> s - 32;
  var rotrBL = (h, l, s) => h >>> s - 32 | l << 64 - s;
  function add(Ah, Al, Bh, Bl) {
    const l = (Al >>> 0) + (Bl >>> 0);
    return { h: Ah + Bh + (l / 2 ** 32 | 0) | 0, l: l | 0 };
  }
  var add3L = (Al, Bl, Cl) => (Al >>> 0) + (Bl >>> 0) + (Cl >>> 0);
  var add3H = (low, Ah, Bh, Ch) => Ah + Bh + Ch + (low / 2 ** 32 | 0) | 0;
  var add4L = (Al, Bl, Cl, Dl) => (Al >>> 0) + (Bl >>> 0) + (Cl >>> 0) + (Dl >>> 0);
  var add4H = (low, Ah, Bh, Ch, Dh) => Ah + Bh + Ch + Dh + (low / 2 ** 32 | 0) | 0;
  var add5L = (Al, Bl, Cl, Dl, El) => (Al >>> 0) + (Bl >>> 0) + (Cl >>> 0) + (Dl >>> 0) + (El >>> 0);
  var add5H = (low, Ah, Bh, Ch, Dh, Eh) => Ah + Bh + Ch + Dh + Eh + (low / 2 ** 32 | 0) | 0;

  // node_modules/@noble/hashes/sha2.js
  var SHA256_K = /* @__PURE__ */ Uint32Array.from([
    1116352408,
    1899447441,
    3049323471,
    3921009573,
    961987163,
    1508970993,
    2453635748,
    2870763221,
    3624381080,
    310598401,
    607225278,
    1426881987,
    1925078388,
    2162078206,
    2614888103,
    3248222580,
    3835390401,
    4022224774,
    264347078,
    604807628,
    770255983,
    1249150122,
    1555081692,
    1996064986,
    2554220882,
    2821834349,
    2952996808,
    3210313671,
    3336571891,
    3584528711,
    113926993,
    338241895,
    666307205,
    773529912,
    1294757372,
    1396182291,
    1695183700,
    1986661051,
    2177026350,
    2456956037,
    2730485921,
    2820302411,
    3259730800,
    3345764771,
    3516065817,
    3600352804,
    4094571909,
    275423344,
    430227734,
    506948616,
    659060556,
    883997877,
    958139571,
    1322822218,
    1537002063,
    1747873779,
    1955562222,
    2024104815,
    2227730452,
    2361852424,
    2428436474,
    2756734187,
    3204031479,
    3329325298
  ]);
  var SHA256_W = /* @__PURE__ */ new Uint32Array(64);
  var SHA2_32B = class extends HashMD {
    constructor(outputLen) {
      super(64, outputLen, 8, false);
    }
    get() {
      const { A, B, C, D, E, F, G, H } = this;
      return [A, B, C, D, E, F, G, H];
    }
    // prettier-ignore
    set(A, B, C, D, E, F, G, H) {
      this.A = A | 0;
      this.B = B | 0;
      this.C = C | 0;
      this.D = D | 0;
      this.E = E | 0;
      this.F = F | 0;
      this.G = G | 0;
      this.H = H | 0;
    }
    process(view, offset) {
      for (let i3 = 0; i3 < 16; i3++, offset += 4)
        SHA256_W[i3] = view.getUint32(offset, false);
      for (let i3 = 16; i3 < 64; i3++) {
        const W15 = SHA256_W[i3 - 15];
        const W2 = SHA256_W[i3 - 2];
        const s0 = rotr(W15, 7) ^ rotr(W15, 18) ^ W15 >>> 3;
        const s1 = rotr(W2, 17) ^ rotr(W2, 19) ^ W2 >>> 10;
        SHA256_W[i3] = s1 + SHA256_W[i3 - 7] + s0 + SHA256_W[i3 - 16] | 0;
      }
      let { A, B, C, D, E, F, G, H } = this;
      for (let i3 = 0; i3 < 64; i3++) {
        const sigma1 = rotr(E, 6) ^ rotr(E, 11) ^ rotr(E, 25);
        const T1 = H + sigma1 + Chi(E, F, G) + SHA256_K[i3] + SHA256_W[i3] | 0;
        const sigma0 = rotr(A, 2) ^ rotr(A, 13) ^ rotr(A, 22);
        const T2 = sigma0 + Maj(A, B, C) | 0;
        H = G;
        G = F;
        F = E;
        E = D + T1 | 0;
        D = C;
        C = B;
        B = A;
        A = T1 + T2 | 0;
      }
      A = A + this.A | 0;
      B = B + this.B | 0;
      C = C + this.C | 0;
      D = D + this.D | 0;
      E = E + this.E | 0;
      F = F + this.F | 0;
      G = G + this.G | 0;
      H = H + this.H | 0;
      this.set(A, B, C, D, E, F, G, H);
    }
    roundClean() {
      clean(SHA256_W);
    }
    destroy() {
      this.set(0, 0, 0, 0, 0, 0, 0, 0);
      clean(this.buffer);
    }
  };
  var _SHA256 = class extends SHA2_32B {
    constructor() {
      super(32);
      // We cannot use array here since array allows indexing by variable
      // which means optimizer/compiler cannot use registers.
      __publicField(this, "A", SHA256_IV[0] | 0);
      __publicField(this, "B", SHA256_IV[1] | 0);
      __publicField(this, "C", SHA256_IV[2] | 0);
      __publicField(this, "D", SHA256_IV[3] | 0);
      __publicField(this, "E", SHA256_IV[4] | 0);
      __publicField(this, "F", SHA256_IV[5] | 0);
      __publicField(this, "G", SHA256_IV[6] | 0);
      __publicField(this, "H", SHA256_IV[7] | 0);
    }
  };
  var K512 = /* @__PURE__ */ (() => split([
    "0x428a2f98d728ae22",
    "0x7137449123ef65cd",
    "0xb5c0fbcfec4d3b2f",
    "0xe9b5dba58189dbbc",
    "0x3956c25bf348b538",
    "0x59f111f1b605d019",
    "0x923f82a4af194f9b",
    "0xab1c5ed5da6d8118",
    "0xd807aa98a3030242",
    "0x12835b0145706fbe",
    "0x243185be4ee4b28c",
    "0x550c7dc3d5ffb4e2",
    "0x72be5d74f27b896f",
    "0x80deb1fe3b1696b1",
    "0x9bdc06a725c71235",
    "0xc19bf174cf692694",
    "0xe49b69c19ef14ad2",
    "0xefbe4786384f25e3",
    "0x0fc19dc68b8cd5b5",
    "0x240ca1cc77ac9c65",
    "0x2de92c6f592b0275",
    "0x4a7484aa6ea6e483",
    "0x5cb0a9dcbd41fbd4",
    "0x76f988da831153b5",
    "0x983e5152ee66dfab",
    "0xa831c66d2db43210",
    "0xb00327c898fb213f",
    "0xbf597fc7beef0ee4",
    "0xc6e00bf33da88fc2",
    "0xd5a79147930aa725",
    "0x06ca6351e003826f",
    "0x142929670a0e6e70",
    "0x27b70a8546d22ffc",
    "0x2e1b21385c26c926",
    "0x4d2c6dfc5ac42aed",
    "0x53380d139d95b3df",
    "0x650a73548baf63de",
    "0x766a0abb3c77b2a8",
    "0x81c2c92e47edaee6",
    "0x92722c851482353b",
    "0xa2bfe8a14cf10364",
    "0xa81a664bbc423001",
    "0xc24b8b70d0f89791",
    "0xc76c51a30654be30",
    "0xd192e819d6ef5218",
    "0xd69906245565a910",
    "0xf40e35855771202a",
    "0x106aa07032bbd1b8",
    "0x19a4c116b8d2d0c8",
    "0x1e376c085141ab53",
    "0x2748774cdf8eeb99",
    "0x34b0bcb5e19b48a8",
    "0x391c0cb3c5c95a63",
    "0x4ed8aa4ae3418acb",
    "0x5b9cca4f7763e373",
    "0x682e6ff3d6b2b8a3",
    "0x748f82ee5defb2fc",
    "0x78a5636f43172f60",
    "0x84c87814a1f0ab72",
    "0x8cc702081a6439ec",
    "0x90befffa23631e28",
    "0xa4506cebde82bde9",
    "0xbef9a3f7b2c67915",
    "0xc67178f2e372532b",
    "0xca273eceea26619c",
    "0xd186b8c721c0c207",
    "0xeada7dd6cde0eb1e",
    "0xf57d4f7fee6ed178",
    "0x06f067aa72176fba",
    "0x0a637dc5a2c898a6",
    "0x113f9804bef90dae",
    "0x1b710b35131c471b",
    "0x28db77f523047d84",
    "0x32caab7b40c72493",
    "0x3c9ebe0a15c9bebc",
    "0x431d67c49c100d4c",
    "0x4cc5d4becb3e42b6",
    "0x597f299cfc657e2a",
    "0x5fcb6fab3ad6faec",
    "0x6c44198c4a475817"
  ].map((n) => BigInt(n))))();
  var SHA512_Kh = /* @__PURE__ */ (() => K512[0])();
  var SHA512_Kl = /* @__PURE__ */ (() => K512[1])();
  var SHA512_W_H = /* @__PURE__ */ new Uint32Array(80);
  var SHA512_W_L = /* @__PURE__ */ new Uint32Array(80);
  var SHA2_64B = class extends HashMD {
    constructor(outputLen) {
      super(128, outputLen, 16, false);
    }
    // prettier-ignore
    get() {
      const { Ah, Al, Bh, Bl, Ch, Cl, Dh, Dl, Eh, El, Fh, Fl, Gh, Gl, Hh, Hl } = this;
      return [Ah, Al, Bh, Bl, Ch, Cl, Dh, Dl, Eh, El, Fh, Fl, Gh, Gl, Hh, Hl];
    }
    // prettier-ignore
    set(Ah, Al, Bh, Bl, Ch, Cl, Dh, Dl, Eh, El, Fh, Fl, Gh, Gl, Hh, Hl) {
      this.Ah = Ah | 0;
      this.Al = Al | 0;
      this.Bh = Bh | 0;
      this.Bl = Bl | 0;
      this.Ch = Ch | 0;
      this.Cl = Cl | 0;
      this.Dh = Dh | 0;
      this.Dl = Dl | 0;
      this.Eh = Eh | 0;
      this.El = El | 0;
      this.Fh = Fh | 0;
      this.Fl = Fl | 0;
      this.Gh = Gh | 0;
      this.Gl = Gl | 0;
      this.Hh = Hh | 0;
      this.Hl = Hl | 0;
    }
    process(view, offset) {
      for (let i3 = 0; i3 < 16; i3++, offset += 4) {
        SHA512_W_H[i3] = view.getUint32(offset);
        SHA512_W_L[i3] = view.getUint32(offset += 4);
      }
      for (let i3 = 16; i3 < 80; i3++) {
        const W15h = SHA512_W_H[i3 - 15] | 0;
        const W15l = SHA512_W_L[i3 - 15] | 0;
        const s0h = rotrSH(W15h, W15l, 1) ^ rotrSH(W15h, W15l, 8) ^ shrSH(W15h, W15l, 7);
        const s0l = rotrSL(W15h, W15l, 1) ^ rotrSL(W15h, W15l, 8) ^ shrSL(W15h, W15l, 7);
        const W2h = SHA512_W_H[i3 - 2] | 0;
        const W2l = SHA512_W_L[i3 - 2] | 0;
        const s1h = rotrSH(W2h, W2l, 19) ^ rotrBH(W2h, W2l, 61) ^ shrSH(W2h, W2l, 6);
        const s1l = rotrSL(W2h, W2l, 19) ^ rotrBL(W2h, W2l, 61) ^ shrSL(W2h, W2l, 6);
        const SUMl = add4L(s0l, s1l, SHA512_W_L[i3 - 7], SHA512_W_L[i3 - 16]);
        const SUMh = add4H(SUMl, s0h, s1h, SHA512_W_H[i3 - 7], SHA512_W_H[i3 - 16]);
        SHA512_W_H[i3] = SUMh | 0;
        SHA512_W_L[i3] = SUMl | 0;
      }
      let { Ah, Al, Bh, Bl, Ch, Cl, Dh, Dl, Eh, El, Fh, Fl, Gh, Gl, Hh, Hl } = this;
      for (let i3 = 0; i3 < 80; i3++) {
        const sigma1h = rotrSH(Eh, El, 14) ^ rotrSH(Eh, El, 18) ^ rotrBH(Eh, El, 41);
        const sigma1l = rotrSL(Eh, El, 14) ^ rotrSL(Eh, El, 18) ^ rotrBL(Eh, El, 41);
        const CHIh = Eh & Fh ^ ~Eh & Gh;
        const CHIl = El & Fl ^ ~El & Gl;
        const T1ll = add5L(Hl, sigma1l, CHIl, SHA512_Kl[i3], SHA512_W_L[i3]);
        const T1h = add5H(T1ll, Hh, sigma1h, CHIh, SHA512_Kh[i3], SHA512_W_H[i3]);
        const T1l = T1ll | 0;
        const sigma0h = rotrSH(Ah, Al, 28) ^ rotrBH(Ah, Al, 34) ^ rotrBH(Ah, Al, 39);
        const sigma0l = rotrSL(Ah, Al, 28) ^ rotrBL(Ah, Al, 34) ^ rotrBL(Ah, Al, 39);
        const MAJh = Ah & Bh ^ Ah & Ch ^ Bh & Ch;
        const MAJl = Al & Bl ^ Al & Cl ^ Bl & Cl;
        Hh = Gh | 0;
        Hl = Gl | 0;
        Gh = Fh | 0;
        Gl = Fl | 0;
        Fh = Eh | 0;
        Fl = El | 0;
        ({ h: Eh, l: El } = add(Dh | 0, Dl | 0, T1h | 0, T1l | 0));
        Dh = Ch | 0;
        Dl = Cl | 0;
        Ch = Bh | 0;
        Cl = Bl | 0;
        Bh = Ah | 0;
        Bl = Al | 0;
        const All = add3L(T1l, sigma0l, MAJl);
        Ah = add3H(All, T1h, sigma0h, MAJh);
        Al = All | 0;
      }
      ({ h: Ah, l: Al } = add(this.Ah | 0, this.Al | 0, Ah | 0, Al | 0));
      ({ h: Bh, l: Bl } = add(this.Bh | 0, this.Bl | 0, Bh | 0, Bl | 0));
      ({ h: Ch, l: Cl } = add(this.Ch | 0, this.Cl | 0, Ch | 0, Cl | 0));
      ({ h: Dh, l: Dl } = add(this.Dh | 0, this.Dl | 0, Dh | 0, Dl | 0));
      ({ h: Eh, l: El } = add(this.Eh | 0, this.El | 0, Eh | 0, El | 0));
      ({ h: Fh, l: Fl } = add(this.Fh | 0, this.Fl | 0, Fh | 0, Fl | 0));
      ({ h: Gh, l: Gl } = add(this.Gh | 0, this.Gl | 0, Gh | 0, Gl | 0));
      ({ h: Hh, l: Hl } = add(this.Hh | 0, this.Hl | 0, Hh | 0, Hl | 0));
      this.set(Ah, Al, Bh, Bl, Ch, Cl, Dh, Dl, Eh, El, Fh, Fl, Gh, Gl, Hh, Hl);
    }
    roundClean() {
      clean(SHA512_W_H, SHA512_W_L);
    }
    destroy() {
      clean(this.buffer);
      this.set(0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0);
    }
  };
  var _SHA512 = class extends SHA2_64B {
    constructor() {
      super(64);
      __publicField(this, "Ah", SHA512_IV[0] | 0);
      __publicField(this, "Al", SHA512_IV[1] | 0);
      __publicField(this, "Bh", SHA512_IV[2] | 0);
      __publicField(this, "Bl", SHA512_IV[3] | 0);
      __publicField(this, "Ch", SHA512_IV[4] | 0);
      __publicField(this, "Cl", SHA512_IV[5] | 0);
      __publicField(this, "Dh", SHA512_IV[6] | 0);
      __publicField(this, "Dl", SHA512_IV[7] | 0);
      __publicField(this, "Eh", SHA512_IV[8] | 0);
      __publicField(this, "El", SHA512_IV[9] | 0);
      __publicField(this, "Fh", SHA512_IV[10] | 0);
      __publicField(this, "Fl", SHA512_IV[11] | 0);
      __publicField(this, "Gh", SHA512_IV[12] | 0);
      __publicField(this, "Gl", SHA512_IV[13] | 0);
      __publicField(this, "Hh", SHA512_IV[14] | 0);
      __publicField(this, "Hl", SHA512_IV[15] | 0);
    }
  };
  var sha256 = /* @__PURE__ */ createHasher(
    () => new _SHA256(),
    /* @__PURE__ */ oidNist(1)
  );
  var sha512 = /* @__PURE__ */ createHasher(
    () => new _SHA512(),
    /* @__PURE__ */ oidNist(3)
  );

  // node_modules/@noble/curves/utils.js
  var _0n = /* @__PURE__ */ BigInt(0);
  var _1n = /* @__PURE__ */ BigInt(1);
  function abool(value, title = "") {
    if (typeof value !== "boolean") {
      const prefix = title && `"${title}" `;
      throw new Error(prefix + "expected boolean, got type=" + typeof value);
    }
    return value;
  }
  function abignumber(n) {
    if (typeof n === "bigint") {
      if (!isPosBig(n))
        throw new Error("positive bigint expected, got " + n);
    } else
      anumber(n);
    return n;
  }
  function numberToHexUnpadded(num2) {
    const hex = abignumber(num2).toString(16);
    return hex.length & 1 ? "0" + hex : hex;
  }
  function hexToNumber(hex) {
    if (typeof hex !== "string")
      throw new Error("hex string expected, got " + typeof hex);
    return hex === "" ? _0n : BigInt("0x" + hex);
  }
  function bytesToNumberBE(bytes) {
    return hexToNumber(bytesToHex(bytes));
  }
  function bytesToNumberLE(bytes) {
    return hexToNumber(bytesToHex(copyBytes(abytes(bytes)).reverse()));
  }
  function numberToBytesBE(n, len) {
    anumber(len);
    n = abignumber(n);
    const res = hexToBytes(n.toString(16).padStart(len * 2, "0"));
    if (res.length !== len)
      throw new Error("number too large");
    return res;
  }
  function numberToBytesLE(n, len) {
    return numberToBytesBE(n, len).reverse();
  }
  function copyBytes(bytes) {
    return Uint8Array.from(bytes);
  }
  function asciiToBytes(ascii) {
    return Uint8Array.from(ascii, (c, i3) => {
      const charCode = c.charCodeAt(0);
      if (c.length !== 1 || charCode > 127) {
        throw new Error(`string contains non-ASCII character "${ascii[i3]}" with code ${charCode} at position ${i3}`);
      }
      return charCode;
    });
  }
  var isPosBig = (n) => typeof n === "bigint" && _0n <= n;
  function inRange(n, min, max) {
    return isPosBig(n) && isPosBig(min) && isPosBig(max) && min <= n && n < max;
  }
  function aInRange(title, n, min, max) {
    if (!inRange(n, min, max))
      throw new Error("expected valid " + title + ": " + min + " <= n < " + max + ", got " + n);
  }
  function bitLen(n) {
    let len;
    for (len = 0; n > _0n; n >>= _1n, len += 1)
      ;
    return len;
  }
  var bitMask = (n) => (_1n << BigInt(n)) - _1n;
  function createHmacDrbg(hashLen, qByteLen, hmacFn) {
    anumber(hashLen, "hashLen");
    anumber(qByteLen, "qByteLen");
    if (typeof hmacFn !== "function")
      throw new Error("hmacFn must be a function");
    const u8n = (len) => new Uint8Array(len);
    const NULL = Uint8Array.of();
    const byte0 = Uint8Array.of(0);
    const byte1 = Uint8Array.of(1);
    const _maxDrbgIters = 1e3;
    let v = u8n(hashLen);
    let k = u8n(hashLen);
    let i3 = 0;
    const reset = () => {
      v.fill(1);
      k.fill(0);
      i3 = 0;
    };
    const h = (...msgs) => hmacFn(k, concatBytes(v, ...msgs));
    const reseed = (seed = NULL) => {
      k = h(byte0, seed);
      v = h();
      if (seed.length === 0)
        return;
      k = h(byte1, seed);
      v = h();
    };
    const gen = () => {
      if (i3++ >= _maxDrbgIters)
        throw new Error("drbg: tried max amount of iterations");
      let len = 0;
      const out = [];
      while (len < qByteLen) {
        v = h();
        const sl = v.slice();
        out.push(sl);
        len += v.length;
      }
      return concatBytes(...out);
    };
    const genUntil = (seed, pred) => {
      reset();
      reseed(seed);
      let res = void 0;
      while (!(res = pred(gen())))
        reseed();
      reset();
      return res;
    };
    return genUntil;
  }
  function validateObject(object, fields = {}, optFields = {}) {
    if (!object || typeof object !== "object")
      throw new Error("expected valid options object");
    function checkField(fieldName, expectedType, isOpt) {
      const val = object[fieldName];
      if (isOpt && val === void 0)
        return;
      const current = typeof val;
      if (current !== expectedType || val === null)
        throw new Error(`param "${fieldName}" is invalid: expected ${expectedType}, got ${current}`);
    }
    const iter = (f, isOpt) => Object.entries(f).forEach(([k, v]) => checkField(k, v, isOpt));
    iter(fields, false);
    iter(optFields, true);
  }
  function memoized(fn) {
    const map = /* @__PURE__ */ new WeakMap();
    return (arg, ...args) => {
      const val = map.get(arg);
      if (val !== void 0)
        return val;
      const computed = fn(arg, ...args);
      map.set(arg, computed);
      return computed;
    };
  }

  // node_modules/@noble/curves/abstract/modular.js
  var _0n2 = /* @__PURE__ */ BigInt(0);
  var _1n2 = /* @__PURE__ */ BigInt(1);
  var _2n = /* @__PURE__ */ BigInt(2);
  var _3n = /* @__PURE__ */ BigInt(3);
  var _4n = /* @__PURE__ */ BigInt(4);
  var _5n = /* @__PURE__ */ BigInt(5);
  var _7n = /* @__PURE__ */ BigInt(7);
  var _8n = /* @__PURE__ */ BigInt(8);
  var _9n = /* @__PURE__ */ BigInt(9);
  var _16n = /* @__PURE__ */ BigInt(16);
  function mod(a, b) {
    const result = a % b;
    return result >= _0n2 ? result : b + result;
  }
  function pow2(x, power, modulo) {
    let res = x;
    while (power-- > _0n2) {
      res *= res;
      res %= modulo;
    }
    return res;
  }
  function invert(number, modulo) {
    if (number === _0n2)
      throw new Error("invert: expected non-zero number");
    if (modulo <= _0n2)
      throw new Error("invert: expected positive modulus, got " + modulo);
    let a = mod(number, modulo);
    let b = modulo;
    let x = _0n2, y = _1n2, u = _1n2, v = _0n2;
    while (a !== _0n2) {
      const q = b / a;
      const r = b % a;
      const m = x - u * q;
      const n = y - v * q;
      b = a, a = r, x = u, y = v, u = m, v = n;
    }
    const gcd2 = b;
    if (gcd2 !== _1n2)
      throw new Error("invert: does not exist");
    return mod(x, modulo);
  }
  function assertIsSquare(Fp, root, n) {
    if (!Fp.eql(Fp.sqr(root), n))
      throw new Error("Cannot find square root");
  }
  function sqrt3mod4(Fp, n) {
    const p1div4 = (Fp.ORDER + _1n2) / _4n;
    const root = Fp.pow(n, p1div4);
    assertIsSquare(Fp, root, n);
    return root;
  }
  function sqrt5mod8(Fp, n) {
    const p5div8 = (Fp.ORDER - _5n) / _8n;
    const n2 = Fp.mul(n, _2n);
    const v = Fp.pow(n2, p5div8);
    const nv = Fp.mul(n, v);
    const i3 = Fp.mul(Fp.mul(nv, _2n), v);
    const root = Fp.mul(nv, Fp.sub(i3, Fp.ONE));
    assertIsSquare(Fp, root, n);
    return root;
  }
  function sqrt9mod16(P) {
    const Fp_ = Field(P);
    const tn = tonelliShanks(P);
    const c1 = tn(Fp_, Fp_.neg(Fp_.ONE));
    const c2 = tn(Fp_, c1);
    const c3 = tn(Fp_, Fp_.neg(c1));
    const c4 = (P + _7n) / _16n;
    return (Fp, n) => {
      let tv1 = Fp.pow(n, c4);
      let tv2 = Fp.mul(tv1, c1);
      const tv3 = Fp.mul(tv1, c2);
      const tv4 = Fp.mul(tv1, c3);
      const e1 = Fp.eql(Fp.sqr(tv2), n);
      const e2 = Fp.eql(Fp.sqr(tv3), n);
      tv1 = Fp.cmov(tv1, tv2, e1);
      tv2 = Fp.cmov(tv4, tv3, e2);
      const e3 = Fp.eql(Fp.sqr(tv2), n);
      const root = Fp.cmov(tv1, tv2, e3);
      assertIsSquare(Fp, root, n);
      return root;
    };
  }
  function tonelliShanks(P) {
    if (P < _3n)
      throw new Error("sqrt is not defined for small field");
    let Q = P - _1n2;
    let S = 0;
    while (Q % _2n === _0n2) {
      Q /= _2n;
      S++;
    }
    let Z = _2n;
    const _Fp = Field(P);
    while (FpLegendre(_Fp, Z) === 1) {
      if (Z++ > 1e3)
        throw new Error("Cannot find square root: probably non-prime P");
    }
    if (S === 1)
      return sqrt3mod4;
    let cc = _Fp.pow(Z, Q);
    const Q1div2 = (Q + _1n2) / _2n;
    return function tonelliSlow(Fp, n) {
      if (Fp.is0(n))
        return n;
      if (FpLegendre(Fp, n) !== 1)
        throw new Error("Cannot find square root");
      let M = S;
      let c = Fp.mul(Fp.ONE, cc);
      let t = Fp.pow(n, Q);
      let R = Fp.pow(n, Q1div2);
      while (!Fp.eql(t, Fp.ONE)) {
        if (Fp.is0(t))
          return Fp.ZERO;
        let i3 = 1;
        let t_tmp = Fp.sqr(t);
        while (!Fp.eql(t_tmp, Fp.ONE)) {
          i3++;
          t_tmp = Fp.sqr(t_tmp);
          if (i3 === M)
            throw new Error("Cannot find square root");
        }
        const exponent = _1n2 << BigInt(M - i3 - 1);
        const b = Fp.pow(c, exponent);
        M = i3;
        c = Fp.sqr(b);
        t = Fp.mul(t, c);
        R = Fp.mul(R, b);
      }
      return R;
    };
  }
  function FpSqrt(P) {
    if (P % _4n === _3n)
      return sqrt3mod4;
    if (P % _8n === _5n)
      return sqrt5mod8;
    if (P % _16n === _9n)
      return sqrt9mod16(P);
    return tonelliShanks(P);
  }
  var FIELD_FIELDS = [
    "create",
    "isValid",
    "is0",
    "neg",
    "inv",
    "sqrt",
    "sqr",
    "eql",
    "add",
    "sub",
    "mul",
    "pow",
    "div",
    "addN",
    "subN",
    "mulN",
    "sqrN"
  ];
  function validateField(field) {
    const initial = {
      ORDER: "bigint",
      BYTES: "number",
      BITS: "number"
    };
    const opts = FIELD_FIELDS.reduce((map, val) => {
      map[val] = "function";
      return map;
    }, initial);
    validateObject(field, opts);
    return field;
  }
  function FpPow(Fp, num2, power) {
    if (power < _0n2)
      throw new Error("invalid exponent, negatives unsupported");
    if (power === _0n2)
      return Fp.ONE;
    if (power === _1n2)
      return num2;
    let p = Fp.ONE;
    let d = num2;
    while (power > _0n2) {
      if (power & _1n2)
        p = Fp.mul(p, d);
      d = Fp.sqr(d);
      power >>= _1n2;
    }
    return p;
  }
  function FpInvertBatch(Fp, nums, passZero = false) {
    const inverted = new Array(nums.length).fill(passZero ? Fp.ZERO : void 0);
    const multipliedAcc = nums.reduce((acc, num2, i3) => {
      if (Fp.is0(num2))
        return acc;
      inverted[i3] = acc;
      return Fp.mul(acc, num2);
    }, Fp.ONE);
    const invertedAcc = Fp.inv(multipliedAcc);
    nums.reduceRight((acc, num2, i3) => {
      if (Fp.is0(num2))
        return acc;
      inverted[i3] = Fp.mul(acc, inverted[i3]);
      return Fp.mul(acc, num2);
    }, invertedAcc);
    return inverted;
  }
  function FpLegendre(Fp, n) {
    const p1mod2 = (Fp.ORDER - _1n2) / _2n;
    const powered = Fp.pow(n, p1mod2);
    const yes = Fp.eql(powered, Fp.ONE);
    const zero = Fp.eql(powered, Fp.ZERO);
    const no = Fp.eql(powered, Fp.neg(Fp.ONE));
    if (!yes && !zero && !no)
      throw new Error("invalid Legendre symbol result");
    return yes ? 1 : zero ? 0 : -1;
  }
  function nLength(n, nBitLength) {
    if (nBitLength !== void 0)
      anumber(nBitLength);
    const _nBitLength = nBitLength !== void 0 ? nBitLength : n.toString(2).length;
    const nByteLength = Math.ceil(_nBitLength / 8);
    return { nBitLength: _nBitLength, nByteLength };
  }
  var _Field = class {
    constructor(ORDER, opts = {}) {
      __publicField(this, "ORDER");
      __publicField(this, "BITS");
      __publicField(this, "BYTES");
      __publicField(this, "isLE");
      __publicField(this, "ZERO", _0n2);
      __publicField(this, "ONE", _1n2);
      __publicField(this, "_lengths");
      __publicField(this, "_sqrt");
      // cached sqrt
      __publicField(this, "_mod");
      if (ORDER <= _0n2)
        throw new Error("invalid field: expected ORDER > 0, got " + ORDER);
      let _nbitLength = void 0;
      this.isLE = false;
      if (opts != null && typeof opts === "object") {
        if (typeof opts.BITS === "number")
          _nbitLength = opts.BITS;
        if (typeof opts.sqrt === "function")
          this.sqrt = opts.sqrt;
        if (typeof opts.isLE === "boolean")
          this.isLE = opts.isLE;
        if (opts.allowedLengths)
          this._lengths = opts.allowedLengths?.slice();
        if (typeof opts.modFromBytes === "boolean")
          this._mod = opts.modFromBytes;
      }
      const { nBitLength, nByteLength } = nLength(ORDER, _nbitLength);
      if (nByteLength > 2048)
        throw new Error("invalid field: expected ORDER of <= 2048 bytes");
      this.ORDER = ORDER;
      this.BITS = nBitLength;
      this.BYTES = nByteLength;
      this._sqrt = void 0;
      Object.preventExtensions(this);
    }
    create(num2) {
      return mod(num2, this.ORDER);
    }
    isValid(num2) {
      if (typeof num2 !== "bigint")
        throw new Error("invalid field element: expected bigint, got " + typeof num2);
      return _0n2 <= num2 && num2 < this.ORDER;
    }
    is0(num2) {
      return num2 === _0n2;
    }
    // is valid and invertible
    isValidNot0(num2) {
      return !this.is0(num2) && this.isValid(num2);
    }
    isOdd(num2) {
      return (num2 & _1n2) === _1n2;
    }
    neg(num2) {
      return mod(-num2, this.ORDER);
    }
    eql(lhs, rhs) {
      return lhs === rhs;
    }
    sqr(num2) {
      return mod(num2 * num2, this.ORDER);
    }
    add(lhs, rhs) {
      return mod(lhs + rhs, this.ORDER);
    }
    sub(lhs, rhs) {
      return mod(lhs - rhs, this.ORDER);
    }
    mul(lhs, rhs) {
      return mod(lhs * rhs, this.ORDER);
    }
    pow(num2, power) {
      return FpPow(this, num2, power);
    }
    div(lhs, rhs) {
      return mod(lhs * invert(rhs, this.ORDER), this.ORDER);
    }
    // Same as above, but doesn't normalize
    sqrN(num2) {
      return num2 * num2;
    }
    addN(lhs, rhs) {
      return lhs + rhs;
    }
    subN(lhs, rhs) {
      return lhs - rhs;
    }
    mulN(lhs, rhs) {
      return lhs * rhs;
    }
    inv(num2) {
      return invert(num2, this.ORDER);
    }
    sqrt(num2) {
      if (!this._sqrt)
        this._sqrt = FpSqrt(this.ORDER);
      return this._sqrt(this, num2);
    }
    toBytes(num2) {
      return this.isLE ? numberToBytesLE(num2, this.BYTES) : numberToBytesBE(num2, this.BYTES);
    }
    fromBytes(bytes, skipValidation = false) {
      abytes(bytes);
      const { _lengths: allowedLengths, BYTES, isLE: isLE2, ORDER, _mod: modFromBytes } = this;
      if (allowedLengths) {
        if (!allowedLengths.includes(bytes.length) || bytes.length > BYTES) {
          throw new Error("Field.fromBytes: expected " + allowedLengths + " bytes, got " + bytes.length);
        }
        const padded = new Uint8Array(BYTES);
        padded.set(bytes, isLE2 ? 0 : padded.length - bytes.length);
        bytes = padded;
      }
      if (bytes.length !== BYTES)
        throw new Error("Field.fromBytes: expected " + BYTES + " bytes, got " + bytes.length);
      let scalar = isLE2 ? bytesToNumberLE(bytes) : bytesToNumberBE(bytes);
      if (modFromBytes)
        scalar = mod(scalar, ORDER);
      if (!skipValidation) {
        if (!this.isValid(scalar))
          throw new Error("invalid field element: outside of range 0..ORDER");
      }
      return scalar;
    }
    // TODO: we don't need it here, move out to separate fn
    invertBatch(lst) {
      return FpInvertBatch(this, lst);
    }
    // We can't move this out because Fp6, Fp12 implement it
    // and it's unclear what to return in there.
    cmov(a, b, condition) {
      return condition ? b : a;
    }
  };
  function Field(ORDER, opts = {}) {
    return new _Field(ORDER, opts);
  }
  function getFieldBytesLength(fieldOrder) {
    if (typeof fieldOrder !== "bigint")
      throw new Error("field order must be bigint");
    const bitLength = fieldOrder.toString(2).length;
    return Math.ceil(bitLength / 8);
  }
  function getMinHashLength(fieldOrder) {
    const length = getFieldBytesLength(fieldOrder);
    return length + Math.ceil(length / 2);
  }
  function mapHashToField(key, fieldOrder, isLE2 = false) {
    abytes(key);
    const len = key.length;
    const fieldLen = getFieldBytesLength(fieldOrder);
    const minLen = getMinHashLength(fieldOrder);
    if (len < 16 || len < minLen || len > 1024)
      throw new Error("expected " + minLen + "-1024 bytes of input, got " + len);
    const num2 = isLE2 ? bytesToNumberLE(key) : bytesToNumberBE(key);
    const reduced = mod(num2, fieldOrder - _1n2) + _1n2;
    return isLE2 ? numberToBytesLE(reduced, fieldLen) : numberToBytesBE(reduced, fieldLen);
  }

  // node_modules/@noble/curves/abstract/curve.js
  var _0n3 = /* @__PURE__ */ BigInt(0);
  var _1n3 = /* @__PURE__ */ BigInt(1);
  function negateCt(condition, item) {
    const neg = item.negate();
    return condition ? neg : item;
  }
  function normalizeZ(c, points) {
    const invertedZs = FpInvertBatch(c.Fp, points.map((p) => p.Z));
    return points.map((p, i3) => c.fromAffine(p.toAffine(invertedZs[i3])));
  }
  function validateW(W, bits) {
    if (!Number.isSafeInteger(W) || W <= 0 || W > bits)
      throw new Error("invalid window size, expected [1.." + bits + "], got W=" + W);
  }
  function calcWOpts(W, scalarBits) {
    validateW(W, scalarBits);
    const windows = Math.ceil(scalarBits / W) + 1;
    const windowSize = 2 ** (W - 1);
    const maxNumber = 2 ** W;
    const mask = bitMask(W);
    const shiftBy = BigInt(W);
    return { windows, windowSize, mask, maxNumber, shiftBy };
  }
  function calcOffsets(n, window2, wOpts) {
    const { windowSize, mask, maxNumber, shiftBy } = wOpts;
    let wbits = Number(n & mask);
    let nextN = n >> shiftBy;
    if (wbits > windowSize) {
      wbits -= maxNumber;
      nextN += _1n3;
    }
    const offsetStart = window2 * windowSize;
    const offset = offsetStart + Math.abs(wbits) - 1;
    const isZero = wbits === 0;
    const isNeg = wbits < 0;
    const isNegF = window2 % 2 !== 0;
    const offsetF = offsetStart;
    return { nextN, offset, isZero, isNeg, isNegF, offsetF };
  }
  var pointPrecomputes = /* @__PURE__ */ new WeakMap();
  var pointWindowSizes = /* @__PURE__ */ new WeakMap();
  function getW(P) {
    return pointWindowSizes.get(P) || 1;
  }
  function assert0(n) {
    if (n !== _0n3)
      throw new Error("invalid wNAF");
  }
  var wNAF = class {
    // Parametrized with a given Point class (not individual point)
    constructor(Point2, bits) {
      __publicField(this, "BASE");
      __publicField(this, "ZERO");
      __publicField(this, "Fn");
      __publicField(this, "bits");
      this.BASE = Point2.BASE;
      this.ZERO = Point2.ZERO;
      this.Fn = Point2.Fn;
      this.bits = bits;
    }
    // non-const time multiplication ladder
    _unsafeLadder(elm, n, p = this.ZERO) {
      let d = elm;
      while (n > _0n3) {
        if (n & _1n3)
          p = p.add(d);
        d = d.double();
        n >>= _1n3;
      }
      return p;
    }
    /**
     * Creates a wNAF precomputation window. Used for caching.
     * Default window size is set by `utils.precompute()` and is equal to 8.
     * Number of precomputed points depends on the curve size:
     * 2^(𝑊−1) * (Math.ceil(𝑛 / 𝑊) + 1), where:
     * - 𝑊 is the window size
     * - 𝑛 is the bitlength of the curve order.
     * For a 256-bit curve and window size 8, the number of precomputed points is 128 * 33 = 4224.
     * @param point Point instance
     * @param W window size
     * @returns precomputed point tables flattened to a single array
     */
    precomputeWindow(point, W) {
      const { windows, windowSize } = calcWOpts(W, this.bits);
      const points = [];
      let p = point;
      let base = p;
      for (let window2 = 0; window2 < windows; window2++) {
        base = p;
        points.push(base);
        for (let i3 = 1; i3 < windowSize; i3++) {
          base = base.add(p);
          points.push(base);
        }
        p = base.double();
      }
      return points;
    }
    /**
     * Implements ec multiplication using precomputed tables and w-ary non-adjacent form.
     * More compact implementation:
     * https://github.com/paulmillr/noble-secp256k1/blob/47cb1669b6e506ad66b35fe7d76132ae97465da2/index.ts#L502-L541
     * @returns real and fake (for const-time) points
     */
    wNAF(W, precomputes, n) {
      if (!this.Fn.isValid(n))
        throw new Error("invalid scalar");
      let p = this.ZERO;
      let f = this.BASE;
      const wo = calcWOpts(W, this.bits);
      for (let window2 = 0; window2 < wo.windows; window2++) {
        const { nextN, offset, isZero, isNeg, isNegF, offsetF } = calcOffsets(n, window2, wo);
        n = nextN;
        if (isZero) {
          f = f.add(negateCt(isNegF, precomputes[offsetF]));
        } else {
          p = p.add(negateCt(isNeg, precomputes[offset]));
        }
      }
      assert0(n);
      return { p, f };
    }
    /**
     * Implements ec unsafe (non const-time) multiplication using precomputed tables and w-ary non-adjacent form.
     * @param acc accumulator point to add result of multiplication
     * @returns point
     */
    wNAFUnsafe(W, precomputes, n, acc = this.ZERO) {
      const wo = calcWOpts(W, this.bits);
      for (let window2 = 0; window2 < wo.windows; window2++) {
        if (n === _0n3)
          break;
        const { nextN, offset, isZero, isNeg } = calcOffsets(n, window2, wo);
        n = nextN;
        if (isZero) {
          continue;
        } else {
          const item = precomputes[offset];
          acc = acc.add(isNeg ? item.negate() : item);
        }
      }
      assert0(n);
      return acc;
    }
    getPrecomputes(W, point, transform) {
      let comp = pointPrecomputes.get(point);
      if (!comp) {
        comp = this.precomputeWindow(point, W);
        if (W !== 1) {
          if (typeof transform === "function")
            comp = transform(comp);
          pointPrecomputes.set(point, comp);
        }
      }
      return comp;
    }
    cached(point, scalar, transform) {
      const W = getW(point);
      return this.wNAF(W, this.getPrecomputes(W, point, transform), scalar);
    }
    unsafe(point, scalar, transform, prev) {
      const W = getW(point);
      if (W === 1)
        return this._unsafeLadder(point, scalar, prev);
      return this.wNAFUnsafe(W, this.getPrecomputes(W, point, transform), scalar, prev);
    }
    // We calculate precomputes for elliptic curve point multiplication
    // using windowed method. This specifies window size and
    // stores precomputed values. Usually only base point would be precomputed.
    createCache(P, W) {
      validateW(W, this.bits);
      pointWindowSizes.set(P, W);
      pointPrecomputes.delete(P);
    }
    hasCache(elm) {
      return getW(elm) !== 1;
    }
  };
  function mulEndoUnsafe(Point2, point, k1, k2) {
    let acc = point;
    let p1 = Point2.ZERO;
    let p2 = Point2.ZERO;
    while (k1 > _0n3 || k2 > _0n3) {
      if (k1 & _1n3)
        p1 = p1.add(acc);
      if (k2 & _1n3)
        p2 = p2.add(acc);
      acc = acc.double();
      k1 >>= _1n3;
      k2 >>= _1n3;
    }
    return { p1, p2 };
  }
  function createField(order, field, isLE2) {
    if (field) {
      if (field.ORDER !== order)
        throw new Error("Field.ORDER must match order: Fp == p, Fn == n");
      validateField(field);
      return field;
    } else {
      return Field(order, { isLE: isLE2 });
    }
  }
  function createCurveFields(type, CURVE, curveOpts = {}, FpFnLE) {
    if (FpFnLE === void 0)
      FpFnLE = type === "edwards";
    if (!CURVE || typeof CURVE !== "object")
      throw new Error(`expected valid ${type} CURVE object`);
    for (const p of ["p", "n", "h"]) {
      const val = CURVE[p];
      if (!(typeof val === "bigint" && val > _0n3))
        throw new Error(`CURVE.${p} must be positive bigint`);
    }
    const Fp = createField(CURVE.p, curveOpts.Fp, FpFnLE);
    const Fn2 = createField(CURVE.n, curveOpts.Fn, FpFnLE);
    const _b = type === "weierstrass" ? "b" : "d";
    const params = ["Gx", "Gy", "a", _b];
    for (const p of params) {
      if (!Fp.isValid(CURVE[p]))
        throw new Error(`CURVE.${p} must be valid field element of CURVE.Fp`);
    }
    CURVE = Object.freeze(Object.assign({}, CURVE));
    return { CURVE, Fp, Fn: Fn2 };
  }
  function createKeygen(randomSecretKey, getPublicKey3) {
    return function keygen(seed) {
      const secretKey = randomSecretKey(seed);
      return { secretKey, publicKey: getPublicKey3(secretKey) };
    };
  }

  // node_modules/@noble/hashes/hmac.js
  var _HMAC = class {
    constructor(hash, key) {
      __publicField(this, "oHash");
      __publicField(this, "iHash");
      __publicField(this, "blockLen");
      __publicField(this, "outputLen");
      __publicField(this, "finished", false);
      __publicField(this, "destroyed", false);
      ahash(hash);
      abytes(key, void 0, "key");
      this.iHash = hash.create();
      if (typeof this.iHash.update !== "function")
        throw new Error("Expected instance of class which extends utils.Hash");
      this.blockLen = this.iHash.blockLen;
      this.outputLen = this.iHash.outputLen;
      const blockLen = this.blockLen;
      const pad2 = new Uint8Array(blockLen);
      pad2.set(key.length > blockLen ? hash.create().update(key).digest() : key);
      for (let i3 = 0; i3 < pad2.length; i3++)
        pad2[i3] ^= 54;
      this.iHash.update(pad2);
      this.oHash = hash.create();
      for (let i3 = 0; i3 < pad2.length; i3++)
        pad2[i3] ^= 54 ^ 92;
      this.oHash.update(pad2);
      clean(pad2);
    }
    update(buf) {
      aexists(this);
      this.iHash.update(buf);
      return this;
    }
    digestInto(out) {
      aexists(this);
      abytes(out, this.outputLen, "output");
      this.finished = true;
      this.iHash.digestInto(out);
      this.oHash.update(out);
      this.oHash.digestInto(out);
      this.destroy();
    }
    digest() {
      const out = new Uint8Array(this.oHash.outputLen);
      this.digestInto(out);
      return out;
    }
    _cloneInto(to) {
      to || (to = Object.create(Object.getPrototypeOf(this), {}));
      const { oHash, iHash, finished, destroyed, blockLen, outputLen } = this;
      to = to;
      to.finished = finished;
      to.destroyed = destroyed;
      to.blockLen = blockLen;
      to.outputLen = outputLen;
      to.oHash = oHash._cloneInto(to.oHash);
      to.iHash = iHash._cloneInto(to.iHash);
      return to;
    }
    clone() {
      return this._cloneInto();
    }
    destroy() {
      this.destroyed = true;
      this.oHash.destroy();
      this.iHash.destroy();
    }
  };
  var hmac = (hash, key, message) => new _HMAC(hash, key).update(message).digest();
  hmac.create = (hash, key) => new _HMAC(hash, key);

  // node_modules/@noble/curves/abstract/weierstrass.js
  var divNearest = (num2, den) => (num2 + (num2 >= 0 ? den : -den) / _2n2) / den;
  function _splitEndoScalar(k, basis, n) {
    const [[a1, b1], [a2, b2]] = basis;
    const c1 = divNearest(b2 * k, n);
    const c2 = divNearest(-b1 * k, n);
    let k1 = k - c1 * a1 - c2 * a2;
    let k2 = -c1 * b1 - c2 * b2;
    const k1neg = k1 < _0n4;
    const k2neg = k2 < _0n4;
    if (k1neg)
      k1 = -k1;
    if (k2neg)
      k2 = -k2;
    const MAX_NUM = bitMask(Math.ceil(bitLen(n) / 2)) + _1n4;
    if (k1 < _0n4 || k1 >= MAX_NUM || k2 < _0n4 || k2 >= MAX_NUM) {
      throw new Error("splitScalar (endomorphism): failed, k=" + k);
    }
    return { k1neg, k1, k2neg, k2 };
  }
  function validateSigFormat(format) {
    if (!["compact", "recovered", "der"].includes(format))
      throw new Error('Signature format must be "compact", "recovered", or "der"');
    return format;
  }
  function validateSigOpts(opts, def) {
    const optsn = {};
    for (let optName of Object.keys(def)) {
      optsn[optName] = opts[optName] === void 0 ? def[optName] : opts[optName];
    }
    abool(optsn.lowS, "lowS");
    abool(optsn.prehash, "prehash");
    if (optsn.format !== void 0)
      validateSigFormat(optsn.format);
    return optsn;
  }
  var DERErr = class extends Error {
    constructor(m = "") {
      super(m);
    }
  };
  var DER = {
    // asn.1 DER encoding utils
    Err: DERErr,
    // Basic building block is TLV (Tag-Length-Value)
    _tlv: {
      encode: (tag, data) => {
        const { Err: E } = DER;
        if (tag < 0 || tag > 256)
          throw new E("tlv.encode: wrong tag");
        if (data.length & 1)
          throw new E("tlv.encode: unpadded data");
        const dataLen = data.length / 2;
        const len = numberToHexUnpadded(dataLen);
        if (len.length / 2 & 128)
          throw new E("tlv.encode: long form length too big");
        const lenLen = dataLen > 127 ? numberToHexUnpadded(len.length / 2 | 128) : "";
        const t = numberToHexUnpadded(tag);
        return t + lenLen + len + data;
      },
      // v - value, l - left bytes (unparsed)
      decode(tag, data) {
        const { Err: E } = DER;
        let pos = 0;
        if (tag < 0 || tag > 256)
          throw new E("tlv.encode: wrong tag");
        if (data.length < 2 || data[pos++] !== tag)
          throw new E("tlv.decode: wrong tlv");
        const first = data[pos++];
        const isLong = !!(first & 128);
        let length = 0;
        if (!isLong)
          length = first;
        else {
          const lenLen = first & 127;
          if (!lenLen)
            throw new E("tlv.decode(long): indefinite length not supported");
          if (lenLen > 4)
            throw new E("tlv.decode(long): byte length is too big");
          const lengthBytes = data.subarray(pos, pos + lenLen);
          if (lengthBytes.length !== lenLen)
            throw new E("tlv.decode: length bytes not complete");
          if (lengthBytes[0] === 0)
            throw new E("tlv.decode(long): zero leftmost byte");
          for (const b of lengthBytes)
            length = length << 8 | b;
          pos += lenLen;
          if (length < 128)
            throw new E("tlv.decode(long): not minimal encoding");
        }
        const v = data.subarray(pos, pos + length);
        if (v.length !== length)
          throw new E("tlv.decode: wrong value length");
        return { v, l: data.subarray(pos + length) };
      }
    },
    // https://crypto.stackexchange.com/a/57734 Leftmost bit of first byte is 'negative' flag,
    // since we always use positive integers here. It must always be empty:
    // - add zero byte if exists
    // - if next byte doesn't have a flag, leading zero is not allowed (minimal encoding)
    _int: {
      encode(num2) {
        const { Err: E } = DER;
        if (num2 < _0n4)
          throw new E("integer: negative integers are not allowed");
        let hex = numberToHexUnpadded(num2);
        if (Number.parseInt(hex[0], 16) & 8)
          hex = "00" + hex;
        if (hex.length & 1)
          throw new E("unexpected DER parsing assertion: unpadded hex");
        return hex;
      },
      decode(data) {
        const { Err: E } = DER;
        if (data[0] & 128)
          throw new E("invalid signature integer: negative");
        if (data[0] === 0 && !(data[1] & 128))
          throw new E("invalid signature integer: unnecessary leading zero");
        return bytesToNumberBE(data);
      }
    },
    toSig(bytes) {
      const { Err: E, _int: int, _tlv: tlv } = DER;
      const data = abytes(bytes, void 0, "signature");
      const { v: seqBytes, l: seqLeftBytes } = tlv.decode(48, data);
      if (seqLeftBytes.length)
        throw new E("invalid signature: left bytes after parsing");
      const { v: rBytes, l: rLeftBytes } = tlv.decode(2, seqBytes);
      const { v: sBytes, l: sLeftBytes } = tlv.decode(2, rLeftBytes);
      if (sLeftBytes.length)
        throw new E("invalid signature: left bytes after parsing");
      return { r: int.decode(rBytes), s: int.decode(sBytes) };
    },
    hexFromSig(sig) {
      const { _tlv: tlv, _int: int } = DER;
      const rs = tlv.encode(2, int.encode(sig.r));
      const ss = tlv.encode(2, int.encode(sig.s));
      const seq = rs + ss;
      return tlv.encode(48, seq);
    }
  };
  var _0n4 = BigInt(0);
  var _1n4 = BigInt(1);
  var _2n2 = BigInt(2);
  var _3n2 = BigInt(3);
  var _4n2 = BigInt(4);
  function weierstrass(params, extraOpts = {}) {
    const validated = createCurveFields("weierstrass", params, extraOpts);
    const { Fp, Fn: Fn2 } = validated;
    let CURVE = validated.CURVE;
    const { h: cofactor, n: CURVE_ORDER } = CURVE;
    validateObject(extraOpts, {}, {
      allowInfinityPoint: "boolean",
      clearCofactor: "function",
      isTorsionFree: "function",
      fromBytes: "function",
      toBytes: "function",
      endo: "object"
    });
    const { endo } = extraOpts;
    if (endo) {
      if (!Fp.is0(CURVE.a) || typeof endo.beta !== "bigint" || !Array.isArray(endo.basises)) {
        throw new Error('invalid endo: expected "beta": bigint and "basises": array');
      }
    }
    const lengths = getWLengths(Fp, Fn2);
    function assertCompressionIsSupported() {
      if (!Fp.isOdd)
        throw new Error("compression is not supported: Field does not have .isOdd()");
    }
    function pointToBytes2(_c, point, isCompressed) {
      const { x, y } = point.toAffine();
      const bx = Fp.toBytes(x);
      abool(isCompressed, "isCompressed");
      if (isCompressed) {
        assertCompressionIsSupported();
        const hasEvenY = !Fp.isOdd(y);
        return concatBytes(pprefix(hasEvenY), bx);
      } else {
        return concatBytes(Uint8Array.of(4), bx, Fp.toBytes(y));
      }
    }
    function pointFromBytes(bytes) {
      abytes(bytes, void 0, "Point");
      const { publicKey: comp, publicKeyUncompressed: uncomp } = lengths;
      const length = bytes.length;
      const head = bytes[0];
      const tail = bytes.subarray(1);
      if (length === comp && (head === 2 || head === 3)) {
        const x = Fp.fromBytes(tail);
        if (!Fp.isValid(x))
          throw new Error("bad point: is not on curve, wrong x");
        const y2 = weierstrassEquation(x);
        let y;
        try {
          y = Fp.sqrt(y2);
        } catch (sqrtError) {
          const err = sqrtError instanceof Error ? ": " + sqrtError.message : "";
          throw new Error("bad point: is not on curve, sqrt error" + err);
        }
        assertCompressionIsSupported();
        const evenY = Fp.isOdd(y);
        const evenH = (head & 1) === 1;
        if (evenH !== evenY)
          y = Fp.neg(y);
        return { x, y };
      } else if (length === uncomp && head === 4) {
        const L = Fp.BYTES;
        const x = Fp.fromBytes(tail.subarray(0, L));
        const y = Fp.fromBytes(tail.subarray(L, L * 2));
        if (!isValidXY(x, y))
          throw new Error("bad point: is not on curve");
        return { x, y };
      } else {
        throw new Error(`bad point: got length ${length}, expected compressed=${comp} or uncompressed=${uncomp}`);
      }
    }
    const encodePoint = extraOpts.toBytes || pointToBytes2;
    const decodePoint = extraOpts.fromBytes || pointFromBytes;
    function weierstrassEquation(x) {
      const x2 = Fp.sqr(x);
      const x3 = Fp.mul(x2, x);
      return Fp.add(Fp.add(x3, Fp.mul(x, CURVE.a)), CURVE.b);
    }
    function isValidXY(x, y) {
      const left = Fp.sqr(y);
      const right = weierstrassEquation(x);
      return Fp.eql(left, right);
    }
    if (!isValidXY(CURVE.Gx, CURVE.Gy))
      throw new Error("bad curve params: generator point");
    const _4a3 = Fp.mul(Fp.pow(CURVE.a, _3n2), _4n2);
    const _27b2 = Fp.mul(Fp.sqr(CURVE.b), BigInt(27));
    if (Fp.is0(Fp.add(_4a3, _27b2)))
      throw new Error("bad curve params: a or b");
    function acoord(title, n, banZero = false) {
      if (!Fp.isValid(n) || banZero && Fp.is0(n))
        throw new Error(`bad point coordinate ${title}`);
      return n;
    }
    function aprjpoint(other) {
      if (!(other instanceof Point2))
        throw new Error("Weierstrass Point expected");
    }
    function splitEndoScalarN(k) {
      if (!endo || !endo.basises)
        throw new Error("no endo");
      return _splitEndoScalar(k, endo.basises, Fn2.ORDER);
    }
    const toAffineMemo = memoized((p, iz) => {
      const { X, Y, Z } = p;
      if (Fp.eql(Z, Fp.ONE))
        return { x: X, y: Y };
      const is0 = p.is0();
      if (iz == null)
        iz = is0 ? Fp.ONE : Fp.inv(Z);
      const x = Fp.mul(X, iz);
      const y = Fp.mul(Y, iz);
      const zz = Fp.mul(Z, iz);
      if (is0)
        return { x: Fp.ZERO, y: Fp.ZERO };
      if (!Fp.eql(zz, Fp.ONE))
        throw new Error("invZ was invalid");
      return { x, y };
    });
    const assertValidMemo = memoized((p) => {
      if (p.is0()) {
        if (extraOpts.allowInfinityPoint && !Fp.is0(p.Y))
          return;
        throw new Error("bad point: ZERO");
      }
      const { x, y } = p.toAffine();
      if (!Fp.isValid(x) || !Fp.isValid(y))
        throw new Error("bad point: x or y not field elements");
      if (!isValidXY(x, y))
        throw new Error("bad point: equation left != right");
      if (!p.isTorsionFree())
        throw new Error("bad point: not in prime-order subgroup");
      return true;
    });
    function finishEndo(endoBeta, k1p, k2p, k1neg, k2neg) {
      k2p = new Point2(Fp.mul(k2p.X, endoBeta), k2p.Y, k2p.Z);
      k1p = negateCt(k1neg, k1p);
      k2p = negateCt(k2neg, k2p);
      return k1p.add(k2p);
    }
    const _Point = class _Point {
      /** Does NOT validate if the point is valid. Use `.assertValidity()`. */
      constructor(X, Y, Z) {
        __publicField(this, "X");
        __publicField(this, "Y");
        __publicField(this, "Z");
        this.X = acoord("x", X);
        this.Y = acoord("y", Y, true);
        this.Z = acoord("z", Z);
        Object.freeze(this);
      }
      static CURVE() {
        return CURVE;
      }
      /** Does NOT validate if the point is valid. Use `.assertValidity()`. */
      static fromAffine(p) {
        const { x, y } = p || {};
        if (!p || !Fp.isValid(x) || !Fp.isValid(y))
          throw new Error("invalid affine point");
        if (p instanceof _Point)
          throw new Error("projective point not allowed");
        if (Fp.is0(x) && Fp.is0(y))
          return _Point.ZERO;
        return new _Point(x, y, Fp.ONE);
      }
      static fromBytes(bytes) {
        const P = _Point.fromAffine(decodePoint(abytes(bytes, void 0, "point")));
        P.assertValidity();
        return P;
      }
      static fromHex(hex) {
        return _Point.fromBytes(hexToBytes(hex));
      }
      get x() {
        return this.toAffine().x;
      }
      get y() {
        return this.toAffine().y;
      }
      /**
       *
       * @param windowSize
       * @param isLazy true will defer table computation until the first multiplication
       * @returns
       */
      precompute(windowSize = 8, isLazy = true) {
        wnaf.createCache(this, windowSize);
        if (!isLazy)
          this.multiply(_3n2);
        return this;
      }
      // TODO: return `this`
      /** A point on curve is valid if it conforms to equation. */
      assertValidity() {
        assertValidMemo(this);
      }
      hasEvenY() {
        const { y } = this.toAffine();
        if (!Fp.isOdd)
          throw new Error("Field doesn't support isOdd");
        return !Fp.isOdd(y);
      }
      /** Compare one point to another. */
      equals(other) {
        aprjpoint(other);
        const { X: X1, Y: Y1, Z: Z1 } = this;
        const { X: X2, Y: Y2, Z: Z2 } = other;
        const U1 = Fp.eql(Fp.mul(X1, Z2), Fp.mul(X2, Z1));
        const U2 = Fp.eql(Fp.mul(Y1, Z2), Fp.mul(Y2, Z1));
        return U1 && U2;
      }
      /** Flips point to one corresponding to (x, -y) in Affine coordinates. */
      negate() {
        return new _Point(this.X, Fp.neg(this.Y), this.Z);
      }
      // Renes-Costello-Batina exception-free doubling formula.
      // There is 30% faster Jacobian formula, but it is not complete.
      // https://eprint.iacr.org/2015/1060, algorithm 3
      // Cost: 8M + 3S + 3*a + 2*b3 + 15add.
      double() {
        const { a, b } = CURVE;
        const b3 = Fp.mul(b, _3n2);
        const { X: X1, Y: Y1, Z: Z1 } = this;
        let X3 = Fp.ZERO, Y3 = Fp.ZERO, Z3 = Fp.ZERO;
        let t0 = Fp.mul(X1, X1);
        let t1 = Fp.mul(Y1, Y1);
        let t2 = Fp.mul(Z1, Z1);
        let t3 = Fp.mul(X1, Y1);
        t3 = Fp.add(t3, t3);
        Z3 = Fp.mul(X1, Z1);
        Z3 = Fp.add(Z3, Z3);
        X3 = Fp.mul(a, Z3);
        Y3 = Fp.mul(b3, t2);
        Y3 = Fp.add(X3, Y3);
        X3 = Fp.sub(t1, Y3);
        Y3 = Fp.add(t1, Y3);
        Y3 = Fp.mul(X3, Y3);
        X3 = Fp.mul(t3, X3);
        Z3 = Fp.mul(b3, Z3);
        t2 = Fp.mul(a, t2);
        t3 = Fp.sub(t0, t2);
        t3 = Fp.mul(a, t3);
        t3 = Fp.add(t3, Z3);
        Z3 = Fp.add(t0, t0);
        t0 = Fp.add(Z3, t0);
        t0 = Fp.add(t0, t2);
        t0 = Fp.mul(t0, t3);
        Y3 = Fp.add(Y3, t0);
        t2 = Fp.mul(Y1, Z1);
        t2 = Fp.add(t2, t2);
        t0 = Fp.mul(t2, t3);
        X3 = Fp.sub(X3, t0);
        Z3 = Fp.mul(t2, t1);
        Z3 = Fp.add(Z3, Z3);
        Z3 = Fp.add(Z3, Z3);
        return new _Point(X3, Y3, Z3);
      }
      // Renes-Costello-Batina exception-free addition formula.
      // There is 30% faster Jacobian formula, but it is not complete.
      // https://eprint.iacr.org/2015/1060, algorithm 1
      // Cost: 12M + 0S + 3*a + 3*b3 + 23add.
      add(other) {
        aprjpoint(other);
        const { X: X1, Y: Y1, Z: Z1 } = this;
        const { X: X2, Y: Y2, Z: Z2 } = other;
        let X3 = Fp.ZERO, Y3 = Fp.ZERO, Z3 = Fp.ZERO;
        const a = CURVE.a;
        const b3 = Fp.mul(CURVE.b, _3n2);
        let t0 = Fp.mul(X1, X2);
        let t1 = Fp.mul(Y1, Y2);
        let t2 = Fp.mul(Z1, Z2);
        let t3 = Fp.add(X1, Y1);
        let t4 = Fp.add(X2, Y2);
        t3 = Fp.mul(t3, t4);
        t4 = Fp.add(t0, t1);
        t3 = Fp.sub(t3, t4);
        t4 = Fp.add(X1, Z1);
        let t5 = Fp.add(X2, Z2);
        t4 = Fp.mul(t4, t5);
        t5 = Fp.add(t0, t2);
        t4 = Fp.sub(t4, t5);
        t5 = Fp.add(Y1, Z1);
        X3 = Fp.add(Y2, Z2);
        t5 = Fp.mul(t5, X3);
        X3 = Fp.add(t1, t2);
        t5 = Fp.sub(t5, X3);
        Z3 = Fp.mul(a, t4);
        X3 = Fp.mul(b3, t2);
        Z3 = Fp.add(X3, Z3);
        X3 = Fp.sub(t1, Z3);
        Z3 = Fp.add(t1, Z3);
        Y3 = Fp.mul(X3, Z3);
        t1 = Fp.add(t0, t0);
        t1 = Fp.add(t1, t0);
        t2 = Fp.mul(a, t2);
        t4 = Fp.mul(b3, t4);
        t1 = Fp.add(t1, t2);
        t2 = Fp.sub(t0, t2);
        t2 = Fp.mul(a, t2);
        t4 = Fp.add(t4, t2);
        t0 = Fp.mul(t1, t4);
        Y3 = Fp.add(Y3, t0);
        t0 = Fp.mul(t5, t4);
        X3 = Fp.mul(t3, X3);
        X3 = Fp.sub(X3, t0);
        t0 = Fp.mul(t3, t1);
        Z3 = Fp.mul(t5, Z3);
        Z3 = Fp.add(Z3, t0);
        return new _Point(X3, Y3, Z3);
      }
      subtract(other) {
        return this.add(other.negate());
      }
      is0() {
        return this.equals(_Point.ZERO);
      }
      /**
       * Constant time multiplication.
       * Uses wNAF method. Windowed method may be 10% faster,
       * but takes 2x longer to generate and consumes 2x memory.
       * Uses precomputes when available.
       * Uses endomorphism for Koblitz curves.
       * @param scalar by which the point would be multiplied
       * @returns New point
       */
      multiply(scalar) {
        const { endo: endo2 } = extraOpts;
        if (!Fn2.isValidNot0(scalar))
          throw new Error("invalid scalar: out of range");
        let point, fake;
        const mul3 = (n) => wnaf.cached(this, n, (p) => normalizeZ(_Point, p));
        if (endo2) {
          const { k1neg, k1, k2neg, k2 } = splitEndoScalarN(scalar);
          const { p: k1p, f: k1f } = mul3(k1);
          const { p: k2p, f: k2f } = mul3(k2);
          fake = k1f.add(k2f);
          point = finishEndo(endo2.beta, k1p, k2p, k1neg, k2neg);
        } else {
          const { p, f } = mul3(scalar);
          point = p;
          fake = f;
        }
        return normalizeZ(_Point, [point, fake])[0];
      }
      /**
       * Non-constant-time multiplication. Uses double-and-add algorithm.
       * It's faster, but should only be used when you don't care about
       * an exposed secret key e.g. sig verification, which works over *public* keys.
       */
      multiplyUnsafe(sc) {
        const { endo: endo2 } = extraOpts;
        const p = this;
        if (!Fn2.isValid(sc))
          throw new Error("invalid scalar: out of range");
        if (sc === _0n4 || p.is0())
          return _Point.ZERO;
        if (sc === _1n4)
          return p;
        if (wnaf.hasCache(this))
          return this.multiply(sc);
        if (endo2) {
          const { k1neg, k1, k2neg, k2 } = splitEndoScalarN(sc);
          const { p1, p2 } = mulEndoUnsafe(_Point, p, k1, k2);
          return finishEndo(endo2.beta, p1, p2, k1neg, k2neg);
        } else {
          return wnaf.unsafe(p, sc);
        }
      }
      /**
       * Converts Projective point to affine (x, y) coordinates.
       * @param invertedZ Z^-1 (inverted zero) - optional, precomputation is useful for invertBatch
       */
      toAffine(invertedZ) {
        return toAffineMemo(this, invertedZ);
      }
      /**
       * Checks whether Point is free of torsion elements (is in prime subgroup).
       * Always torsion-free for cofactor=1 curves.
       */
      isTorsionFree() {
        const { isTorsionFree } = extraOpts;
        if (cofactor === _1n4)
          return true;
        if (isTorsionFree)
          return isTorsionFree(_Point, this);
        return wnaf.unsafe(this, CURVE_ORDER).is0();
      }
      clearCofactor() {
        const { clearCofactor } = extraOpts;
        if (cofactor === _1n4)
          return this;
        if (clearCofactor)
          return clearCofactor(_Point, this);
        return this.multiplyUnsafe(cofactor);
      }
      isSmallOrder() {
        return this.multiplyUnsafe(cofactor).is0();
      }
      toBytes(isCompressed = true) {
        abool(isCompressed, "isCompressed");
        this.assertValidity();
        return encodePoint(_Point, this, isCompressed);
      }
      toHex(isCompressed = true) {
        return bytesToHex(this.toBytes(isCompressed));
      }
      toString() {
        return `<Point ${this.is0() ? "ZERO" : this.toHex()}>`;
      }
    };
    // base / generator point
    __publicField(_Point, "BASE", new _Point(CURVE.Gx, CURVE.Gy, Fp.ONE));
    // zero / infinity / identity point
    __publicField(_Point, "ZERO", new _Point(Fp.ZERO, Fp.ONE, Fp.ZERO));
    // 0, 1, 0
    // math field
    __publicField(_Point, "Fp", Fp);
    // scalar field
    __publicField(_Point, "Fn", Fn2);
    let Point2 = _Point;
    const bits = Fn2.BITS;
    const wnaf = new wNAF(Point2, extraOpts.endo ? Math.ceil(bits / 2) : bits);
    Point2.BASE.precompute(8);
    return Point2;
  }
  function pprefix(hasEvenY) {
    return Uint8Array.of(hasEvenY ? 2 : 3);
  }
  function getWLengths(Fp, Fn2) {
    return {
      secretKey: Fn2.BYTES,
      publicKey: 1 + Fp.BYTES,
      publicKeyUncompressed: 1 + 2 * Fp.BYTES,
      publicKeyHasPrefix: true,
      signature: 2 * Fn2.BYTES
    };
  }
  function ecdh(Point2, ecdhOpts = {}) {
    const { Fn: Fn2 } = Point2;
    const randomBytes_ = ecdhOpts.randomBytes || randomBytes;
    const lengths = Object.assign(getWLengths(Point2.Fp, Fn2), { seed: getMinHashLength(Fn2.ORDER) });
    function isValidSecretKey(secretKey) {
      try {
        const num2 = Fn2.fromBytes(secretKey);
        return Fn2.isValidNot0(num2);
      } catch (error) {
        return false;
      }
    }
    function isValidPublicKey(publicKey, isCompressed) {
      const { publicKey: comp, publicKeyUncompressed } = lengths;
      try {
        const l = publicKey.length;
        if (isCompressed === true && l !== comp)
          return false;
        if (isCompressed === false && l !== publicKeyUncompressed)
          return false;
        return !!Point2.fromBytes(publicKey);
      } catch (error) {
        return false;
      }
    }
    function randomSecretKey(seed = randomBytes_(lengths.seed)) {
      return mapHashToField(abytes(seed, lengths.seed, "seed"), Fn2.ORDER);
    }
    function getPublicKey3(secretKey, isCompressed = true) {
      return Point2.BASE.multiply(Fn2.fromBytes(secretKey)).toBytes(isCompressed);
    }
    function isProbPub(item) {
      const { secretKey, publicKey, publicKeyUncompressed } = lengths;
      if (!isBytes(item))
        return void 0;
      if ("_lengths" in Fn2 && Fn2._lengths || secretKey === publicKey)
        return void 0;
      const l = abytes(item, void 0, "key").length;
      return l === publicKey || l === publicKeyUncompressed;
    }
    function getSharedSecret(secretKeyA, publicKeyB, isCompressed = true) {
      if (isProbPub(secretKeyA) === true)
        throw new Error("first arg must be private key");
      if (isProbPub(publicKeyB) === false)
        throw new Error("second arg must be public key");
      const s = Fn2.fromBytes(secretKeyA);
      const b = Point2.fromBytes(publicKeyB);
      return b.multiply(s).toBytes(isCompressed);
    }
    const utils = {
      isValidSecretKey,
      isValidPublicKey,
      randomSecretKey
    };
    const keygen = createKeygen(randomSecretKey, getPublicKey3);
    return Object.freeze({ getPublicKey: getPublicKey3, getSharedSecret, keygen, Point: Point2, utils, lengths });
  }
  function ecdsa(Point2, hash, ecdsaOpts = {}) {
    ahash(hash);
    validateObject(ecdsaOpts, {}, {
      hmac: "function",
      lowS: "boolean",
      randomBytes: "function",
      bits2int: "function",
      bits2int_modN: "function"
    });
    ecdsaOpts = Object.assign({}, ecdsaOpts);
    const randomBytes3 = ecdsaOpts.randomBytes || randomBytes;
    const hmac2 = ecdsaOpts.hmac || ((key, msg) => hmac(hash, key, msg));
    const { Fp, Fn: Fn2 } = Point2;
    const { ORDER: CURVE_ORDER, BITS: fnBits } = Fn2;
    const { keygen, getPublicKey: getPublicKey3, getSharedSecret, utils, lengths } = ecdh(Point2, ecdsaOpts);
    const defaultSigOpts = {
      prehash: true,
      lowS: typeof ecdsaOpts.lowS === "boolean" ? ecdsaOpts.lowS : true,
      format: "compact",
      extraEntropy: false
    };
    const hasLargeCofactor = CURVE_ORDER * _2n2 < Fp.ORDER;
    function isBiggerThanHalfOrder(number) {
      const HALF = CURVE_ORDER >> _1n4;
      return number > HALF;
    }
    function validateRS(title, num2) {
      if (!Fn2.isValidNot0(num2))
        throw new Error(`invalid signature ${title}: out of range 1..Point.Fn.ORDER`);
      return num2;
    }
    function assertSmallCofactor() {
      if (hasLargeCofactor)
        throw new Error('"recovered" sig type is not supported for cofactor >2 curves');
    }
    function validateSigLength(bytes, format) {
      validateSigFormat(format);
      const size = lengths.signature;
      const sizer = format === "compact" ? size : format === "recovered" ? size + 1 : void 0;
      return abytes(bytes, sizer);
    }
    class Signature {
      constructor(r, s, recovery) {
        __publicField(this, "r");
        __publicField(this, "s");
        __publicField(this, "recovery");
        this.r = validateRS("r", r);
        this.s = validateRS("s", s);
        if (recovery != null) {
          assertSmallCofactor();
          if (![0, 1, 2, 3].includes(recovery))
            throw new Error("invalid recovery id");
          this.recovery = recovery;
        }
        Object.freeze(this);
      }
      static fromBytes(bytes, format = defaultSigOpts.format) {
        validateSigLength(bytes, format);
        let recid;
        if (format === "der") {
          const { r: r2, s: s2 } = DER.toSig(abytes(bytes));
          return new Signature(r2, s2);
        }
        if (format === "recovered") {
          recid = bytes[0];
          format = "compact";
          bytes = bytes.subarray(1);
        }
        const L = lengths.signature / 2;
        const r = bytes.subarray(0, L);
        const s = bytes.subarray(L, L * 2);
        return new Signature(Fn2.fromBytes(r), Fn2.fromBytes(s), recid);
      }
      static fromHex(hex, format) {
        return this.fromBytes(hexToBytes(hex), format);
      }
      assertRecovery() {
        const { recovery } = this;
        if (recovery == null)
          throw new Error("invalid recovery id: must be present");
        return recovery;
      }
      addRecoveryBit(recovery) {
        return new Signature(this.r, this.s, recovery);
      }
      recoverPublicKey(messageHash) {
        const { r, s } = this;
        const recovery = this.assertRecovery();
        const radj = recovery === 2 || recovery === 3 ? r + CURVE_ORDER : r;
        if (!Fp.isValid(radj))
          throw new Error("invalid recovery id: sig.r+curve.n != R.x");
        const x = Fp.toBytes(radj);
        const R = Point2.fromBytes(concatBytes(pprefix((recovery & 1) === 0), x));
        const ir = Fn2.inv(radj);
        const h = bits2int_modN(abytes(messageHash, void 0, "msgHash"));
        const u1 = Fn2.create(-h * ir);
        const u2 = Fn2.create(s * ir);
        const Q = Point2.BASE.multiplyUnsafe(u1).add(R.multiplyUnsafe(u2));
        if (Q.is0())
          throw new Error("invalid recovery: point at infinify");
        Q.assertValidity();
        return Q;
      }
      // Signatures should be low-s, to prevent malleability.
      hasHighS() {
        return isBiggerThanHalfOrder(this.s);
      }
      toBytes(format = defaultSigOpts.format) {
        validateSigFormat(format);
        if (format === "der")
          return hexToBytes(DER.hexFromSig(this));
        const { r, s } = this;
        const rb = Fn2.toBytes(r);
        const sb = Fn2.toBytes(s);
        if (format === "recovered") {
          assertSmallCofactor();
          return concatBytes(Uint8Array.of(this.assertRecovery()), rb, sb);
        }
        return concatBytes(rb, sb);
      }
      toHex(format) {
        return bytesToHex(this.toBytes(format));
      }
    }
    const bits2int = ecdsaOpts.bits2int || function bits2int_def(bytes) {
      if (bytes.length > 8192)
        throw new Error("input is too large");
      const num2 = bytesToNumberBE(bytes);
      const delta = bytes.length * 8 - fnBits;
      return delta > 0 ? num2 >> BigInt(delta) : num2;
    };
    const bits2int_modN = ecdsaOpts.bits2int_modN || function bits2int_modN_def(bytes) {
      return Fn2.create(bits2int(bytes));
    };
    const ORDER_MASK = bitMask(fnBits);
    function int2octets(num2) {
      aInRange("num < 2^" + fnBits, num2, _0n4, ORDER_MASK);
      return Fn2.toBytes(num2);
    }
    function validateMsgAndHash(message, prehash) {
      abytes(message, void 0, "message");
      return prehash ? abytes(hash(message), void 0, "prehashed message") : message;
    }
    function prepSig(message, secretKey, opts) {
      const { lowS, prehash, extraEntropy } = validateSigOpts(opts, defaultSigOpts);
      message = validateMsgAndHash(message, prehash);
      const h1int = bits2int_modN(message);
      const d = Fn2.fromBytes(secretKey);
      if (!Fn2.isValidNot0(d))
        throw new Error("invalid private key");
      const seedArgs = [int2octets(d), int2octets(h1int)];
      if (extraEntropy != null && extraEntropy !== false) {
        const e = extraEntropy === true ? randomBytes3(lengths.secretKey) : extraEntropy;
        seedArgs.push(abytes(e, void 0, "extraEntropy"));
      }
      const seed = concatBytes(...seedArgs);
      const m = h1int;
      function k2sig(kBytes) {
        const k = bits2int(kBytes);
        if (!Fn2.isValidNot0(k))
          return;
        const ik = Fn2.inv(k);
        const q = Point2.BASE.multiply(k).toAffine();
        const r = Fn2.create(q.x);
        if (r === _0n4)
          return;
        const s = Fn2.create(ik * Fn2.create(m + r * d));
        if (s === _0n4)
          return;
        let recovery = (q.x === r ? 0 : 2) | Number(q.y & _1n4);
        let normS = s;
        if (lowS && isBiggerThanHalfOrder(s)) {
          normS = Fn2.neg(s);
          recovery ^= 1;
        }
        return new Signature(r, normS, hasLargeCofactor ? void 0 : recovery);
      }
      return { seed, k2sig };
    }
    function sign(message, secretKey, opts = {}) {
      const { seed, k2sig } = prepSig(message, secretKey, opts);
      const drbg = createHmacDrbg(hash.outputLen, Fn2.BYTES, hmac2);
      const sig = drbg(seed, k2sig);
      return sig.toBytes(opts.format);
    }
    function verify(signature, message, publicKey, opts = {}) {
      const { lowS, prehash, format } = validateSigOpts(opts, defaultSigOpts);
      publicKey = abytes(publicKey, void 0, "publicKey");
      message = validateMsgAndHash(message, prehash);
      if (!isBytes(signature)) {
        const end = signature instanceof Signature ? ", use sig.toBytes()" : "";
        throw new Error("verify expects Uint8Array signature" + end);
      }
      validateSigLength(signature, format);
      try {
        const sig = Signature.fromBytes(signature, format);
        const P = Point2.fromBytes(publicKey);
        if (lowS && sig.hasHighS())
          return false;
        const { r, s } = sig;
        const h = bits2int_modN(message);
        const is = Fn2.inv(s);
        const u1 = Fn2.create(h * is);
        const u2 = Fn2.create(r * is);
        const R = Point2.BASE.multiplyUnsafe(u1).add(P.multiplyUnsafe(u2));
        if (R.is0())
          return false;
        const v = Fn2.create(R.x);
        return v === r;
      } catch (e) {
        return false;
      }
    }
    function recoverPublicKey(signature, message, opts = {}) {
      const { prehash } = validateSigOpts(opts, defaultSigOpts);
      message = validateMsgAndHash(message, prehash);
      return Signature.fromBytes(signature, "recovered").recoverPublicKey(message).toBytes();
    }
    return Object.freeze({
      keygen,
      getPublicKey: getPublicKey3,
      getSharedSecret,
      utils,
      lengths,
      Point: Point2,
      sign,
      verify,
      recoverPublicKey,
      Signature,
      hash
    });
  }

  // node_modules/@noble/curves/secp256k1.js
  var secp256k1_CURVE = {
    p: BigInt("0xfffffffffffffffffffffffffffffffffffffffffffffffffffffffefffffc2f"),
    n: BigInt("0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141"),
    h: BigInt(1),
    a: BigInt(0),
    b: BigInt(7),
    Gx: BigInt("0x79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798"),
    Gy: BigInt("0x483ada7726a3c4655da4fbfc0e1108a8fd17b448a68554199c47d08ffb10d4b8")
  };
  var secp256k1_ENDO = {
    beta: BigInt("0x7ae96a2b657c07106e64479eac3434e99cf0497512f58995c1396c28719501ee"),
    basises: [
      [BigInt("0x3086d221a7d46bcde86c90e49284eb15"), -BigInt("0xe4437ed6010e88286f547fa90abfe4c3")],
      [BigInt("0x114ca50f7a8e2f3f657c1108d9d44cfd8"), BigInt("0x3086d221a7d46bcde86c90e49284eb15")]
    ]
  };
  var _0n5 = /* @__PURE__ */ BigInt(0);
  var _2n3 = /* @__PURE__ */ BigInt(2);
  function sqrtMod(y) {
    const P = secp256k1_CURVE.p;
    const _3n3 = BigInt(3), _6n = BigInt(6), _11n = BigInt(11), _22n = BigInt(22);
    const _23n = BigInt(23), _44n = BigInt(44), _88n = BigInt(88);
    const b2 = y * y * y % P;
    const b3 = b2 * b2 * y % P;
    const b6 = pow2(b3, _3n3, P) * b3 % P;
    const b9 = pow2(b6, _3n3, P) * b3 % P;
    const b11 = pow2(b9, _2n3, P) * b2 % P;
    const b22 = pow2(b11, _11n, P) * b11 % P;
    const b44 = pow2(b22, _22n, P) * b22 % P;
    const b88 = pow2(b44, _44n, P) * b44 % P;
    const b176 = pow2(b88, _88n, P) * b88 % P;
    const b220 = pow2(b176, _44n, P) * b44 % P;
    const b223 = pow2(b220, _3n3, P) * b3 % P;
    const t1 = pow2(b223, _23n, P) * b22 % P;
    const t2 = pow2(t1, _6n, P) * b2 % P;
    const root = pow2(t2, _2n3, P);
    if (!Fpk1.eql(Fpk1.sqr(root), y))
      throw new Error("Cannot find square root");
    return root;
  }
  var Fpk1 = Field(secp256k1_CURVE.p, { sqrt: sqrtMod });
  var Pointk1 = /* @__PURE__ */ weierstrass(secp256k1_CURVE, {
    Fp: Fpk1,
    endo: secp256k1_ENDO
  });
  var secp256k1 = /* @__PURE__ */ ecdsa(Pointk1, sha256);
  var TAGGED_HASH_PREFIXES = {};
  function taggedHash(tag, ...messages) {
    let tagP = TAGGED_HASH_PREFIXES[tag];
    if (tagP === void 0) {
      const tagH = sha256(asciiToBytes(tag));
      tagP = concatBytes(tagH, tagH);
      TAGGED_HASH_PREFIXES[tag] = tagP;
    }
    return sha256(concatBytes(tagP, ...messages));
  }
  var pointToBytes = (point) => point.toBytes(true).slice(1);
  var hasEven = (y) => y % _2n3 === _0n5;
  function schnorrGetExtPubKey(priv) {
    const { Fn: Fn2, BASE } = Pointk1;
    const d_ = Fn2.fromBytes(priv);
    const p = BASE.multiply(d_);
    const scalar = hasEven(p.y) ? d_ : Fn2.neg(d_);
    return { scalar, bytes: pointToBytes(p) };
  }
  function lift_x(x) {
    const Fp = Fpk1;
    if (!Fp.isValidNot0(x))
      throw new Error("invalid x: Fail if x \u2265 p");
    const xx = Fp.create(x * x);
    const c = Fp.create(xx * x + BigInt(7));
    let y = Fp.sqrt(c);
    if (!hasEven(y))
      y = Fp.neg(y);
    const p = Pointk1.fromAffine({ x, y });
    p.assertValidity();
    return p;
  }
  var num = bytesToNumberBE;
  function challenge(...args) {
    return Pointk1.Fn.create(num(taggedHash("BIP0340/challenge", ...args)));
  }
  function schnorrGetPublicKey(secretKey) {
    return schnorrGetExtPubKey(secretKey).bytes;
  }
  function schnorrSign(message, secretKey, auxRand = randomBytes(32)) {
    const { Fn: Fn2 } = Pointk1;
    const m = abytes(message, void 0, "message");
    const { bytes: px, scalar: d } = schnorrGetExtPubKey(secretKey);
    const a = abytes(auxRand, 32, "auxRand");
    const t = Fn2.toBytes(d ^ num(taggedHash("BIP0340/aux", a)));
    const rand = taggedHash("BIP0340/nonce", t, px, m);
    const { bytes: rx, scalar: k } = schnorrGetExtPubKey(rand);
    const e = challenge(rx, px, m);
    const sig = new Uint8Array(64);
    sig.set(rx, 0);
    sig.set(Fn2.toBytes(Fn2.create(k + e * d)), 32);
    if (!schnorrVerify(sig, m, px))
      throw new Error("sign: Invalid signature produced");
    return sig;
  }
  function schnorrVerify(signature, message, publicKey) {
    const { Fp, Fn: Fn2, BASE } = Pointk1;
    const sig = abytes(signature, 64, "signature");
    const m = abytes(message, void 0, "message");
    const pub2 = abytes(publicKey, 32, "publicKey");
    try {
      const P = lift_x(num(pub2));
      const r = num(sig.subarray(0, 32));
      if (!Fp.isValidNot0(r))
        return false;
      const s = num(sig.subarray(32, 64));
      if (!Fn2.isValidNot0(s))
        return false;
      const e = challenge(Fn2.toBytes(r), pointToBytes(P), m);
      const R = BASE.multiplyUnsafe(s).add(P.multiplyUnsafe(Fn2.neg(e)));
      const { x, y } = R.toAffine();
      if (R.is0() || !hasEven(y) || x !== r)
        return false;
      return true;
    } catch (error) {
      return false;
    }
  }
  var schnorr = /* @__PURE__ */ (() => {
    const size = 32;
    const seedLength = 48;
    const randomSecretKey = (seed = randomBytes(seedLength)) => {
      return mapHashToField(seed, secp256k1_CURVE.n);
    };
    return {
      keygen: createKeygen(randomSecretKey, schnorrGetPublicKey),
      getPublicKey: schnorrGetPublicKey,
      sign: schnorrSign,
      verify: schnorrVerify,
      Point: Pointk1,
      utils: {
        randomSecretKey,
        taggedHash,
        lift_x,
        pointToBytes
      },
      lengths: {
        secretKey: size,
        publicKey: size,
        publicKeyHasPrefix: false,
        signature: size * 2,
        seed: seedLength
      }
    };
  })();

  // node_modules/nostr-tools/lib/esm/pool.js
  var verifiedSymbol = /* @__PURE__ */ Symbol("verified");
  var isRecord = (obj) => obj instanceof Object;
  function validateEvent(event) {
    if (!isRecord(event))
      return false;
    if (typeof event.kind !== "number")
      return false;
    if (typeof event.content !== "string")
      return false;
    if (typeof event.created_at !== "number")
      return false;
    if (typeof event.pubkey !== "string")
      return false;
    if (!event.pubkey.match(/^[a-f0-9]{64}$/))
      return false;
    if (!Array.isArray(event.tags))
      return false;
    for (let i22 = 0; i22 < event.tags.length; i22++) {
      let tag = event.tags[i22];
      if (!Array.isArray(tag))
        return false;
      for (let j = 0; j < tag.length; j++) {
        if (typeof tag[j] !== "string")
          return false;
      }
    }
    return true;
  }
  var utf8Decoder = new TextDecoder("utf-8");
  var utf8Encoder = new TextEncoder();
  function normalizeURL(url) {
    try {
      if (url.indexOf("://") === -1)
        url = "wss://" + url;
      let p = new URL(url);
      if (p.protocol === "http:")
        p.protocol = "ws:";
      else if (p.protocol === "https:")
        p.protocol = "wss:";
      p.pathname = p.pathname.replace(/\/+/g, "/");
      if (p.pathname.endsWith("/"))
        p.pathname = p.pathname.slice(0, -1);
      if (p.port === "80" && p.protocol === "ws:" || p.port === "443" && p.protocol === "wss:")
        p.port = "";
      p.searchParams.sort();
      p.hash = "";
      return p.toString();
    } catch (e) {
      throw new Error(`Invalid URL: ${url}`);
    }
  }
  var JS = class {
    generateSecretKey() {
      return schnorr.utils.randomSecretKey();
    }
    getPublicKey(secretKey) {
      return bytesToHex(schnorr.getPublicKey(secretKey));
    }
    finalizeEvent(t, secretKey) {
      const event = t;
      event.pubkey = bytesToHex(schnorr.getPublicKey(secretKey));
      event.id = getEventHash(event);
      event.sig = bytesToHex(schnorr.sign(hexToBytes(getEventHash(event)), secretKey));
      event[verifiedSymbol] = true;
      return event;
    }
    verifyEvent(event) {
      if (typeof event[verifiedSymbol] === "boolean")
        return event[verifiedSymbol];
      try {
        const hash = getEventHash(event);
        if (hash !== event.id) {
          event[verifiedSymbol] = false;
          return false;
        }
        const valid = schnorr.verify(hexToBytes(event.sig), hexToBytes(hash), hexToBytes(event.pubkey));
        event[verifiedSymbol] = valid;
        return valid;
      } catch (err) {
        event[verifiedSymbol] = false;
        return false;
      }
    }
  };
  function serializeEvent(evt) {
    if (!validateEvent(evt))
      throw new Error("can't serialize event with wrong or missing properties");
    return JSON.stringify([0, evt.pubkey, evt.created_at, evt.kind, evt.tags, evt.content]);
  }
  function getEventHash(event) {
    let eventHash = sha256(utf8Encoder.encode(serializeEvent(event)));
    return bytesToHex(eventHash);
  }
  var i = new JS();
  var generateSecretKey = i.generateSecretKey;
  var getPublicKey = i.getPublicKey;
  var finalizeEvent = i.finalizeEvent;
  var verifyEvent = i.verifyEvent;
  var ClientAuth = 22242;
  function matchFilter(filter, event) {
    if (filter.ids && filter.ids.indexOf(event.id) === -1) {
      return false;
    }
    if (filter.kinds && filter.kinds.indexOf(event.kind) === -1) {
      return false;
    }
    if (filter.authors && filter.authors.indexOf(event.pubkey) === -1) {
      return false;
    }
    for (let f in filter) {
      if (f[0] === "#") {
        let tagName = f.slice(1);
        let values = filter[`#${tagName}`];
        if (values && !event.tags.find(([t, v]) => t === f.slice(1) && values.indexOf(v) !== -1))
          return false;
      }
    }
    if (filter.since && event.created_at < filter.since)
      return false;
    if (filter.until && event.created_at > filter.until)
      return false;
    return true;
  }
  function matchFilters(filters, event) {
    for (let i22 = 0; i22 < filters.length; i22++) {
      if (matchFilter(filters[i22], event)) {
        return true;
      }
    }
    return false;
  }
  function getHex64(json, field) {
    let len = field.length + 3;
    let idx = json.indexOf(`"${field}":`) + len;
    let s = json.slice(idx).indexOf(`"`) + idx + 1;
    return json.slice(s, s + 64);
  }
  function getSubscriptionId(json) {
    let idx = json.slice(0, 22).indexOf(`"EVENT"`);
    if (idx === -1)
      return null;
    let pstart = json.slice(idx + 7 + 1).indexOf(`"`);
    if (pstart === -1)
      return null;
    let start = idx + 7 + 1 + pstart;
    let pend = json.slice(start + 1, 80).indexOf(`"`);
    if (pend === -1)
      return null;
    let end = start + 1 + pend;
    return json.slice(start + 1, end);
  }
  function makeAuthEvent(relayURL, challenge2) {
    return {
      kind: ClientAuth,
      created_at: Math.floor(Date.now() / 1e3),
      tags: [
        ["relay", relayURL],
        ["challenge", challenge2]
      ],
      content: ""
    };
  }
  var SendingOnClosedConnection = class extends Error {
    constructor(message, relay) {
      super(`Tried to send message '${message} on a closed connection to ${relay}.`);
      this.name = "SendingOnClosedConnection";
    }
  };
  var AbstractRelay = class {
    constructor(url, opts) {
      __publicField(this, "url");
      __publicField(this, "_connected", false);
      __publicField(this, "onclose", null);
      __publicField(this, "onnotice", (msg) => console.debug(`NOTICE from ${this.url}: ${msg}`));
      __publicField(this, "onauth");
      __publicField(this, "baseEoseTimeout", 4400);
      __publicField(this, "publishTimeout", 4400);
      __publicField(this, "pingFrequency", 29e3);
      __publicField(this, "pingTimeout", 2e4);
      __publicField(this, "resubscribeBackoff", [1e4, 1e4, 1e4, 2e4, 2e4, 3e4, 6e4]);
      __publicField(this, "openSubs", /* @__PURE__ */ new Map());
      __publicField(this, "enablePing");
      __publicField(this, "enableReconnect");
      __publicField(this, "idleSince", Date.now());
      __publicField(this, "ongoingOperations", 0);
      __publicField(this, "reconnectTimeoutHandle");
      __publicField(this, "pingIntervalHandle");
      __publicField(this, "reconnectAttempts", 0);
      __publicField(this, "skipReconnection", false);
      __publicField(this, "connectionPromise");
      __publicField(this, "openCountRequests", /* @__PURE__ */ new Map());
      __publicField(this, "openEventPublishes", /* @__PURE__ */ new Map());
      __publicField(this, "ws");
      __publicField(this, "challenge");
      __publicField(this, "authPromise");
      __publicField(this, "serial", 0);
      __publicField(this, "verifyEvent");
      __publicField(this, "_WebSocket");
      this.url = normalizeURL(url);
      this.verifyEvent = opts.verifyEvent;
      this._WebSocket = opts.websocketImplementation || WebSocket;
      this.enablePing = opts.enablePing;
      this.enableReconnect = opts.enableReconnect || false;
    }
    static async connect(url, opts) {
      const relay = new AbstractRelay(url, opts);
      await relay.connect(opts);
      return relay;
    }
    closeAllSubscriptions(reason) {
      for (let [_, sub] of this.openSubs) {
        sub.close(reason);
      }
      this.openSubs.clear();
      for (let [_, ep] of this.openEventPublishes) {
        ep.reject(new Error(reason));
      }
      this.openEventPublishes.clear();
      for (let [_, cr] of this.openCountRequests) {
        cr.reject(new Error(reason));
      }
      this.openCountRequests.clear();
    }
    get connected() {
      return this._connected;
    }
    async reconnect() {
      const backoff = this.resubscribeBackoff[Math.min(this.reconnectAttempts, this.resubscribeBackoff.length - 1)];
      this.reconnectAttempts++;
      this.reconnectTimeoutHandle = setTimeout(async () => {
        try {
          await this.connect();
        } catch (err) {
        }
      }, backoff);
    }
    handleHardClose(reason) {
      if (this.pingIntervalHandle) {
        clearInterval(this.pingIntervalHandle);
        this.pingIntervalHandle = void 0;
      }
      this._connected = false;
      this.connectionPromise = void 0;
      this.idleSince = void 0;
      if (this.enableReconnect && !this.skipReconnection) {
        this.reconnect();
      } else {
        this.onclose?.();
        this.closeAllSubscriptions(reason);
      }
    }
    async connect(opts) {
      let connectionTimeoutHandle;
      if (this.connectionPromise)
        return this.connectionPromise;
      this.challenge = void 0;
      this.authPromise = void 0;
      this.skipReconnection = false;
      this.connectionPromise = new Promise((resolve, reject) => {
        if (opts?.timeout) {
          connectionTimeoutHandle = setTimeout(() => {
            reject("connection timed out");
            this.connectionPromise = void 0;
            this.skipReconnection = true;
            this.onclose?.();
            this.handleHardClose("relay connection timed out");
          }, opts.timeout);
        }
        if (opts?.abort) {
          opts.abort.onabort = reject;
        }
        try {
          this.ws = new this._WebSocket(this.url);
        } catch (err) {
          clearTimeout(connectionTimeoutHandle);
          reject(err);
          return;
        }
        this.ws.onopen = () => {
          if (this.reconnectTimeoutHandle) {
            clearTimeout(this.reconnectTimeoutHandle);
            this.reconnectTimeoutHandle = void 0;
          }
          clearTimeout(connectionTimeoutHandle);
          this._connected = true;
          const isReconnection = this.reconnectAttempts > 0;
          this.reconnectAttempts = 0;
          for (const sub of this.openSubs.values()) {
            sub.eosed = false;
            if (isReconnection) {
              for (let f = 0; f < sub.filters.length; f++) {
                if (sub.lastEmitted) {
                  sub.filters[f].since = sub.lastEmitted + 1;
                }
              }
            }
            sub.fire();
          }
          if (this.enablePing) {
            this.pingIntervalHandle = setInterval(() => this.pingpong(), this.pingFrequency);
          }
          resolve();
        };
        this.ws.onerror = () => {
          clearTimeout(connectionTimeoutHandle);
          reject("connection failed");
          this.connectionPromise = void 0;
          this.skipReconnection = true;
          this.onclose?.();
          this.handleHardClose("relay connection failed");
        };
        this.ws.onclose = (ev) => {
          clearTimeout(connectionTimeoutHandle);
          reject(ev.message || "websocket closed");
          this.handleHardClose("relay connection closed");
        };
        this.ws.onmessage = this._onmessage.bind(this);
      });
      return this.connectionPromise;
    }
    waitForPingPong() {
      return new Promise((resolve) => {
        ;
        this.ws.once("pong", () => resolve(true));
        this.ws.ping();
      });
    }
    waitForDummyReq() {
      return new Promise((resolve, reject) => {
        if (!this.connectionPromise)
          return reject(new Error(`no connection to ${this.url}, can't ping`));
        try {
          const sub = this.subscribe(
            [{ ids: ["aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"], limit: 0 }],
            {
              label: "<forced-ping>",
              oneose: () => {
                resolve(true);
                sub.close();
              },
              onclose() {
                resolve(true);
              },
              eoseTimeout: this.pingTimeout + 1e3
            }
          );
        } catch (err) {
          reject(err);
        }
      });
    }
    async pingpong() {
      if (this.ws?.readyState === 1) {
        const result = await Promise.any([
          this.ws && this.ws.ping && this.ws.once ? this.waitForPingPong() : this.waitForDummyReq(),
          new Promise((res) => setTimeout(() => res(false), this.pingTimeout))
        ]);
        if (!result) {
          if (this.ws?.readyState === this._WebSocket.OPEN) {
            this.ws?.close();
          }
        }
      }
    }
    async send(message) {
      if (!this.connectionPromise)
        throw new SendingOnClosedConnection(message, this.url);
      this.connectionPromise.then(() => {
        this.ws?.send(message);
      });
    }
    async auth(signAuthEvent) {
      const challenge2 = this.challenge;
      if (!challenge2)
        throw new Error("can't perform auth, no challenge was received");
      if (this.authPromise)
        return this.authPromise;
      this.authPromise = new Promise(async (resolve, reject) => {
        try {
          let evt = await signAuthEvent(makeAuthEvent(this.url, challenge2));
          let timeout = setTimeout(() => {
            let ep = this.openEventPublishes.get(evt.id);
            if (ep) {
              ep.reject(new Error("auth timed out"));
              this.openEventPublishes.delete(evt.id);
            }
          }, this.publishTimeout);
          this.openEventPublishes.set(evt.id, { resolve, reject, timeout });
          this.send('["AUTH",' + JSON.stringify(evt) + "]");
        } catch (err) {
          console.warn("subscribe auth function failed:", err);
        }
      });
      return this.authPromise;
    }
    async publish(event) {
      this.idleSince = void 0;
      this.ongoingOperations++;
      const ret = new Promise((resolve, reject) => {
        const timeout = setTimeout(() => {
          const ep = this.openEventPublishes.get(event.id);
          if (ep) {
            ep.reject(new Error("publish timed out"));
            this.openEventPublishes.delete(event.id);
          }
        }, this.publishTimeout);
        this.openEventPublishes.set(event.id, { resolve, reject, timeout });
      });
      this.send('["EVENT",' + JSON.stringify(event) + "]");
      this.ongoingOperations--;
      if (this.ongoingOperations === 0)
        this.idleSince = Date.now();
      return ret;
    }
    async count(filters, params) {
      this.serial++;
      const id = params?.id || "count:" + this.serial;
      const ret = new Promise((resolve, reject) => {
        this.openCountRequests.set(id, { resolve, reject });
      });
      this.send('["COUNT","' + id + '",' + JSON.stringify(filters).substring(1));
      return ret;
    }
    subscribe(filters, params) {
      if (params.label !== "<forced-ping>") {
        this.idleSince = void 0;
        this.ongoingOperations++;
      }
      const sub = this.prepareSubscription(filters, params);
      sub.fire();
      if (params.abort) {
        params.abort.onabort = () => sub.close(String(params.abort.reason || "<aborted>"));
      }
      return sub;
    }
    prepareSubscription(filters, params) {
      this.serial++;
      const id = params.id || (params.label ? params.label + ":" : "sub:") + this.serial;
      const sub = new Subscription(this, id, filters, params);
      this.openSubs.set(id, sub);
      return sub;
    }
    close() {
      this.skipReconnection = true;
      if (this.reconnectTimeoutHandle) {
        clearTimeout(this.reconnectTimeoutHandle);
        this.reconnectTimeoutHandle = void 0;
      }
      if (this.pingIntervalHandle) {
        clearInterval(this.pingIntervalHandle);
        this.pingIntervalHandle = void 0;
      }
      this.closeAllSubscriptions("relay connection closed by us");
      this._connected = false;
      this.idleSince = void 0;
      this.onclose?.();
      if (this.ws?.readyState === this._WebSocket.OPEN) {
        this.ws?.close();
      }
    }
    _onmessage(ev) {
      const json = ev.data;
      if (!json) {
        return;
      }
      const subid = getSubscriptionId(json);
      if (subid) {
        const so = this.openSubs.get(subid);
        if (!so) {
          return;
        }
        const id = getHex64(json, "id");
        const alreadyHave = so.alreadyHaveEvent?.(id);
        so.receivedEvent?.(this, id);
        if (alreadyHave) {
          return;
        }
      }
      try {
        let data = JSON.parse(json);
        switch (data[0]) {
          case "EVENT": {
            const so = this.openSubs.get(data[1]);
            const event = data[2];
            if (this.verifyEvent(event) && matchFilters(so.filters, event)) {
              so.onevent(event);
            } else {
              so.oninvalidevent?.(event);
            }
            if (!so.lastEmitted || so.lastEmitted < event.created_at)
              so.lastEmitted = event.created_at;
            return;
          }
          case "COUNT": {
            const id = data[1];
            const payload = data[2];
            const cr = this.openCountRequests.get(id);
            if (cr) {
              cr.resolve(payload.count);
              this.openCountRequests.delete(id);
            }
            return;
          }
          case "EOSE": {
            const so = this.openSubs.get(data[1]);
            if (!so)
              return;
            so.receivedEose();
            return;
          }
          case "OK": {
            const id = data[1];
            const ok = data[2];
            const reason = data[3];
            const ep = this.openEventPublishes.get(id);
            if (ep) {
              clearTimeout(ep.timeout);
              if (ok)
                ep.resolve(reason);
              else
                ep.reject(new Error(reason));
              this.openEventPublishes.delete(id);
            }
            return;
          }
          case "CLOSED": {
            const id = data[1];
            const so = this.openSubs.get(id);
            if (!so)
              return;
            so.closed = true;
            so.close(data[2]);
            return;
          }
          case "NOTICE": {
            this.onnotice(data[1]);
            return;
          }
          case "AUTH": {
            this.challenge = data[1];
            if (this.onauth) {
              this.auth(this.onauth).catch((err) => {
                if (!(err instanceof SendingOnClosedConnection)) {
                  throw err;
                }
              });
            }
            return;
          }
          default: {
            const so = this.openSubs.get(data[1]);
            so?.oncustom?.(data);
            return;
          }
        }
      } catch (err) {
        try {
          const [_, __, event] = JSON.parse(json);
          console.warn(`[nostr] relay ${this.url} error processing message:`, err, event);
        } catch (_) {
          console.warn(`[nostr] relay ${this.url} error processing message:`, err);
        }
        return;
      }
    }
  };
  var Subscription = class {
    constructor(relay, id, filters, params) {
      __publicField(this, "relay");
      __publicField(this, "id");
      __publicField(this, "lastEmitted");
      __publicField(this, "closed", false);
      __publicField(this, "eosed", false);
      __publicField(this, "filters");
      __publicField(this, "alreadyHaveEvent");
      __publicField(this, "receivedEvent");
      __publicField(this, "onevent");
      __publicField(this, "oninvalidevent");
      __publicField(this, "oneose");
      __publicField(this, "onclose");
      __publicField(this, "oncustom");
      __publicField(this, "eoseTimeout");
      __publicField(this, "eoseTimeoutHandle");
      if (filters.length === 0)
        throw new Error("subscription can't be created with zero filters");
      this.relay = relay;
      this.filters = filters;
      this.id = id;
      this.alreadyHaveEvent = params.alreadyHaveEvent;
      this.receivedEvent = params.receivedEvent;
      this.eoseTimeout = params.eoseTimeout || relay.baseEoseTimeout;
      this.oneose = params.oneose;
      this.onclose = params.onclose;
      this.oninvalidevent = params.oninvalidevent;
      this.onevent = params.onevent || ((event) => {
        console.warn(
          `onevent() callback not defined for subscription '${this.id}' in relay ${this.relay.url}. event received:`,
          event
        );
      });
    }
    fire() {
      this.relay.send('["REQ","' + this.id + '",' + JSON.stringify(this.filters).substring(1));
      this.eoseTimeoutHandle = setTimeout(this.receivedEose.bind(this), this.eoseTimeout);
    }
    receivedEose() {
      if (this.eosed)
        return;
      clearTimeout(this.eoseTimeoutHandle);
      this.eosed = true;
      this.oneose?.();
    }
    close(reason = "closed by caller") {
      if (!this.closed && this.relay.connected) {
        try {
          this.relay.send('["CLOSE",' + JSON.stringify(this.id) + "]");
        } catch (err) {
          if (err instanceof SendingOnClosedConnection) {
          } else {
            throw err;
          }
        }
        this.closed = true;
      }
      this.relay.openSubs.delete(this.id);
      this.relay.ongoingOperations--;
      if (this.relay.ongoingOperations === 0)
        this.relay.idleSince = Date.now();
      this.onclose?.(reason);
    }
  };
  var alwaysTrue = (t) => {
    t[verifiedSymbol] = true;
    return true;
  };
  var AbstractSimplePool = class {
    constructor(opts) {
      __publicField(this, "relays", /* @__PURE__ */ new Map());
      __publicField(this, "seenOn", /* @__PURE__ */ new Map());
      __publicField(this, "trackRelays", false);
      __publicField(this, "verifyEvent");
      __publicField(this, "enablePing");
      __publicField(this, "enableReconnect");
      __publicField(this, "automaticallyAuth");
      __publicField(this, "trustedRelayURLs", /* @__PURE__ */ new Set());
      __publicField(this, "onRelayConnectionFailure");
      __publicField(this, "onRelayConnectionSuccess");
      __publicField(this, "allowConnectingToRelay");
      __publicField(this, "maxWaitForConnection");
      __publicField(this, "_WebSocket");
      this.verifyEvent = opts.verifyEvent;
      this._WebSocket = opts.websocketImplementation;
      this.enablePing = opts.enablePing;
      this.enableReconnect = opts.enableReconnect || false;
      this.automaticallyAuth = opts.automaticallyAuth;
      this.onRelayConnectionFailure = opts.onRelayConnectionFailure;
      this.onRelayConnectionSuccess = opts.onRelayConnectionSuccess;
      this.allowConnectingToRelay = opts.allowConnectingToRelay;
      this.maxWaitForConnection = opts.maxWaitForConnection || 3e3;
    }
    async ensureRelay(url, params) {
      url = normalizeURL(url);
      let relay = this.relays.get(url);
      if (!relay) {
        relay = new AbstractRelay(url, {
          verifyEvent: this.trustedRelayURLs.has(url) ? alwaysTrue : this.verifyEvent,
          websocketImplementation: this._WebSocket,
          enablePing: this.enablePing,
          enableReconnect: this.enableReconnect
        });
        relay.onclose = () => {
          this.relays.delete(url);
        };
        this.relays.set(url, relay);
      }
      if (this.automaticallyAuth) {
        const authSignerFn = this.automaticallyAuth(url);
        if (authSignerFn) {
          relay.onauth = authSignerFn;
        }
      }
      try {
        await relay.connect({
          timeout: params?.connectionTimeout,
          abort: params?.abort
        });
      } catch (err) {
        this.relays.delete(url);
        throw err;
      }
      return relay;
    }
    close(relays) {
      relays.map(normalizeURL).forEach((url) => {
        this.relays.get(url)?.close();
        this.relays.delete(url);
      });
    }
    subscribe(relays, filter, params) {
      const request = [];
      const uniqUrls = [];
      for (let i22 = 0; i22 < relays.length; i22++) {
        const url = normalizeURL(relays[i22]);
        if (!request.find((r) => r.url === url)) {
          if (uniqUrls.indexOf(url) === -1) {
            uniqUrls.push(url);
            request.push({ url, filter });
          }
        }
      }
      return this.subscribeMap(request, params);
    }
    subscribeMany(relays, filter, params) {
      return this.subscribe(relays, filter, params);
    }
    subscribeMap(requests, params) {
      const grouped = /* @__PURE__ */ new Map();
      for (const req of requests) {
        const { url, filter } = req;
        if (!grouped.has(url))
          grouped.set(url, []);
        grouped.get(url).push(filter);
      }
      const groupedRequests = Array.from(grouped.entries()).map(([url, filters]) => ({ url, filters }));
      if (this.trackRelays) {
        params.receivedEvent = (relay, id) => {
          let set = this.seenOn.get(id);
          if (!set) {
            set = /* @__PURE__ */ new Set();
            this.seenOn.set(id, set);
          }
          set.add(relay);
        };
      }
      const _knownIds = /* @__PURE__ */ new Set();
      const subs = [];
      const eosesReceived = [];
      let handleEose = (i22) => {
        if (eosesReceived[i22])
          return;
        eosesReceived[i22] = true;
        if (eosesReceived.filter((a) => a).length === groupedRequests.length) {
          params.oneose?.();
          handleEose = () => {
          };
        }
      };
      const closesReceived = [];
      let handleClose = (i22, reason) => {
        if (closesReceived[i22])
          return;
        handleEose(i22);
        closesReceived[i22] = reason;
        if (closesReceived.filter((a) => a).length === groupedRequests.length) {
          params.onclose?.(closesReceived);
          handleClose = () => {
          };
        }
      };
      const localAlreadyHaveEventHandler = (id) => {
        if (params.alreadyHaveEvent?.(id)) {
          return true;
        }
        const have = _knownIds.has(id);
        _knownIds.add(id);
        return have;
      };
      const allOpened = Promise.all(
        groupedRequests.map(async ({ url, filters }, i22) => {
          if (this.allowConnectingToRelay?.(url, ["read", filters]) === false) {
            handleClose(i22, "connection skipped by allowConnectingToRelay");
            return;
          }
          let relay;
          try {
            relay = await this.ensureRelay(url, {
              connectionTimeout: this.maxWaitForConnection < (params.maxWait || 0) ? Math.max(params.maxWait * 0.8, params.maxWait - 1e3) : this.maxWaitForConnection,
              abort: params.abort
            });
          } catch (err) {
            this.onRelayConnectionFailure?.(url);
            handleClose(i22, err?.message || String(err));
            return;
          }
          this.onRelayConnectionSuccess?.(url);
          let subscription = relay.subscribe(filters, {
            ...params,
            oneose: () => handleEose(i22),
            onclose: (reason) => {
              if (reason.startsWith("auth-required: ") && params.onauth) {
                relay.auth(params.onauth).then(() => {
                  relay.subscribe(filters, {
                    ...params,
                    oneose: () => handleEose(i22),
                    onclose: (reason2) => {
                      handleClose(i22, reason2);
                    },
                    alreadyHaveEvent: localAlreadyHaveEventHandler,
                    eoseTimeout: params.maxWait,
                    abort: params.abort
                  });
                }).catch((err) => {
                  handleClose(i22, `auth was required and attempted, but failed with: ${err}`);
                });
              } else {
                handleClose(i22, reason);
              }
            },
            alreadyHaveEvent: localAlreadyHaveEventHandler,
            eoseTimeout: params.maxWait,
            abort: params.abort
          });
          subs.push(subscription);
        })
      );
      return {
        async close(reason) {
          await allOpened;
          subs.forEach((sub) => {
            sub.close(reason);
          });
        }
      };
    }
    subscribeEose(relays, filter, params) {
      let subcloser;
      subcloser = this.subscribe(relays, filter, {
        ...params,
        oneose() {
          const reason = "closed automatically on eose";
          if (subcloser)
            subcloser.close(reason);
          else
            params.onclose?.(relays.map((_) => reason));
        }
      });
      return subcloser;
    }
    subscribeManyEose(relays, filter, params) {
      return this.subscribeEose(relays, filter, params);
    }
    async querySync(relays, filter, params) {
      return new Promise(async (resolve) => {
        const events = [];
        this.subscribeEose(relays, filter, {
          ...params,
          onevent(event) {
            events.push(event);
          },
          onclose(_) {
            resolve(events);
          }
        });
      });
    }
    async get(relays, filter, params) {
      filter.limit = 1;
      const events = await this.querySync(relays, filter, params);
      events.sort((a, b) => b.created_at - a.created_at);
      return events[0] || null;
    }
    publish(relays, event, params) {
      return relays.map(normalizeURL).map(async (url, i22, arr) => {
        if (arr.indexOf(url) !== i22) {
          return Promise.reject("duplicate url");
        }
        if (this.allowConnectingToRelay?.(url, ["write", event]) === false) {
          return Promise.reject("connection skipped by allowConnectingToRelay");
        }
        let r;
        try {
          r = await this.ensureRelay(url, {
            connectionTimeout: this.maxWaitForConnection < (params?.maxWait || 0) ? Math.max(params.maxWait * 0.8, params.maxWait - 1e3) : this.maxWaitForConnection,
            abort: params?.abort
          });
        } catch (err) {
          this.onRelayConnectionFailure?.(url);
          return String("connection failure: " + String(err));
        }
        return r.publish(event).catch(async (err) => {
          if (err instanceof Error && err.message.startsWith("auth-required: ") && params?.onauth) {
            await r.auth(params.onauth);
            return r.publish(event);
          }
          throw err;
        }).then((reason) => {
          if (this.trackRelays) {
            let set = this.seenOn.get(event.id);
            if (!set) {
              set = /* @__PURE__ */ new Set();
              this.seenOn.set(event.id, set);
            }
            set.add(r);
          }
          return reason;
        });
      });
    }
    listConnectionStatus() {
      const map = /* @__PURE__ */ new Map();
      this.relays.forEach((relay, url) => map.set(url, relay.connected));
      return map;
    }
    destroy() {
      this.relays.forEach((conn) => conn.close());
      this.relays = /* @__PURE__ */ new Map();
    }
    pruneIdleRelays(idleThresholdMs = 1e4) {
      const prunedUrls = [];
      for (const [url, relay] of this.relays) {
        if (relay.idleSince && Date.now() - relay.idleSince >= idleThresholdMs) {
          this.relays.delete(url);
          prunedUrls.push(url);
          relay.close();
        }
      }
      return prunedUrls;
    }
  };
  var _WebSocket;
  try {
    _WebSocket = WebSocket;
  } catch {
  }
  var SimplePool = class extends AbstractSimplePool {
    constructor(options) {
      super({ verifyEvent, websocketImplementation: _WebSocket, maxWaitForConnection: 3e3, ...options });
    }
  };

  // node_modules/nostr-tools/lib/esm/utils.js
  var utf8Decoder2 = new TextDecoder("utf-8");
  var utf8Encoder2 = new TextEncoder();
  function normalizeURL2(url) {
    try {
      if (url.indexOf("://") === -1)
        url = "wss://" + url;
      let p = new URL(url);
      if (p.protocol === "http:")
        p.protocol = "ws:";
      else if (p.protocol === "https:")
        p.protocol = "wss:";
      p.pathname = p.pathname.replace(/\/+/g, "/");
      if (p.pathname.endsWith("/"))
        p.pathname = p.pathname.slice(0, -1);
      if (p.port === "80" && p.protocol === "ws:" || p.port === "443" && p.protocol === "wss:")
        p.port = "";
      p.searchParams.sort();
      p.hash = "";
      return p.toString();
    } catch (e) {
      throw new Error(`Invalid URL: ${url}`);
    }
  }

  // src/church-doc-store.src.js
  function _pickWinner(vers, trusted) {
    let best = null;
    for (const rec of vers.values()) {
      if (rec && rec._tomb) continue;
      if (trusted && !trusted(rec)) continue;
      if (!best) {
        best = rec;
        continue;
      }
      const a = best.ts || 0, b = rec.ts || 0;
      if (b > a || b === a && String(rec._by || "") < String(best._by || "")) best = rec;
    }
    return best;
  }
  function _reduceVersions(vers, byId, id, trusted) {
    const win = _pickWinner(vers, trusted);
    if (!win) {
      byId.delete(id);
      return null;
    }
    const winKey = String(win._by || "");
    const others = [...vers.keys()].filter((k) => k !== winKey && !(vers.get(k) || {})._tomb);
    byId.set(id, others.length ? { ...win, _alt: others.slice() } : win);
    return win;
  }
  function _seedFromCache(versions, byId, items, trusted) {
    for (const it of items || []) {
      if (!it || it.id == null) continue;
      if (it._by) {
        let vers = versions.get(it.id);
        if (!vers) {
          vers = /* @__PURE__ */ new Map();
          versions.set(it.id, vers);
        }
        vers.set(String(it._by), it);
        _reduceVersions(vers, byId, it.id, trusted);
      } else {
        byId.set(it.id, it);
      }
    }
  }
  function _absorbById(versions, byId, id, rec, trusted) {
    let vers = versions.get(id);
    if (!vers) {
      vers = /* @__PURE__ */ new Map();
      versions.set(id, vers);
    }
    const by = String(rec._by || "");
    const had = vers.get(by);
    const wild = vers.get("*");
    if (wild && wild._tomb && (wild.ts || 0) >= (rec.ts || 0)) return false;
    if (had && had._tomb && (had.ts || 0) >= (rec.ts || 0)) return false;
    if (had && (had.ts || 0) > (rec.ts || 0)) return false;
    if (had && rec._locked && !had._locked && !had._tomb && (had.ts || 0) >= (rec.ts || 0)) return false;
    vers.set(by, rec);
    const win = _reduceVersions(vers, byId, id, trusted);
    return !!win && win._by === by;
  }
  function _tombstoneTargets(e) {
    return (e && e.tags || []).filter((t) => t[0] === "for").map((t) => String(t[1] || "")).filter(Boolean);
  }
  function _forgetById(versions, byId, id, by, ts, trusted, opts) {
    const k0 = String(by || "");
    const cp = String(opts && opts.churchPub || "");
    const named = opts && opts.targets || [];
    const _authority = opts && typeof opts.mayName === "function" ? opts.mayName : trusted;
    const mayName = typeof _authority === "function" ? !!_authority({ _by: by }) : false;
    const keys = [k0];
    if (cp && mayName && named.some((t) => t === cp) && !keys.includes(cp)) keys.push(cp);
    const wild = !!(cp && k0 === cp && named.includes("*"));
    if (wild && !keys.includes("*")) keys.push("*");
    const tomb = (k) => ({ _tomb: true, _by: k, ts: ts || 0 });
    const vers = versions.get(id);
    if (!vers) {
      const had = byId.has(id);
      const fresh = /* @__PURE__ */ new Map();
      for (const k of keys) fresh.set(k, tomb(k));
      versions.set(id, fresh);
      if (had) {
        byId.delete(id);
        return true;
      }
      return false;
    }
    if (wild) {
      for (const k of vers.keys()) if (!keys.includes(k)) keys.push(k);
    }
    let did = false;
    for (const k of keys) {
      const held = vers.get(k);
      if (held && !held._tomb && (held.ts || 0) > (ts || 0)) continue;
      if (held && held._tomb && (held.ts || 0) >= (ts || 0)) continue;
      if (held && !held._tomb) did = true;
      vers.set(k, tomb(k));
    }
    _reduceVersions(vers, byId, id, trusted);
    return did;
  }
  function _reduceAll(versions, byId, trusted) {
    for (const [id, vers] of versions) _reduceVersions(vers, byId, id, trusted);
  }

  // node_modules/nostr-tools/lib/esm/pure.js
  var verifiedSymbol2 = /* @__PURE__ */ Symbol("verified");
  var isRecord2 = (obj) => obj instanceof Object;
  function validateEvent2(event) {
    if (!isRecord2(event))
      return false;
    if (typeof event.kind !== "number")
      return false;
    if (typeof event.content !== "string")
      return false;
    if (typeof event.created_at !== "number")
      return false;
    if (typeof event.pubkey !== "string")
      return false;
    if (!event.pubkey.match(/^[a-f0-9]{64}$/))
      return false;
    if (!Array.isArray(event.tags))
      return false;
    for (let i22 = 0; i22 < event.tags.length; i22++) {
      let tag = event.tags[i22];
      if (!Array.isArray(tag))
        return false;
      for (let j = 0; j < tag.length; j++) {
        if (typeof tag[j] !== "string")
          return false;
      }
    }
    return true;
  }
  var utf8Decoder3 = new TextDecoder("utf-8");
  var utf8Encoder3 = new TextEncoder();
  var JS2 = class {
    generateSecretKey() {
      return schnorr.utils.randomSecretKey();
    }
    getPublicKey(secretKey) {
      return bytesToHex(schnorr.getPublicKey(secretKey));
    }
    finalizeEvent(t, secretKey) {
      const event = t;
      event.pubkey = bytesToHex(schnorr.getPublicKey(secretKey));
      event.id = getEventHash2(event);
      event.sig = bytesToHex(schnorr.sign(hexToBytes(getEventHash2(event)), secretKey));
      event[verifiedSymbol2] = true;
      return event;
    }
    verifyEvent(event) {
      if (typeof event[verifiedSymbol2] === "boolean")
        return event[verifiedSymbol2];
      try {
        const hash = getEventHash2(event);
        if (hash !== event.id) {
          event[verifiedSymbol2] = false;
          return false;
        }
        const valid = schnorr.verify(hexToBytes(event.sig), hexToBytes(hash), hexToBytes(event.pubkey));
        event[verifiedSymbol2] = valid;
        return valid;
      } catch (err) {
        event[verifiedSymbol2] = false;
        return false;
      }
    }
  };
  function serializeEvent2(evt) {
    if (!validateEvent2(evt))
      throw new Error("can't serialize event with wrong or missing properties");
    return JSON.stringify([0, evt.pubkey, evt.created_at, evt.kind, evt.tags, evt.content]);
  }
  function getEventHash2(event) {
    let eventHash = sha256(utf8Encoder3.encode(serializeEvent2(event)));
    return bytesToHex(eventHash);
  }
  var i2 = new JS2();
  var generateSecretKey2 = i2.generateSecretKey;
  var getPublicKey2 = i2.getPublicKey;
  var finalizeEvent2 = i2.finalizeEvent;
  var verifyEvent2 = i2.verifyEvent;

  // src/relay-identity.src.js
  function relayIdentityNonce() {
    try {
      const c = typeof globalThis !== "undefined" && globalThis.crypto || null;
      if (!c || typeof c.getRandomValues !== "function") return "";
      const b = new Uint8Array(16);
      c.getRandomValues(b);
      let out = "";
      for (let i3 = 0; i3 < b.length; i3++) out += b[i3].toString(16).padStart(2, "0");
      return out;
    } catch {
      return "";
    }
  }
  function relayHttpBase(wssUrl) {
    return String(wssUrl || "").replace(/^wss:\/\//i, "https://").replace(/^ws:\/\//i, "http://").replace(/\/relay\/?$/i, "").replace(/\/+$/, "");
  }
  function relayAddrKey(u) {
    let str = String(u || "").trim();
    if (!str) return "";
    str = str.replace(/^http:\/\//i, "ws://").replace(/^https:\/\//i, "wss://");
    try {
      const p = new URL(str);
      const proto = p.protocol.toLowerCase();
      const port = p.port === "80" && proto === "ws:" || p.port === "443" && proto === "wss:" ? "" : p.port;
      const path = p.pathname.replace(/\/+$/, "");
      return p.hostname.toLowerCase() + (port ? ":" + port : "") + path;
    } catch {
      return str.toLowerCase().replace(/^wss?:\/\//, "").replace(/\/+$/, "");
    }
  }
  async function verifyRelayIdentityDetailed(wssUrl) {
    let reached = false;
    try {
      const base = relayHttpBase(wssUrl);
      if (!base) return { proof: null, reached: false };
      const nonce = relayIdentityNonce();
      if (!nonce) return { proof: null, reached: false };
      const ctrl = new AbortController();
      const to = setTimeout(() => {
        try {
          ctrl.abort();
        } catch (e) {
        }
      }, 6e3);
      let body = null;
      try {
        body = await Promise.race([
          (async () => {
            const res = await fetch(
              base + "/relay-identity?nonce=" + nonce + "&for=" + encodeURIComponent(String(wssUrl || "")),
              { signal: ctrl.signal, cache: "no-store" }
            );
            reached = true;
            return res.ok ? res.json() : null;
          })(),
          new Promise((_, rej) => setTimeout(() => rej(new Error("relay-identity timeout")), 6500))
        ]);
      } finally {
        clearTimeout(to);
      }
      const ev = body && body.proof;
      if (!ev || ev.kind !== 27235) return { proof: null, reached };
      if (typeof ev.pubkey !== "string" || !/^[0-9a-f]{64}$/i.test(ev.pubkey)) return { proof: null, reached };
      if (!verifyEvent2(ev)) return { proof: null, reached };
      const tag = (n) => {
        const t = (ev.tags || []).find((x) => Array.isArray(x) && x[0] === n);
        return t ? String(t[1] || "") : "";
      };
      if (tag("nonce").toLowerCase() !== nonce) return { proof: null, reached };
      if (relayAddrKey(tag("relay")) !== relayAddrKey(wssUrl)) return { proof: null, reached };
      return { proof: { relayPub: String(ev.pubkey).toLowerCase(), url: tag("relay"), at: Number(ev.created_at) || 0 }, reached: true };
    } catch {
      return { proof: null, reached };
    }
  }
  async function verifyRelayIdentity(wssUrl) {
    return (await verifyRelayIdentityDetailed(wssUrl)).proof;
  }

  // src/relay-net.src.js
  var RELAY_NET_D = "trinityone/relay-net";
  var SHARED_RELAY_KEYS = Object.freeze([
    "6a4267558c9990d0391b3472bac9735d33a5e99b5c7cb0e49bdece7ea6b770f2"
  ]);
  var SHARED_RELAY_HINTS = Object.freeze([
    "wss://app.trinityone.church/relay"
    // 2026-11-10 (D0): the ts.net path to this same box is a RETIRED, permanently-dead Tailscale route.
    // Removed as a default ADDRESS only — the box's identity key stays in SHARED_RELAY_KEYS below, so a8
    // (and the box at any address) is still admitted on proof, and root-3 matches by KEY not URL. Keeping a
    // dead default address made the relay-list read permanently "uncovered" and deadlocked every removal.
  ]);
  var CANONICAL_RELAY_PUBS = Object.freeze(
    Object.fromEntries(SHARED_RELAY_HINTS.map((u) => [u, SHARED_RELAY_KEYS]))
  );
  function _relayKey(url) {
    try {
      return relayAddrKey(String(url || ""));
    } catch {
      return String(url || "");
    }
  }
  var _isHex64 = (s) => /^[0-9a-f]{64}$/.test(String(s || "").toLowerCase());
  function isSharedAddress(url, pins) {
    const map = pins || CANONICAL_RELAY_PUBS;
    const want = _relayKey(url);
    if (!want) return false;
    for (const k of Object.keys(map)) if (_relayKey(k) === want) return true;
    return false;
  }
  function sharedRelayKeys(pins) {
    const map = pins || CANONICAL_RELAY_PUBS;
    const out = [];
    for (const v of Object.values(map)) for (const p of v || []) {
      const h = String(p).toLowerCase();
      if (_isHex64(h) && !out.includes(h)) out.push(h);
    }
    return out;
  }
  function canonicalPinsFor(url, pins) {
    const map = pins || CANONICAL_RELAY_PUBS;
    const want = _relayKey(url);
    if (!want) return [];
    for (const k of Object.keys(map)) {
      if (_relayKey(k) === want) return (map[k] || []).map((p) => String(p).toLowerCase()).filter(_isHex64);
    }
    return [];
  }
  function parseRelayNet(content) {
    let arr = content;
    if (typeof arr === "string") {
      try {
        arr = JSON.parse(arr || "[]");
      } catch {
        return [];
      }
    }
    if (!Array.isArray(arr)) return [];
    const out = [], seen = /* @__PURE__ */ new Set();
    for (const e of arr) {
      if (!e || typeof e !== "object") continue;
      const pubkey = String(e.pubkey || "").toLowerCase();
      if (!_isHex64(pubkey) || seen.has(pubkey)) continue;
      seen.add(pubkey);
      const entry = { pubkey, alwaysOn: e.alwaysOn !== false, url: typeof e.url === "string" ? e.url : "" };
      if (typeof e.name === "string" && /^[a-z0-9][a-z0-9-]{0,62}$/.test(e.name)) entry.name = e.name;
      out.push(entry);
    }
    return out;
  }
  function _originKey(httpUrl) {
    let s = String(httpUrl || "").trim().toLowerCase().replace(/\/+$/, "");
    if (!/^https?:\/\/[^/]+$/.test(s)) return "";
    return s.replace(/^(https:\/\/[^/:]+):443$/, "$1").replace(/^(http:\/\/[^/:]+):80$/, "$1");
  }
  function sameOriginRelay(url, origin) {
    const a = _originKey(relayHttpBase(url));
    const b = _originKey(origin);
    return !!a && !!b && a === b;
  }
  async function proveRelay(cp, url, deps) {
    const d = deps || {};
    const no = { root: "", pub: "" };
    if (!url) return no;
    let proof = null;
    try {
      proof = await (d.verify || verifyRelayIdentity)(url);
    } catch {
      proof = null;
    }
    const provenPub = String(proof && proof.relayPub || "").toLowerCase();
    if (!_isHex64(provenPub)) return no;
    if (isSharedAddress(url, d.pins) && !sharedRelayKeys(d.pins).includes(provenPub)) return { root: "", pub: provenPub };
    if (canonicalPinsFor(url, d.pins).includes(provenPub)) return { root: "canonical", pub: provenPub };
    if (sameOriginRelay(url, d.origin)) return { root: "origin", pub: provenPub };
    let entries = null;
    try {
      entries = d.netEntries ? await d.netEntries(cp) : null;
    } catch {
      entries = null;
    }
    if (Array.isArray(entries) && entries.some((e) => e && String(e.pubkey || "").toLowerCase() === provenPub)) return { root: "church", pub: provenPub };
    return { root: "software", pub: provenPub };
  }
  async function isNetworkRelay(cp, url, deps) {
    return !!(await proveRelay(cp, url, deps)).root;
  }
  var VERIFIED_KEY = "trinityone.relays.verified";
  var VERIFIED_TTL_SEC = 30 * 24 * 3600;
  var VERIFIED_REFRESH_SEC = 6 * 3600;
  var VERIFY_RETRY_SEC = 60;
  function readVerified(store) {
    const out = /* @__PURE__ */ new Map();
    let raw = null;
    try {
      raw = store && store.getItem ? store.getItem(VERIFIED_KEY) : null;
    } catch {
      raw = null;
    }
    let obj = null;
    try {
      obj = JSON.parse(raw || "{}");
    } catch {
      return out;
    }
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) return out;
    for (const [k, v] of Object.entries(obj)) {
      if (!v || typeof v !== "object") continue;
      const pub2 = String(v.pub || "").toLowerCase();
      if (!_isHex64(pub2)) continue;
      const until = Number(v.until) || 0, at = Number(v.at) || 0;
      const cp = _isHex64(v.cp) ? String(v.cp).toLowerCase() : "";
      const cps = {};
      if (v.cps && typeof v.cps === "object" && !Array.isArray(v.cps)) {
        for (const [s, w] of Object.entries(v.cps)) {
          if (!w || typeof w !== "object" || s && !_isHex64(s)) continue;
          cps[s.toLowerCase()] = { at: Number(w.at) || 0, until: Number(w.until) || 0 };
        }
      }
      if (!Object.keys(cps).length) cps[cp] = { at, until };
      out.set(_relayKey(k), { pub: pub2, cp, at, until, cps });
    }
    return out;
  }
  function writeVerified(store, map) {
    try {
      if (!store || !store.setItem) return;
      const obj = {};
      for (const [k, v] of map) obj[k] = { pub: v.pub, cp: v.cp, at: v.at, until: v.until, cps: _scopesOf(v) };
      store.setItem(VERIFIED_KEY, JSON.stringify(obj));
    } catch {
    }
  }
  function admitCached(map, url, cp, nowSec) {
    const e = map.get(_relayKey(url));
    if (!e || !(e.until > nowSec)) return false;
    return !!_admittingScope(e, cp, nowSec);
  }
  function _scopesOf(e) {
    if (e && e.cps && typeof e.cps === "object") return e.cps;
    return { [e && e.cp || ""]: { at: e && e.at || 0, until: e && e.until || 0 } };
  }
  function _admittingScope(e, cp, nowSec) {
    const s = _scopesOf(e);
    const live = (k) => Object.prototype.hasOwnProperty.call(s, k) && s[k] && s[k].until > nowSec ? s[k] : null;
    if (live("")) return live("");
    if (!cp) {
      for (const k of Object.keys(s)) if (live(k)) return live(k);
      return null;
    }
    return live(String(cp).toLowerCase());
  }
  function rememberVerified(map, url, pub2, cp, nowSec) {
    const k = _relayKey(url);
    if (!k || !_isHex64(pub2)) return;
    const p = String(pub2).toLowerCase(), scope = _isHex64(cp) ? String(cp).toLowerCase() : "";
    const had = map.get(k), cps = {};
    if (had && had.pub === p) {
      for (const [s, w] of Object.entries(_scopesOf(had))) if (w && w.until > nowSec) cps[s] = w;
    }
    cps[scope] = { at: nowSec, until: nowSec + VERIFIED_TTL_SEC };
    const until = Math.max(...Object.values(cps).map((w) => w.until));
    map.set(k, { pub: p, cp: scope, at: nowSec, until, cps });
  }
  function createRelayGate(deps) {
    const d = deps || {};
    const nowSec = () => d.now ? d.now() : Math.floor(Date.now() / 1e3);
    const map = readVerified(d.store);
    const inflight = /* @__PURE__ */ new Map();
    const attempted = /* @__PURE__ */ new Map();
    const changed = () => {
      try {
        if (d.onChange) d.onChange();
      } catch {
      }
    };
    function origin() {
      try {
        return typeof d.origin === "function" ? d.origin() : d.origin || "";
      } catch {
        return "";
      }
    }
    async function prove(url, cp) {
      const k = _relayKey(url);
      let res = { root: "", pub: "" };
      try {
        res = await proveRelay(cp, url, { verify: d.verify, netEntries: d.netEntries, origin: origin(), pins: d.pins });
      } catch {
      }
      const had = map.get(k);
      if (res.root) {
        const scope = res.root === "church" ? String(cp || "").toLowerCase() : "";
        if (res.root === "church" && !_isHex64(scope)) {
          attempted.set(k, nowSec());
          return false;
        }
        const before = had && had.pub === res.pub ? _scopesOf(had)[scope] : null;
        rememberVerified(map, url, res.pub, scope, nowSec());
        writeVerified(d.store, map);
        if (!before || !(before.until > nowSec())) changed();
        return true;
      }
      attempted.set(k, nowSec());
      if (had && res.pub && res.pub !== had.pub) {
        map.delete(k);
        writeVerified(d.store, map);
        changed();
      }
      return false;
    }
    function start(url, cp) {
      const k = _relayKey(url);
      const running = inflight.get(k);
      if (running) return running;
      const p = Promise.resolve().then(() => prove(url, cp)).catch(() => false).then((v) => {
        inflight.delete(k);
        return v;
      });
      inflight.set(k, p);
      return p;
    }
    function schedule(url, cp) {
      const k = _relayKey(url);
      if (!k || inflight.has(k)) return;
      const last = attempted.get(k) || 0;
      if (last && nowSec() - last < VERIFY_RETRY_SEC) return;
      attempted.set(k, nowSec());
      start(url, cp);
    }
    return {
      // THE SYNCHRONOUS FILTER. Cache only. Anything it cannot admit is scheduled, never awaited.
      admit(list, cp) {
        const t = nowSec(), out = [];
        for (const u of Array.isArray(list) ? list : []) {
          if (!u) continue;
          const e = map.get(_relayKey(u));
          if (admitCached(map, u, cp, t)) {
            out.push(u);
            const w = _admittingScope(e, cp, t) || e;
            if (!w.at || t - w.at > VERIFIED_REFRESH_SEC) schedule(u, cp);
          } else schedule(u, cp);
        }
        return out;
      },
      // Ask about ONE address without opening anything — what a relay panel needs to say "connected" or
      // "not yet proved" honestly.
      admits(url, cp) {
        return admitCached(map, url, cp, nowSec());
      },
      // THE KEY THIS ADDRESS PROVED, if it is admitted for `cp` right now; '' otherwise. Cache only, nothing
      // opened. For a caller that must match an admitted address against the keys a church has SIGNED
      // (RELAY-ADMISSION trap 2: the key, never the URL) — the member's publishSetFor, which routes a church's
      // writes to the boxes its own relay-net document names.
      provedKey(url, cp) {
        if (!admitCached(map, url, cp, nowSec())) return "";
        const e = map.get(_relayKey(url));
        return e && _isHex64(e.pub) ? String(e.pub).toLowerCase() : "";
      },
      // Prove a whole list NOW, awaited. For the moments where waiting is right: the list just changed, or the
      // app has just booted and would rather spend a second than start with an empty publish set.
      async refresh(list, cp) {
        const seen = /* @__PURE__ */ new Set(), waiting = [];
        for (const u of Array.isArray(list) ? list : []) {
          const k = _relayKey(u);
          if (!u || seen.has(k)) continue;
          seen.add(k);
          attempted.set(k, nowSec());
          waiting.push(start(u, cp));
        }
        try {
          await Promise.all(waiting);
        } catch {
        }
        return this.admit(list, cp);
      },
      // What the gate would drop, so a screen can name the address and say why rather than losing it silently.
      dropped(list, cp) {
        const t = nowSec();
        return (Array.isArray(list) ? list : []).filter((u) => u && !admitCached(map, u, cp, t));
      },
      // THE ADDRESSES THIS GATE HAS NO VERDICT ON YET: not admitted, and either never tried or with a proof still running.
      // A failed proof IS a verdict (the box was asked and did not prove), so a down relay does not hold anything for ever.
      // READER: the name key's FIRST mint (_nameKeyMintBlockers, src/steward.src.js) — a relay not yet proved may be the
      // one that holds the church's key, and "nobody has a key" decided before it was asked is a guess.
      unsettled(list, cp) {
        const t = nowSec();
        return (Array.isArray(list) ? list : []).filter((u) => {
          if (!u || admitCached(map, u, cp, t)) return false;
          const k = _relayKey(u);
          return inflight.has(k) || !attempted.has(k);
        });
      },
      // Resolves once every proof running for these addresses has finished (starting any not yet tried). Never rejects.
      async whenSettled(list, cp) {
        try {
          this.admit(list, cp);
        } catch {
        }
        const ps = (Array.isArray(list) ? list : []).map((u) => inflight.get(_relayKey(u))).filter(Boolean);
        try {
          await Promise.all(ps);
        } catch {
        }
      },
      forget(url) {
        const k = _relayKey(url);
        if (map.delete(k)) {
          writeVerified(d.store, map);
          changed();
        }
      },
      // FORGET ONE CHURCH'S PROOF OF THIS ADDRESS, and only that church's. A box the church stopped signing must not stay
      // admitted for it for the rest of the 30-day cache, but another church's proof of the same machine is untouched.
      // The church-independent scope ('': canonical / same-origin) is NEVER removed here: that proof does not belong to a
      // church, so a revoked box that was admitted under it stays admitted, and the caller is told by the return value.
      // Returns true when a scope was removed.
      forgetScope(url, cp) {
        const k = _relayKey(url), sc = _isHex64(cp) ? String(cp).toLowerCase() : "";
        if (!k || !sc) return false;
        const e = map.get(k);
        if (!e) return false;
        const cps = { ..._scopesOf(e) };
        if (!Object.prototype.hasOwnProperty.call(cps, sc)) return false;
        delete cps[sc];
        const rest = Object.values(cps);
        if (!rest.length) map.delete(k);
        else {
          const until = Math.max(...rest.map((w) => w.until || 0));
          map.set(k, { ...e, cp: Object.keys(cps)[0], until, cps });
        }
        writeVerified(d.store, map);
        changed();
        return true;
      },
      _map: map
    };
  }

  // node_modules/@noble/ciphers/utils.js
  function isBytes2(a) {
    return a instanceof Uint8Array || ArrayBuffer.isView(a) && a.constructor.name === "Uint8Array";
  }
  function abool2(b) {
    if (typeof b !== "boolean")
      throw new Error(`boolean expected, not ${b}`);
  }
  function anumber2(n) {
    if (!Number.isSafeInteger(n) || n < 0)
      throw new Error("positive integer expected, got " + n);
  }
  function abytes2(value, length, title = "") {
    const bytes = isBytes2(value);
    const len = value?.length;
    const needsLen = length !== void 0;
    if (!bytes || needsLen && len !== length) {
      const prefix = title && `"${title}" `;
      const ofLen = needsLen ? ` of length ${length}` : "";
      const got = bytes ? `length=${len}` : `type=${typeof value}`;
      throw new Error(prefix + "expected Uint8Array" + ofLen + ", got " + got);
    }
    return value;
  }
  function aexists2(instance, checkFinished = true) {
    if (instance.destroyed)
      throw new Error("Hash instance has been destroyed");
    if (checkFinished && instance.finished)
      throw new Error("Hash#digest() has already been called");
  }
  function aoutput2(out, instance) {
    abytes2(out, void 0, "output");
    const min = instance.outputLen;
    if (out.length < min) {
      throw new Error("digestInto() expects output buffer of length at least " + min);
    }
  }
  function u32(arr) {
    return new Uint32Array(arr.buffer, arr.byteOffset, Math.floor(arr.byteLength / 4));
  }
  function clean2(...arrays) {
    for (let i3 = 0; i3 < arrays.length; i3++) {
      arrays[i3].fill(0);
    }
  }
  function createView2(arr) {
    return new DataView(arr.buffer, arr.byteOffset, arr.byteLength);
  }
  var isLE = /* @__PURE__ */ (() => new Uint8Array(new Uint32Array([287454020]).buffer)[0] === 68)();
  function overlapBytes(a, b) {
    return a.buffer === b.buffer && // best we can do, may fail with an obscure Proxy
    a.byteOffset < b.byteOffset + b.byteLength && // a starts before b end
    b.byteOffset < a.byteOffset + a.byteLength;
  }
  function complexOverlapBytes(input, output) {
    if (overlapBytes(input, output) && input.byteOffset < output.byteOffset)
      throw new Error("complex overlap of input and output is not supported");
  }
  function checkOpts2(defaults, opts) {
    if (opts == null || typeof opts !== "object")
      throw new Error("options must be defined");
    const merged = Object.assign(defaults, opts);
    return merged;
  }
  function equalBytes(a, b) {
    if (a.length !== b.length)
      return false;
    let diff = 0;
    for (let i3 = 0; i3 < a.length; i3++)
      diff |= a[i3] ^ b[i3];
    return diff === 0;
  }
  var wrapCipher = /* @__NO_SIDE_EFFECTS__ */ (params, constructor) => {
    function wrappedCipher(key, ...args) {
      abytes2(key, void 0, "key");
      if (!isLE)
        throw new Error("Non little-endian hardware is not yet supported");
      if (params.nonceLength !== void 0) {
        const nonce = args[0];
        abytes2(nonce, params.varSizeNonce ? void 0 : params.nonceLength, "nonce");
      }
      const tagl = params.tagLength;
      if (tagl && args[1] !== void 0)
        abytes2(args[1], void 0, "AAD");
      const cipher = constructor(key, ...args);
      const checkOutput = (fnLength, output) => {
        if (output !== void 0) {
          if (fnLength !== 2)
            throw new Error("cipher output not supported");
          abytes2(output, void 0, "output");
        }
      };
      let called = false;
      const wrCipher = {
        encrypt(data, output) {
          if (called)
            throw new Error("cannot encrypt() twice with same key + nonce");
          called = true;
          abytes2(data);
          checkOutput(cipher.encrypt.length, output);
          return cipher.encrypt(data, output);
        },
        decrypt(data, output) {
          abytes2(data);
          if (tagl && data.length < tagl)
            throw new Error('"ciphertext" expected length bigger than tagLength=' + tagl);
          checkOutput(cipher.decrypt.length, output);
          return cipher.decrypt(data, output);
        }
      };
      return wrCipher;
    }
    Object.assign(wrappedCipher, params);
    return wrappedCipher;
  };
  function getOutput(expectedLength, out, onlyAligned = true) {
    if (out === void 0)
      return new Uint8Array(expectedLength);
    if (out.length !== expectedLength)
      throw new Error('"output" expected Uint8Array of length ' + expectedLength + ", got: " + out.length);
    if (onlyAligned && !isAligned32(out))
      throw new Error("invalid output, must be aligned");
    return out;
  }
  function u64Lengths(dataLength, aadLength, isLE2) {
    abool2(isLE2);
    const num2 = new Uint8Array(16);
    const view = createView2(num2);
    view.setBigUint64(0, BigInt(aadLength), isLE2);
    view.setBigUint64(8, BigInt(dataLength), isLE2);
    return num2;
  }
  function isAligned32(bytes) {
    return bytes.byteOffset % 4 === 0;
  }
  function copyBytes2(bytes) {
    return Uint8Array.from(bytes);
  }

  // node_modules/@noble/ciphers/_arx.js
  var encodeStr = (str) => Uint8Array.from(str.split(""), (c) => c.charCodeAt(0));
  var sigma16 = encodeStr("expand 16-byte k");
  var sigma32 = encodeStr("expand 32-byte k");
  var sigma16_32 = u32(sigma16);
  var sigma32_32 = u32(sigma32);
  function rotl2(a, b) {
    return a << b | a >>> 32 - b;
  }
  function isAligned322(b) {
    return b.byteOffset % 4 === 0;
  }
  var BLOCK_LEN = 64;
  var BLOCK_LEN32 = 16;
  var MAX_COUNTER = 2 ** 32 - 1;
  var U32_EMPTY = Uint32Array.of();
  function runCipher(core, sigma, key, nonce, data, output, counter, rounds) {
    const len = data.length;
    const block = new Uint8Array(BLOCK_LEN);
    const b32 = u32(block);
    const isAligned = isAligned322(data) && isAligned322(output);
    const d32 = isAligned ? u32(data) : U32_EMPTY;
    const o32 = isAligned ? u32(output) : U32_EMPTY;
    for (let pos = 0; pos < len; counter++) {
      core(sigma, key, nonce, b32, counter, rounds);
      if (counter >= MAX_COUNTER)
        throw new Error("arx: counter overflow");
      const take = Math.min(BLOCK_LEN, len - pos);
      if (isAligned && take === BLOCK_LEN) {
        const pos32 = pos / 4;
        if (pos % 4 !== 0)
          throw new Error("arx: invalid block position");
        for (let j = 0, posj; j < BLOCK_LEN32; j++) {
          posj = pos32 + j;
          o32[posj] = d32[posj] ^ b32[j];
        }
        pos += BLOCK_LEN;
        continue;
      }
      for (let j = 0, posj; j < take; j++) {
        posj = pos + j;
        output[posj] = data[posj] ^ block[j];
      }
      pos += take;
    }
  }
  function createCipher(core, opts) {
    const { allowShortKeys, extendNonceFn, counterLength, counterRight, rounds } = checkOpts2({ allowShortKeys: false, counterLength: 8, counterRight: false, rounds: 20 }, opts);
    if (typeof core !== "function")
      throw new Error("core must be a function");
    anumber2(counterLength);
    anumber2(rounds);
    abool2(counterRight);
    abool2(allowShortKeys);
    return (key, nonce, data, output, counter = 0) => {
      abytes2(key, void 0, "key");
      abytes2(nonce, void 0, "nonce");
      abytes2(data, void 0, "data");
      const len = data.length;
      if (output === void 0)
        output = new Uint8Array(len);
      abytes2(output, void 0, "output");
      anumber2(counter);
      if (counter < 0 || counter >= MAX_COUNTER)
        throw new Error("arx: counter overflow");
      if (output.length < len)
        throw new Error(`arx: output (${output.length}) is shorter than data (${len})`);
      const toClean = [];
      let l = key.length;
      let k;
      let sigma;
      if (l === 32) {
        toClean.push(k = copyBytes2(key));
        sigma = sigma32_32;
      } else if (l === 16 && allowShortKeys) {
        k = new Uint8Array(32);
        k.set(key);
        k.set(key, 16);
        sigma = sigma16_32;
        toClean.push(k);
      } else {
        abytes2(key, 32, "arx key");
        throw new Error("invalid key size");
      }
      if (!isAligned322(nonce))
        toClean.push(nonce = copyBytes2(nonce));
      const k32 = u32(k);
      if (extendNonceFn) {
        if (nonce.length !== 24)
          throw new Error(`arx: extended nonce must be 24 bytes`);
        extendNonceFn(sigma, k32, u32(nonce.subarray(0, 16)), k32);
        nonce = nonce.subarray(16);
      }
      const nonceNcLen = 16 - counterLength;
      if (nonceNcLen !== nonce.length)
        throw new Error(`arx: nonce must be ${nonceNcLen} or 16 bytes`);
      if (nonceNcLen !== 12) {
        const nc = new Uint8Array(12);
        nc.set(nonce, counterRight ? 0 : 12 - nonce.length);
        nonce = nc;
        toClean.push(nonce);
      }
      const n32 = u32(nonce);
      runCipher(core, sigma, k32, n32, data, output, counter, rounds);
      clean2(...toClean);
      return output;
    };
  }

  // node_modules/@noble/ciphers/_poly1305.js
  function u8to16(a, i3) {
    return a[i3++] & 255 | (a[i3++] & 255) << 8;
  }
  var Poly1305 = class {
    // Can be speed-up using BigUint64Array, at the cost of complexity
    constructor(key) {
      __publicField(this, "blockLen", 16);
      __publicField(this, "outputLen", 16);
      __publicField(this, "buffer", new Uint8Array(16));
      __publicField(this, "r", new Uint16Array(10));
      // Allocating 1 array with .subarray() here is slower than 3
      __publicField(this, "h", new Uint16Array(10));
      __publicField(this, "pad", new Uint16Array(8));
      __publicField(this, "pos", 0);
      __publicField(this, "finished", false);
      key = copyBytes2(abytes2(key, 32, "key"));
      const t0 = u8to16(key, 0);
      const t1 = u8to16(key, 2);
      const t2 = u8to16(key, 4);
      const t3 = u8to16(key, 6);
      const t4 = u8to16(key, 8);
      const t5 = u8to16(key, 10);
      const t6 = u8to16(key, 12);
      const t7 = u8to16(key, 14);
      this.r[0] = t0 & 8191;
      this.r[1] = (t0 >>> 13 | t1 << 3) & 8191;
      this.r[2] = (t1 >>> 10 | t2 << 6) & 7939;
      this.r[3] = (t2 >>> 7 | t3 << 9) & 8191;
      this.r[4] = (t3 >>> 4 | t4 << 12) & 255;
      this.r[5] = t4 >>> 1 & 8190;
      this.r[6] = (t4 >>> 14 | t5 << 2) & 8191;
      this.r[7] = (t5 >>> 11 | t6 << 5) & 8065;
      this.r[8] = (t6 >>> 8 | t7 << 8) & 8191;
      this.r[9] = t7 >>> 5 & 127;
      for (let i3 = 0; i3 < 8; i3++)
        this.pad[i3] = u8to16(key, 16 + 2 * i3);
    }
    process(data, offset, isLast = false) {
      const hibit = isLast ? 0 : 1 << 11;
      const { h, r } = this;
      const r0 = r[0];
      const r1 = r[1];
      const r2 = r[2];
      const r3 = r[3];
      const r4 = r[4];
      const r5 = r[5];
      const r6 = r[6];
      const r7 = r[7];
      const r8 = r[8];
      const r9 = r[9];
      const t0 = u8to16(data, offset + 0);
      const t1 = u8to16(data, offset + 2);
      const t2 = u8to16(data, offset + 4);
      const t3 = u8to16(data, offset + 6);
      const t4 = u8to16(data, offset + 8);
      const t5 = u8to16(data, offset + 10);
      const t6 = u8to16(data, offset + 12);
      const t7 = u8to16(data, offset + 14);
      let h0 = h[0] + (t0 & 8191);
      let h1 = h[1] + ((t0 >>> 13 | t1 << 3) & 8191);
      let h2 = h[2] + ((t1 >>> 10 | t2 << 6) & 8191);
      let h3 = h[3] + ((t2 >>> 7 | t3 << 9) & 8191);
      let h4 = h[4] + ((t3 >>> 4 | t4 << 12) & 8191);
      let h5 = h[5] + (t4 >>> 1 & 8191);
      let h6 = h[6] + ((t4 >>> 14 | t5 << 2) & 8191);
      let h7 = h[7] + ((t5 >>> 11 | t6 << 5) & 8191);
      let h8 = h[8] + ((t6 >>> 8 | t7 << 8) & 8191);
      let h9 = h[9] + (t7 >>> 5 | hibit);
      let c = 0;
      let d0 = c + h0 * r0 + h1 * (5 * r9) + h2 * (5 * r8) + h3 * (5 * r7) + h4 * (5 * r6);
      c = d0 >>> 13;
      d0 &= 8191;
      d0 += h5 * (5 * r5) + h6 * (5 * r4) + h7 * (5 * r3) + h8 * (5 * r2) + h9 * (5 * r1);
      c += d0 >>> 13;
      d0 &= 8191;
      let d1 = c + h0 * r1 + h1 * r0 + h2 * (5 * r9) + h3 * (5 * r8) + h4 * (5 * r7);
      c = d1 >>> 13;
      d1 &= 8191;
      d1 += h5 * (5 * r6) + h6 * (5 * r5) + h7 * (5 * r4) + h8 * (5 * r3) + h9 * (5 * r2);
      c += d1 >>> 13;
      d1 &= 8191;
      let d2 = c + h0 * r2 + h1 * r1 + h2 * r0 + h3 * (5 * r9) + h4 * (5 * r8);
      c = d2 >>> 13;
      d2 &= 8191;
      d2 += h5 * (5 * r7) + h6 * (5 * r6) + h7 * (5 * r5) + h8 * (5 * r4) + h9 * (5 * r3);
      c += d2 >>> 13;
      d2 &= 8191;
      let d3 = c + h0 * r3 + h1 * r2 + h2 * r1 + h3 * r0 + h4 * (5 * r9);
      c = d3 >>> 13;
      d3 &= 8191;
      d3 += h5 * (5 * r8) + h6 * (5 * r7) + h7 * (5 * r6) + h8 * (5 * r5) + h9 * (5 * r4);
      c += d3 >>> 13;
      d3 &= 8191;
      let d4 = c + h0 * r4 + h1 * r3 + h2 * r2 + h3 * r1 + h4 * r0;
      c = d4 >>> 13;
      d4 &= 8191;
      d4 += h5 * (5 * r9) + h6 * (5 * r8) + h7 * (5 * r7) + h8 * (5 * r6) + h9 * (5 * r5);
      c += d4 >>> 13;
      d4 &= 8191;
      let d5 = c + h0 * r5 + h1 * r4 + h2 * r3 + h3 * r2 + h4 * r1;
      c = d5 >>> 13;
      d5 &= 8191;
      d5 += h5 * r0 + h6 * (5 * r9) + h7 * (5 * r8) + h8 * (5 * r7) + h9 * (5 * r6);
      c += d5 >>> 13;
      d5 &= 8191;
      let d6 = c + h0 * r6 + h1 * r5 + h2 * r4 + h3 * r3 + h4 * r2;
      c = d6 >>> 13;
      d6 &= 8191;
      d6 += h5 * r1 + h6 * r0 + h7 * (5 * r9) + h8 * (5 * r8) + h9 * (5 * r7);
      c += d6 >>> 13;
      d6 &= 8191;
      let d7 = c + h0 * r7 + h1 * r6 + h2 * r5 + h3 * r4 + h4 * r3;
      c = d7 >>> 13;
      d7 &= 8191;
      d7 += h5 * r2 + h6 * r1 + h7 * r0 + h8 * (5 * r9) + h9 * (5 * r8);
      c += d7 >>> 13;
      d7 &= 8191;
      let d8 = c + h0 * r8 + h1 * r7 + h2 * r6 + h3 * r5 + h4 * r4;
      c = d8 >>> 13;
      d8 &= 8191;
      d8 += h5 * r3 + h6 * r2 + h7 * r1 + h8 * r0 + h9 * (5 * r9);
      c += d8 >>> 13;
      d8 &= 8191;
      let d9 = c + h0 * r9 + h1 * r8 + h2 * r7 + h3 * r6 + h4 * r5;
      c = d9 >>> 13;
      d9 &= 8191;
      d9 += h5 * r4 + h6 * r3 + h7 * r2 + h8 * r1 + h9 * r0;
      c += d9 >>> 13;
      d9 &= 8191;
      c = (c << 2) + c | 0;
      c = c + d0 | 0;
      d0 = c & 8191;
      c = c >>> 13;
      d1 += c;
      h[0] = d0;
      h[1] = d1;
      h[2] = d2;
      h[3] = d3;
      h[4] = d4;
      h[5] = d5;
      h[6] = d6;
      h[7] = d7;
      h[8] = d8;
      h[9] = d9;
    }
    finalize() {
      const { h, pad: pad2 } = this;
      const g = new Uint16Array(10);
      let c = h[1] >>> 13;
      h[1] &= 8191;
      for (let i3 = 2; i3 < 10; i3++) {
        h[i3] += c;
        c = h[i3] >>> 13;
        h[i3] &= 8191;
      }
      h[0] += c * 5;
      c = h[0] >>> 13;
      h[0] &= 8191;
      h[1] += c;
      c = h[1] >>> 13;
      h[1] &= 8191;
      h[2] += c;
      g[0] = h[0] + 5;
      c = g[0] >>> 13;
      g[0] &= 8191;
      for (let i3 = 1; i3 < 10; i3++) {
        g[i3] = h[i3] + c;
        c = g[i3] >>> 13;
        g[i3] &= 8191;
      }
      g[9] -= 1 << 13;
      let mask = (c ^ 1) - 1;
      for (let i3 = 0; i3 < 10; i3++)
        g[i3] &= mask;
      mask = ~mask;
      for (let i3 = 0; i3 < 10; i3++)
        h[i3] = h[i3] & mask | g[i3];
      h[0] = (h[0] | h[1] << 13) & 65535;
      h[1] = (h[1] >>> 3 | h[2] << 10) & 65535;
      h[2] = (h[2] >>> 6 | h[3] << 7) & 65535;
      h[3] = (h[3] >>> 9 | h[4] << 4) & 65535;
      h[4] = (h[4] >>> 12 | h[5] << 1 | h[6] << 14) & 65535;
      h[5] = (h[6] >>> 2 | h[7] << 11) & 65535;
      h[6] = (h[7] >>> 5 | h[8] << 8) & 65535;
      h[7] = (h[8] >>> 8 | h[9] << 5) & 65535;
      let f = h[0] + pad2[0];
      h[0] = f & 65535;
      for (let i3 = 1; i3 < 8; i3++) {
        f = (h[i3] + pad2[i3] | 0) + (f >>> 16) | 0;
        h[i3] = f & 65535;
      }
      clean2(g);
    }
    update(data) {
      aexists2(this);
      abytes2(data);
      data = copyBytes2(data);
      const { buffer, blockLen } = this;
      const len = data.length;
      for (let pos = 0; pos < len; ) {
        const take = Math.min(blockLen - this.pos, len - pos);
        if (take === blockLen) {
          for (; blockLen <= len - pos; pos += blockLen)
            this.process(data, pos);
          continue;
        }
        buffer.set(data.subarray(pos, pos + take), this.pos);
        this.pos += take;
        pos += take;
        if (this.pos === blockLen) {
          this.process(buffer, 0, false);
          this.pos = 0;
        }
      }
      return this;
    }
    destroy() {
      clean2(this.h, this.r, this.buffer, this.pad);
    }
    digestInto(out) {
      aexists2(this);
      aoutput2(out, this);
      this.finished = true;
      const { buffer, h } = this;
      let { pos } = this;
      if (pos) {
        buffer[pos++] = 1;
        for (; pos < 16; pos++)
          buffer[pos] = 0;
        this.process(buffer, 0, true);
      }
      this.finalize();
      let opos = 0;
      for (let i3 = 0; i3 < 8; i3++) {
        out[opos++] = h[i3] >>> 0;
        out[opos++] = h[i3] >>> 8;
      }
      return out;
    }
    digest() {
      const { buffer, outputLen } = this;
      this.digestInto(buffer);
      const res = buffer.slice(0, outputLen);
      this.destroy();
      return res;
    }
  };
  function wrapConstructorWithKey(hashCons) {
    const hashC = (msg, key) => hashCons(key).update(msg).digest();
    const tmp = hashCons(new Uint8Array(32));
    hashC.outputLen = tmp.outputLen;
    hashC.blockLen = tmp.blockLen;
    hashC.create = (key) => hashCons(key);
    return hashC;
  }
  var poly1305 = /* @__PURE__ */ (() => wrapConstructorWithKey((key) => new Poly1305(key)))();

  // node_modules/@noble/ciphers/chacha.js
  function chachaCore(s, k, n, out, cnt, rounds = 20) {
    let y00 = s[0], y01 = s[1], y02 = s[2], y03 = s[3], y04 = k[0], y05 = k[1], y06 = k[2], y07 = k[3], y08 = k[4], y09 = k[5], y10 = k[6], y11 = k[7], y12 = cnt, y13 = n[0], y14 = n[1], y15 = n[2];
    let x00 = y00, x01 = y01, x02 = y02, x03 = y03, x04 = y04, x05 = y05, x06 = y06, x07 = y07, x08 = y08, x09 = y09, x10 = y10, x11 = y11, x12 = y12, x13 = y13, x14 = y14, x15 = y15;
    for (let r = 0; r < rounds; r += 2) {
      x00 = x00 + x04 | 0;
      x12 = rotl2(x12 ^ x00, 16);
      x08 = x08 + x12 | 0;
      x04 = rotl2(x04 ^ x08, 12);
      x00 = x00 + x04 | 0;
      x12 = rotl2(x12 ^ x00, 8);
      x08 = x08 + x12 | 0;
      x04 = rotl2(x04 ^ x08, 7);
      x01 = x01 + x05 | 0;
      x13 = rotl2(x13 ^ x01, 16);
      x09 = x09 + x13 | 0;
      x05 = rotl2(x05 ^ x09, 12);
      x01 = x01 + x05 | 0;
      x13 = rotl2(x13 ^ x01, 8);
      x09 = x09 + x13 | 0;
      x05 = rotl2(x05 ^ x09, 7);
      x02 = x02 + x06 | 0;
      x14 = rotl2(x14 ^ x02, 16);
      x10 = x10 + x14 | 0;
      x06 = rotl2(x06 ^ x10, 12);
      x02 = x02 + x06 | 0;
      x14 = rotl2(x14 ^ x02, 8);
      x10 = x10 + x14 | 0;
      x06 = rotl2(x06 ^ x10, 7);
      x03 = x03 + x07 | 0;
      x15 = rotl2(x15 ^ x03, 16);
      x11 = x11 + x15 | 0;
      x07 = rotl2(x07 ^ x11, 12);
      x03 = x03 + x07 | 0;
      x15 = rotl2(x15 ^ x03, 8);
      x11 = x11 + x15 | 0;
      x07 = rotl2(x07 ^ x11, 7);
      x00 = x00 + x05 | 0;
      x15 = rotl2(x15 ^ x00, 16);
      x10 = x10 + x15 | 0;
      x05 = rotl2(x05 ^ x10, 12);
      x00 = x00 + x05 | 0;
      x15 = rotl2(x15 ^ x00, 8);
      x10 = x10 + x15 | 0;
      x05 = rotl2(x05 ^ x10, 7);
      x01 = x01 + x06 | 0;
      x12 = rotl2(x12 ^ x01, 16);
      x11 = x11 + x12 | 0;
      x06 = rotl2(x06 ^ x11, 12);
      x01 = x01 + x06 | 0;
      x12 = rotl2(x12 ^ x01, 8);
      x11 = x11 + x12 | 0;
      x06 = rotl2(x06 ^ x11, 7);
      x02 = x02 + x07 | 0;
      x13 = rotl2(x13 ^ x02, 16);
      x08 = x08 + x13 | 0;
      x07 = rotl2(x07 ^ x08, 12);
      x02 = x02 + x07 | 0;
      x13 = rotl2(x13 ^ x02, 8);
      x08 = x08 + x13 | 0;
      x07 = rotl2(x07 ^ x08, 7);
      x03 = x03 + x04 | 0;
      x14 = rotl2(x14 ^ x03, 16);
      x09 = x09 + x14 | 0;
      x04 = rotl2(x04 ^ x09, 12);
      x03 = x03 + x04 | 0;
      x14 = rotl2(x14 ^ x03, 8);
      x09 = x09 + x14 | 0;
      x04 = rotl2(x04 ^ x09, 7);
    }
    let oi = 0;
    out[oi++] = y00 + x00 | 0;
    out[oi++] = y01 + x01 | 0;
    out[oi++] = y02 + x02 | 0;
    out[oi++] = y03 + x03 | 0;
    out[oi++] = y04 + x04 | 0;
    out[oi++] = y05 + x05 | 0;
    out[oi++] = y06 + x06 | 0;
    out[oi++] = y07 + x07 | 0;
    out[oi++] = y08 + x08 | 0;
    out[oi++] = y09 + x09 | 0;
    out[oi++] = y10 + x10 | 0;
    out[oi++] = y11 + x11 | 0;
    out[oi++] = y12 + x12 | 0;
    out[oi++] = y13 + x13 | 0;
    out[oi++] = y14 + x14 | 0;
    out[oi++] = y15 + x15 | 0;
  }
  function hchacha(s, k, i3, out) {
    let x00 = s[0], x01 = s[1], x02 = s[2], x03 = s[3], x04 = k[0], x05 = k[1], x06 = k[2], x07 = k[3], x08 = k[4], x09 = k[5], x10 = k[6], x11 = k[7], x12 = i3[0], x13 = i3[1], x14 = i3[2], x15 = i3[3];
    for (let r = 0; r < 20; r += 2) {
      x00 = x00 + x04 | 0;
      x12 = rotl2(x12 ^ x00, 16);
      x08 = x08 + x12 | 0;
      x04 = rotl2(x04 ^ x08, 12);
      x00 = x00 + x04 | 0;
      x12 = rotl2(x12 ^ x00, 8);
      x08 = x08 + x12 | 0;
      x04 = rotl2(x04 ^ x08, 7);
      x01 = x01 + x05 | 0;
      x13 = rotl2(x13 ^ x01, 16);
      x09 = x09 + x13 | 0;
      x05 = rotl2(x05 ^ x09, 12);
      x01 = x01 + x05 | 0;
      x13 = rotl2(x13 ^ x01, 8);
      x09 = x09 + x13 | 0;
      x05 = rotl2(x05 ^ x09, 7);
      x02 = x02 + x06 | 0;
      x14 = rotl2(x14 ^ x02, 16);
      x10 = x10 + x14 | 0;
      x06 = rotl2(x06 ^ x10, 12);
      x02 = x02 + x06 | 0;
      x14 = rotl2(x14 ^ x02, 8);
      x10 = x10 + x14 | 0;
      x06 = rotl2(x06 ^ x10, 7);
      x03 = x03 + x07 | 0;
      x15 = rotl2(x15 ^ x03, 16);
      x11 = x11 + x15 | 0;
      x07 = rotl2(x07 ^ x11, 12);
      x03 = x03 + x07 | 0;
      x15 = rotl2(x15 ^ x03, 8);
      x11 = x11 + x15 | 0;
      x07 = rotl2(x07 ^ x11, 7);
      x00 = x00 + x05 | 0;
      x15 = rotl2(x15 ^ x00, 16);
      x10 = x10 + x15 | 0;
      x05 = rotl2(x05 ^ x10, 12);
      x00 = x00 + x05 | 0;
      x15 = rotl2(x15 ^ x00, 8);
      x10 = x10 + x15 | 0;
      x05 = rotl2(x05 ^ x10, 7);
      x01 = x01 + x06 | 0;
      x12 = rotl2(x12 ^ x01, 16);
      x11 = x11 + x12 | 0;
      x06 = rotl2(x06 ^ x11, 12);
      x01 = x01 + x06 | 0;
      x12 = rotl2(x12 ^ x01, 8);
      x11 = x11 + x12 | 0;
      x06 = rotl2(x06 ^ x11, 7);
      x02 = x02 + x07 | 0;
      x13 = rotl2(x13 ^ x02, 16);
      x08 = x08 + x13 | 0;
      x07 = rotl2(x07 ^ x08, 12);
      x02 = x02 + x07 | 0;
      x13 = rotl2(x13 ^ x02, 8);
      x08 = x08 + x13 | 0;
      x07 = rotl2(x07 ^ x08, 7);
      x03 = x03 + x04 | 0;
      x14 = rotl2(x14 ^ x03, 16);
      x09 = x09 + x14 | 0;
      x04 = rotl2(x04 ^ x09, 12);
      x03 = x03 + x04 | 0;
      x14 = rotl2(x14 ^ x03, 8);
      x09 = x09 + x14 | 0;
      x04 = rotl2(x04 ^ x09, 7);
    }
    let oi = 0;
    out[oi++] = x00;
    out[oi++] = x01;
    out[oi++] = x02;
    out[oi++] = x03;
    out[oi++] = x12;
    out[oi++] = x13;
    out[oi++] = x14;
    out[oi++] = x15;
  }
  var chacha20 = /* @__PURE__ */ createCipher(chachaCore, {
    counterRight: false,
    counterLength: 4,
    allowShortKeys: false
  });
  var xchacha20 = /* @__PURE__ */ createCipher(chachaCore, {
    counterRight: false,
    counterLength: 8,
    extendNonceFn: hchacha,
    allowShortKeys: false
  });
  var ZEROS16 = /* @__PURE__ */ new Uint8Array(16);
  var updatePadded = (h, msg) => {
    h.update(msg);
    const leftover = msg.length % 16;
    if (leftover)
      h.update(ZEROS16.subarray(leftover));
  };
  var ZEROS32 = /* @__PURE__ */ new Uint8Array(32);
  function computeTag(fn, key, nonce, ciphertext, AAD) {
    if (AAD !== void 0)
      abytes2(AAD, void 0, "AAD");
    const authKey = fn(key, nonce, ZEROS32);
    const lengths = u64Lengths(ciphertext.length, AAD ? AAD.length : 0, true);
    const h = poly1305.create(authKey);
    if (AAD)
      updatePadded(h, AAD);
    updatePadded(h, ciphertext);
    h.update(lengths);
    const res = h.digest();
    clean2(authKey, lengths);
    return res;
  }
  var _poly1305_aead = (xorStream) => (key, nonce, AAD) => {
    const tagLength = 16;
    return {
      encrypt(plaintext, output) {
        const plength = plaintext.length;
        output = getOutput(plength + tagLength, output, false);
        output.set(plaintext);
        const oPlain = output.subarray(0, -tagLength);
        xorStream(key, nonce, oPlain, oPlain, 1);
        const tag = computeTag(xorStream, key, nonce, oPlain, AAD);
        output.set(tag, plength);
        clean2(tag);
        return output;
      },
      decrypt(ciphertext, output) {
        output = getOutput(ciphertext.length - tagLength, output, false);
        const data = ciphertext.subarray(0, -tagLength);
        const passedTag = ciphertext.subarray(-tagLength);
        const tag = computeTag(xorStream, key, nonce, data, AAD);
        if (!equalBytes(passedTag, tag))
          throw new Error("invalid tag");
        output.set(ciphertext.subarray(0, -tagLength));
        xorStream(key, nonce, output, output, 1);
        clean2(tag);
        return output;
      }
    };
  };
  var chacha20poly1305 = /* @__PURE__ */ wrapCipher({ blockSize: 64, nonceLength: 12, tagLength: 16 }, _poly1305_aead(chacha20));
  var xchacha20poly1305 = /* @__PURE__ */ wrapCipher({ blockSize: 64, nonceLength: 24, tagLength: 16 }, _poly1305_aead(xchacha20));

  // node_modules/@noble/hashes/hkdf.js
  function extract(hash, ikm, salt) {
    ahash(hash);
    if (salt === void 0)
      salt = new Uint8Array(hash.outputLen);
    return hmac(hash, salt, ikm);
  }
  var HKDF_COUNTER = /* @__PURE__ */ Uint8Array.of(0);
  var EMPTY_BUFFER = /* @__PURE__ */ Uint8Array.of();
  function expand(hash, prk, info, length = 32) {
    ahash(hash);
    anumber(length, "length");
    const olen = hash.outputLen;
    if (length > 255 * olen)
      throw new Error("Length must be <= 255*HashLen");
    const blocks = Math.ceil(length / olen);
    if (info === void 0)
      info = EMPTY_BUFFER;
    else
      abytes(info, void 0, "info");
    const okm = new Uint8Array(blocks * olen);
    const HMAC = hmac.create(hash, prk);
    const HMACTmp = HMAC._cloneInto();
    const T = new Uint8Array(HMAC.outputLen);
    for (let counter = 0; counter < blocks; counter++) {
      HKDF_COUNTER[0] = counter + 1;
      HMACTmp.update(counter === 0 ? EMPTY_BUFFER : T).update(info).update(HKDF_COUNTER).digestInto(T);
      okm.set(T, olen * counter);
      HMAC._cloneInto(HMACTmp);
    }
    HMAC.destroy();
    HMACTmp.destroy();
    clean(T, HKDF_COUNTER);
    return okm.slice(0, length);
  }

  // node_modules/@scure/base/index.js
  function isBytes3(a) {
    return a instanceof Uint8Array || ArrayBuffer.isView(a) && a.constructor.name === "Uint8Array";
  }
  function abytes3(b) {
    if (!isBytes3(b))
      throw new Error("Uint8Array expected");
  }
  function isArrayOf(isString, arr) {
    if (!Array.isArray(arr))
      return false;
    if (arr.length === 0)
      return true;
    if (isString) {
      return arr.every((item) => typeof item === "string");
    } else {
      return arr.every((item) => Number.isSafeInteger(item));
    }
  }
  function afn(input) {
    if (typeof input !== "function")
      throw new Error("function expected");
    return true;
  }
  function astr(label, input) {
    if (typeof input !== "string")
      throw new Error(`${label}: string expected`);
    return true;
  }
  function anumber3(n) {
    if (!Number.isSafeInteger(n))
      throw new Error(`invalid integer: ${n}`);
  }
  function aArr(input) {
    if (!Array.isArray(input))
      throw new Error("array expected");
  }
  function astrArr(label, input) {
    if (!isArrayOf(true, input))
      throw new Error(`${label}: array of strings expected`);
  }
  function anumArr(label, input) {
    if (!isArrayOf(false, input))
      throw new Error(`${label}: array of numbers expected`);
  }
  // @__NO_SIDE_EFFECTS__
  function chain(...args) {
    const id = (a) => a;
    const wrap = (a, b) => (c) => a(b(c));
    const encode = args.map((x) => x.encode).reduceRight(wrap, id);
    const decode2 = args.map((x) => x.decode).reduce(wrap, id);
    return { encode, decode: decode2 };
  }
  // @__NO_SIDE_EFFECTS__
  function alphabet(letters) {
    const lettersA = typeof letters === "string" ? letters.split("") : letters;
    const len = lettersA.length;
    astrArr("alphabet", lettersA);
    const indexes = new Map(lettersA.map((l, i3) => [l, i3]));
    return {
      encode: (digits) => {
        aArr(digits);
        return digits.map((i3) => {
          if (!Number.isSafeInteger(i3) || i3 < 0 || i3 >= len)
            throw new Error(`alphabet.encode: digit index outside alphabet "${i3}". Allowed: ${letters}`);
          return lettersA[i3];
        });
      },
      decode: (input) => {
        aArr(input);
        return input.map((letter) => {
          astr("alphabet.decode", letter);
          const i3 = indexes.get(letter);
          if (i3 === void 0)
            throw new Error(`Unknown letter: "${letter}". Allowed: ${letters}`);
          return i3;
        });
      }
    };
  }
  // @__NO_SIDE_EFFECTS__
  function join(separator = "") {
    astr("join", separator);
    return {
      encode: (from) => {
        astrArr("join.decode", from);
        return from.join(separator);
      },
      decode: (to) => {
        astr("join.decode", to);
        return to.split(separator);
      }
    };
  }
  // @__NO_SIDE_EFFECTS__
  function padding(bits, chr = "=") {
    anumber3(bits);
    astr("padding", chr);
    return {
      encode(data) {
        astrArr("padding.encode", data);
        while (data.length * bits % 8)
          data.push(chr);
        return data;
      },
      decode(input) {
        astrArr("padding.decode", input);
        let end = input.length;
        if (end * bits % 8)
          throw new Error("padding: invalid, string should have whole number of bytes");
        for (; end > 0 && input[end - 1] === chr; end--) {
          const last = end - 1;
          const byte = last * bits;
          if (byte % 8 === 0)
            throw new Error("padding: invalid, string has too much padding");
        }
        return input.slice(0, end);
      }
    };
  }
  function convertRadix(data, from, to) {
    if (from < 2)
      throw new Error(`convertRadix: invalid from=${from}, base cannot be less than 2`);
    if (to < 2)
      throw new Error(`convertRadix: invalid to=${to}, base cannot be less than 2`);
    aArr(data);
    if (!data.length)
      return [];
    let pos = 0;
    const res = [];
    const digits = Array.from(data, (d) => {
      anumber3(d);
      if (d < 0 || d >= from)
        throw new Error(`invalid integer: ${d}`);
      return d;
    });
    const dlen = digits.length;
    while (true) {
      let carry = 0;
      let done = true;
      for (let i3 = pos; i3 < dlen; i3++) {
        const digit = digits[i3];
        const fromCarry = from * carry;
        const digitBase = fromCarry + digit;
        if (!Number.isSafeInteger(digitBase) || fromCarry / from !== carry || digitBase - digit !== fromCarry) {
          throw new Error("convertRadix: carry overflow");
        }
        const div = digitBase / to;
        carry = digitBase % to;
        const rounded = Math.floor(div);
        digits[i3] = rounded;
        if (!Number.isSafeInteger(rounded) || rounded * to + carry !== digitBase)
          throw new Error("convertRadix: carry overflow");
        if (!done)
          continue;
        else if (!rounded)
          pos = i3;
        else
          done = false;
      }
      res.push(carry);
      if (done)
        break;
    }
    for (let i3 = 0; i3 < data.length - 1 && data[i3] === 0; i3++)
      res.push(0);
    return res.reverse();
  }
  var gcd = (a, b) => b === 0 ? a : gcd(b, a % b);
  var radix2carry = /* @__NO_SIDE_EFFECTS__ */ (from, to) => from + (to - gcd(from, to));
  var powers = /* @__PURE__ */ (() => {
    let res = [];
    for (let i3 = 0; i3 < 40; i3++)
      res.push(2 ** i3);
    return res;
  })();
  function convertRadix2(data, from, to, padding2) {
    aArr(data);
    if (from <= 0 || from > 32)
      throw new Error(`convertRadix2: wrong from=${from}`);
    if (to <= 0 || to > 32)
      throw new Error(`convertRadix2: wrong to=${to}`);
    if (/* @__PURE__ */ radix2carry(from, to) > 32) {
      throw new Error(`convertRadix2: carry overflow from=${from} to=${to} carryBits=${/* @__PURE__ */ radix2carry(from, to)}`);
    }
    let carry = 0;
    let pos = 0;
    const max = powers[from];
    const mask = powers[to] - 1;
    const res = [];
    for (const n of data) {
      anumber3(n);
      if (n >= max)
        throw new Error(`convertRadix2: invalid data word=${n} from=${from}`);
      carry = carry << from | n;
      if (pos + from > 32)
        throw new Error(`convertRadix2: carry overflow pos=${pos} from=${from}`);
      pos += from;
      for (; pos >= to; pos -= to)
        res.push((carry >> pos - to & mask) >>> 0);
      const pow = powers[pos];
      if (pow === void 0)
        throw new Error("invalid carry");
      carry &= pow - 1;
    }
    carry = carry << to - pos & mask;
    if (!padding2 && pos >= from)
      throw new Error("Excess padding");
    if (!padding2 && carry > 0)
      throw new Error(`Non-zero padding: ${carry}`);
    if (padding2 && pos > 0)
      res.push(carry >>> 0);
    return res;
  }
  // @__NO_SIDE_EFFECTS__
  function radix(num2) {
    anumber3(num2);
    const _256 = 2 ** 8;
    return {
      encode: (bytes) => {
        if (!isBytes3(bytes))
          throw new Error("radix.encode input should be Uint8Array");
        return convertRadix(Array.from(bytes), _256, num2);
      },
      decode: (digits) => {
        anumArr("radix.decode", digits);
        return Uint8Array.from(convertRadix(digits, num2, _256));
      }
    };
  }
  // @__NO_SIDE_EFFECTS__
  function radix2(bits, revPadding = false) {
    anumber3(bits);
    if (bits <= 0 || bits > 32)
      throw new Error("radix2: bits should be in (0..32]");
    if (/* @__PURE__ */ radix2carry(8, bits) > 32 || /* @__PURE__ */ radix2carry(bits, 8) > 32)
      throw new Error("radix2: carry overflow");
    return {
      encode: (bytes) => {
        if (!isBytes3(bytes))
          throw new Error("radix2.encode input should be Uint8Array");
        return convertRadix2(Array.from(bytes), 8, bits, !revPadding);
      },
      decode: (digits) => {
        anumArr("radix2.decode", digits);
        return Uint8Array.from(convertRadix2(digits, bits, 8, revPadding));
      }
    };
  }
  function unsafeWrapper(fn) {
    afn(fn);
    return function(...args) {
      try {
        return fn.apply(null, args);
      } catch (e) {
      }
    };
  }
  function checksum(len, fn) {
    anumber3(len);
    afn(fn);
    return {
      encode(data) {
        if (!isBytes3(data))
          throw new Error("checksum.encode: input should be Uint8Array");
        const sum = fn(data).slice(0, len);
        const res = new Uint8Array(data.length + len);
        res.set(data);
        res.set(sum, data.length);
        return res;
      },
      decode(data) {
        if (!isBytes3(data))
          throw new Error("checksum.decode: input should be Uint8Array");
        const payload = data.slice(0, -len);
        const oldChecksum = data.slice(-len);
        const newChecksum = fn(payload).slice(0, len);
        for (let i3 = 0; i3 < len; i3++)
          if (newChecksum[i3] !== oldChecksum[i3])
            throw new Error("Invalid checksum");
        return payload;
      }
    };
  }
  var hasBase64Builtin = /* @__PURE__ */ (() => typeof Uint8Array.from([]).toBase64 === "function" && typeof Uint8Array.fromBase64 === "function")();
  var decodeBase64Builtin = (s, isUrl) => {
    astr("base64", s);
    const re = isUrl ? /^[A-Za-z0-9=_-]+$/ : /^[A-Za-z0-9=+/]+$/;
    const alphabet2 = isUrl ? "base64url" : "base64";
    if (s.length > 0 && !re.test(s))
      throw new Error("invalid base64");
    return Uint8Array.fromBase64(s, { alphabet: alphabet2, lastChunkHandling: "strict" });
  };
  var base64 = hasBase64Builtin ? {
    encode(b) {
      abytes3(b);
      return b.toBase64();
    },
    decode(s) {
      return decodeBase64Builtin(s, false);
    }
  } : /* @__PURE__ */ chain(/* @__PURE__ */ radix2(6), /* @__PURE__ */ alphabet("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"), /* @__PURE__ */ padding(6), /* @__PURE__ */ join(""));
  var genBase58 = /* @__NO_SIDE_EFFECTS__ */ (abc) => /* @__PURE__ */ chain(/* @__PURE__ */ radix(58), /* @__PURE__ */ alphabet(abc), /* @__PURE__ */ join(""));
  var base58 = /* @__PURE__ */ genBase58("123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz");
  var createBase58check = (sha2562) => /* @__PURE__ */ chain(checksum(4, (data) => sha2562(sha2562(data))), base58);
  var BECH_ALPHABET = /* @__PURE__ */ chain(/* @__PURE__ */ alphabet("qpzry9x8gf2tvdw0s3jn54khce6mua7l"), /* @__PURE__ */ join(""));
  var POLYMOD_GENERATORS = [996825010, 642813549, 513874426, 1027748829, 705979059];
  function bech32Polymod(pre) {
    const b = pre >> 25;
    let chk = (pre & 33554431) << 5;
    for (let i3 = 0; i3 < POLYMOD_GENERATORS.length; i3++) {
      if ((b >> i3 & 1) === 1)
        chk ^= POLYMOD_GENERATORS[i3];
    }
    return chk;
  }
  function bechChecksum(prefix, words, encodingConst = 1) {
    const len = prefix.length;
    let chk = 1;
    for (let i3 = 0; i3 < len; i3++) {
      const c = prefix.charCodeAt(i3);
      if (c < 33 || c > 126)
        throw new Error(`Invalid prefix (${prefix})`);
      chk = bech32Polymod(chk) ^ c >> 5;
    }
    chk = bech32Polymod(chk);
    for (let i3 = 0; i3 < len; i3++)
      chk = bech32Polymod(chk) ^ prefix.charCodeAt(i3) & 31;
    for (let v of words)
      chk = bech32Polymod(chk) ^ v;
    for (let i3 = 0; i3 < 6; i3++)
      chk = bech32Polymod(chk);
    chk ^= encodingConst;
    return BECH_ALPHABET.encode(convertRadix2([chk % powers[30]], 30, 5, false));
  }
  // @__NO_SIDE_EFFECTS__
  function genBech32(encoding) {
    const ENCODING_CONST = encoding === "bech32" ? 1 : 734539939;
    const _words = /* @__PURE__ */ radix2(5);
    const fromWords = _words.decode;
    const toWords = _words.encode;
    const fromWordsUnsafe = unsafeWrapper(fromWords);
    function encode(prefix, words, limit = 90) {
      astr("bech32.encode prefix", prefix);
      if (isBytes3(words))
        words = Array.from(words);
      anumArr("bech32.encode", words);
      const plen = prefix.length;
      if (plen === 0)
        throw new TypeError(`Invalid prefix length ${plen}`);
      const actualLength = plen + 7 + words.length;
      if (limit !== false && actualLength > limit)
        throw new TypeError(`Length ${actualLength} exceeds limit ${limit}`);
      const lowered = prefix.toLowerCase();
      const sum = bechChecksum(lowered, words, ENCODING_CONST);
      return `${lowered}1${BECH_ALPHABET.encode(words)}${sum}`;
    }
    function decode2(str, limit = 90) {
      astr("bech32.decode input", str);
      const slen = str.length;
      if (slen < 8 || limit !== false && slen > limit)
        throw new TypeError(`invalid string length: ${slen} (${str}). Expected (8..${limit})`);
      const lowered = str.toLowerCase();
      if (str !== lowered && str !== str.toUpperCase())
        throw new Error(`String must be lowercase or uppercase`);
      const sepIndex = lowered.lastIndexOf("1");
      if (sepIndex === 0 || sepIndex === -1)
        throw new Error(`Letter "1" must be present between prefix and data only`);
      const prefix = lowered.slice(0, sepIndex);
      const data = lowered.slice(sepIndex + 1);
      if (data.length < 6)
        throw new Error("Data must be at least 6 characters long");
      const words = BECH_ALPHABET.decode(data).slice(0, -6);
      const sum = bechChecksum(prefix, words, ENCODING_CONST);
      if (!data.endsWith(sum))
        throw new Error(`Invalid checksum in ${str}: expected "${sum}"`);
      return { prefix, words };
    }
    const decodeUnsafe = unsafeWrapper(decode2);
    function decodeToBytes(str) {
      const { prefix, words } = decode2(str, false);
      return { prefix, words, bytes: fromWords(words) };
    }
    function encodeFromBytes(prefix, bytes) {
      return encode(prefix, toWords(bytes));
    }
    return {
      encode,
      decode: decode2,
      encodeFromBytes,
      decodeToBytes,
      decodeUnsafe,
      fromWords,
      fromWordsUnsafe,
      toWords
    };
  }
  var bech32 = /* @__PURE__ */ genBech32("bech32");

  // node_modules/nostr-tools/lib/esm/nip44.js
  var utf8Decoder4 = new TextDecoder("utf-8");
  var utf8Encoder4 = new TextEncoder();
  var minPlaintextSize = 1;
  var maxPlaintextSize = 4294967295;
  var extendedPrefixThreshold = 65536;
  function getConversationKey(privkeyA, pubkeyB) {
    const sharedX = secp256k1.getSharedSecret(privkeyA, hexToBytes("02" + pubkeyB)).subarray(1, 33);
    return extract(sha256, sharedX, utf8Encoder4.encode("nip44-v2"));
  }
  function getMessageKeys(conversationKey, nonce) {
    const keys = expand(sha256, conversationKey, nonce, 76);
    return {
      chacha_key: keys.subarray(0, 32),
      chacha_nonce: keys.subarray(32, 44),
      hmac_key: keys.subarray(44, 76)
    };
  }
  function calcPaddedLen(len) {
    if (!Number.isSafeInteger(len) || len < 1)
      throw new Error("expected positive integer");
    if (len <= 32)
      return 32;
    const nextPower = 2 ** (Math.floor(Math.log2(len - 1)) + 1);
    const chunk = nextPower <= 256 ? 32 : nextPower / 8;
    return chunk * (Math.floor((len - 1) / chunk) + 1);
  }
  function writeU16BE(num2) {
    if (!Number.isSafeInteger(num2) || num2 < minPlaintextSize || num2 > 65535)
      throw new Error("invalid plaintext size: must be between 1 and 65535 bytes");
    const arr = new Uint8Array(2);
    new DataView(arr.buffer).setUint16(0, num2, false);
    return arr;
  }
  function writeU32BE(num2) {
    if (!Number.isSafeInteger(num2) || num2 < extendedPrefixThreshold || num2 > maxPlaintextSize)
      throw new Error("invalid plaintext size: must be between 65536 and 4294967295 bytes");
    const arr = new Uint8Array(4);
    new DataView(arr.buffer).setUint32(0, num2, false);
    return arr;
  }
  function pad(plaintext) {
    const unpadded = utf8Encoder4.encode(plaintext);
    const unpaddedLen = unpadded.length;
    if (unpaddedLen < minPlaintextSize || unpaddedLen > maxPlaintextSize)
      throw new Error("invalid plaintext size: must be between 1 and 4294967295 bytes");
    const prefix = unpaddedLen >= extendedPrefixThreshold ? concatBytes(new Uint8Array([0, 0]), writeU32BE(unpaddedLen)) : writeU16BE(unpaddedLen);
    const suffix = new Uint8Array(calcPaddedLen(unpaddedLen) - unpaddedLen);
    return concatBytes(prefix, unpadded, suffix);
  }
  function unpad(padded) {
    const dv = new DataView(padded.buffer, padded.byteOffset, padded.byteLength);
    const firstTwo = dv.getUint16(0);
    let unpaddedLen;
    let prefixLen;
    if (firstTwo === 0) {
      unpaddedLen = dv.getUint32(2);
      if (unpaddedLen < extendedPrefixThreshold)
        throw new Error("invalid padding");
      prefixLen = 6;
    } else {
      unpaddedLen = firstTwo;
      prefixLen = 2;
    }
    const unpadded = padded.subarray(prefixLen, prefixLen + unpaddedLen);
    if (unpaddedLen < minPlaintextSize || unpaddedLen > maxPlaintextSize || unpadded.length !== unpaddedLen || padded.length !== prefixLen + calcPaddedLen(unpaddedLen))
      throw new Error("invalid padding");
    return utf8Decoder4.decode(unpadded);
  }
  function hmacAad(key, message, aad) {
    if (aad.length !== 32)
      throw new Error("AAD associated data must be 32 bytes");
    const combined = concatBytes(aad, message);
    return hmac(sha256, key, combined);
  }
  function decodePayload(payload) {
    if (typeof payload !== "string")
      throw new Error("payload must be a valid string");
    const plen = payload.length;
    if (plen < 132)
      throw new Error("invalid payload length: " + plen);
    if (payload[0] === "#")
      throw new Error("unknown encryption version");
    let data;
    try {
      data = base64.decode(payload);
    } catch (error) {
      throw new Error("invalid base64: " + error.message);
    }
    const dlen = data.length;
    if (dlen < 99)
      throw new Error("invalid data length: " + dlen);
    const vers = data[0];
    if (vers !== 2)
      throw new Error("unknown encryption version " + vers);
    return {
      nonce: data.subarray(1, 33),
      ciphertext: data.subarray(33, -32),
      mac: data.subarray(-32)
    };
  }
  function encrypt(plaintext, conversationKey, nonce = randomBytes(32)) {
    const { chacha_key, chacha_nonce, hmac_key } = getMessageKeys(conversationKey, nonce);
    const padded = pad(plaintext);
    const ciphertext = chacha20(chacha_key, chacha_nonce, padded);
    const mac = hmacAad(hmac_key, ciphertext, nonce);
    return base64.encode(concatBytes(new Uint8Array([2]), nonce, ciphertext, mac));
  }
  function decrypt(payload, conversationKey) {
    const { nonce, ciphertext, mac } = decodePayload(payload);
    const { chacha_key, chacha_nonce, hmac_key } = getMessageKeys(conversationKey, nonce);
    const calculatedMac = hmacAad(hmac_key, ciphertext, nonce);
    if (!equalBytes(calculatedMac, mac))
      throw new Error("invalid MAC");
    const padded = chacha20(chacha_key, chacha_nonce, ciphertext);
    return unpad(padded);
  }

  // src/network-seal.src.js
  var NETANN_D = "trinityone/netann:";
  var NETEVENT_D = "trinityone/netevent:";
  var NETKEYC_D = "trinityone/netkeyc:";
  var NET_RING_MAX = 12;
  var HEX64 = /^[0-9a-f]{64}$/;
  var toBytes = (k) => k instanceof Uint8Array ? k : new Uint8Array((String(k).match(/.{1,2}/g) || []).map((x) => parseInt(x, 16)));
  function cleanRing(r) {
    const out = [];
    for (const k of Array.isArray(r) ? r : []) {
      const h = typeof k === "string" ? k.toLowerCase() : "";
      if (HEX64.test(h) && !out.includes(h)) out.push(h);
    }
    return out.slice(0, NET_RING_MAX);
  }
  function openHop2(content, nameKeys) {
    let o;
    try {
      o = JSON.parse(content || "");
    } catch (e) {
      return null;
    }
    if (!o || typeof o.e !== "string") return null;
    for (const k of nameKeys || []) {
      try {
        const r = cleanRing((JSON.parse(decrypt(o.e, toBytes(k))) || {}).k);
        if (r.length) return r;
      } catch (e) {
      }
    }
    return null;
  }
  function openPost(content, ring) {
    let o;
    try {
      o = JSON.parse(content || "");
    } catch (e) {
      return null;
    }
    if (!o || typeof o.e !== "string") return null;
    for (const k of cleanRing(ring)) {
      try {
        const b = JSON.parse(decrypt(o.e, toBytes(k)));
        if (b && typeof b === "object") return b;
      } catch (e) {
      }
    }
    return null;
  }
  function churchEventFields(c) {
    c = c || {};
    return { date: c.date, time: c.time, title: c.title, where: c.where, blurb: c.blurb, accent: c.accent, image: c.image || "", groupId: c.groupId || "", recur: c.recur || "", day: c.day, nth: c.nth || null, until: c.until || "" };
  }
  function netEventFields(c) {
    const f = churchEventFields(c);
    delete f.groupId;
    return f;
  }

  // node_modules/@noble/hashes/pbkdf2.js
  function pbkdf2Init(hash, _password, _salt, _opts) {
    ahash(hash);
    const opts = checkOpts({ dkLen: 32, asyncTick: 10 }, _opts);
    const { c, dkLen, asyncTick } = opts;
    anumber(c, "c");
    anumber(dkLen, "dkLen");
    anumber(asyncTick, "asyncTick");
    if (c < 1)
      throw new Error("iterations (c) must be >= 1");
    const password = kdfInputToBytes(_password, "password");
    const salt = kdfInputToBytes(_salt, "salt");
    const DK = new Uint8Array(dkLen);
    const PRF = hmac.create(hash, password);
    const PRFSalt = PRF._cloneInto().update(salt);
    return { c, dkLen, asyncTick, DK, PRF, PRFSalt };
  }
  function pbkdf2Output(PRF, PRFSalt, DK, prfW, u) {
    PRF.destroy();
    PRFSalt.destroy();
    if (prfW)
      prfW.destroy();
    clean(u);
    return DK;
  }
  function pbkdf2(hash, password, salt, opts) {
    const { c, dkLen, DK, PRF, PRFSalt } = pbkdf2Init(hash, password, salt, opts);
    let prfW;
    const arr = new Uint8Array(4);
    const view = createView(arr);
    const u = new Uint8Array(PRF.outputLen);
    for (let ti = 1, pos = 0; pos < dkLen; ti++, pos += PRF.outputLen) {
      const Ti = DK.subarray(pos, pos + PRF.outputLen);
      view.setInt32(0, ti, false);
      (prfW = PRFSalt._cloneInto(prfW)).update(arr).digestInto(u);
      Ti.set(u.subarray(0, Ti.length));
      for (let ui = 1; ui < c; ui++) {
        PRF._cloneInto(prfW).update(u).digestInto(u);
        for (let i3 = 0; i3 < Ti.length; i3++)
          Ti[i3] ^= u[i3];
      }
    }
    return pbkdf2Output(PRF, PRFSalt, DK, prfW, u);
  }

  // node_modules/nostr-tools/node_modules/@scure/bip39/index.js
  function nfkd(str) {
    if (typeof str !== "string")
      throw new TypeError("invalid mnemonic type: " + typeof str);
    return str.normalize("NFKD");
  }
  function normalize(str) {
    const norm = nfkd(str);
    const words = norm.split(" ");
    if (![12, 15, 18, 21, 24].includes(words.length))
      throw new Error("Invalid mnemonic");
    return { nfkd: norm, words };
  }
  var psalt = (passphrase) => nfkd("mnemonic" + passphrase);
  function mnemonicToSeedSync(mnemonic, passphrase = "") {
    return pbkdf2(sha512, normalize(mnemonic).nfkd, psalt(passphrase), { c: 2048, dkLen: 64 });
  }

  // node_modules/@noble/hashes/legacy.js
  var Rho160 = /* @__PURE__ */ Uint8Array.from([
    7,
    4,
    13,
    1,
    10,
    6,
    15,
    3,
    12,
    0,
    9,
    5,
    2,
    14,
    11,
    8
  ]);
  var Id160 = /* @__PURE__ */ (() => Uint8Array.from(new Array(16).fill(0).map((_, i3) => i3)))();
  var Pi160 = /* @__PURE__ */ (() => Id160.map((i3) => (9 * i3 + 5) % 16))();
  var idxLR = /* @__PURE__ */ (() => {
    const L = [Id160];
    const R = [Pi160];
    const res = [L, R];
    for (let i3 = 0; i3 < 4; i3++)
      for (let j of res)
        j.push(j[i3].map((k) => Rho160[k]));
    return res;
  })();
  var idxL = /* @__PURE__ */ (() => idxLR[0])();
  var idxR = /* @__PURE__ */ (() => idxLR[1])();
  var shifts160 = /* @__PURE__ */ [
    [11, 14, 15, 12, 5, 8, 7, 9, 11, 13, 14, 15, 6, 7, 9, 8],
    [12, 13, 11, 15, 6, 9, 9, 7, 12, 15, 11, 13, 7, 8, 7, 7],
    [13, 15, 14, 11, 7, 7, 6, 8, 13, 14, 13, 12, 5, 5, 6, 9],
    [14, 11, 12, 14, 8, 6, 5, 5, 15, 12, 15, 14, 9, 9, 8, 6],
    [15, 12, 13, 13, 9, 5, 8, 6, 14, 11, 12, 11, 8, 6, 5, 5]
  ].map((i3) => Uint8Array.from(i3));
  var shiftsL160 = /* @__PURE__ */ idxL.map((idx, i3) => idx.map((j) => shifts160[i3][j]));
  var shiftsR160 = /* @__PURE__ */ idxR.map((idx, i3) => idx.map((j) => shifts160[i3][j]));
  var Kl160 = /* @__PURE__ */ Uint32Array.from([
    0,
    1518500249,
    1859775393,
    2400959708,
    2840853838
  ]);
  var Kr160 = /* @__PURE__ */ Uint32Array.from([
    1352829926,
    1548603684,
    1836072691,
    2053994217,
    0
  ]);
  function ripemd_f(group, x, y, z) {
    if (group === 0)
      return x ^ y ^ z;
    if (group === 1)
      return x & y | ~x & z;
    if (group === 2)
      return (x | ~y) ^ z;
    if (group === 3)
      return x & z | y & ~z;
    return x ^ (y | ~z);
  }
  var BUF_160 = /* @__PURE__ */ new Uint32Array(16);
  var _RIPEMD160 = class extends HashMD {
    constructor() {
      super(64, 20, 8, true);
      __publicField(this, "h0", 1732584193 | 0);
      __publicField(this, "h1", 4023233417 | 0);
      __publicField(this, "h2", 2562383102 | 0);
      __publicField(this, "h3", 271733878 | 0);
      __publicField(this, "h4", 3285377520 | 0);
    }
    get() {
      const { h0, h1, h2, h3, h4 } = this;
      return [h0, h1, h2, h3, h4];
    }
    set(h0, h1, h2, h3, h4) {
      this.h0 = h0 | 0;
      this.h1 = h1 | 0;
      this.h2 = h2 | 0;
      this.h3 = h3 | 0;
      this.h4 = h4 | 0;
    }
    process(view, offset) {
      for (let i3 = 0; i3 < 16; i3++, offset += 4)
        BUF_160[i3] = view.getUint32(offset, true);
      let al = this.h0 | 0, ar = al, bl = this.h1 | 0, br = bl, cl = this.h2 | 0, cr = cl, dl = this.h3 | 0, dr = dl, el = this.h4 | 0, er = el;
      for (let group = 0; group < 5; group++) {
        const rGroup = 4 - group;
        const hbl = Kl160[group], hbr = Kr160[group];
        const rl = idxL[group], rr = idxR[group];
        const sl = shiftsL160[group], sr = shiftsR160[group];
        for (let i3 = 0; i3 < 16; i3++) {
          const tl = rotl(al + ripemd_f(group, bl, cl, dl) + BUF_160[rl[i3]] + hbl, sl[i3]) + el | 0;
          al = el, el = dl, dl = rotl(cl, 10) | 0, cl = bl, bl = tl;
        }
        for (let i3 = 0; i3 < 16; i3++) {
          const tr = rotl(ar + ripemd_f(rGroup, br, cr, dr) + BUF_160[rr[i3]] + hbr, sr[i3]) + er | 0;
          ar = er, er = dr, dr = rotl(cr, 10) | 0, cr = br, br = tr;
        }
      }
      this.set(this.h1 + cl + dr | 0, this.h2 + dl + er | 0, this.h3 + el + ar | 0, this.h4 + al + br | 0, this.h0 + bl + cr | 0);
    }
    roundClean() {
      clean(BUF_160);
    }
    destroy() {
      this.destroyed = true;
      clean(this.buffer);
      this.set(0, 0, 0, 0, 0);
    }
  };
  var ripemd160 = /* @__PURE__ */ createHasher(() => new _RIPEMD160());

  // node_modules/@scure/bip32/index.js
  var Point = secp256k1.Point;
  var { Fn } = Point;
  var base58check = createBase58check(sha256);
  var MASTER_SECRET = Uint8Array.from("Bitcoin seed".split(""), (char) => char.charCodeAt(0));
  var BITCOIN_VERSIONS = { private: 76066276, public: 76067358 };
  var HARDENED_OFFSET = 2147483648;
  var hash160 = (data) => ripemd160(sha256(data));
  var fromU32 = (data) => createView(data).getUint32(0, false);
  var toU32 = (n) => {
    if (!Number.isSafeInteger(n) || n < 0 || n > 2 ** 32 - 1) {
      throw new Error("invalid number, should be from 0 to 2**32-1, got " + n);
    }
    const buf = new Uint8Array(4);
    createView(buf).setUint32(0, n, false);
    return buf;
  };
  var HDKey = class _HDKey {
    constructor(opt) {
      __publicField(this, "versions");
      __publicField(this, "depth", 0);
      __publicField(this, "index", 0);
      __publicField(this, "chainCode", null);
      __publicField(this, "parentFingerprint", 0);
      __publicField(this, "_privateKey");
      __publicField(this, "_publicKey");
      __publicField(this, "pubHash");
      if (!opt || typeof opt !== "object") {
        throw new Error("HDKey.constructor must not be called directly");
      }
      this.versions = opt.versions || BITCOIN_VERSIONS;
      this.depth = opt.depth || 0;
      this.chainCode = opt.chainCode || null;
      this.index = opt.index || 0;
      this.parentFingerprint = opt.parentFingerprint || 0;
      if (!this.depth) {
        if (this.parentFingerprint || this.index) {
          throw new Error("HDKey: zero depth with non-zero index/parent fingerprint");
        }
      }
      if (this.depth > 255) {
        throw new Error("HDKey: depth exceeds the serializable value 255");
      }
      if (opt.publicKey && opt.privateKey) {
        throw new Error("HDKey: publicKey and privateKey at same time.");
      }
      if (opt.privateKey) {
        if (!secp256k1.utils.isValidSecretKey(opt.privateKey))
          throw new Error("Invalid private key");
        this._privateKey = opt.privateKey;
        this._publicKey = secp256k1.getPublicKey(opt.privateKey, true);
      } else if (opt.publicKey) {
        this._publicKey = Point.fromBytes(opt.publicKey).toBytes(true);
      } else {
        throw new Error("HDKey: no public or private key provided");
      }
      this.pubHash = hash160(this._publicKey);
    }
    get fingerprint() {
      if (!this.pubHash) {
        throw new Error("No publicKey set!");
      }
      return fromU32(this.pubHash);
    }
    get identifier() {
      return this.pubHash;
    }
    get pubKeyHash() {
      return this.pubHash;
    }
    get privateKey() {
      return this._privateKey || null;
    }
    get publicKey() {
      return this._publicKey || null;
    }
    get privateExtendedKey() {
      const priv = this._privateKey;
      if (!priv) {
        throw new Error("No private key");
      }
      return base58check.encode(this.serialize(this.versions.private, concatBytes(Uint8Array.of(0), priv)));
    }
    get publicExtendedKey() {
      if (!this._publicKey) {
        throw new Error("No public key");
      }
      return base58check.encode(this.serialize(this.versions.public, this._publicKey));
    }
    static fromMasterSeed(seed, versions = BITCOIN_VERSIONS) {
      abytes(seed);
      if (8 * seed.length < 128 || 8 * seed.length > 512) {
        throw new Error("HDKey: seed length must be between 128 and 512 bits; 256 bits is advised, got " + seed.length);
      }
      const I = hmac(sha512, MASTER_SECRET, seed);
      const privateKey = I.slice(0, 32);
      const chainCode = I.slice(32);
      return new _HDKey({ versions, chainCode, privateKey });
    }
    static fromExtendedKey(base58key, versions = BITCOIN_VERSIONS) {
      const keyBuffer = base58check.decode(base58key);
      const keyView = createView(keyBuffer);
      const version = keyView.getUint32(0, false);
      const opt = {
        versions,
        depth: keyBuffer[4],
        parentFingerprint: keyView.getUint32(5, false),
        index: keyView.getUint32(9, false),
        chainCode: keyBuffer.slice(13, 45)
      };
      const key = keyBuffer.slice(45);
      const isPriv = key[0] === 0;
      if (version !== versions[isPriv ? "private" : "public"]) {
        throw new Error("Version mismatch");
      }
      if (isPriv) {
        return new _HDKey({ ...opt, privateKey: key.slice(1) });
      } else {
        return new _HDKey({ ...opt, publicKey: key });
      }
    }
    static fromJSON(json) {
      return _HDKey.fromExtendedKey(json.xpriv);
    }
    derive(path) {
      if (!/^[mM]'?/.test(path)) {
        throw new Error('Path must start with "m" or "M"');
      }
      if (/^[mM]'?$/.test(path)) {
        return this;
      }
      const parts = path.replace(/^[mM]'?\//, "").split("/");
      let child = this;
      for (const c of parts) {
        const m = /^(\d+)('?)$/.exec(c);
        const m1 = m && m[1];
        if (!m || m.length !== 3 || typeof m1 !== "string")
          throw new Error("invalid child index: " + c);
        let idx = +m1;
        if (!Number.isSafeInteger(idx) || idx >= HARDENED_OFFSET) {
          throw new Error("Invalid index");
        }
        if (m[2] === "'") {
          idx += HARDENED_OFFSET;
        }
        child = child.deriveChild(idx);
      }
      return child;
    }
    deriveChild(index) {
      if (!this._publicKey || !this.chainCode) {
        throw new Error("No publicKey or chainCode set");
      }
      let data = toU32(index);
      if (index >= HARDENED_OFFSET) {
        const priv = this._privateKey;
        if (!priv) {
          throw new Error("Could not derive hardened child key");
        }
        data = concatBytes(Uint8Array.of(0), priv, data);
      } else {
        data = concatBytes(this._publicKey, data);
      }
      const I = hmac(sha512, this.chainCode, data);
      const childTweak = I.slice(0, 32);
      const chainCode = I.slice(32);
      if (!secp256k1.utils.isValidSecretKey(childTweak)) {
        throw new Error("Tweak bigger than curve order");
      }
      const opt = {
        versions: this.versions,
        chainCode,
        depth: this.depth + 1,
        parentFingerprint: this.fingerprint,
        index
      };
      const ctweak = Fn.fromBytes(childTweak);
      try {
        if (this._privateKey) {
          const added = Fn.create(Fn.fromBytes(this._privateKey) + ctweak);
          if (!Fn.isValidNot0(added)) {
            throw new Error("The tweak was out of range or the resulted private key is invalid");
          }
          opt.privateKey = Fn.toBytes(added);
        } else {
          const added = Point.fromBytes(this._publicKey).add(Point.BASE.multiply(ctweak));
          if (added.equals(Point.ZERO)) {
            throw new Error("The tweak was equal to negative P, which made the result key invalid");
          }
          opt.publicKey = added.toBytes(true);
        }
        return new _HDKey(opt);
      } catch (err) {
        return this.deriveChild(index + 1);
      }
    }
    sign(hash) {
      if (!this._privateKey) {
        throw new Error("No privateKey set!");
      }
      abytes(hash, 32);
      return secp256k1.sign(hash, this._privateKey, { prehash: false });
    }
    verify(hash, signature) {
      abytes(hash, 32);
      abytes(signature, 64);
      if (!this._publicKey) {
        throw new Error("No publicKey set!");
      }
      return secp256k1.verify(signature, hash, this._publicKey, { prehash: false });
    }
    wipePrivateData() {
      if (this._privateKey) {
        this._privateKey.fill(0);
        this._privateKey = void 0;
      }
      return this;
    }
    toJSON() {
      return {
        xpriv: this.privateExtendedKey,
        xpub: this.publicExtendedKey
      };
    }
    serialize(version, key) {
      if (!this.chainCode) {
        throw new Error("No chainCode set");
      }
      abytes(key, 33);
      return concatBytes(toU32(version), new Uint8Array([this.depth]), toU32(this.parentFingerprint), toU32(this.index), this.chainCode, key);
    }
  };

  // node_modules/nostr-tools/lib/esm/nip06.js
  var DERIVATION_PATH = `m/44'/1237'`;
  function privateKeyFromSeedWords(mnemonic, passphrase, accountIndex = 0) {
    let root = HDKey.fromMasterSeed(mnemonicToSeedSync(mnemonic, passphrase));
    let privateKey = root.derive(`${DERIVATION_PATH}/${accountIndex}'/0/0`).privateKey;
    if (!privateKey)
      throw new Error("could not derive private key");
    return privateKey;
  }

  // src/bible-providers.src.js
  var API_BIBLE_BASE = "https://api.scripture.api.bible/v1";
  var USFM = ["GEN", "EXO", "LEV", "NUM", "DEU", "JOS", "JDG", "RUT", "1SA", "2SA", "1KI", "2KI", "1CH", "2CH", "EZR", "NEH", "EST", "JOB", "PSA", "PRO", "ECC", "SNG", "ISA", "JER", "LAM", "EZK", "DAN", "HOS", "JOL", "AMO", "OBA", "JON", "MIC", "NAM", "HAB", "ZEP", "HAG", "ZEC", "MAL", "MAT", "MRK", "LUK", "JHN", "ACT", "ROM", "1CO", "2CO", "GAL", "EPH", "PHP", "COL", "1TH", "2TH", "1TI", "2TI", "TIT", "PHM", "HEB", "JAS", "1PE", "2PE", "1JN", "2JN", "3JN", "JUD", "REV"];
  var NAMES = ["Genesis", "Exodus", "Leviticus", "Numbers", "Deuteronomy", "Joshua", "Judges", "Ruth", "1 Samuel", "2 Samuel", "1 Kings", "2 Kings", "1 Chronicles", "2 Chronicles", "Ezra", "Nehemiah", "Esther", "Job", "Psalms", "Proverbs", "Ecclesiastes", "Song of Solomon", "Isaiah", "Jeremiah", "Lamentations", "Ezekiel", "Daniel", "Hosea", "Joel", "Amos", "Obadiah", "Jonah", "Micah", "Nahum", "Habakkuk", "Zephaniah", "Haggai", "Zechariah", "Malachi", "Matthew", "Mark", "Luke", "John", "Acts", "Romans", "1 Corinthians", "2 Corinthians", "Galatians", "Ephesians", "Philippians", "Colossians", "1 Thessalonians", "2 Thessalonians", "1 Timothy", "2 Timothy", "Titus", "Philemon", "Hebrews", "James", "1 Peter", "2 Peter", "1 John", "2 John", "3 John", "Jude", "Revelation"];
  function usfmOf(book) {
    if (typeof book === "number" && book >= 1 && book <= 66) return USFM[book - 1];
    const s = String(book == null ? "" : book).trim();
    if (/^\d+$/.test(s)) {
      const n = +s;
      return n >= 1 && n <= 66 ? USFM[n - 1] : "";
    }
    const u = s.toUpperCase();
    if (USFM.indexOf(u) !== -1) return u;
    const i3 = NAMES.findIndex((n) => n.toLowerCase() === s.toLowerCase());
    if (i3 !== -1) return USFM[i3];
    if (/^psalm$/i.test(s)) return "PSA";
    return "";
  }
  async function apiBibleGet(key, path) {
    let r;
    try {
      r = await fetch(API_BIBLE_BASE + path, { headers: { "api-key": String(key || "") } });
    } catch (e) {
      return { error: "network" };
    }
    if (r.status === 401 || r.status === 403) return { error: "badkey", status: r.status };
    if (!r.ok) return { error: "http", status: r.status };
    try {
      return { json: await r.json() };
    } catch (e) {
      return { error: "badresponse" };
    }
  }
  function splitVerses(text) {
    const out = [], re = /\[(\d+)\]\s*/g;
    const marks = [];
    let m;
    while (m = re.exec(String(text || ""))) marks.push({ n: +m[1], at: m.index, end: re.lastIndex });
    for (let i3 = 0; i3 < marks.length; i3++) {
      const t = String(text).slice(marks[i3].end, i3 + 1 < marks.length ? marks[i3 + 1].at : void 0).replace(/\s+/g, " ").trim();
      if (t) out.push({ number: marks[i3].n, text: t });
    }
    return out;
  }
  var apiBible = {
    id: "api-bible",
    name: "API.Bible",
    // -> { valid: true, translations: [{ id, providerBibleId, name, abbreviation }] } | { valid: false, error }
    async validateKey(key) {
      const k = String(key || "").trim();
      if (!k) return { valid: false, error: "empty" };
      const r = await apiBibleGet(k, "/bibles?language=eng");
      if (r.error) return { valid: false, error: r.error };
      const data = r.json && Array.isArray(r.json.data) ? r.json.data : null;
      if (!data) return { valid: false, error: "badresponse" };
      const translations = data.filter((b) => b && b.id && b.language && b.language.id === "eng").map((b) => ({
        id: String(b.abbreviationLocal || b.abbreviation || b.id),
        providerBibleId: String(b.id),
        name: String(b.nameLocal || b.name || b.abbreviation || b.id),
        abbreviation: String(b.abbreviationLocal || b.abbreviation || "")
      }));
      return { valid: true, translations };
    },
    // -> { verses: [{ number, text }], copyright } | { verses: [], copyright: '', error }
    async fetchChapter(key, providerBibleId, book, chapter) {
      const code = usfmOf(book), ch = parseInt(chapter, 10);
      if (!code || !(ch >= 1) || !providerBibleId) return { verses: [], copyright: "", error: "badref" };
      const q = "?content-type=text&include-notes=false&include-titles=false&include-chapter-numbers=false&include-verse-numbers=true";
      const r = await apiBibleGet(key, "/bibles/" + encodeURIComponent(providerBibleId) + "/chapters/" + code + "." + ch + q);
      if (r.error) return { verses: [], copyright: "", error: r.error };
      const d = r.json && r.json.data;
      if (!d || typeof d.content !== "string") return { verses: [], copyright: "", error: "badresponse" };
      return { verses: splitVerses(d.content), copyright: String(d.copyright || "") };
    }
  };
  var ESV_BASE = "https://api.esv.org/v3/passage/text";
  var esvApi = {
    id: "esv-api",
    name: "ESV API (Crossway)",
    async validateKey(key) {
      const k = String(key || "").trim();
      if (!k) return { valid: false, error: "empty" };
      let r;
      try {
        r = await fetch(ESV_BASE + "/?q=John+3:16", { headers: { Authorization: "Token " + k } });
      } catch (e) {
        return { valid: false, error: "network" };
      }
      if (r.status === 401 || r.status === 403) return { valid: false, error: "badkey", status: r.status };
      if (!r.ok) return { valid: false, error: "http", status: r.status };
      try {
        await r.json();
      } catch (e) {
        return { valid: false, error: "badresponse" };
      }
      return { valid: true, translations: [{ id: "ESV", providerBibleId: "ESV", name: "English Standard Version", abbreviation: "ESV" }] };
    },
    async fetchChapter(key, _providerBibleId, book, chapter) {
      const code = usfmOf(book), ch = parseInt(chapter, 10);
      if (!code || !(ch >= 1)) return { verses: [], copyright: "", error: "badref" };
      const name = NAMES[USFM.indexOf(code)] || code;
      const q = encodeURIComponent(name + " " + ch);
      let r;
      try {
        r = await fetch(ESV_BASE + "/?q=" + q + "&include-headings=false&include-footnotes=false&include-verse-numbers=true&include-passage-references=false&indent-paragraphs=0", { headers: { Authorization: "Token " + String(key || "") } });
      } catch (e) {
        return { verses: [], copyright: "", error: "network" };
      }
      if (r.status === 401 || r.status === 403) return { verses: [], copyright: "", error: "badkey" };
      if (!r.ok) return { verses: [], copyright: "", error: "http" };
      let j;
      try {
        j = await r.json();
      } catch (e) {
        return { verses: [], copyright: "", error: "badresponse" };
      }
      const text = Array.isArray(j.passages) ? j.passages.join("\n") : "";
      return { verses: splitVerses(text), copyright: "Scripture quotations are from the ESV\xAE Bible, copyright \xA9 2001 by Crossway." };
    }
  };
  var BIBLIA_BASE = "https://api.biblia.com/v1/bible";
  var bibliaApi = {
    id: "biblia",
    name: "Biblia (Faithlife)",
    async validateKey(key) {
      const k = String(key || "").trim();
      if (!k) return { valid: false, error: "empty" };
      let r;
      try {
        r = await fetch(BIBLIA_BASE + "/find?key=" + encodeURIComponent(k));
      } catch (e) {
        return { valid: false, error: "network" };
      }
      if (r.status === 401 || r.status === 403) return { valid: false, error: "badkey", status: r.status };
      if (!r.ok) return { valid: false, error: "http", status: r.status };
      let j;
      try {
        j = await r.json();
      } catch (e) {
        return { valid: false, error: "badresponse" };
      }
      const bibles = Array.isArray(j.bibles) ? j.bibles : [];
      const translations = bibles.filter((b) => b && b.bible).map((b) => ({
        id: String(b.abbreviation || b.bible),
        providerBibleId: String(b.bible),
        name: String(b.title || b.bible),
        abbreviation: String(b.abbreviation || "")
      }));
      return { valid: true, translations };
    },
    async fetchChapter(key, providerBibleId, book, chapter) {
      const code = usfmOf(book), ch = parseInt(chapter, 10);
      if (!code || !(ch >= 1) || !providerBibleId) return { verses: [], copyright: "", error: "badref" };
      const name = NAMES[USFM.indexOf(code)] || code;
      const passage = encodeURIComponent(name + " " + ch);
      let r;
      try {
        r = await fetch(BIBLIA_BASE + "/content/" + encodeURIComponent(providerBibleId) + ".txt?key=" + encodeURIComponent(String(key || "")) + "&passage=" + passage + "&style=oneVersePerLine");
      } catch (e) {
        return { verses: [], copyright: "", error: "network" };
      }
      if (r.status === 401 || r.status === 403) return { verses: [], copyright: "", error: "badkey" };
      if (!r.ok) return { verses: [], copyright: "", error: "http" };
      let text;
      try {
        text = await r.text();
      } catch (e) {
        return { verses: [], copyright: "", error: "badresponse" };
      }
      const lines = text.split("\n").filter((l) => l.trim());
      const verses = lines.map((l, i3) => ({ number: i3 + 1, text: l.trim() }));
      return { verses, copyright: "" };
    }
  };
  window.BibleProviders = { providers: { "api-bible": apiBible, "esv-api": esvApi, "biblia": bibliaApi }, usfmOf };

  // node_modules/nostr-tools/lib/esm/nip19.js
  var utf8Decoder5 = new TextDecoder("utf-8");
  var utf8Encoder5 = new TextEncoder();
  var Bech32MaxSize = 5e3;
  function decode(code) {
    let { prefix, words } = bech32.decode(code, Bech32MaxSize);
    let data = new Uint8Array(bech32.fromWords(words));
    switch (prefix) {
      case "nprofile": {
        let tlv = parseTLV(data);
        if (!tlv[0]?.[0])
          throw new Error("missing TLV 0 for nprofile");
        if (tlv[0][0].length !== 32)
          throw new Error("TLV 0 should be 32 bytes");
        return {
          type: "nprofile",
          data: {
            pubkey: bytesToHex(tlv[0][0]),
            relays: tlv[1] ? tlv[1].map((d) => utf8Decoder5.decode(d)) : []
          }
        };
      }
      case "nevent": {
        let tlv = parseTLV(data);
        if (!tlv[0]?.[0])
          throw new Error("missing TLV 0 for nevent");
        if (tlv[0][0].length !== 32)
          throw new Error("TLV 0 should be 32 bytes");
        if (tlv[2] && tlv[2][0].length !== 32)
          throw new Error("TLV 2 should be 32 bytes");
        if (tlv[3] && tlv[3][0].length !== 4)
          throw new Error("TLV 3 should be 4 bytes");
        return {
          type: "nevent",
          data: {
            id: bytesToHex(tlv[0][0]),
            relays: tlv[1] ? tlv[1].map((d) => utf8Decoder5.decode(d)) : [],
            author: tlv[2]?.[0] ? bytesToHex(tlv[2][0]) : void 0,
            kind: tlv[3]?.[0] ? parseInt(bytesToHex(tlv[3][0]), 16) : void 0
          }
        };
      }
      case "naddr": {
        let tlv = parseTLV(data);
        if (!tlv[0]?.[0])
          throw new Error("missing TLV 0 for naddr");
        if (!tlv[2]?.[0])
          throw new Error("missing TLV 2 for naddr");
        if (tlv[2][0].length !== 32)
          throw new Error("TLV 2 should be 32 bytes");
        if (!tlv[3]?.[0])
          throw new Error("missing TLV 3 for naddr");
        if (tlv[3][0].length !== 4)
          throw new Error("TLV 3 should be 4 bytes");
        return {
          type: "naddr",
          data: {
            identifier: utf8Decoder5.decode(tlv[0][0]),
            pubkey: bytesToHex(tlv[2][0]),
            kind: parseInt(bytesToHex(tlv[3][0]), 16),
            relays: tlv[1] ? tlv[1].map((d) => utf8Decoder5.decode(d)) : []
          }
        };
      }
      case "nsec":
        return { type: prefix, data };
      case "npub":
      case "note":
        return { type: prefix, data: bytesToHex(data) };
      default:
        throw new Error(`unknown prefix ${prefix}`);
    }
  }
  function parseTLV(data) {
    let result = {};
    let rest = data;
    while (rest.length > 0) {
      let t = rest[0];
      let l = rest[1];
      let v = rest.slice(2, 2 + l);
      rest = rest.slice(2 + l);
      if (v.length < l)
        throw new Error(`not enough data to read on TLV ${t}`);
      result[t] = result[t] || [];
      result[t].push(v);
    }
    return result;
  }
  function npubEncode(hex) {
    return encodeBytes("npub", hexToBytes(hex));
  }
  function encodeBech32(prefix, data) {
    let words = bech32.toWords(data);
    return bech32.encode(prefix, words, Bech32MaxSize);
  }
  function encodeBytes(prefix, bytes) {
    return encodeBech32(prefix, bytes);
  }

  // node_modules/@noble/ciphers/aes.js
  var BLOCK_SIZE = 16;
  var POLY = 283;
  function validateKeyLength(key) {
    if (![16, 24, 32].includes(key.length))
      throw new Error('"aes key" expected Uint8Array of length 16/24/32, got length=' + key.length);
  }
  function mul2(n) {
    return n << 1 ^ POLY & -(n >> 7);
  }
  function mul(a, b) {
    let res = 0;
    for (; b > 0; b >>= 1) {
      res ^= a & -(b & 1);
      a = mul2(a);
    }
    return res;
  }
  var sbox = /* @__PURE__ */ (() => {
    const t = new Uint8Array(256);
    for (let i3 = 0, x = 1; i3 < 256; i3++, x ^= mul2(x))
      t[i3] = x;
    const box = new Uint8Array(256);
    box[0] = 99;
    for (let i3 = 0; i3 < 255; i3++) {
      let x = t[255 - i3];
      x |= x << 8;
      box[t[i3]] = (x ^ x >> 4 ^ x >> 5 ^ x >> 6 ^ x >> 7 ^ 99) & 255;
    }
    clean2(t);
    return box;
  })();
  var invSbox = /* @__PURE__ */ sbox.map((_, j) => sbox.indexOf(j));
  var rotr32_8 = (n) => n << 24 | n >>> 8;
  var rotl32_8 = (n) => n << 8 | n >>> 24;
  function genTtable(sbox2, fn) {
    if (sbox2.length !== 256)
      throw new Error("Wrong sbox length");
    const T0 = new Uint32Array(256).map((_, j) => fn(sbox2[j]));
    const T1 = T0.map(rotl32_8);
    const T2 = T1.map(rotl32_8);
    const T3 = T2.map(rotl32_8);
    const T01 = new Uint32Array(256 * 256);
    const T23 = new Uint32Array(256 * 256);
    const sbox22 = new Uint16Array(256 * 256);
    for (let i3 = 0; i3 < 256; i3++) {
      for (let j = 0; j < 256; j++) {
        const idx = i3 * 256 + j;
        T01[idx] = T0[i3] ^ T1[j];
        T23[idx] = T2[i3] ^ T3[j];
        sbox22[idx] = sbox2[i3] << 8 | sbox2[j];
      }
    }
    return { sbox: sbox2, sbox2: sbox22, T0, T1, T2, T3, T01, T23 };
  }
  var tableEncoding = /* @__PURE__ */ genTtable(sbox, (s) => mul(s, 3) << 24 | s << 16 | s << 8 | mul(s, 2));
  var tableDecoding = /* @__PURE__ */ genTtable(invSbox, (s) => mul(s, 11) << 24 | mul(s, 13) << 16 | mul(s, 9) << 8 | mul(s, 14));
  var xPowers = /* @__PURE__ */ (() => {
    const p = new Uint8Array(16);
    for (let i3 = 0, x = 1; i3 < 16; i3++, x = mul2(x))
      p[i3] = x;
    return p;
  })();
  function expandKeyLE(key) {
    abytes2(key);
    const len = key.length;
    validateKeyLength(key);
    const { sbox2 } = tableEncoding;
    const toClean = [];
    if (!isAligned32(key))
      toClean.push(key = copyBytes2(key));
    const k32 = u32(key);
    const Nk = k32.length;
    const subByte = (n) => applySbox(sbox2, n, n, n, n);
    const xk = new Uint32Array(len + 28);
    xk.set(k32);
    for (let i3 = Nk; i3 < xk.length; i3++) {
      let t = xk[i3 - 1];
      if (i3 % Nk === 0)
        t = subByte(rotr32_8(t)) ^ xPowers[i3 / Nk - 1];
      else if (Nk > 6 && i3 % Nk === 4)
        t = subByte(t);
      xk[i3] = xk[i3 - Nk] ^ t;
    }
    clean2(...toClean);
    return xk;
  }
  function expandKeyDecLE(key) {
    const encKey = expandKeyLE(key);
    const xk = encKey.slice();
    const Nk = encKey.length;
    const { sbox2 } = tableEncoding;
    const { T0, T1, T2, T3 } = tableDecoding;
    for (let i3 = 0; i3 < Nk; i3 += 4) {
      for (let j = 0; j < 4; j++)
        xk[i3 + j] = encKey[Nk - i3 - 4 + j];
    }
    clean2(encKey);
    for (let i3 = 4; i3 < Nk - 4; i3++) {
      const x = xk[i3];
      const w = applySbox(sbox2, x, x, x, x);
      xk[i3] = T0[w & 255] ^ T1[w >>> 8 & 255] ^ T2[w >>> 16 & 255] ^ T3[w >>> 24];
    }
    return xk;
  }
  function apply0123(T01, T23, s0, s1, s2, s3) {
    return T01[s0 << 8 & 65280 | s1 >>> 8 & 255] ^ T23[s2 >>> 8 & 65280 | s3 >>> 24 & 255];
  }
  function applySbox(sbox2, s0, s1, s2, s3) {
    return sbox2[s0 & 255 | s1 & 65280] | sbox2[s2 >>> 16 & 255 | s3 >>> 16 & 65280] << 16;
  }
  function encrypt2(xk, s0, s1, s2, s3) {
    const { sbox2, T01, T23 } = tableEncoding;
    let k = 0;
    s0 ^= xk[k++], s1 ^= xk[k++], s2 ^= xk[k++], s3 ^= xk[k++];
    const rounds = xk.length / 4 - 2;
    for (let i3 = 0; i3 < rounds; i3++) {
      const t02 = xk[k++] ^ apply0123(T01, T23, s0, s1, s2, s3);
      const t12 = xk[k++] ^ apply0123(T01, T23, s1, s2, s3, s0);
      const t22 = xk[k++] ^ apply0123(T01, T23, s2, s3, s0, s1);
      const t32 = xk[k++] ^ apply0123(T01, T23, s3, s0, s1, s2);
      s0 = t02, s1 = t12, s2 = t22, s3 = t32;
    }
    const t0 = xk[k++] ^ applySbox(sbox2, s0, s1, s2, s3);
    const t1 = xk[k++] ^ applySbox(sbox2, s1, s2, s3, s0);
    const t2 = xk[k++] ^ applySbox(sbox2, s2, s3, s0, s1);
    const t3 = xk[k++] ^ applySbox(sbox2, s3, s0, s1, s2);
    return { s0: t0, s1: t1, s2: t2, s3: t3 };
  }
  function decrypt2(xk, s0, s1, s2, s3) {
    const { sbox2, T01, T23 } = tableDecoding;
    let k = 0;
    s0 ^= xk[k++], s1 ^= xk[k++], s2 ^= xk[k++], s3 ^= xk[k++];
    const rounds = xk.length / 4 - 2;
    for (let i3 = 0; i3 < rounds; i3++) {
      const t02 = xk[k++] ^ apply0123(T01, T23, s0, s3, s2, s1);
      const t12 = xk[k++] ^ apply0123(T01, T23, s1, s0, s3, s2);
      const t22 = xk[k++] ^ apply0123(T01, T23, s2, s1, s0, s3);
      const t32 = xk[k++] ^ apply0123(T01, T23, s3, s2, s1, s0);
      s0 = t02, s1 = t12, s2 = t22, s3 = t32;
    }
    const t0 = xk[k++] ^ applySbox(sbox2, s0, s3, s2, s1);
    const t1 = xk[k++] ^ applySbox(sbox2, s1, s0, s3, s2);
    const t2 = xk[k++] ^ applySbox(sbox2, s2, s1, s0, s3);
    const t3 = xk[k++] ^ applySbox(sbox2, s3, s2, s1, s0);
    return { s0: t0, s1: t1, s2: t2, s3: t3 };
  }
  function validateBlockDecrypt(data) {
    abytes2(data);
    if (data.length % BLOCK_SIZE !== 0) {
      throw new Error("aes-(cbc/ecb).decrypt ciphertext should consist of blocks with size " + BLOCK_SIZE);
    }
  }
  function validateBlockEncrypt(plaintext, pcks5, dst) {
    abytes2(plaintext);
    let outLen = plaintext.length;
    const remaining = outLen % BLOCK_SIZE;
    if (!pcks5 && remaining !== 0)
      throw new Error("aec/(cbc-ecb): unpadded plaintext with disabled padding");
    if (!isAligned32(plaintext))
      plaintext = copyBytes2(plaintext);
    const b = u32(plaintext);
    if (pcks5) {
      let left = BLOCK_SIZE - remaining;
      if (!left)
        left = BLOCK_SIZE;
      outLen = outLen + left;
    }
    dst = getOutput(outLen, dst);
    complexOverlapBytes(plaintext, dst);
    const o = u32(dst);
    return { b, o, out: dst };
  }
  function validatePCKS(data, pcks5) {
    if (!pcks5)
      return data;
    const len = data.length;
    if (!len)
      throw new Error("aes/pcks5: empty ciphertext not allowed");
    const lastByte = data[len - 1];
    if (lastByte <= 0 || lastByte > 16)
      throw new Error("aes/pcks5: wrong padding");
    const out = data.subarray(0, -lastByte);
    for (let i3 = 0; i3 < lastByte; i3++)
      if (data[len - i3 - 1] !== lastByte)
        throw new Error("aes/pcks5: wrong padding");
    return out;
  }
  function padPCKS(left) {
    const tmp = new Uint8Array(16);
    const tmp32 = u32(tmp);
    tmp.set(left);
    const paddingByte = BLOCK_SIZE - left.length;
    for (let i3 = BLOCK_SIZE - paddingByte; i3 < BLOCK_SIZE; i3++)
      tmp[i3] = paddingByte;
    return tmp32;
  }
  var cbc = /* @__PURE__ */ wrapCipher({ blockSize: 16, nonceLength: 16 }, function aescbc(key, iv, opts = {}) {
    const pcks5 = !opts.disablePadding;
    return {
      encrypt(plaintext, dst) {
        const xk = expandKeyLE(key);
        const { b, o, out: _out } = validateBlockEncrypt(plaintext, pcks5, dst);
        let _iv = iv;
        const toClean = [xk];
        if (!isAligned32(_iv))
          toClean.push(_iv = copyBytes2(_iv));
        const n32 = u32(_iv);
        let s0 = n32[0], s1 = n32[1], s2 = n32[2], s3 = n32[3];
        let i3 = 0;
        for (; i3 + 4 <= b.length; ) {
          s0 ^= b[i3 + 0], s1 ^= b[i3 + 1], s2 ^= b[i3 + 2], s3 ^= b[i3 + 3];
          ({ s0, s1, s2, s3 } = encrypt2(xk, s0, s1, s2, s3));
          o[i3++] = s0, o[i3++] = s1, o[i3++] = s2, o[i3++] = s3;
        }
        if (pcks5) {
          const tmp32 = padPCKS(plaintext.subarray(i3 * 4));
          s0 ^= tmp32[0], s1 ^= tmp32[1], s2 ^= tmp32[2], s3 ^= tmp32[3];
          ({ s0, s1, s2, s3 } = encrypt2(xk, s0, s1, s2, s3));
          o[i3++] = s0, o[i3++] = s1, o[i3++] = s2, o[i3++] = s3;
        }
        clean2(...toClean);
        return _out;
      },
      decrypt(ciphertext, dst) {
        validateBlockDecrypt(ciphertext);
        const xk = expandKeyDecLE(key);
        let _iv = iv;
        const toClean = [xk];
        if (!isAligned32(_iv))
          toClean.push(_iv = copyBytes2(_iv));
        const n32 = u32(_iv);
        dst = getOutput(ciphertext.length, dst);
        if (!isAligned32(ciphertext))
          toClean.push(ciphertext = copyBytes2(ciphertext));
        complexOverlapBytes(ciphertext, dst);
        const b = u32(ciphertext);
        const o = u32(dst);
        let s0 = n32[0], s1 = n32[1], s2 = n32[2], s3 = n32[3];
        for (let i3 = 0; i3 + 4 <= b.length; ) {
          const ps0 = s0, ps1 = s1, ps2 = s2, ps3 = s3;
          s0 = b[i3 + 0], s1 = b[i3 + 1], s2 = b[i3 + 2], s3 = b[i3 + 3];
          const { s0: o0, s1: o1, s2: o2, s3: o3 } = decrypt2(xk, s0, s1, s2, s3);
          o[i3++] = o0 ^ ps0, o[i3++] = o1 ^ ps1, o[i3++] = o2 ^ ps2, o[i3++] = o3 ^ ps3;
        }
        clean2(...toClean);
        return validatePCKS(dst, pcks5);
      }
    };
  });
  function isBytes32(a) {
    return a instanceof Uint32Array || ArrayBuffer.isView(a) && a.constructor.name === "Uint32Array";
  }
  function encryptBlock(xk, block) {
    abytes2(block, 16, "block");
    if (!isBytes32(xk))
      throw new Error("_encryptBlock accepts result of expandKeyLE");
    const b32 = u32(block);
    let { s0, s1, s2, s3 } = encrypt2(xk, b32[0], b32[1], b32[2], b32[3]);
    b32[0] = s0, b32[1] = s1, b32[2] = s2, b32[3] = s3;
    return block;
  }
  function dbl(block) {
    let carry = 0;
    for (let i3 = BLOCK_SIZE - 1; i3 >= 0; i3--) {
      const newCarry = (block[i3] & 128) >>> 7;
      block[i3] = block[i3] << 1 | carry;
      carry = newCarry;
    }
    if (carry) {
      block[BLOCK_SIZE - 1] ^= 135;
    }
    return block;
  }
  function xorBlock(a, b) {
    if (a.length !== b.length)
      throw new Error("xorBlock: blocks must have same length");
    for (let i3 = 0; i3 < a.length; i3++) {
      a[i3] = a[i3] ^ b[i3];
    }
    return a;
  }
  var _CMAC = class {
    constructor(key) {
      __publicField(this, "buffer");
      __publicField(this, "destroyed");
      __publicField(this, "k1");
      __publicField(this, "k2");
      __publicField(this, "xk");
      abytes2(key);
      validateKeyLength(key);
      this.xk = expandKeyLE(key);
      this.buffer = new Uint8Array(0);
      this.destroyed = false;
      const L = new Uint8Array(BLOCK_SIZE);
      encryptBlock(this.xk, L);
      this.k1 = dbl(L);
      this.k2 = dbl(new Uint8Array(this.k1));
    }
    update(data) {
      const { destroyed, buffer } = this;
      if (destroyed)
        throw new Error("CMAC instance was destroyed");
      abytes2(data);
      const newBuffer = new Uint8Array(buffer.length + data.length);
      newBuffer.set(buffer);
      newBuffer.set(data, buffer.length);
      this.buffer = newBuffer;
      return this;
    }
    // see https://www.rfc-editor.org/rfc/rfc4493.html#section-2.4
    digest() {
      if (this.destroyed)
        throw new Error("CMAC instance was destroyed");
      const { buffer } = this;
      const msgLen = buffer.length;
      let n = Math.ceil(msgLen / BLOCK_SIZE);
      let flag;
      if (n === 0) {
        n = 1;
        flag = false;
      } else {
        flag = msgLen % BLOCK_SIZE === 0;
      }
      const lastBlockStart = (n - 1) * BLOCK_SIZE;
      const lastBlockData = buffer.subarray(lastBlockStart);
      let m_last;
      if (flag) {
        m_last = xorBlock(new Uint8Array(lastBlockData), this.k1);
      } else {
        const padded = new Uint8Array(BLOCK_SIZE);
        padded.set(lastBlockData);
        padded[lastBlockData.length] = 128;
        m_last = xorBlock(padded, this.k2);
      }
      let x = new Uint8Array(BLOCK_SIZE);
      for (let i3 = 0; i3 < n - 1; i3++) {
        const m_i = buffer.subarray(i3 * BLOCK_SIZE, (i3 + 1) * BLOCK_SIZE);
        xorBlock(x, m_i);
        encryptBlock(this.xk, x);
      }
      xorBlock(x, m_last);
      encryptBlock(this.xk, x);
      clean2(m_last);
      return x;
    }
    destroy() {
      const { buffer, destroyed, xk, k1, k2 } = this;
      if (destroyed)
        return;
      this.destroyed = true;
      clean2(buffer, xk, k1, k2);
    }
  };
  var cmac = (key, message) => new _CMAC(key).update(message).digest();
  cmac.create = (key) => new _CMAC(key);

  // node_modules/nostr-tools/lib/esm/nip04.js
  var utf8Decoder6 = new TextDecoder("utf-8");
  var utf8Encoder6 = new TextEncoder();
  function decrypt3(secretKey, pubkey, data) {
    const privkey = secretKey instanceof Uint8Array ? secretKey : hexToBytes(secretKey);
    let [ctb64, ivb64] = data.split("?iv=");
    let key = secp256k1.getSharedSecret(privkey, hexToBytes("02" + pubkey));
    let normalizedKey = getNormalizedX(key);
    let iv = base64.decode(ivb64);
    let ciphertext = base64.decode(ctb64);
    let plaintext = cbc(normalizedKey, iv).decrypt(ciphertext);
    return utf8Decoder6.decode(plaintext);
  }
  function getNormalizedX(key) {
    return key.slice(1, 33);
  }

  // scripts/trinity-rules.mjs
  var normPub = (p) => String(p == null ? "" : p).trim().toLowerCase();
  function pubSet(list) {
    const s = /* @__PURE__ */ new Set();
    for (const p of Array.isArray(list) ? list : []) {
      const h = normPub(p);
      if (h) s.add(h);
    }
    return s;
  }
  function isPhotoSuppressed(pubkey, suppressed) {
    const h = normPub(pubkey);
    return !!h && !!suppressed && suppressed.has(h);
  }
  function suppressPhotoAv(pubkey, av, suppressed, symbolFor) {
    if (!av || av.kind !== "photo") return av;
    if (!isPhotoSuppressed(pubkey, suppressed)) return av;
    return { kind: "symbol", color: av.color, symbol: av.symbol || (symbolFor ? symbolFor(pubkey) : void 0) };
  }

  // scripts/care-thread-attention.mjs
  function careThreadAttention({ status, statusTs, askerAt, teamAt }) {
    const st = String(status || "open");
    if (st === "open") return { needs: true, returned: false };
    const returned = Number(askerAt) > Number(statusTs || 0) && Number(askerAt) > Number(teamAt || 0);
    return { needs: returned, returned };
  }

  // scripts/checkin-role-source.mjs
  var HELPER_LIFETIMES = Object.freeze({
    // THE DEFAULT, and the tightest. A church that never opens the setting gets the safest behaviour rather than
    // the most convenient one. Twelve hours covers a Sunday morning with hours of slack either side and refuses
    // a grant that would still be open next weekend.
    session: {
      id: "session",
      max: 12 * 3600,
      label: "The rostered session only",
      describe: "Access ends when the session does.",
      window(start, o) {
        const before = Number.isFinite(o.before) ? Math.max(0, Math.floor(o.before)) : 45 * 60;
        const after = Number.isFinite(o.after) ? Math.max(0, Math.floor(o.after)) : 3 * 3600;
        return { from: start - before, until: start + after };
      }
    },
    // For a church whose children's work runs across a morning and an afternoon, or an all-day event, and which
    // does not want a steward re-issuing a grant at lunchtime. Ends at local midnight of the service's own date,
    // so "that whole day" means the day the church means, not twenty-four hours from an arbitrary instant.
    day: {
      id: "day",
      max: 26 * 3600,
      label: "The whole of that day",
      describe: "Access ends at the end of the day the session is on.",
      window(start, o, endOfDay) {
        const before = Number.isFinite(o.before) ? Math.max(0, Math.floor(o.before)) : 45 * 60;
        return { from: start - before, until: endOfDay };
      }
    }
    // THERE IS NO `open` HERE ANY MORE, AND ITS ABSENCE IS THE POINT OF THE 2026-09-09 RESTRUCTURE.
    //
    // It used to live here — "until a steward ends it" — because a session grant was ALSO the thing that said a
    // person was cleared, so the small church that re-staffs nothing had to be able to say "leave it open". Now
    // that "is this person cleared" is its own document with its own lifetimes (PERMISSION_LIFETIMES below), an
    // open-ended SESSION KEY would be a standing key to the children's register and nothing else. Worse under
    // the new model than under the old one: session keys are now issued WITHOUT A STEWARD ACTING, so an
    // open-ended one could be minted by machinery nobody watched.
    //
    // So every lifetime in this table has a `max`, windowFault refuses a missing `until` under all of them, and
    // NO SESSION KEY THIS PRODUCT CAN MINT OUTLIVES 26 HOURS. The church's "until a steward ends it" is not
    // lost — it moved to the permission, where it means what a church means by it: this person is cleared until
    // we say otherwise.
  });
  var DEFAULT_HELPER_LIFETIME = "session";
  var isDeclaredLifetime = (id) => typeof id === "string" && Object.prototype.hasOwnProperty.call(HELPER_LIFETIMES, id);
  var MAX_SESSION_SECONDS = 26 * 3600;
  var PERMISSION_LIFETIMES = Object.freeze({
    // THE DEFAULT, and the tightest.
    day: {
      id: "day",
      max: 26 * 3600,
      label: "Just that day",
      describe: "Cleared for that one day. Ends at the end of it."
    },
    // The annual clearance. 400 days is a year plus slack for a church that renews late — long enough that
    // "annually" is expressible, short enough that a clearance nobody ever revisits still lapses.
    dated: {
      id: "dated",
      max: 400 * 24 * 3600,
      label: "Until a date the church sets",
      describe: "Cleared until the date you choose. Nothing renews it on its own."
    },
    // No end. Ended by a steward, and by nothing else.
    open: {
      id: "open",
      max: null,
      label: "Until a steward ends it",
      describe: "Cleared until somebody removes it. Nothing expires on its own."
    }
  });
  var isDeclaredPermissionLifetime = (id) => typeof id === "string" && Object.prototype.hasOwnProperty.call(PERMISSION_LIFETIMES, id);
  var MAX_PERMISSION_SECONDS = 400 * 24 * 3600;
  var KEY_LEAD_SECONDS = 14 * 24 * 3600;
  function permissionFault(from, until, lifetimeId) {
    if (!isDeclaredPermissionLifetime(lifetimeId)) return "unknown permission lifetime " + JSON.stringify(lifetimeId);
    const life = PERMISSION_LIFETIMES[lifetimeId];
    if (!Number.isInteger(from) || from <= 0) return "from must be a positive whole unix second";
    if (until === null || until === void 0) {
      return life.max == null ? "" : "a " + lifetimeId + " permission must carry an end";
    }
    if (life.max == null) return "an open-ended permission must not carry an end \u2014 revoke it to end it";
    if (!Number.isInteger(until) || until <= 0) return "until must be a positive whole unix second";
    if (until <= from) return "the clearance closes before it opens";
    if (until - from > life.max) return "a " + lifetimeId + " permission may not exceed " + life.max + " seconds";
    if (until - from > MAX_PERMISSION_SECONDS) return "no expiring permission may exceed " + MAX_PERMISSION_SECONDS + " seconds";
    return "";
  }
  function readCheckinPermission(content) {
    let c;
    try {
      c = JSON.parse(content || "");
    } catch {
      return null;
    }
    if (!c || typeof c !== "object") return null;
    const person = String(c.person || "").trim().toLowerCase();
    const until = c.until === void 0 ? null : c.until;
    if (!HEX642.test(person)) return null;
    if (!isPermissionSource(c.source)) return null;
    if (permissionFault(c.from, until, c.lifetime)) return null;
    return { person, source: c.source, lifetime: c.lifetime, from: c.from, until };
  }
  function permissionAdmits(perm, at) {
    if (!perm || !Number.isFinite(at)) return false;
    if (!HEX642.test(String(perm.person || ""))) return false;
    if (!isPermissionSource(perm.source)) return false;
    if (permissionFault(perm.from, perm.until == null ? null : perm.until, perm.lifetime)) return false;
    if (at < perm.from) return false;
    if (perm.until != null && at > perm.until) return false;
    return true;
  }
  var HEX642 = /^[0-9a-f]{64}$/;
  var clean3 = (pubs) => {
    const out = [];
    const seen = /* @__PURE__ */ new Set();
    for (const p of pubs || []) {
      const h = typeof p === "string" ? p.trim().toLowerCase() : "";
      if (!HEX642.test(h) || seen.has(h)) continue;
      seen.add(h);
      out.push(h);
    }
    return out;
  };
  var HELPER_SOURCES = Object.freeze({
    // TODAY. Whoever is on the rota for this service, in a slot belonging to a team the church has named as
    // children's work.
    //
    // THREE THINGS THIS HAS TO GET RIGHT, and each of them is a real trap in the shipped rota model:
    //
    //   1. `published` is a DRAFT FLAG and it is checked client-side only. A rota nobody has published is a
    //      steward pencilling names in. Deriving a key grant from a draft would hand the register to whoever
    //      was in the box at the moment somebody scrolled past. scripts/rota-view.test.mjs already sabotage-
    //      tests this for the serving screen; the same rule has to hold here, with more at stake.
    //   2. `assign` values carry `pub: ''` for a person with no app identity at all (stew-schedule.jsx lets a
    //      steward name someone who has never installed anything). Those are not helpers — there is no key to
    //      wrap anything to. They are dropped silently, which is correct: the rota is still right, the person
    //      still serves, they simply cannot hold a key they have no key for.
    //   3. Assign keys are the literal string `<teamId>::<roleId>`. A roleId may itself contain no `::`, but a
    //      teamId is console-minted and must be compared as the FIRST segment only — splitting on every `::`
    //      and taking [0] is the same thing app/app.jsx does.
    //
    // AND THE THING THE MODEL DOES NOT HAVE: there is no ministry taxonomy. A children's team is a
    // `trinityone/group:<id>` whose `kind` is 'team' and whose NAME a steward typed. Nothing marks a team as
    // children's work, so the church must SAY which teams they are — `childrenTeams`. That is a deliberate
    // input, not a guess: matching on the word "kids" in a team name would be a safeguarding gate built on
    // spelling, and a church running "Sunday Club" or "Junior Church" would silently get nobody.
    rota: {
      id: "rota",
      label: "Whoever is on the rota for this session",
      resolve(ctx) {
        const rota = ctx && ctx.rota || null;
        const teams = new Set((ctx && ctx.childrenTeams || []).filter((t) => typeof t === "string" && t));
        if (!rota || !rota.published || !rota.assign || !teams.size) return [];
        const out = [];
        for (const key of Object.keys(rota.assign)) {
          const teamId = String(key).split("::")[0];
          if (!teams.has(teamId)) continue;
          const who = rota.assign[key];
          if (who && who.pub) out.push(who.pub);
        }
        return clean3(out);
      }
    },
    // TOMORROW, if the owner decides it. A named safeguarding team, taken from its roster.
    //
    // Written NOW rather than left as a comment, and this is the point of the file: if the swap were a
    // to-do it would be a rewrite, and the day it is wanted is the day somebody discovers that "the rota"
    // was welded into six places. It is also the honest test of the abstraction — a second implementation
    // that fits the same signature is the only proof the first one was not shaped around its caller.
    //
    // `roster:<teamId>` carries its pubkeys in the CLEAR (a top-level `pubs` array, sealed names beside it) —
    // exactly what six existing relay grants hang off — so this source needs no key to answer. Note the legacy
    // fallback: rosters written before 2026-09-05 have `people: [{pub}]` and no `pubs`, and a church that has
    // not re-saved a team since then would otherwise resolve to nobody.
    team: {
      id: "team",
      label: "A named safeguarding team",
      resolve(ctx) {
        const teamId = ctx && ctx.teamId;
        if (!teamId) return [];
        const roster = (ctx && ctx.rosters || []).find((r) => r && (r.team === teamId || r.id === teamId));
        if (!roster) return [];
        const pubs = Array.isArray(roster.pubs) ? roster.pubs : (roster.people || []).map((p) => p && p.pub);
        return clean3(pubs);
      }
    },
    // A STEWARD NAMED THEM, BY HAND. Added 2026-09-09 with the permission layer, and it is the ordinary case
    // rather than an escape hatch: an annual clearance is a HUMAN decision — a DBS certificate, a lead's
    // sign-off, a training course — and none of those facts are in this product. A steward types the names.
    //
    // It also stops `helpers`/`people` being a way AROUND the source system. Before this, publishCheckinHelpers
    // took an explicit `helpers` array and recorded whatever `source` it was told, so a hand-picked list could be
    // filed under 'rota' provenance and nothing would notice. Now naming somebody by hand IS a declared source
    // and says so in the enforced record.
    steward: {
      id: "steward",
      label: "A steward named them",
      resolve(ctx) {
        return clean3(ctx && ctx.people || []);
      }
    },
    // THE ONLY SOURCE A SESSION ENVELOPE MAY DECLARE, and the one that makes the weekly steward act disappear.
    //
    // It is not interchangeable with the three above: they answer "who should the church CLEAR", which is a
    // question about people, and this answers "who HAS the church cleared, right now", which is a question about
    // documents the church has already signed. isPermissionSource() is what keeps them apart — a permission may
    // not cite this as its provenance (that would be circular) and an envelope may cite nothing else (that would
    // be the pre-restructure model, where a rota decided who held a key).
    //
    // `ctx.permissions` is an array of parsed permissions (readCheckinPermission's output) and `ctx.at` the
    // instant to judge them at. It reads a clock from nowhere.
    permission: {
      id: "permission",
      label: "Whoever the church has cleared",
      resolve(ctx) {
        const at = Number.isFinite(ctx && ctx.at) ? ctx.at : Math.floor(Date.now() / 1e3);
        return clean3((ctx && ctx.permissions || []).filter((pm) => permissionAdmits(pm, at)).map((pm) => pm && pm.person));
      }
    }
  });
  var isPermissionSource = (id) => isDeclaredSource(id) && id !== GRANT_SOURCE;
  var GRANT_SOURCE = "permission";
  var isDeclaredSource = (id) => typeof id === "string" && Object.prototype.hasOwnProperty.call(HELPER_SOURCES, id);
  function lifetimeWindow(lifetimeId, service, opts) {
    const o = opts || {};
    const life = HELPER_LIFETIMES[isDeclaredLifetime(lifetimeId) ? lifetimeId : ""];
    if (!life) return null;
    const date = String(service && service.date || "");
    const time = String(service && service.time || "10:30");
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
    const t = /^(\d{1,2}):(\d{2})$/.exec(time);
    if (!m || !t) return null;
    const start = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(t[1]), Number(t[2]), 0, 0);
    const startS = Math.floor(start.getTime() / 1e3);
    if (!Number.isFinite(startS)) return null;
    const endOfDay = Math.floor(new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 23, 59, 59, 0).getTime() / 1e3);
    const w = life.window(startS, o, endOfDay);
    let from = Math.floor(w.from);
    let until = w.until == null ? null : Math.floor(w.until);
    if (until != null && life.max != null && until - from > life.max) until = from + life.max;
    if (until != null && until <= from) return null;
    return { from, until, lifetime: life.id };
  }
  function windowFault(from, until, lifetimeId) {
    if (!isDeclaredLifetime(lifetimeId)) return "unknown lifetime " + JSON.stringify(lifetimeId);
    const life = HELPER_LIFETIMES[lifetimeId];
    if (!Number.isInteger(from) || from <= 0) return "from must be a positive whole unix second";
    if (until === null || until === void 0) {
      return "a " + lifetimeId + " key must carry an end \u2014 only a PERMISSION may be open-ended";
    }
    if (!Number.isInteger(until) || until <= 0) return "until must be a positive whole unix second";
    if (until <= from) return "the window closes before it opens";
    if (until - from > life.max) return "a " + lifetimeId + " grant may not exceed " + life.max + " seconds";
    if (until - from > MAX_SESSION_SECONDS) return "no expiring grant may exceed " + MAX_SESSION_SECONDS + " seconds";
    return "";
  }
  function readHelperGrant(content) {
    let c;
    try {
      c = JSON.parse(content || "");
    } catch {
      return null;
    }
    if (!c || typeof c !== "object") return null;
    const session = String(c.session || "");
    const source = c.source;
    const lifetime = c.lifetime;
    const from = c.from;
    const until = c.until === void 0 ? null : c.until;
    if (!session || source !== GRANT_SOURCE || windowFault(from, until, lifetime)) return null;
    return {
      session,
      source,
      lifetime,
      from,
      until,
      pubs: clean3(c.pubs),
      keys: c.keys && typeof c.keys === "object" ? c.keys : {}
    };
  }
  function grantAdmits(grant, pub2, at) {
    if (!grant || !pub2 || !Number.isFinite(at)) return false;
    if (at < grant.from) return false;
    if (grant.until != null && at > grant.until) return false;
    return grant.pubs.indexOf(String(pub2).toLowerCase()) >= 0;
  }
  function helperKeyFor(grant, pub2, at, unwrap) {
    if (!grantAdmits(grant, pub2, at)) return "";
    const ct = grant.keys[String(pub2).toLowerCase()];
    if (!ct) return "";
    try {
      const k = unwrap(ct);
      return /^[0-9a-f]{64}$/.test(String(k || "")) ? String(k) : "";
    } catch {
      return "";
    }
  }
  function readCheckinHelperCopy(tags, keyHex, unseal) {
    if (!Array.isArray(tags)) return null;
    if (!/^[0-9a-f]{64}$/.test(String(keyHex || ""))) return null;
    if (typeof unseal !== "function") return null;
    const ct = (tags.find((t) => Array.isArray(t) && t[0] === "ck") || [])[1] || "";
    if (!ct) return null;
    try {
      const obj = JSON.parse(unseal(String(ct), String(keyHex)));
      return obj && typeof obj === "object" && !Array.isArray(obj) ? obj : null;
    } catch {
      return null;
    }
  }
  function checkinGuardianPubs(rec) {
    const out = [];
    const seen = /* @__PURE__ */ new Set();
    for (const g of Array.isArray(rec && rec.guardians) ? rec.guardians : []) {
      const h = (typeof g === "string" ? g : "").trim().toLowerCase();
      if (!/^[0-9a-f]{64}$/.test(h) || seen.has(h)) continue;
      seen.add(h);
      out.push(h);
    }
    return out;
  }
  function checkinGuardianCopies(rec, seal) {
    if (typeof seal !== "function") return [];
    const out = [];
    for (const g of checkinGuardianPubs(rec)) {
      try {
        const ct = seal(JSON.stringify(rec), g);
        if (ct) out.push(["gk", String(ct)]);
      } catch {
      }
    }
    return out;
  }
  function readCheckinGuardianCopy(tags, unseal) {
    if (!Array.isArray(tags)) return null;
    if (typeof unseal !== "function") return null;
    for (const t of tags) {
      if (!Array.isArray(t) || t[0] !== "gk" || !t[1]) continue;
      try {
        const obj = JSON.parse(unseal(String(t[1])));
        if (obj && typeof obj === "object" && !Array.isArray(obj)) return obj;
      } catch {
      }
    }
    return null;
  }
  function checkinSessionOf(tags) {
    if (!Array.isArray(tags)) return "";
    return String((tags.find((t) => Array.isArray(t) && t[0] === "session") || [])[1] || "").trim();
  }
  function roomCode(sessionId) {
    const sid = String(sessionId || "").trim();
    if (!sid) return "";
    let h = 2166136261;
    for (let i3 = 0; i3 < sid.length; i3++) {
      h ^= sid.charCodeAt(i3);
      h = Math.imul(h, 16777619) >>> 0;
    }
    return String(h % 1e4).padStart(4, "0");
  }
  function roomCodesCollide(sessionIds) {
    const seen = /* @__PURE__ */ new Map();
    const clash = /* @__PURE__ */ new Set();
    for (const sid of Array.isArray(sessionIds) ? sessionIds : []) {
      const s = String(sid || "").trim();
      if (!s) continue;
      const c = roomCode(s);
      if (seen.has(c)) {
        clash.add(s);
        clash.add(seen.get(c));
      } else seen.set(c, s);
    }
    return clash;
  }

  // src/fellowship.src.js
  var _dmEncrypt = (sk2, peerPub, text) => encrypt(text, getConversationKey(sk2, peerPub));
  var _dmDecrypt = async (sk2, peerPub, ct) => {
    try {
      return decrypt(ct, getConversationKey(sk2, peerPub));
    } catch {
      return await decrypt3(sk2, peerPub, ct);
    }
  };
  var _W2D = 2 * 24 * 60 * 60;
  var _wrapNow = () => Math.round(Date.now() / 1e3 - Math.random() * _W2D);
  function _nip59Rumor(ev, mySk) {
    const r = { created_at: Math.round(Date.now() / 1e3), content: "", tags: [], ...ev, pubkey: getPublicKey2(mySk) };
    r.id = getEventHash2(r);
    return r;
  }
  function _nip59Seal(rumor, mySk, toPub2) {
    return finalizeEvent2({ kind: 13, content: encrypt(JSON.stringify(rumor), getConversationKey(mySk, toPub2)), created_at: _wrapNow(), tags: [] }, mySk);
  }
  function _nip59Wrap(seal, toPub2) {
    const k = generateSecretKey2();
    return finalizeEvent2({ kind: 1059, content: encrypt(JSON.stringify(seal), getConversationKey(k, toPub2)), created_at: _wrapNow(), tags: [["p", toPub2]] }, k);
  }
  function _unwrapDM(mySk, wrap) {
    try {
      if (!wrap || wrap.kind !== 1059 || !verifyEvent2(wrap)) return null;
      const seal = JSON.parse(decrypt(wrap.content, getConversationKey(mySk, wrap.pubkey)));
      if (!seal || seal.kind !== 13 || !verifyEvent2(seal)) return null;
      const rumor = JSON.parse(decrypt(seal.content, getConversationKey(mySk, seal.pubkey)));
      if (!rumor || rumor.kind !== 14 && rumor.kind !== 7 || rumor.pubkey !== seal.pubkey) return null;
      if (typeof rumor.content !== "string" || typeof rumor.created_at !== "number" || !Array.isArray(rumor.tags)) return null;
      if (typeof rumor.id !== "string" || getEventHash2(rumor) !== rumor.id) return null;
      return { rumor, seal };
    } catch (e) {
      return null;
    }
  }
  function toPub(npubOrHex) {
    if (!npubOrHex) return null;
    if (/^[0-9a-f]{64}$/i.test(npubOrHex)) return npubOrHex.toLowerCase();
    try {
      const d = decode(npubOrHex);
      return d.type === "npub" ? d.data : null;
    } catch {
      return null;
    }
  }
  var MEMBER_D = "trinityone/member:";
  var GROUP_D = "trinityone/group:";
  var CATEGORY_D = "trinityone/category:";
  var GROUPKEY_D = "trinityone/groupkey:";
  var GUARDNOTICE_D = "trinityone/guardnotice:";
  var SERMON_D = "trinityone/sermon:";
  var MEDIAKEY_D = "trinityone/mediakey:";
  var NAMEKEY_D = "trinityone/namekey:";
  var NAME_D = "trinityone/name:";
  var CAREKEY_D = "trinityone/carekey:";
  var PINSERMON_D = "trinityone/pinsermon:";
  async function _sha256hex(u82) {
    const d = await crypto.subtle.digest("SHA-256", u82);
    return Array.from(new Uint8Array(d)).map((b) => b.toString(16).padStart(2, "0")).join("");
  }
  var MEALS_SETTINGS_D = "trinityone/meals-settings";
  var ROTA_SETTINGS_D = "trinityone/rota-settings";
  var MSGTAGS_D = "trinityone/msgtags";
  var CHECKINPERM_D = "trinityone/checkinperm:";
  var CHECKINHELPER_D = "trinityone/checkinhelper:";
  var CHECKIN_D = "trinityone/checkin:";
  var CHECKINARRIVAL_D = "trinityone/checkinarrival:";
  var MYKIDS_WINDOW = MAX_SESSION_SECONDS;
  var _todayISO = () => {
    const d = /* @__PURE__ */ new Date();
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  };
  var _ckMemberKeys = /* @__PURE__ */ new Map();
  var _ckMemKeySet = (cp, sid, k) => {
    let m = _ckMemberKeys.get(cp);
    if (!m) {
      m = /* @__PURE__ */ new Map();
      _ckMemberKeys.set(cp, m);
    }
    m.set(sid, k);
  };
  var _ckMemKeyDel = (cp, sid) => {
    const m = _ckMemberKeys.get(cp);
    if (m) m.delete(sid);
  };
  var _ckMemKeyClear = (cp) => {
    const m = _ckMemberKeys.get(cp);
    if (m) m.clear();
  };
  var _ckMemKeyGet = (cp, sid) => {
    const m = _ckMemberKeys.get(cp);
    return m && m.get(sid) || "";
  };
  var MSGTAG_ICONS = ["pray", "sparkle", "heart", "flame", "hand", "gift", "music"];
  var MSGTAG_ACCENTS = ["gold", "sage", "clay", "sky", "plum", "teal"];
  var MSGTAG_RESERVED = ["verse", "devotional", "note", "poll"];
  function _msgTagSlug(s) {
    return String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 24);
  }
  function _sanitizeMsgTags(arr) {
    if (!Array.isArray(arr)) return [];
    const out = [], seen = /* @__PURE__ */ new Set();
    for (const t of arr) {
      if (!t || typeof t !== "object") continue;
      const label = String(t.label || "").trim().replace(/\s+/g, " ").slice(0, 24);
      if (!label) continue;
      const id = _msgTagSlug(t.id || label);
      if (!id || MSGTAG_RESERVED.includes(id) || seen.has(id)) continue;
      seen.add(id);
      out.push({ id, label, icon: MSGTAG_ICONS.includes(t.icon) ? t.icon : "sparkle", accent: MSGTAG_ACCENTS.includes(t.accent) ? t.accent : "clay" });
      if (out.length >= 6) break;
    }
    return out;
  }
  var CARE_D = "trinityone/care:";
  var ROSTER_PFX = "trinityone/roster:";
  var CARESLOT_D = "trinityone/careslot:";
  var CAREREQ_D = "trinityone/carereq:";
  var CARETEAM_D = "trinityone/careteam:";
  var CAREREQSTATUS_D = "trinityone/carereqstatus:";
  var CARECHAT_D = "trinityone/carechat:";
  var CARESKIP_D = "trinityone/careskip:";
  var CAREAVAIL_D = "trinityone/careavail:";
  var SAFETY_D = "trinityone/safetycheck:";
  var SAFE_D = "trinityone/safe:";
  var FAMILY_KEY = "trinityone.family";
  var FAMILY_REMOVED_KEY = "trinityone.family.removed";
  var _unlinkedNow = /* @__PURE__ */ new Set();
  var _retractedNow = /* @__PURE__ */ new Set();
  var _ownReqAt = /* @__PURE__ */ new Map();
  var _noticeSeen = /* @__PURE__ */ new Map();
  var NOTICE_SEEN_KEY = "trinityone.guardnoticeSeen";
  function _noticeSeenGet(key) {
    if (_noticeSeen.has(key)) return _noticeSeen.get(key);
    try {
      const all = JSON.parse(localStorage.getItem(NOTICE_SEEN_KEY) || "{}") || {};
      const v = all[key];
      if (v && typeof v === "object") {
        _noticeSeen.set(key, v);
        return v;
      }
    } catch (e) {
    }
    return null;
  }
  function _noticeSeenSet(key, v) {
    _noticeSeen.set(key, v);
    try {
      const all = JSON.parse(localStorage.getItem(NOTICE_SEEN_KEY) || "{}") || {};
      all[key] = v;
      localStorage.setItem(NOTICE_SEEN_KEY, JSON.stringify(all));
    } catch (e) {
    }
  }
  var _familyAnswered = /* @__PURE__ */ new Set();
  var _noticeApplied = /* @__PURE__ */ new Set();
  var _heldReqs = /* @__PURE__ */ new Map();
  var _rebuildAnswered = /* @__PURE__ */ new Set();
  function _forgetFamilySession() {
    _familyAnswered.clear();
    _noticeApplied.clear();
    _heldReqs.clear();
    _rebuildAnswered.clear();
  }
  function _stampUnapplied(cp) {
    const key = cp + "|" + pub;
    return !!_noticeSeenGet(key) && !_noticeApplied.has(key);
  }
  function _releaseHeld(cp, skip) {
    const held = _heldReqs.get(cp);
    if (!held) return;
    _heldReqs.delete(cp);
    for (const [child, e] of held) {
      if (skip && skip.has(child) || _unlinkedNow.has(child)) continue;
      if (_loadChildren().some((c) => c && c.child === child)) continue;
      _saveChildLink({ child, name: "", churchPub: cp, ts: e.created_at || 0 });
    }
  }
  function _newerDoc(a, b) {
    const at = a.created_at || 0, bt = b.created_at || 0;
    return at > bt || at === bt && String(a.id || "") < String(b.id || "");
  }
  var _isRetractedReq = (e) => (e.tags || []).some((t) => t[0] === "deleted") || !e.content;
  var _hex64 = (x) => /^[0-9a-f]{64}$/i.test(String(x || "")) ? String(x).toLowerCase() : "";
  function _loadChildren() {
    try {
      return JSON.parse(localStorage.getItem(FAMILY_KEY) || "[]") || [];
    } catch {
      return [];
    }
  }
  function _loadRemovedChildren() {
    try {
      return JSON.parse(localStorage.getItem(FAMILY_REMOVED_KEY) || "[]") || [];
    } catch {
      return [];
    }
  }
  function _saveChildLink(link) {
    const list = _loadChildren().filter((c) => c && c.child !== link.child);
    list.push(link);
    try {
      localStorage.setItem(FAMILY_KEY, JSON.stringify(list));
    } catch {
    }
  }
  function _removeChildLink(childPub) {
    const list = _loadChildren().filter((c) => c && c.child !== childPub);
    try {
      localStorage.setItem(FAMILY_KEY, JSON.stringify(list));
    } catch {
    }
    _unlinkedNow.add(childPub);
  }
  function _familyChanged(cp) {
    try {
      window.dispatchEvent(new CustomEvent("trinity-family-changed", { detail: { church: cp } }));
    } catch (e) {
    }
  }
  async function _retractGuardReq(childPub, cp, knownAt) {
    if (!sk || !childPub || !cp) return false;
    if (_retractedNow.has(childPub)) return true;
    const created_at = Math.max(Math.floor(Date.now() / 1e3), (_ownReqAt.get(childPub) || 0) + 1, (Number(knownAt) || 0) + 1);
    const evt = finalizeEvent2({
      kind: 30078,
      created_at,
      tags: [["d", "trinityone/guardreq:" + childPub], ["t", NET], ["p", cp], ["deleted", "1"]],
      content: ""
    }, sk);
    try {
      await _publishAny(publishSetFor(cp), evt);
      _retractedNow.add(childPub);
      return true;
    } catch (e) {
      console.warn("[fellowship] guardian request retraction failed \u2014 retried by the rebuild or the next notice", e);
      return false;
    }
  }
  var _ownRequestKnown = (entry, child) => !!(entry && !entry.viaSteward) || _ownReqAt.has(child);
  function _applyGuardianList(cp, dec, e) {
    const listed = new Set((dec.children || []).map(_hex64).filter((c) => c && c !== pub && !_superseded(cp, c)));
    const named = new Set([dec.removed, ...Array.isArray(dec.removedAll) ? dec.removedAll : [], ...Array.isArray(dec.closed) ? dec.closed : []].map(_hex64).filter((c) => c && !listed.has(c)));
    const keep = [], gone = [];
    for (const c of _loadChildren()) {
      if (!c || c.churchPub !== cp) {
        keep.push(c);
        continue;
      }
      if (listed.has(c.child)) {
        keep.push({ ...c, linked: true });
        continue;
      }
      if (c.viaSteward || c.linked || named.has(c.child)) {
        gone.push(c);
        continue;
      }
      keep.push(c);
    }
    for (const child of listed) {
      if (keep.some((c) => c && c.churchPub === cp && c.child === child)) continue;
      keep.push({ child, name: dec.child === child && dec.name || "", churchPub: cp, ts: e.created_at || 0, viaSteward: true, linked: true });
    }
    try {
      localStorage.setItem(FAMILY_KEY, JSON.stringify(keep));
    } catch {
    }
    for (const child of listed) _unlinkedNow.delete(child);
    const goneBy = new Map(gone.map((c) => [c.child, c]));
    for (const child of /* @__PURE__ */ new Set([...goneBy.keys(), ...named])) {
      _unlinkedNow.add(child);
      const entry = goneBy.get(child);
      if (_ownRequestKnown(entry, child)) _retractGuardReq(child, cp, entry && entry.ts);
    }
    const legacy = _loadRemovedChildren();
    if (legacy.length) {
      const outs = [];
      for (const child of legacy.map(_hex64).filter(Boolean)) {
        if (listed.has(child)) continue;
        _unlinkedNow.add(child);
        if (_ownReqAt.has(child)) outs.push(_retractGuardReq(child, cp));
      }
      Promise.all(outs).then((oks) => {
        if (oks.every(Boolean)) {
          try {
            localStorage.removeItem(FAMILY_REMOVED_KEY);
          } catch (x) {
          }
        }
      }).catch(() => {
      });
    }
    _releaseHeld(cp, listed);
    _familyAnswered.add(cp);
    _familyChanged(cp);
  }
  function _maybeRebuildFamily(hub) {
    if (!sk || hub.familyRebuilt) return;
    hub.familyRebuilt = true;
    let p;
    try {
      p = _rebuildFamily(hub.cp);
    } catch (err) {
      hub.familyRebuilt = false;
      _featureFailed("family rebuild", "", err);
      return;
    }
    Promise.resolve(p).then(() => {
      if (!_rebuildAnswered.has(hub.cp)) hub.familyRebuilt = false;
    }, () => {
      hub.familyRebuilt = false;
    });
  }
  function _rebuildFamily(churchNpub) {
    const cp = toPub(churchNpub) || churchNpub;
    if (!pub || !cp) return Promise.resolve(0);
    return new Promise((resolve) => {
      let added = 0, done = false, sawOwn = false;
      const newest = /* @__PURE__ */ new Map();
      const sawLive = /* @__PURE__ */ new Set();
      const finish = (eosed) => {
        if (done) return;
        done = true;
        try {
          sub.close();
        } catch (e) {
        }
        const legacy = _loadRemovedChildren().map(_hex64);
        for (const [child, e] of newest) {
          if (_isRetractedReq(e)) {
            if (sawLive.has(child)) _publishAny(relaysForChurch(cp), e).catch(() => {
            });
            continue;
          }
          _ownReqAt.set(child, Math.max(_ownReqAt.get(child) || 0, e.created_at || 0));
          if (_superseded(cp, child)) continue;
          if (_unlinkedNow.has(child) || legacy.includes(child)) {
            _retractGuardReq(child, cp, e.created_at);
            continue;
          }
          if (_loadChildren().some((c) => c && c.child === child)) continue;
          const stamp = _stampUnapplied(cp) ? _noticeSeenGet(cp + "|" + pub) : null;
          if (stamp && (e.created_at || 0) <= (stamp.created_at || 0)) {
            if (!_heldReqs.has(cp)) _heldReqs.set(cp, /* @__PURE__ */ new Map());
            _heldReqs.get(cp).set(child, e);
            continue;
          }
          _saveChildLink({ child, name: "", churchPub: cp, ts: e.created_at || 0 });
          added++;
        }
        if (eosed && sawOwn) {
          _familyAnswered.add(cp);
          _rebuildAnswered.add(cp);
        }
        _familyChanged(cp);
        resolve(added);
      };
      const sub = pool.subscribeMany(relaysForChurch(cp), [{ kinds: [30078], authors: [pub] }], {
        onevent(e) {
          if (!e || e.pubkey !== pub) return;
          sawOwn = true;
          const d = _dtag(e);
          if (!d.startsWith("trinityone/guardreq:")) return;
          const child = _hex64(d.slice("trinityone/guardreq:".length));
          if (!child) return;
          if (!_isRetractedReq(e)) sawLive.add(child);
          const prev = newest.get(child);
          if (!prev || _newerDoc(e, prev)) newest.set(child, e);
        },
        oneose: () => finish(true)
      });
      setTimeout(() => finish(false), 9e3);
    });
  }
  var _gkeys = {};
  var _gkeyTs = {};
  var _gkKey = (cp, gid) => (cp || "") + "|" + gid;
  function _coalesce(fn) {
    let t = null;
    const run = function() {
      if (t) return;
      t = setTimeout(() => {
        t = null;
        try {
          fn();
        } catch (e) {
          console.error("[fellowship] emit failed", e);
        }
      }, 0);
    };
    run.cancel = () => {
      if (t) {
        clearTimeout(t);
        t = null;
      }
    };
    return run;
  }
  var _sharedSubs = /* @__PURE__ */ new Map();
  function _shared(key, open) {
    let e = _sharedSubs.get(key);
    if (!e) {
      e = { cbs: /* @__PURE__ */ new Map(), last: void 0, closer: null, seq: 0 };
      _sharedSubs.set(key, e);
      try {
        e.closer = open((v) => {
          e.last = v;
          for (const cb of [...e.cbs.values()]) {
            try {
              cb(v);
            } catch (err) {
              console.error(err);
            }
          }
        });
      } catch (err) {
        _sharedSubs.delete(key);
        throw err;
      }
    }
    return (cb) => {
      const token = ++e.seq;
      e.cbs.set(token, cb);
      if (e.last !== void 0) {
        try {
          cb(e.last);
        } catch (err) {
        }
      }
      let off = false;
      return () => {
        if (off) return;
        off = true;
        e.cbs.delete(token);
        if (!e.cbs.size) {
          if (_sharedSubs.get(key) === e) _sharedSubs.delete(key);
          const c = e.closer;
          e.closer = null;
          if (c) {
            try {
              c();
            } catch (err) {
            }
          }
        }
      };
    };
  }
  var _hex = (u) => Array.from(u).map((b) => b.toString(16).padStart(2, "0")).join("");
  var _unhex = (h) => new Uint8Array((String(h).match(/.{1,2}/g) || []).map((x) => parseInt(x, 16)));
  function _ingestGroupKey(cp, e) {
    const d = (e.tags.find((t) => t[0] === "d") || [])[1] || "";
    if (!d.startsWith(GROUPKEY_D)) return;
    if (e.pubkey !== cp && !(_churchRoster.get(cp) && _churchRoster.get(cp).has(e.pubkey))) return;
    const gid = d.slice(GROUPKEY_D.length);
    const k = _gkKey(cp, gid);
    const ts = e.created_at || 0;
    if (ts > Math.floor(Date.now() / 1e3) + FUTURE_SKEW) return;
    if (ts < (_gkeyTs[k] || 0)) return;
    _gkeyTs[k] = ts;
    try {
      const env = JSON.parse(e.content || "{}");
      const mine = env.keys && pub && env.keys[pub];
      const mineRing = env.rings && pub && env.rings[pub];
      if ((mineRing || mine) && sk) {
        const open = (ct) => decrypt(ct, getConversationKey(sk, e.pubkey));
        const asRing = (plain) => {
          try {
            const p = JSON.parse(plain);
            if (Array.isArray(p)) {
              const r = p.filter((x) => typeof x === "string" && /^[0-9a-f]+$/i.test(x));
              if (r.length) return r;
            }
          } catch (x) {
          }
          return /^[0-9a-f]+$/i.test(plain || "") ? [plain] : null;
        };
        let ring = null;
        if (mineRing) {
          try {
            ring = asRing(open(mineRing));
          } catch (x) {
          }
        }
        if (!ring && mine) {
          try {
            ring = asRing(open(mine));
          } catch (x) {
          }
        }
        if (ring && ring.length) _gkeys[k] = ring.map(_unhex);
      } else if (!mine && !mineRing) delete _gkeys[k];
    } catch {
    }
  }
  var _carekeys = {};
  var _carekeyRev = {};
  var _carekeyTs = {};
  function _ingestCareKey(cp, e) {
    if (e.pubkey !== cp && !(_churchRoster.get(cp) && _churchRoster.get(cp).has(e.pubkey))) return;
    const ts = e.created_at || 0;
    if (ts > Math.floor(Date.now() / 1e3) + FUTURE_SKEW) return;
    if (ts < (_carekeyTs[cp] || 0)) return;
    _carekeyTs[cp] = ts;
    try {
      const env = JSON.parse(e.content || "{}");
      if ((env.rev || 1) < (_carekeyRev[cp] || 0)) return;
      _carekeyRev[cp] = env.rev || 1;
      const mine = env.keys && pub && env.keys[pub];
      if (mine && sk) {
        const plain = decrypt(mine, getConversationKey(sk, e.pubkey));
        let ring = null;
        try {
          const p = JSON.parse(plain);
          if (Array.isArray(p)) ring = p.filter((k) => typeof k === "string" && k);
        } catch (x) {
        }
        _carekeys[cp] = (ring && ring.length ? ring : [plain]).map(_unhex);
      } else if (!mine) delete _carekeys[cp];
    } catch {
    }
  }
  function _careOpen(cp, ct) {
    const ring = _carekeys[cp];
    if (!ring || !ring.length) return null;
    for (const key of ring) {
      try {
        return JSON.parse(decrypt(ct, key));
      } catch (e) {
      }
    }
    return null;
  }
  function _careSeal(cp, obj) {
    const ring = _carekeys[cp];
    if (!ring || !ring.length) return null;
    try {
      return encrypt(JSON.stringify(obj), ring[0]);
    } catch {
      return null;
    }
  }
  function _sealToPubs(recips, bodyObj) {
    const keyBytes = crypto.getRandomValues(new Uint8Array(32));
    const keyHex = _hex(keyBytes);
    let enc;
    try {
      enc = encrypt(JSON.stringify(bodyObj), keyBytes);
    } catch (e) {
      return null;
    }
    const keys = {};
    for (const p of [...new Set((recips || []).filter(Boolean))]) {
      try {
        keys[p] = encrypt(keyHex, getConversationKey(sk, p));
      } catch (e) {
      }
    }
    return { keys, enc };
  }
  function _openSealed(o, authorPub) {
    try {
      const mine = o && o.keys && o.keys[pub];
      if (!mine) return null;
      const kh = decrypt(mine, getConversationKey(sk, authorPub));
      return JSON.parse(decrypt(o.enc, _unhex(kh)));
    } catch (e) {
      return null;
    }
  }
  function _safeReaders(cp, by, group) {
    const readers = [cp];
    if (Array.isArray(group)) readers.push(...group);
    if (by) readers.push(by);
    const clean4 = [...new Set(readers.map((x) => String(x || "").toLowerCase()).filter((x) => /^[0-9a-f]{64}$/.test(x)))];
    return { readers: clean4, narrowed: !Array.isArray(group) };
  }
  async function _fetchStewardsWithCap(cp, cap) {
    try {
      const evs = await pool.querySync(churchRelays(), [{ kinds: [30078], "#d": ["trinityone/stewards:" + cp] }]);
      let best = null;
      for (const e of evs || []) {
        if (e.pubkey !== cp) continue;
        if (!best || e.created_at > best.created_at) best = e;
      }
      if (!best) return [];
      const o = JSON.parse(best.content);
      const pks = Array.isArray(o.pubkeys) ? o.pubkeys.filter(Boolean) : [];
      const caps = o.caps && typeof o.caps === "object" ? o.caps : null;
      const want = String(cap || "").toLowerCase();
      return pks.filter((pk) => {
        if (!caps) return true;
        const c = caps[pk];
        if (!Array.isArray(c)) return true;
        return c.some((x) => String(x || "").toLowerCase() === want);
      }).map((x) => String(x).toLowerCase());
    } catch (e) {
      return null;
    }
  }
  async function _fetchCareTeam(cp) {
    try {
      const evs = await pool.querySync(churchRelays(), [{ kinds: [30078], "#d": [CARETEAM_D + cp] }]);
      const careStewards = await _fetchStewardsWithCap(cp, "care");
      if (careStewards === null) return null;
      const allowed = /* @__PURE__ */ new Set([String(cp).toLowerCase(), ...careStewards]);
      let best = null, refused = 0;
      for (const e of evs || []) {
        if (!allowed.has(String(e.pubkey || "").toLowerCase())) {
          refused++;
          continue;
        }
        if (!best || e.created_at > best.created_at) best = e;
      }
      if (best) {
        const o = JSON.parse(best.content);
        if (Array.isArray(o.pubs)) return o.pubs.filter(Boolean);
      }
      if (refused) return null;
    } catch (e) {
      return null;
    }
    if (!_relayAuthedAt) return null;
    return [];
  }
  async function _fetchChildCareAudience(cp) {
    let approved = null, roster = null;
    try {
      const evs = await pool.querySync(churchRelays(), [{ kinds: [30078], "#d": [APPROVED_D + cp, "trinityone/stewards:" + cp] }]);
      let bestA = null, bestS = null;
      for (const e of evs || []) {
        if (e.pubkey !== cp) continue;
        const d = (e.tags.find((t) => t[0] === "d") || [])[1] || "";
        if (d === APPROVED_D + cp) {
          if (!bestA || e.created_at > bestA.created_at) bestA = e;
        } else if (d === "trinityone/stewards:" + cp) {
          if (!bestS || e.created_at > bestS.created_at) bestS = e;
        }
      }
      if (bestA) {
        try {
          const o = JSON.parse(bestA.content);
          if (Array.isArray(o.pubkeys)) approved = o.pubkeys.filter(Boolean);
        } catch (e) {
        }
      }
      if (bestS) {
        try {
          const o = JSON.parse(bestS.content);
          const pks = Array.isArray(o.pubkeys) ? o.pubkeys.filter(Boolean) : [];
          const caps = o.caps && typeof o.caps === "object" ? o.caps : null;
          roster = pks.filter((pk) => {
            if (!caps) return true;
            const c = caps[pk];
            if (!Array.isArray(c)) return true;
            return c.some((x) => String(x || "").toLowerCase() === "safeguarding");
          });
        } catch (e) {
        }
      }
    } catch (e) {
      return null;
    }
    if (approved === null && roster === null && !_relayAuthedAt) return null;
    return [...new Set([...approved || [], ...roster || []].filter(Boolean))];
  }
  async function _fetchMyClearance(cp) {
    const me = _mePub();
    if (!cp || !me || !sk) return null;
    const dtag = CLEARANCE_D + me;
    const stag = "trinityone/stewards:" + cp;
    let evs = null;
    try {
      evs = await pool.querySync(churchRelays(), [{ kinds: [30078], "#d": [dtag, stag] }]);
    } catch (e) {
      return null;
    }
    let bestS = null;
    const mine = [];
    for (const e of evs || []) {
      const d = (e.tags.find((t) => t[0] === "d") || [])[1] || "";
      if (d === stag) {
        if (e.pubkey === cp && (!bestS || (e.created_at || 0) > (bestS.created_at || 0))) bestS = e;
      } else if (d === dtag) mine.push(e);
    }
    let writers = null;
    if (bestS) {
      try {
        const o = JSON.parse(bestS.content);
        const pks = Array.isArray(o.pubkeys) ? o.pubkeys.filter(Boolean) : [];
        const caps = o.caps && typeof o.caps === "object" ? o.caps : null;
        writers = new Set(pks.filter((pk) => {
          if (!caps) return true;
          const c = caps[pk];
          if (!Array.isArray(c)) return true;
          return c.some((x) => String(x || "").toLowerCase() === "safeguarding");
        }));
      } catch (e) {
        writers = null;
      }
    }
    let best = null, unverified = false;
    for (const e of mine) {
      if (e.pubkey !== cp && !(writers && writers.has(e.pubkey))) {
        unverified = true;
        continue;
      }
      const ts = e.created_at || 0;
      if (ts > Math.floor(Date.now() / 1e3) + 600) continue;
      if (!best) {
        best = e;
        continue;
      }
      const bts = best.created_at || 0;
      if (ts < bts) continue;
      if (ts === bts && !(String(e.id || "") > String(best.id || ""))) continue;
      best = e;
    }
    if (best) {
      try {
        const o = JSON.parse(decrypt(best.content, getConversationKey(sk, best.pubkey)));
        return { found: true, minor: !!(o && o.minor) };
      } catch (x) {
        return null;
      }
    }
    if (unverified) return null;
    if (!_relayAuthedAt) return null;
    return { found: false };
  }
  var BLOCKED_DOC = "trinityone/blocked:";
  async function _withoutBlocked(cp, list) {
    if (!Array.isArray(list) || !list.length || !cp) return list;
    let blocked = null;
    try {
      const evs = await pool.querySync(churchRelays(), [{ kinds: [30078], authors: [cp], "#d": [BLOCKED_DOC + cp] }]);
      let best = null;
      for (const e of evs || []) {
        if (e.pubkey !== cp || ((e.tags || []).find((t) => t[0] === "d") || [])[1] !== BLOCKED_DOC + cp) continue;
        if (!best || (e.created_at || 0) > (best.created_at || 0)) best = e;
      }
      blocked = /* @__PURE__ */ new Set();
      if (best) {
        const o = JSON.parse(best.content || "{}");
        for (const p of Array.isArray(o.pubkeys) ? o.pubkeys : []) blocked.add(String(p || "").toLowerCase());
      }
    } catch (e) {
      blocked = null;
    }
    if (!blocked || !blocked.size) return list;
    const keep = /* @__PURE__ */ new Set([String(cp).toLowerCase(), String(pub || "").toLowerCase()]);
    return list.filter((p) => {
      const k = String(p || "").toLowerCase();
      return keep.has(k) || !blocked.has(k);
    });
  }
  var _blkCache = null;
  async function _blockedSenderSet(cp) {
    if (_blkCache && _blkCache.cp === cp && Date.now() - _blkCache.at < 6e4) return _blkCache.set;
    let set = null;
    try {
      const evs = await pool.querySync(churchRelays(), [{ kinds: [30078], authors: [cp], "#d": [BLOCKED_DOC + cp] }]);
      let best = null;
      for (const e of evs || []) {
        if (e.pubkey !== cp || ((e.tags || []).find((t) => t[0] === "d") || [])[1] !== BLOCKED_DOC + cp) continue;
        if (!best || (e.created_at || 0) > (best.created_at || 0)) best = e;
      }
      set = /* @__PURE__ */ new Set();
      if (best) {
        const o = JSON.parse(best.content || "{}");
        for (const p of Array.isArray(o.pubkeys) ? o.pubkeys : []) set.add(String(p || "").toLowerCase());
      }
    } catch (e) {
      set = null;
    }
    if (set) _blkCache = { cp, at: Date.now(), set };
    return set;
  }
  async function _wrapSenderAllowed(senderHex) {
    const s = String(senderHex || "").toLowerCase();
    if (!s || s === String(pub || "").toLowerCase()) return true;
    const cp = window.Fellowship.churchPub;
    if (!cp) return true;
    const set = await _blockedSenderSet(cp);
    return !!set && !set.has(s);
  }
  async function _fetchCareThreadAudience(cp, reqId, requesterPub) {
    if (!cp || !reqId || !requesterPub) return null;
    try {
      const evs = await pool.querySync(churchRelays(), [{ kinds: [30078], "#d": [CAREREQ_D + reqId] }]);
      let best = null;
      for (const e of evs || []) {
        if (e.pubkey !== requesterPub) continue;
        if (!best || e.created_at > best.created_at) best = e;
      }
      if (!best) return null;
      const o = JSON.parse(best.content || "{}");
      const list = o && o.keys && typeof o.keys === "object" ? Object.keys(o.keys).filter(Boolean) : null;
      if (!list || !list.length) return null;
      const mode = ((best.tags || []).find((t) => t[0] === "aud") || [])[1] || "";
      return { pubs: list, team: mode === "team" };
    } catch (e) {
      return null;
    }
  }
  function _decEvt(cp, e) {
    if (!e.tags || !e.tags.some((t) => t[0] === "enc")) return e;
    const gid = (e.tags.find((t) => t[0] === "t" && t[1] !== NET) || [])[1];
    const ring = gid && _gkeys[_gkKey(cp, gid)];
    if (!ring || !ring.length) return null;
    for (const key of ring) {
      let content;
      try {
        content = decrypt(e.content, key);
      } catch (x) {
        continue;
      }
      let tags = e.tags;
      if (tags.some((t) => t && t[0] === "card" && t[3] === "enc")) {
        tags = tags.flatMap((t) => {
          if (!(t && t[0] === "card" && t[3] === "enc")) return [t];
          try {
            return [["card", t[1], decrypt(t[2], key)]];
          } catch (x) {
            return [];
          }
        });
      }
      return { ...e, content, tags };
    }
    return null;
  }
  function _chatCardClean(x) {
    if (!x || typeof x !== "object" || Array.isArray(x) || x.type !== "verse" && x.type !== "commentary") return null;
    const o = { type: x.type };
    for (const [k, n] of [["ref", 120], ["text", 4e3], ["version", 40], ["source", 120], ["credit", 1e3]]) {
      const v = typeof x[k] === "string" ? x[k].replace(/[\u200B\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]/g, "") : "";
      if (v && v.length <= n) o[k] = v;
    }
    return o.text ? o : null;
  }
  var NET = "trinityone";
  var KIND_EDIT = 1971;
  function scheduleVisible(list) {
    const nowS = Math.floor(Date.now() / 1e3);
    return list.filter((m) => !m.draft && (!m.publishAt || m.publishAt <= nowS));
  }
  function scheduleNextReveal(list, timer, emit) {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    const nowMs = Date.now();
    let soonest = Infinity;
    for (const m of list) {
      const t = (m.publishAt || 0) * 1e3;
      if (t > nowMs && t < soonest) soonest = t;
    }
    if (soonest === Infinity) return null;
    return setTimeout(emit, Math.min(soonest - nowMs + 250, 2147483647));
  }
  var _loc = typeof location !== "undefined" ? location : null;
  var RELAY_BASE = _loc && _loc.host ? _loc.host : "127.0.0.1:8090";
  var _native = !!(typeof window !== "undefined" && window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
  var _staticHost = !!(_loc && _loc.host && /\.(github\.io|pages\.dev|netlify\.app)$/i.test(_loc.host));
  var _originRelay = !_native && !_staticHost && _loc && _loc.host ? (_loc.protocol === "https:" ? "wss://" : "ws://") + RELAY_BASE + "/relay" : null;
  var DEFAULT_RELAYS = _originRelay ? [_originRelay] : [];
  var _TEST_RELAY_OVERRIDE = /^wss:\/\//i.test("") ? "" : "";
  var CANONICAL_RELAYS = _TEST_RELAY_OVERRIDE ? [_TEST_RELAY_OVERRIDE] : ["wss://app.trinityone.church/relay"];
  var CANONICAL_RELAY = CANONICAL_RELAYS[0];
  function churchRelaysRaw() {
    return [.../* @__PURE__ */ new Set([...window.Fellowship.relays || [], ...CANONICAL_RELAYS])];
  }
  function churchRelays() {
    const foreign = _otherChurchesNetDocRows(window.Fellowship.churchPub);
    return _netRelays(churchRelaysRaw().filter((u) => !foreign.has(u)));
  }
  function _otherChurchesNetDocRows(cp) {
    const out = /* @__PURE__ */ new Set();
    if (!cp) return out;
    try {
      const rec = JSON.parse(localStorage.getItem("trinityone.relays.netdoc") || "{}") || {};
      const mine = rec[cp] && rec[cp].rows || {};
      let boxes = [];
      try {
        boxes = _loadChurchBoxes(cp) || [];
      } catch (e) {
        boxes = [];
      }
      const live = _churchRelays.get(cp);
      for (const c of Object.keys(rec)) {
        if (c === cp || !rec[c] || !rec[c].rows || typeof rec[c].rows !== "object") continue;
        for (const u of Object.keys(rec[c].rows)) {
          if (mine[u] || boxes.includes(u) || live && live.has && live.has(u) || CANONICAL_RELAYS.includes(u)) continue;
          out.add(u);
        }
      }
    } catch (e) {
    }
    return out;
  }
  function churchOwnProvedRelays() {
    return _netRelays([...new Set(window.Fellowship.relays || [])]);
  }
  function _adoptionOrigin() {
    if (_native || _staticHost || !_loc || !_loc.host) return "";
    return _loc.protocol + "//" + _loc.host;
  }
  var _relayNetCache = /* @__PURE__ */ new Map();
  var RELAY_NET_TTL_MS = 6e4;
  async function churchRelayNet(cp, opts) {
    if (!cp) return [];
    const c = _relayNetCache.get(cp);
    if (c && !(opts && opts.fresh) && Date.now() - c.at < RELAY_NET_TTL_MS) return c.entries;
    let entries = [];
    try {
      const evs = await pool.querySync(churchRelaysRaw(), [{ kinds: [30078], authors: [cp], "#d": [RELAY_NET_D] }]);
      let best = null;
      for (const e of evs || []) {
        if (!e || e.pubkey !== cp) continue;
        if (!best || (e.created_at || 0) > (best.created_at || 0) || (e.created_at || 0) === (best.created_at || 0) && String(e.id || "") < String(best.id || "")) best = e;
      }
      entries = best ? parseRelayNet(best.content) : [];
      _relayNetCache.set(cp, { at: Date.now(), entries, docAt: best ? best.created_at || 0 : 0 });
    } catch {
      return c ? c.entries : [];
    }
    return entries;
  }
  function isNetworkRelay2(cp, url) {
    return isNetworkRelay(cp, url, {
      verify: verifyRelayIdentity,
      netEntries: churchRelayNet,
      origin: _adoptionOrigin(),
      pins: CANONICAL_RELAY_PUBS
    });
  }
  function _netDocDialUrl(raw) {
    let s = String(raw || "").trim();
    if (!s) return "";
    s = s.replace(/^https:/i, "wss:").replace(/^http:/i, "ws:");
    if (!/^wss?:\/\//i.test(s)) return "";
    s = s.replace(/\/+$/, "").replace(/\/relay$/i, "").replace(/\/+$/, "");
    if (!/^wss?:\/\/[^/\s?#@]+$/i.test(s)) return "";
    return s + "/relay";
  }
  function _alreadyAMemberCandidate(u) {
    const n = (x) => {
      try {
        return normalizeURL2(x);
      } catch (e) {
        return "";
      }
    };
    const d = (x) => {
      try {
        return _netDocDialUrl(x);
      } catch (e) {
        return "";
      }
    };
    const vn = n(u), vd = d(u);
    let list = [];
    try {
      list = churchRelaysRaw();
    } catch (e) {
      list = [];
    }
    for (const r of list) {
      if (!r) continue;
      if (r === u) return true;
      if (vn && n(r) === vn) return true;
      if (vd && d(r) === vd) return true;
    }
    return false;
  }
  var MEMBER_NETDOC_ADOPT_MAX = 8;
  var _adoptingNetDoc = false;
  function _dropRevokedNetDocRows(cp, gone, rec) {
    let boxes = {};
    try {
      boxes = JSON.parse(localStorage.getItem(CHURCH_BOXES_KEY) || "{}") || {};
    } catch (e) {
      boxes = {};
    }
    const stillNeeded = (u) => {
      if (CANONICAL_RELAYS.includes(u) || DEFAULT_RELAYS.includes(u)) return true;
      for (const c of Object.keys(rec || {})) {
        if (c !== cp && rec[c] && rec[c].rows && rec[c].rows[u]) return true;
      }
      for (const c of Object.keys(boxes)) {
        if (Array.isArray(boxes[c]) && boxes[c].includes(u)) return true;
      }
      for (const [, m] of _churchRelays) {
        if (m && m.has && m.has(u)) return true;
      }
      return false;
    };
    for (const u of gone || []) {
      try {
        _gate.forgetScope(u, cp);
      } catch (e) {
      }
    }
    const drop = (gone || []).filter((u) => !stillNeeded(u));
    if (!drop.length) return [];
    const now = window.Fellowship.relays || [];
    if (now.some((u) => drop.includes(u))) window.Fellowship.setRelays(now.filter((u) => !drop.includes(u)));
    try {
      pool.close(drop);
    } catch (e) {
    }
    return drop;
  }
  var _memberResent = /* @__PURE__ */ new Set();
  async function _resendMembershipToNewBoxes(cp, before) {
    try {
      if (!cp || window.Fellowship.churchPub !== cp) return;
      if (!_joinSentFor(cp)) return;
      try {
        await _gate.refresh(window.Fellowship.relays || [], cp);
      } catch (e) {
      }
      if (window.Fellowship.churchPub !== cp) return;
      if (!_joinSentFor(cp)) return;
      const after = publishSetFor(cp);
      if (!after.length) return;
      const gained = after.filter((u) => !before.includes(u) && !_memberResent.has(cp + "|" + u));
      if (!gained.length) return;
      for (const u of gained) _memberResent.add(cp + "|" + u);
      const p = window.Fellowship.announceMembership(cp);
      if (p && p.catch) p.catch(() => {
      });
    } catch (e) {
    }
  }
  var _leaveGen = {};
  function _resendJoinToBoxesGainedInFlight(cp, sentTo, gen) {
    try {
      if (!cp || window.Fellowship.churchPub !== cp) return;
      if ((_leaveGen[cp] || 0) !== gen) return;
      if (!_joinSentFor(cp)) return;
      const after = publishSetFor(cp);
      if (!after.length) return;
      const gained = after.filter((u) => !sentTo.includes(u) && !_memberResent.has(cp + "|" + u));
      if (!gained.length) return;
      for (const u of gained) _memberResent.add(cp + "|" + u);
      const p = window.Fellowship.announceMembership(cp);
      if (p && p.catch) p.catch(() => {
      });
    } catch (e) {
    }
  }
  var _netDocAgain = /* @__PURE__ */ new Set();
  async function adoptChurchNetDocAddresses(cp, opts) {
    if (!cp) return [];
    const again = !!(opts && opts.again);
    if (_adoptingNetDoc) {
      if (again) _netDocAgain.add(cp);
      return [];
    }
    _adoptingNetDoc = true;
    if (again) {
      const c0 = _relayNetCache.get(cp);
      if (c0 && !c0.docAt) _relayNetCache.delete(cp);
    }
    const NETDOC_KEY = "trinityone.relays.netdoc";
    const readRec = () => {
      try {
        const o = JSON.parse(localStorage.getItem(NETDOC_KEY) || "{}");
        return o && typeof o === "object" && !Array.isArray(o) ? o : {};
      } catch (e) {
        return {};
      }
    };
    const writeRec = (o) => {
      try {
        localStorage.setItem(NETDOC_KEY, JSON.stringify(o));
      } catch (e) {
      }
    };
    let before = [];
    try {
      before = publishSetFor(cp);
    } catch (e) {
      before = [];
    }
    try {
      let entries;
      try {
        entries = await churchRelayNet(cp);
      } catch (e) {
        return [];
      }
      if (window.Fellowship.churchPub !== cp) return [];
      const cached = _relayNetCache.get(cp);
      const docAt = cached && cached.docAt || 0;
      if (docAt > 0) {
        const rec = readRec();
        const mine = rec[cp] && typeof rec[cp] === "object" ? rec[cp] : { hw: 0, rows: {} };
        if (!mine.rows || typeof mine.rows !== "object") mine.rows = {};
        if (docAt < (Number(mine.hw) || 0)) return [];
        mine.hw = docAt;
        const signedKeys = new Set((entries || []).map((e) => String(e && e.pubkey || "").toLowerCase()).filter(Boolean));
        const gone = Object.keys(mine.rows).filter((u) => !signedKeys.has(String(mine.rows[u] || "").toLowerCase()));
        for (const u of gone) delete mine.rows[u];
        rec[cp] = mine;
        writeRec(rec);
        if (gone.length) _dropRevokedNetDocRows(cp, gone, rec);
      }
      const added = [];
      let _syncDirCache = null;
      for (const e of entries || []) {
        let u = _netDocDialUrl(e && e.url);
        if (!u) continue;
        if (/^ws:/i.test(u) && !/^ws:\/\/(127\.\d{1,3}\.\d{1,3}\.\d{1,3}|localhost|\[::1\])(:\d+)?\/relay$/i.test(u)) continue;
        if (CANONICAL_RELAYS.includes(u) || DEFAULT_RELAYS.includes(u)) continue;
        let claimOnly = false;
        try {
          const r0 = readRec();
          const elsewhere = Object.keys(r0).some((c) => c !== cp && r0[c] && r0[c].rows && r0[c].rows[u]);
          const mineAlready = !!(r0[cp] && r0[cp].rows && r0[cp].rows[u]);
          claimOnly = elsewhere && !mineAlready && _alreadyAMemberCandidate(u);
        } catch (err) {
          claimOnly = false;
        }
        const wantKey = String(e && e.pubkey || "").toLowerCase();
        let moved = [];
        try {
          const r1 = readRec();
          const rows = r1[cp] && r1[cp].rows || {};
          moved = Object.keys(rows).filter((x) => x !== u && String(rows[x] || "").toLowerCase() === wantKey);
        } catch (err) {
          moved = [];
        }
        if (!claimOnly && !moved.length && (window.Fellowship.relays || []).length >= MEMBER_NETDOC_ADOPT_MAX) break;
        if (!claimOnly && _alreadyAMemberCandidate(u)) continue;
        let detail;
        try {
          detail = await verifyRelayIdentityDetailed(u);
        } catch (err) {
          detail = { proof: null, reached: false };
        }
        let proof = detail && detail.proof;
        if (!proof && !detail.reached) {
          let resolvedUrl = null;
          if (e.name) {
            try {
              const resolved = await window.Fellowship.resolveRelayName(e.name);
              if (resolved && resolved.url && resolved.url !== u) resolvedUrl = resolved.url;
            } catch (err) {
            }
          }
          if (!resolvedUrl) {
            try {
              const dir = _loadRelayDir();
              const wantKey2 = String(e && e.pubkey || "").toLowerCase();
              for (const [, rec] of Object.entries(dir.byHandle || {})) {
                if (String(rec.pub || "").toLowerCase() === wantKey2 && rec.url && rec.url !== u) {
                  resolvedUrl = rec.url;
                  break;
                }
              }
            } catch (err) {
            }
          }
          if (!resolvedUrl) {
            try {
              const wantKey2 = String(e && e.pubkey || "").toLowerCase();
              if (!_syncDirCache) {
                for (const cu of CANONICAL_RELAYS) {
                  const base = cu.replace(/^wss:\/\//i, "https://").replace(/^ws:\/\//i, "http://").replace(/\/relay\/?$/i, "");
                  const ctrl2 = new AbortController();
                  const to2 = setTimeout(() => {
                    try {
                      ctrl2.abort();
                    } catch (e2) {
                    }
                  }, 8e3);
                  try {
                    const r2 = await fetch(base + "/relay-names/sync?since=0", { cache: "no-store", signal: ctrl2.signal });
                    clearTimeout(to2);
                    if (r2 && r2.ok) {
                      _syncDirCache = await r2.json();
                      break;
                    }
                  } catch (e2) {
                    clearTimeout(to2);
                  }
                }
                if (!_syncDirCache) _syncDirCache = { records: [] };
              }
              for (const ev of Array.isArray(_syncDirCache.records) ? _syncDirCache.records : []) {
                const rec = _verifyDirRecord(ev);
                if (!rec || rec.pub !== wantKey2) continue;
                if (rec.url && rec.url !== u) {
                  resolvedUrl = rec.url;
                  if (rec.handle && !e.name) e.name = rec.handle;
                  break;
                }
              }
            } catch (err) {
            }
          }
          if (resolvedUrl) {
            const normalized = _netDocDialUrl(resolvedUrl);
            if (normalized) {
              moved.push(u);
              u = normalized;
              try {
                detail = await verifyRelayIdentityDetailed(u);
              } catch (err2) {
                detail = { proof: null, reached: false };
              }
              proof = detail && detail.proof;
            }
          }
        }
        if (!proof) continue;
        if (String(proof.relayPub || "").toLowerCase() !== String(e && e.pubkey || "").toLowerCase()) continue;
        const ok = await isNetworkRelay(cp, u, {
          verify: async () => proof,
          netEntries: churchRelayNet,
          origin: _adoptionOrigin(),
          pins: CANONICAL_RELAY_PUBS
        });
        if (!ok) continue;
        if (window.Fellowship.churchPub !== cp) break;
        if (!claimOnly) {
          if (_alreadyAMemberCandidate(u)) continue;
          try {
            window.Fellowship.addRelay(u);
            added.push(u);
          } catch (err) {
          }
        }
        try {
          const rec = readRec();
          const mine = rec[cp] && typeof rec[cp] === "object" ? rec[cp] : { hw: docAt, rows: {} };
          if (!mine.rows || typeof mine.rows !== "object") mine.rows = {};
          mine.rows[u] = String(proof.relayPub || "").toLowerCase();
          for (const x of moved) delete mine.rows[x];
          rec[cp] = mine;
          writeRec(rec);
          if (e.name && _relayHandle(e.name)) {
            try {
              const ns = JSON.parse(localStorage.getItem("trinityone.relaynames") || "{}");
              ns[cp] = _relayHandle(e.name);
              localStorage.setItem("trinityone.relaynames", JSON.stringify(ns));
            } catch (err) {
            }
          }
          if (moved.length) for (const x of _dropRevokedNetDocRows(cp, moved, rec)) {
            try {
              _gate.forget(x);
            } catch (err) {
            }
          }
        } catch (err) {
        }
      }
      _resendMembershipToNewBoxes(cp, before).catch(() => {
      });
      return added;
    } finally {
      _adoptingNetDoc = false;
      const _queued = [..._netDocAgain];
      _netDocAgain.clear();
      for (const q of _queued) {
        try {
          const _q = adoptChurchNetDocAddresses(q, { again: true });
          if (_q && _q.catch) _q.catch(() => {
          });
        } catch (e) {
        }
      }
    }
  }
  var _gate = createRelayGate({
    store: typeof localStorage !== "undefined" ? localStorage : null,
    verify: verifyRelayIdentity,
    netEntries: churchRelayNet,
    origin: _adoptionOrigin(),
    pins: CANONICAL_RELAY_PUBS,
    // TWO EVENTS, AND EACH HAS A JOB.
    //
    // `trinity-relays-verified` repaints the Relays sheet: it reads the gate to say which addresses are
    // carrying this church's traffic and which are not, and a relay that quietly stops being used is exactly
    // the invisible divergence this work exists to end.
    //
    // `trinity-relay-returned` is the app's existing ADVISORY re-subscribe signal — coalesced through the
    // scheduler, deliberately not the mandatory `trinity-reconnect` teardown. Without it a cold boot would
    // subscribe over an empty publish set, paint nothing, and stay that way until the 90-second beat came
    // round, even though the gate had admitted the church's relays a second later. A relay becoming usable is
    // precisely what that event means.
    onChange: () => {
      try {
        window.dispatchEvent(new CustomEvent("trinity-relays-verified"));
      } catch (e) {
      }
      try {
        window.dispatchEvent(new CustomEvent("trinity-relay-returned", { detail: { url: "" } }));
      } catch (e) {
      }
    }
  });
  function _netRelays(list, cp) {
    try {
      return _gate.admit(list, cp === void 0 ? window.Fellowship.churchPub : cp);
    } catch (e) {
      return [];
    }
  }
  var NO_NETWORK_RELAY = "no-network-relay";
  var isNoNetworkRelay = (e) => String(e && e.message || e || "").startsWith(NO_NETWORK_RELAY);
  function _restoreFold() {
    const seen = /* @__PURE__ */ new Map();
    let name = "", nameAt = 0;
    return {
      add(e) {
        if (!e) return;
        if (e.kind === 0) {
          if ((e.created_at || 0) < nameAt) return;
          nameAt = e.created_at || 0;
          try {
            name = (JSON.parse(e.content) || {}).name || name;
          } catch (x) {
          }
          return;
        }
        if (!Array.isArray(e.tags)) return;
        const d = _dtag(e);
        if (d.startsWith(NAME_D)) {
          if ((e.created_at || 0) < nameAt || !sk) return;
          const ct = _nameCipher(e.content, "m");
          if (!ct) return;
          try {
            const o = JSON.parse(decrypt(ct, getConversationKey(sk, pub)));
            if (o && typeof o.name === "string" && o.name) {
              name = o.name.slice(0, 40);
              nameAt = e.created_at || 0;
            }
          } catch (x) {
          }
          return;
        }
        if (!d.startsWith(MEMBER_D)) return;
        const cp = d.slice(MEMBER_D.length);
        if (!cp) return;
        let leftBody = false;
        try {
          leftBody = !!(JSON.parse(e.content) || {}).left;
        } catch (x) {
        }
        const left = (e.tags || []).some((t) => t[0] === "deleted" && t[1] === "1") || leftBody;
        const at = e.created_at || 0;
        const prev = seen.get(cp);
        if (!prev || at >= prev.at) seen.set(cp, { at, left });
      },
      result() {
        const churches = [...seen.entries()].filter(([, v]) => !v.left).sort((a, b) => b[1].at - a[1].at).map(([cp]) => cp);
        return { churches, name };
      }
    };
  }
  var _churchRelays = /* @__PURE__ */ new Map();
  var _churchList = /* @__PURE__ */ new Map();
  var _applying = /* @__PURE__ */ new Set();
  var LISTHW_KEY = "trinityone.relaylist.hw";
  function _loadHW(cp) {
    try {
      const v = JSON.parse(localStorage.getItem(LISTHW_KEY) || "{}")[cp];
      return typeof v === "number" && isFinite(v) ? v : 0;
    } catch {
      return 0;
    }
  }
  function _saveHW(cp, at) {
    try {
      const m = JSON.parse(localStorage.getItem(LISTHW_KEY) || "{}");
      if (typeof m[cp] !== "number" || at > m[cp]) {
        m[cp] = at;
        localStorage.setItem(LISTHW_KEY, JSON.stringify(m));
      }
    } catch {
    }
  }
  var CHURCH_BOXES_KEY = "trinityone.churchboxes";
  function _askOneRelay(url, filter, ms) {
    return new Promise((resolve) => {
      const events = [];
      let done = false, sub = null;
      const finish = (answered) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        try {
          sub && sub.close();
        } catch (e) {
        }
        resolve({ url, answered, events });
      };
      const timer = setTimeout(() => finish(false), ms);
      Promise.resolve().then(() => pool.ensureRelay(url, { connectionTimeout: ms })).then((relay) => {
        if (done) return;
        sub = relay.subscribe([filter], {
          eoseTimeout: ms + 2e3,
          onevent: (e) => {
            events.push(e);
          },
          oneose: () => finish(true),
          onclose: () => finish(false)
        });
      }).catch(() => finish(false));
    });
  }
  function _loadChurchBoxes(cp) {
    try {
      const m = JSON.parse(localStorage.getItem(CHURCH_BOXES_KEY) || "{}");
      return Array.isArray(m[cp]) ? m[cp] : [];
    } catch {
      return [];
    }
  }
  function _saveChurchBoxes(cp, urls) {
    try {
      const m = JSON.parse(localStorage.getItem(CHURCH_BOXES_KEY) || "{}");
      m[cp] = [...new Set(urls.filter(Boolean))];
      localStorage.setItem(CHURCH_BOXES_KEY, JSON.stringify(m));
    } catch {
    }
  }
  function _dropChurchBoxes(cp) {
    try {
      const m = JSON.parse(localStorage.getItem(CHURCH_BOXES_KEY) || "{}");
      delete m[cp];
      localStorage.setItem(CHURCH_BOXES_KEY, JSON.stringify(m));
    } catch {
    }
  }
  function _maybeDropRelay(url, exceptCp) {
    if (CANONICAL_RELAYS.includes(url) || DEFAULT_RELAYS.includes(url)) return;
    for (const [c, m] of _churchRelays) {
      if (c !== exceptCp && m.has(url)) return;
    }
    try {
      window.Fellowship.removeRelay(url);
    } catch {
    }
    try {
      pool.close([url]);
    } catch {
    }
  }
  function _netdocNamesUrl(url) {
    try {
      const rec = JSON.parse(localStorage.getItem("trinityone.relays.netdoc") || "{}") || {};
      for (const c of Object.keys(rec)) {
        const rows = rec[c] && rec[c].rows;
        if (rows && Object.prototype.hasOwnProperty.call(rows, url)) return true;
      }
    } catch (e) {
    }
    return false;
  }
  function _otherChurchPersistsBox(url, exceptCp) {
    try {
      const m = JSON.parse(localStorage.getItem(CHURCH_BOXES_KEY) || "{}") || {};
      for (const c of Object.keys(m)) {
        if (c !== exceptCp && Array.isArray(m[c]) && m[c].includes(url)) return true;
      }
    } catch (e) {
    }
    return false;
  }
  var _burnBaselineDone = /* @__PURE__ */ new Set();
  async function _applyChurchList(cp) {
    if (_applying.has(cp)) return;
    _applying.add(cp);
    try {
      const cur = _churchList.get(cp);
      if (!cur) return;
      const at = cur.at, want = cur.want;
      await Promise.all([...want].map(async (u) => {
        let info = null;
        try {
          info = await _relayInfo(u);
        } catch {
        }
        if ((_churchList.get(cp) || {}).at !== at) return;
        if (!info || info.enforces !== true) return;
        if (!_churchRelays.has(cp)) _churchRelays.set(cp, /* @__PURE__ */ new Map());
        _churchRelays.get(cp).set(u, info.relayPub || null);
        if (!(window.Fellowship.relays || []).includes(u)) window.Fellowship.addRelay(u);
      }));
      if ((_churchList.get(cp) || {}).at !== at) return;
      const own = _churchRelays.get(cp);
      if (own) for (const u of [...own.keys()]) {
        if (!want.has(u)) {
          own.delete(u);
          _maybeDropRelay(u, cp);
        }
      }
      if (!_burnBaselineDone.has(cp)) {
        _burnBaselineDone.add(cp);
        const baseline = _loadChurchBoxes(cp);
        const live = _churchRelays.get(cp);
        const kept = baseline.filter((u) => {
          if (live && live.has(u)) return true;
          if (want.has(u) || _netdocNamesUrl(u) || _otherChurchPersistsBox(u, cp)) return true;
          _maybeDropRelay(u, cp);
          return false;
        });
        const out = new Set(kept);
        if (live) for (const u of live.keys()) out.add(u);
        if (out.size) _saveChurchBoxes(cp, [...out]);
        else if (baseline.length) _dropChurchBoxes(cp);
      } else if (own && own.size) {
        _saveChurchBoxes(cp, [...own.keys()]);
      }
      _saveHW(cp, at);
    } finally {
      _applying.delete(cp);
    }
  }
  var RELAYDIR_KEY = "trinityone.relaydir";
  var RELAYDIR_MAX_BYTES = 4 * 1024 * 1024;
  var RELAYDIR_MAX_RECORDS = 5e3;
  var RELAYDIR_MIN_GAP_MS = 3e4;
  var ADOPT_PROBE_CAP = 2;
  var _refreshingDir = null;
  var _relayDirLastPull = 0;
  var _adoptProbing = 0;
  var _relayHandle = (n) => String(n || "").trim().toLowerCase().replace(/[^a-z0-9-]/g, "");
  function _ownRelayHandles() {
    const out = /* @__PURE__ */ new Set();
    try {
      const ns = JSON.parse(localStorage.getItem("trinityone.relaynames") || "{}");
      for (const k of Object.keys(ns || {})) {
        const h = _relayHandle(ns[k]);
        if (h) out.add(h);
      }
    } catch {
    }
    return out;
  }
  function _loadRelayDir() {
    try {
      const j = JSON.parse(localStorage.getItem(RELAYDIR_KEY) || "{}");
      return { since: Number(j.since) || 0, covered: Array.isArray(j.covered) ? j.covered : [], byHandle: j.byHandle && typeof j.byHandle === "object" ? j.byHandle : {} };
    } catch {
      return { since: 0, covered: [], byHandle: {} };
    }
  }
  function _verifyDirRecord(ev) {
    try {
      if (!ev || ev.kind !== 27235 || typeof ev.sig !== "string" || !verifyEvent2(ev)) return null;
      if ((ev.created_at || 0) > Math.floor(Date.now() / 1e3) + 300) return null;
      const tag = (n) => ((ev.tags || []).find((t) => Array.isArray(t) && t[0] === n) || [])[1];
      const handle = _relayHandle(tag("handle"));
      const url = String(tag("relay") || "");
      if (!handle || !/^wss:\/\/.+/i.test(url)) return null;
      return { handle, url, pub: ev.pubkey, at: ev.created_at || 0 };
    } catch {
      return null;
    }
  }
  async function refreshRelayDirectory(force) {
    if (_refreshingDir) return _refreshingDir;
    if (!force && Date.now() - _relayDirLastPull < RELAYDIR_MIN_GAP_MS) return;
    const own = _ownRelayHandles();
    if (!own.size) return;
    _relayDirLastPull = Date.now();
    _refreshingDir = (async () => {
      const dir = _loadRelayDir();
      const since = [...own].every((h) => dir.covered.includes(h)) ? dir.since : 0;
      for (const u of CANONICAL_RELAYS) {
        const base = u.replace(/^wss:\/\//i, "https://").replace(/^ws:\/\//i, "http://").replace(/\/relay\/?$/i, "");
        try {
          const ctrl = new AbortController();
          const to = setTimeout(() => {
            try {
              ctrl.abort();
            } catch (e) {
            }
          }, 8e3);
          const r = await Promise.race([
            fetch(base + "/relay-names/sync?since=" + encodeURIComponent(String(since)), { cache: "no-store", signal: ctrl.signal }),
            new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), 8500))
          ]);
          clearTimeout(to);
          if (!r || !r.ok) continue;
          const text = await r.text();
          if (typeof text !== "string" || text.length > RELAYDIR_MAX_BYTES) continue;
          const j = JSON.parse(text);
          const recs = Array.isArray(j && j.records) ? j.records.slice(0, RELAYDIR_MAX_RECORDS) : [];
          let maxAt = since;
          const nowSec = Math.floor(Date.now() / 1e3);
          for (const ev of recs) {
            const claimedAt = ev && Number(ev.created_at);
            if (claimedAt > maxAt && claimedAt <= nowSec) maxAt = claimedAt;
            const h = _relayHandle(((ev && Array.isArray(ev.tags) ? ev.tags : []).find((t) => Array.isArray(t) && t[0] === "handle") || [])[1]);
            if (!own.has(h)) continue;
            const rec = _verifyDirRecord(ev);
            if (!rec || !own.has(rec.handle)) continue;
            const cur = dir.byHandle[rec.handle];
            if (!cur || rec.at >= (cur.at || 0)) dir.byHandle[rec.handle] = { url: rec.url, pub: rec.pub, at: rec.at };
          }
          for (const h of Object.keys(dir.byHandle)) if (!own.has(h)) delete dir.byHandle[h];
          dir.since = maxAt;
          dir.covered = [...own];
          try {
            localStorage.setItem(RELAYDIR_KEY, JSON.stringify(dir));
          } catch {
          }
          return;
        } catch (e) {
        }
      }
    })().finally(() => {
      _refreshingDir = null;
    });
    return _refreshingDir;
  }
  var _resolving = /* @__PURE__ */ new Set();
  async function _reResolveRelayName(cp) {
    if (_resolving.has(cp)) return;
    let relayName;
    try {
      const ns = JSON.parse(localStorage.getItem("trinityone.relaynames") || "{}");
      relayName = ns[cp];
    } catch {
    }
    const handle = _relayHandle(relayName);
    if (!handle) return;
    _resolving.add(cp);
    try {
      try {
        await refreshRelayDirectory();
      } catch (e) {
      }
      const hit = _loadRelayDir().byHandle[handle];
      if (!hit || !hit.url) return;
      if ((window.Fellowship.relays || []).includes(hit.url)) return;
      if (_adoptProbing >= ADOPT_PROBE_CAP) return;
      let ok = false;
      _adoptProbing++;
      try {
        ok = await isNetworkRelay2(cp, hit.url);
      } catch (e) {
      } finally {
        _adoptProbing--;
      }
      if (ok) {
        if (!(window.Fellowship.relays || []).includes(hit.url)) window.Fellowship.setRelays([...window.Fellowship.relays || [], hit.url]);
      }
    } finally {
      _resolving.delete(cp);
    }
  }
  function _reResolveAllRelayNames() {
    let ns = {};
    try {
      ns = JSON.parse(localStorage.getItem("trinityone.relaynames") || "{}");
    } catch {
    }
    for (const cp of Object.keys(ns || {})) {
      try {
        _reResolveRelayName(cp);
      } catch (e) {
      }
    }
  }
  if (typeof window !== "undefined" && window.addEventListener) {
    window.addEventListener("trinity-relays", _reResolveAllRelayNames);
  }
  var DEAD_STRIKES_KEY = "trinityone.relays.deadstrikes";
  var RETIRE_STRIKES = 2;
  var RETIRE_PROBE_CAP = 3;
  var _retiring = /* @__PURE__ */ new Set();
  function _loadStrikes() {
    try {
      const m = JSON.parse(localStorage.getItem(DEAD_STRIKES_KEY) || "{}");
      return m && typeof m === "object" && !Array.isArray(m) ? m : {};
    } catch (e) {
      return {};
    }
  }
  function _saveStrikes(m) {
    try {
      localStorage.setItem(DEAD_STRIKES_KEY, JSON.stringify(m));
    } catch (e) {
    }
  }
  function _signedAssociation(cp, url, key) {
    const k = String(key || "").toLowerCase();
    if (!k) return false;
    try {
      const cur = _churchList.get(cp);
      if (cur && cur.want && cur.want.has(url)) return true;
    } catch (e) {
    }
    try {
      for (const v of Object.values(CANONICAL_RELAY_PUBS || {})) {
        const arr = Array.isArray(v) ? v : [v];
        if (arr.some((x) => String(x).toLowerCase() === k)) return true;
      }
    } catch (e) {
    }
    try {
      const rec = JSON.parse(localStorage.getItem("trinityone.relays.netdoc") || "{}") || {};
      for (const c of Object.keys(rec)) {
        const rows = rec[c] && rec[c].rows;
        if (rows) {
          for (const u of Object.keys(rows)) if (String(rows[u] || "").toLowerCase() === k) return true;
        }
      }
    } catch (e) {
    }
    return false;
  }
  async function _retireDeadRows(cp) {
    if (!cp || _retiring.has(cp)) return;
    _retiring.add(cp);
    try {
      const list = (window.Fellowship.relays || []).filter((u) => u && /^wss:\/\//i.test(u) && !CANONICAL_RELAYS.includes(u) && !DEFAULT_RELAYS.includes(u));
      if (!list.length) return;
      const strikes = _loadStrikes();
      let probed = 0, changed = false;
      const reset = (u) => {
        if (strikes[u]) {
          delete strikes[u];
          changed = true;
        }
      };
      for (const u of list) {
        if (probed >= RETIRE_PROBE_CAP) break;
        if (_netdocNamesUrl(u) || _otherChurchPersistsBox(u, null)) {
          reset(u);
          continue;
        }
        let detail;
        try {
          detail = await verifyRelayIdentityDetailed(u);
        } catch (e) {
          detail = { proof: null, reached: false };
        }
        probed++;
        if (window.Fellowship.churchPub !== cp) break;
        if (!detail || !detail.reached) {
          reset(u);
          continue;
        }
        const proof = detail.proof;
        if (proof && _signedAssociation(cp, u, proof.relayPub)) {
          reset(u);
          continue;
        }
        strikes[u] = (Number(strikes[u]) || 0) + 1;
        changed = true;
        if (strikes[u] >= RETIRE_STRIKES) {
          delete strikes[u];
          _maybeDropRelay(u, cp);
          try {
            const boxes = _loadChurchBoxes(cp);
            if (boxes.includes(u)) _saveChurchBoxes(cp, boxes.filter((x) => x !== u));
          } catch (e) {
          }
          try {
            _gate.forget(u);
          } catch (e) {
          }
        }
      }
      if (changed) _saveStrikes(strikes);
    } finally {
      _retiring.delete(cp);
    }
  }
  var CHURCHLIST_REREAD_MS = 2e4;
  var CHURCHLIST_SETTLE_MS = 3e3;
  var _crWatch = null;
  var _crLast = 0;
  var _crOpening = false;
  function _crMono() {
    try {
      return performance.now();
    } catch (e) {
      return Date.now();
    }
  }
  function _stopChurchRelaysWatch() {
    const w = _crWatch;
    _crWatch = null;
    if (w) {
      try {
        w.stop();
      } catch (e) {
      }
    }
  }
  function _watchChurchRelays(cp) {
    if (_crOpening) return _crWatch;
    if (!cp) {
      _stopChurchRelaysWatch();
      return null;
    }
    const same = !!_crWatch && _crWatch.cp === cp;
    if (same && _crWatch.over > 0) {
      const age = _crMono() - _crLast;
      if (age < CHURCHLIST_SETTLE_MS) return _crWatch;
      if (age < CHURCHLIST_REREAD_MS && _crHealthy()) return _crWatch;
    }
    _crOpening = true;
    try {
      _stopChurchRelaysWatch();
      let stop = null;
      try {
        stop = window.Fellowship.subscribeChurchRelays(cp);
      } catch (e) {
      }
      let over = 0;
      try {
        over = churchRelays().length;
      } catch (e) {
      }
      _crWatch = { cp, stop: typeof stop === "function" ? stop : () => {
      }, over };
      _crLast = _crMono();
    } finally {
      _crOpening = false;
    }
    return _crWatch;
  }
  function _crHealthy() {
    try {
      return window.Fellowship.relaysHealthy() === true;
    } catch (e) {
      return false;
    }
  }
  function relaysForChurch(cp) {
    const own = cp && _churchRelays.get(cp);
    const foreign = _otherChurchesNetDocRows(cp);
    const global = (window.Fellowship.relays || []).filter((u) => !foreign.has(u));
    const ownUrls = own ? [...own.keys()] : [];
    return _netRelays([.../* @__PURE__ */ new Set([...global, ...ownUrls, ...CANONICAL_RELAYS])], cp);
  }
  function publishSetFor(cp) {
    const live = cp && _churchRelays.get(cp) ? [..._churchRelays.get(cp).keys()] : [];
    const persisted = live.length ? live : _loadChurchBoxes(cp);
    if (!persisted.length) return relaysForChurch(cp);
    const canonical = CANONICAL_RELAYS;
    const signed = [];
    try {
      const doc = cp && _relayNetCache.get(cp);
      const keys = new Set((doc && doc.entries || []).map((e) => String(e && e.pubkey || "").toLowerCase()).filter(Boolean));
      if (keys.size) {
        for (const u of window.Fellowship.relays || []) {
          if (!u || persisted.includes(u)) continue;
          const k = _gate.provedKey(u, cp);
          if (k && keys.has(k)) signed.push(u);
        }
      }
    } catch (e) {
    }
    return _netRelays([.../* @__PURE__ */ new Set([...persisted, ...signed, ...canonical])], cp);
  }
  function _inviteHostIsPrivate(url) {
    let h = "";
    try {
      h = new URL(String(url || "")).hostname.toLowerCase();
    } catch (e) {
      return true;
    }
    h = h.replace(/^\[/, "").replace(/\]$/, "").replace(/\.$/, "");
    if (!h) return true;
    if (h === "localhost" || h.endsWith(".localhost")) return true;
    if (h.endsWith(".local") || h.endsWith(".lan") || h === "home.arpa" || h.endsWith(".home.arpa") || h.endsWith(".internal")) return true;
    if (h.includes(":")) {
      if (h === "::1" || h === "::") return true;
      if (/^f[cd][0-9a-f]{0,2}:/.test(h)) return true;
      if (/^fe[89a-f][0-9a-f]?:/.test(h)) return true;
      if (h.startsWith("::ffff:")) return true;
      if (/^::[0-9a-f]{1,4}(:[0-9a-f]{1,4})?$/.test(h)) return true;
      if (h.startsWith("64:ff9b:")) return true;
      return false;
    }
    const m = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(h);
    if (m) {
      const a = +m[1], b = +m[2];
      return a === 127 || a === 0 || a === 10 || a === 172 && b >= 16 && b <= 31 || a === 192 && b === 168 || a === 100 && b >= 64 && b <= 127 || a === 169 && b === 254 || a >= 224;
    }
    if (!h.includes(".")) return true;
    return false;
  }
  function groupReadRelays(cp) {
    if (!cp) return _netRelays([...CANONICAL_RELAYS]);
    return relaysForChurch(cp);
  }
  function memberChurchPubs() {
    const out = /* @__PURE__ */ new Set();
    try {
      const l = JSON.parse(localStorage.getItem("trinityone.followedChurches") || "[]") || [];
      for (const f of l) {
        if (!f || !f.id || f.kind === "network") continue;
        const h = toPub(f.id);
        if (h) out.add(h);
      }
    } catch (e) {
    }
    try {
      if (window.Fellowship.churchPub) out.add(window.Fellowship.churchPub);
    } catch (e) {
    }
    return [...out];
  }
  function profilePublishRelays() {
    const set = /* @__PURE__ */ new Set();
    for (const cp of memberChurchPubs()) {
      try {
        for (const u of publishSetFor(cp)) set.add(u);
      } catch (e) {
      }
    }
    if (!set.size) for (const u of _netRelays([...CANONICAL_RELAYS])) set.add(u);
    return [...set];
  }
  function _peerInChurch(cp, peer) {
    if (!peer) return false;
    if (peer === cp) return true;
    try {
      const m = _memHub(cp).byPub.get(peer);
      return _isMember(m) && !_superseded(cp, peer);
    } catch (e) {
      return false;
    }
  }
  function dmSendRelays(peer) {
    const set = /* @__PURE__ */ new Set();
    for (const cp of memberChurchPubs()) {
      if (!_peerInChurch(cp, peer)) continue;
      try {
        for (const u of publishSetFor(cp)) set.add(u);
      } catch (e) {
      }
    }
    if (!set.size) for (const u of _netRelays([...CANONICAL_RELAYS])) set.add(u);
    return [...set];
  }
  function dmReadRelays() {
    const set = /* @__PURE__ */ new Set();
    for (const cp of memberChurchPubs()) {
      try {
        for (const u of relaysForChurch(cp)) set.add(u);
      } catch (e) {
      }
    }
    if (!set.size) for (const u of _netRelays([...CANONICAL_RELAYS])) set.add(u);
    return [...set];
  }
  var RELAYS_KEY = "trinityone.relays";
  function loadRelays() {
    try {
      const r = JSON.parse(localStorage.getItem(RELAYS_KEY) || "null");
      if (Array.isArray(r) && r.length) return r;
    } catch {
    }
    return (DEFAULT_RELAYS.length ? DEFAULT_RELAYS : CANONICAL_RELAYS).slice();
  }
  var UNNAMED = "Member";
  var COLORS = ["#5E8C6A", "#C2913A", "#C25A38", "#5360D6", "#1F9488", "#C24B7A"];
  function hashStr(s) {
    let h = 0;
    for (let i3 = 0; i3 < s.length; i3++) h = h * 31 + s.charCodeAt(i3) >>> 0;
    return h;
  }
  function profile(pub2) {
    const h = hashStr(pub2 || "");
    return { pubkey: pub2, handle: "", color: COLORS[(h >>> 8) % COLORS.length] };
  }
  var pool = new SimplePool();
  var _poolSubMany = pool.subscribeMany.bind(pool);
  pool.subscribeMany = (urls, filters, handlers) => {
    const u = (Array.isArray(urls) ? urls : []).filter(Boolean);
    if (u.length) return _poolSubMany(u, filters, handlers);
    try {
      setTimeout(() => {
        try {
          if (handlers && handlers.oneose) handlers.oneose();
        } catch (e) {
        }
      }, 0);
    } catch (e) {
    }
    return { close() {
    } };
  };
  var _poolQuerySync = pool.querySync.bind(pool);
  pool.querySync = (urls, filter, opts) => {
    const u = (Array.isArray(urls) ? urls : []).filter(Boolean);
    return u.length ? _poolQuerySync(u, filter, opts) : Promise.resolve([]);
  };
  try {
    const _ensure = pool.ensureRelay.bind(pool);
    pool.ensureRelay = function(url, params) {
      return Promise.resolve(_ensure(url, params)).then((r) => {
        try {
          if (r && r.publishTimeout < 11e3) r.publishTimeout = 11e3;
        } catch (e) {
        }
        try {
          _relayUp(url, r);
        } catch (e) {
        }
        try {
          _watchRelayClose(url, r);
        } catch (e) {
        }
        return r;
      }, (err) => {
        _relayFailed(url);
        throw err;
      });
    };
  } catch (e) {
  }
  var _liveRelay = /* @__PURE__ */ new Map();
  var _relayDown = /* @__PURE__ */ new Set();
  function _relayKey2(url) {
    try {
      return normalizeURL2(url);
    } catch (e) {
      return String(url || "");
    }
  }
  function _relayFailed(url) {
    try {
      _relayDown.add(_relayKey2(url));
    } catch (e) {
    }
  }
  function _relayUp(url, live) {
    if (!live) return;
    const key = _relayKey2(url);
    const prev = _liveRelay.get(key);
    _liveRelay.set(key, live);
    const wasDown = _relayDown.delete(key);
    if (prev === live) return;
    if (prev === void 0 && !wasDown) return;
    window.dispatchEvent(new CustomEvent("trinity-relay-returned", { detail: { url } }));
  }
  pool.onRelayConnectionSuccess = (url) => {
    try {
      _relayUp(url, pool.relays.get(url));
    } catch (e) {
    }
  };
  pool.onRelayConnectionFailure = (url) => {
    _relayFailed(url);
  };
  var _REDIAL_MS = [5e3, 15e3, 45e3, 12e4, 3e5];
  var _redialState = /* @__PURE__ */ new Map();
  var _closedByUs = /* @__PURE__ */ new WeakSet();
  try {
    const _close = pool.close.bind(pool);
    pool.close = function(urls) {
      try {
        for (const u of urls || []) {
          const r = pool.relays.get(_relayKey2(u));
          if (r) _closedByUs.add(r);
        }
      } catch (e) {
      }
      return _close(urls);
    };
  } catch (e) {
  }
  var _REDIAL_STABLE_MS = 6e4;
  function _watchRelayClose(url, r) {
    if (!r || r._t1Watched) return;
    r._t1Watched = true;
    r._t1At = Date.now();
    const prev = r.onclose;
    r.onclose = function() {
      try {
        if (typeof prev === "function") prev.apply(this, arguments);
      } catch (e) {
      }
      try {
        if (_closedByUs.has(r)) return;
        if (Date.now() - (r._t1At || 0) >= _REDIAL_STABLE_MS) _redialState.delete(_relayKey2(url));
        _scheduleRedial(url);
      } catch (e) {
      }
    };
  }
  function _scheduleRedial(url) {
    const key = _relayKey2(url);
    let st = _redialState.get(key);
    if (!st) {
      st = { n: 0, timer: null };
      _redialState.set(key, st);
    }
    if (st.timer) return;
    if (st.n >= _REDIAL_MS.length) {
      _redialState.delete(key);
      _bridgeToReResolve(url);
      return;
    }
    const delay = _REDIAL_MS[st.n] + Math.floor(Math.random() * 5e3);
    st.timer = setTimeout(() => {
      st.timer = null;
      _redialNow(url, key, st);
    }, delay);
  }
  async function _redialNow(url, key, st) {
    try {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") {
        _redialState.delete(key);
        return;
      }
      if (!_netRelays([url]).length) {
        _redialState.delete(key);
        return;
      }
      const there = pool.relays.get(key);
      if (there && there.connected) {
        _redialState.delete(key);
        return;
      }
      st.n++;
      await pool.ensureRelay(url);
    } catch (e) {
      _scheduleRedial(url);
    }
  }
  function _bridgeToReResolve(url) {
    if (CANONICAL_RELAYS.includes(url)) return;
    let ns = {};
    try {
      ns = JSON.parse(localStorage.getItem("trinityone.relaynames") || "{}");
    } catch {
    }
    for (const cp of Object.keys(ns)) {
      if (_relayHandle(ns[cp])) {
        _reResolveAllRelayNames();
        return;
      }
    }
  }
  var sk = null;
  var pub = null;
  var _needAuth = true;
  var _lastStampF = /* @__PURE__ */ new Map();
  function _monotonicF(tmpl) {
    const d = ((tmpl.tags || []).find((t) => t[0] === "d") || [])[1] || "kind:" + tmpl.kind;
    const nowS = Math.floor(Date.now() / 1e3);
    const want = tmpl.created_at || nowS;
    const last = _lastStampF.get(d) || 0;
    let at = want > last ? want : last + 1;
    if (at > nowS + 600) at = want;
    _lastStampF.set(d, at);
    return at === tmpl.created_at ? tmpl : { ...tmpl, created_at: at };
  }
  var _relayAuthedAt = 0;
  var _relayAuthOkAt = 0;
  var _relayAuth = /* @__PURE__ */ new Map();
  var _relaySkewSec = 0;
  var _skewMeasuredAt = 0;
  function _noteAuthAccepted(url) {
    Promise.resolve().then(() => {
      let r = null;
      try {
        r = pool.relays.get(normalizeURL2(url));
      } catch (e) {
      }
      const p = r && r.authPromise;
      if (!p || typeof p.then !== "function") return;
      const key = normalizeURL2(url);
      p.then(
        () => {
          _relayAuthOkAt = Date.now();
          _relayAuth.set(key, { okAt: Date.now(), failedAt: 0, reason: "" });
        },
        (err) => {
          _relayAuth.set(key, { okAt: 0, failedAt: Date.now(), reason: String(err && err.message || err || "refused").slice(0, 120) });
        }
      );
    });
  }
  function authState() {
    let okAt = 0, failedAt = 0, reason = "";
    for (const v of _relayAuth.values()) {
      if (v.okAt > okAt) okAt = v.okAt;
      if (v.failedAt > failedAt) {
        failedAt = v.failedAt;
        reason = v.reason;
      }
    }
    return { okAt, failedAt, reason, failed: !!failedAt && !okAt, skewSec: _relaySkewSec, skewAt: _skewMeasuredAt };
  }
  var CLOCK_FAULT_SEC = 300;
  function clockLooksWrong() {
    return !!_skewMeasuredAt && Math.abs(_relaySkewSec) >= CLOCK_FAULT_SEC;
  }
  async function measureRelaySkew(preferUrl) {
    const cands = [];
    const add2 = (u) => {
      const v = String(u || "");
      if (v && !cands.includes(v)) cands.push(v);
    };
    add2(preferUrl);
    for (const [k, v] of _relayAuth) if (v.failedAt && !v.okAt) add2(k);
    try {
      (churchRelays() || []).forEach(add2);
    } catch (e) {
    }
    (window.Fellowship.relays || []).forEach(add2);
    for (const url of cands) {
      const base = String(url).replace(/^wss:/i, "https:").replace(/^ws:/i, "http:").replace(/\/relay\/?$/i, "");
      if (!/^https?:\/\/.+/i.test(base)) continue;
      try {
        const r = await fetch(base + "/status", { cache: "no-store", signal: AbortSignal.timeout(6e3) });
        if (!r.ok) continue;
        const j = await r.json();
        if (!j || typeof j.now !== "number") continue;
        _relaySkewSec = Math.round(Date.now() / 1e3 - j.now);
        _skewMeasuredAt = Date.now();
        return _relaySkewSec;
      } catch (e) {
      }
    }
    return 0;
  }
  var _sgSelf = { cp: "", me: "", isMinor: false, known: false };
  var SG_ASSUME_KEY = "trinityone.sgassume.";
  var _mePub = () => window.Fellowship && window.Fellowship.myPubkey || pub || "";
  function _sgMine(cp) {
    const me = _mePub();
    return cp && me && _sgSelf.cp === cp && _sgSelf.me === me ? _sgSelf : null;
  }
  async function _assumeMinor(cp) {
    if (!cp) return false;
    const me = _mePub();
    const slot = me ? SG_ASSUME_KEY + cp + "|" + me : "";
    const mine = _sgMine(cp);
    if (mine && mine.known) {
      const v = mine.isMinor ? "1" : "0";
      if (slot && _mayCache()) {
        try {
          if (localStorage.getItem(slot) !== v) localStorage.setItem(slot, v);
        } catch (e) {
        }
        try {
          localStorage.removeItem(SG_ASSUME_KEY + cp);
        } catch (e) {
        }
      }
      return !!mine.isMinor;
    }
    if (slot) {
      try {
        const v = localStorage.getItem(slot);
        if (v === "0") return false;
        if (v === "1") return true;
      } catch (e) {
      }
    }
    const audience = await _fetchChildCareAudience(cp);
    if (audience === null) return true;
    return audience.length > 0;
  }
  async function _minorStanding(cp) {
    if (!cp) return "unknown";
    const me = _mePub();
    if (!me) return "unknown";
    const mine = _sgMine(cp);
    if (mine && mine.known) return mine.isMinor ? "marked" : "unmarked";
    try {
      const v = localStorage.getItem(SG_ASSUME_KEY + cp + "|" + me);
      if (v === "1") return "marked";
      if (v === "0") return "unmarked";
    } catch (e) {
    }
    const rec = await _fetchMyClearance(cp);
    if (!rec) return "unknown";
    if (rec.found === true) return rec.minor ? "marked" : "unmarked";
    if (rec.found === false) return "unmarked";
    return "unknown";
  }
  async function _careNeedRefusal(cp) {
    const mine = _sgMine(cp);
    if (mine && mine.isMinor) return "minor-cannot-open";
    const sure = !!(mine && (mine.isMinor || mine.known));
    if (!sure) {
      const audience = await _fetchChildCareAudience(cp);
      if (audience === null) return "unknown-clearance";
      if (audience.length) return "unknown-clearance";
    }
    return "";
  }
  pool.automaticallyAuth = (url) => async (authEvent) => {
    if (!_needAuth) throw new Error("nip42: auth declined \u2014 no gated resource for this member");
    if (!_gate.admits(url)) throw new Error("nip42: relay not admitted");
    if (!sk) {
      try {
        await window.Fellowship.ready;
      } catch {
      }
    }
    if (!sk) throw new Error("no key");
    _relayAuthedAt = Date.now();
    _armAuthRefetch();
    _noteAuthAccepted(url);
    return finalizeEvent2(authEvent, sk);
  };
  var _authRefetchArmed = false;
  var _authRefetchT = null;
  function _armAuthRefetch() {
    if (_authRefetchArmed) return;
    _authRefetchArmed = true;
    if (_authRefetchT) clearTimeout(_authRefetchT);
    _authRefetchT = setTimeout(() => {
      _authRefetchT = null;
      try {
        refetchChurchDocs();
      } catch (e) {
      }
      setTimeout(() => {
        try {
          window.Fellowship.syncSealedNames();
        } catch (e) {
        }
      }, 2500);
    }, 1300);
  }
  var _relayInfoCache = /* @__PURE__ */ new Map();
  function _relayInfo(wssUrl) {
    if (_relayInfoCache.has(wssUrl)) return _relayInfoCache.get(wssUrl);
    const p = (async () => {
      try {
        const httpUrl = String(wssUrl).replace(/^wss:\/\//i, "https://").replace(/^ws:\/\//i, "http://").replace(/\/+$/, "");
        const ctrl = new AbortController();
        const to = setTimeout(() => {
          try {
            ctrl.abort();
          } catch (e) {
          }
        }, 6e3);
        const info = await Promise.race([
          (async () => {
            const res = await fetch(httpUrl, { headers: { Accept: "application/nostr+json" }, signal: ctrl.signal });
            return res.ok ? res.json() : null;
          })(),
          new Promise((_, rej) => setTimeout(() => rej(new Error("relay-info timeout")), 6500))
        ]);
        clearTimeout(to);
        return info && info.trinityone ? { ...info.trinityone, name: info.name || "" } : null;
      } catch {
        return null;
      }
    })();
    p.then((v) => {
      if (!v) _relayInfoCache.delete(wssUrl);
    });
    _relayInfoCache.set(wssUrl, p);
    return p;
  }
  if (typeof window !== "undefined") {
    window.addEventListener("unhandledrejection", (e) => {
      const m = e && e.reason && (e.reason.message || String(e.reason));
      if (m && /auth[\s-]?(timed out|required|failed)|no key/i.test(m)) e.preventDefault();
    });
  }
  var profiles = {};
  var pendingProfiles = /* @__PURE__ */ new Set();
  var ABOUT_MAX = 160;
  function _profileAbout(v) {
    if (typeof v !== "string") return "";
    return v.length > ABOUT_MAX ? v.slice(0, ABOUT_MAX).replace(/[\uD800-\uDBFF]$/, "") : v;
  }
  function _profilePin(v) {
    if (!v || typeof v !== "object" || Array.isArray(v)) return null;
    if (typeof v.ref !== "string" || typeof v.text !== "string" || typeof v.version !== "string") return null;
    if (!v.ref || v.ref.length > 80 || !v.text || v.version.length > 40) return null;
    return { ref: v.ref, text: v.text.slice(0, 500).replace(/[\uD800-\uDBFF]$/, ""), version: v.version };
  }
  var _profQueue = /* @__PURE__ */ new Set();
  var _profTimer = null;
  function _flushProfiles() {
    _profTimer = null;
    const authors = [..._profQueue];
    _profQueue.clear();
    if (!authors.length) return;
    const sub = pool.subscribeMany(groupReadRelays(window.Fellowship.churchPub), [{ kinds: [0], authors }], {
      onevent(e) {
        try {
          const m = JSON.parse(e.content);
          const had = profiles[e.pubkey] || {};
          profiles[e.pubkey] = { ...had, name: m.name || m.display_name || had.name || "", picture: m.picture || "", about: _profileAbout(m.about), pinnedVerse: _profilePin(m.pinnedVerse), k0: true, nip05: m.nip05 || "", hidden: !!m.hidden, av: m.av || void 0 };
          _k0Seen.add(e.pubkey);
          _recoverOwnProfile(e);
          saveProfiles();
          window.dispatchEvent(new CustomEvent("trinity-profiles", { detail: { pubkey: e.pubkey } }));
        } catch {
        }
      },
      // Mark on EOSE too: a member who has published no kind-0 at all must not be re-asked for ever.
      oneose() {
        authors.forEach((pk) => {
          pendingProfiles.delete(pk);
          _k0Seen.add(pk);
        });
        try {
          sub.close();
        } catch {
        }
      }
    });
  }
  var PROFILE_KEY = "trinityone.profile";
  var UNAVAIL_MIRROR = "trinityone.unavail.";
  var _profilePubFor = "";
  var _profilePubBody = "";
  var PROFILES_KEY = "trinityone.profiles";
  var _k0Seen = /* @__PURE__ */ new Set();
  var _nameHubOpened = /* @__PURE__ */ new Set();
  function _ensureCrossChurchNames(pubkeys) {
    const active = window.Fellowship && window.Fellowship.churchPub || "";
    const unnamed = pubkeys.filter((pk) => pk && !(profiles[pk] && profiles[pk].name) && pk !== pub);
    if (!unnamed.length) return;
    for (const cp of memberChurchPubs()) {
      if (cp === active || _nameHubOpened.has(cp)) continue;
      _nameHubOpened.add(cp);
      const stop = _onChurchDocs(cp, {
        want: [NAME_D],
        onevent(e, d) {
          if (d !== NAME_D + cp) return;
          _recoverOwnName(cp, e);
          _openSealedName(cp, e.pubkey, e.content);
        },
        oneose() {
          try {
            window.dispatchEvent(new CustomEvent("trinity-profiles", { detail: { pubkey: null } }));
          } catch (x) {
          }
          stop();
        }
      });
    }
  }
  try {
    const c = JSON.parse(localStorage.getItem(PROFILES_KEY) || "{}");
    if (c && typeof c === "object") Object.assign(profiles, c);
  } catch {
  }
  var _mayCache = () => !!sk;
  var _profSaveT = null;
  function _writeProfiles(obj) {
    try {
      localStorage.setItem(PROFILES_KEY, JSON.stringify(obj));
      return true;
    } catch (e) {
      return false;
    }
  }
  var _profShedWarned = false;
  function saveProfiles() {
    if (!_mayCache()) return;
    if (_profSaveT) return;
    _profSaveT = setTimeout(() => {
      _profSaveT = null;
      if (_writeProfiles(profiles)) return;
      const lean = {};
      for (const k of Object.keys(profiles)) {
        const v = profiles[k] || {};
        lean[k] = { ...v, picture: "" };
      }
      if (_writeProfiles(lean)) {
        if (!_profShedWarned) {
          _profShedWarned = true;
          console.warn("[fellowship] profile cache full \u2014 keeping names, dropping cached photos");
        }
        return;
      }
      const keys = Object.keys(lean);
      for (let keep = Math.floor(keys.length / 2); keep >= 50; keep = Math.floor(keep / 2)) {
        const cut = {};
        for (const k of keys.slice(-keep)) cut[k] = lean[k];
        if (_writeProfiles(cut)) {
          console.warn("[fellowship] profile cache full \u2014 kept the " + keep + " most recent names only");
          return;
        }
      }
      console.warn("[fellowship] profile cache could not be written at all \u2014 names will be refetched every launch");
    }, 800);
  }
  var MEMBERS_KEY = "trinityone.members.";
  var MEMBERCOUNT_KEY = "trinityone.membercount.";
  function loadMembersCache(cp) {
    try {
      const a = JSON.parse(localStorage.getItem(MEMBERS_KEY + cp) || "[]");
      return Array.isArray(a) ? a : [];
    } catch {
      return [];
    }
  }
  function saveMembersCache(cp, list) {
    if (!_mayCache()) return;
    try {
      localStorage.setItem(MEMBERS_KEY + cp, JSON.stringify(list.slice(0, 500)));
    } catch {
    }
  }
  function loadCountCache(cp) {
    const n = parseInt(localStorage.getItem(MEMBERCOUNT_KEY + cp) || "", 10);
    return Number.isFinite(n) ? n : null;
  }
  function saveCountCache(cp, n) {
    if (!_mayCache()) return;
    try {
      localStorage.setItem(MEMBERCOUNT_KEY + cp, String(n));
    } catch {
    }
  }
  function _wantsEncrypted(groupId, hint) {
    if (hint === true) return true;
    const g = _groupDoc(groupId);
    return !!(g && g.encrypted);
  }
  function _groupDoc(gid) {
    try {
      const cp = window.Fellowship.churchPub;
      if (!cp || !gid) return null;
      return loadDocCache("groups", cp).find((g) => g && g.id === gid) || null;
    } catch (e) {
      return null;
    }
  }
  function loadDocCache(prefix, cp) {
    try {
      const a = JSON.parse(localStorage.getItem("trinityone." + prefix + "." + cp) || "[]");
      return Array.isArray(a) ? a : [];
    } catch {
      return [];
    }
  }
  function saveDocCache(prefix, cp, list) {
    if (!_mayCache()) return;
    try {
      localStorage.setItem("trinityone." + prefix + "." + cp, JSON.stringify(list.slice(0, 300)));
    } catch {
    }
  }
  var _churchRoster = /* @__PURE__ */ new Map();
  var _groupLeaders = /* @__PURE__ */ new Map();
  var _groupPolicy = /* @__PURE__ */ new Map();
  var _fireTrust = () => {
    try {
      window.dispatchEvent(new CustomEvent("trinity-church-trust"));
    } catch {
    }
  };
  var APPROVED_D = "trinityone/approved:";
  var CLEARANCE_D = "trinityone/clearance:";
  var VOICE_D = "trinityone/voice:";
  var _churchVoices = /* @__PURE__ */ new Map();
  function _absorbRoster(cp, d, e) {
    if (d !== "trinityone/stewards:" + cp || e.pubkey !== cp) return false;
    let pks = [];
    try {
      pks = JSON.parse(e.content).pubkeys || [];
    } catch {
    }
    _churchRoster.set(cp, new Set(pks));
    _fireTrust();
    return true;
  }
  function _absorbVoice(cp, d, e) {
    if (d !== VOICE_D + cp || e.pubkey !== cp) return false;
    try {
      const c = _openChurchDoc(cp, e.content);
      if (c) _churchVoices.set(cp, { self: c.self || null, public: c.public || {} });
    } catch {
    }
    _fireTrust();
    return true;
  }
  function churchVoiceFor(pubkey) {
    const pk = String(pubkey || "").toLowerCase();
    for (const [cp, v] of _churchVoices) {
      if (!v) continue;
      if (String(cp).toLowerCase() === pk) return { isChurch: true, ...v.self || {} };
      const named = v.public && (v.public[pubkey] || v.public[pk]);
      if (named && named.name) return { isChurch: false, ...named };
    }
    return null;
  }
  function _churchVoice(cp, doc) {
    const by = doc && doc._by;
    return by === void 0 || by === cp || !!(_churchRoster.get(cp) && _churchRoster.get(cp).has(by));
  }
  function _noteGroupLeaders(cp, id, content, author) {
    if (author !== cp && !(_churchRoster.get(cp) && _churchRoster.get(cp).has(author))) return;
    _groupLeaders.set(id, new Set(Array.isArray(content && content.leaders) ? content.leaders : []));
    const p = String(content && content.eventPolicy || "");
    if (p === "stewards" || p === "leaders" || p === "everyone") _groupPolicy.set(id, p);
    else _groupPolicy.delete(id);
    _fireTrust();
  }
  function _groupEventTrusted(cp, gid, by) {
    if (by === void 0 || by === cp) return true;
    if (_churchRoster.get(cp) && _churchRoster.get(cp).has(by)) return true;
    if (!gid) return false;
    const policy = _groupPolicy.get(gid) || "leaders";
    if (policy === "stewards") return false;
    if (_groupLeaders.get(gid) && _groupLeaders.get(gid).has(by)) return true;
    return policy === "everyone";
  }
  function _evExceptions(x) {
    if (!x || typeof x !== "object" || Array.isArray(x)) return {};
    const out = {};
    const keys = Object.keys(x).filter((k) => /^\d{4}-\d{2}-\d{2}$/.test(k)).sort();
    for (const k of keys) {
      const v = x[k];
      if (!v || typeof v !== "object") continue;
      if (v.skip === true) out[k] = { skip: true };
      else if (typeof v.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v.date)) out[k] = { date: v.date };
      if (Object.keys(out).length >= 200) break;
    }
    return out;
  }
  var SINCE_SLOP = 3 * 86400;
  var FUTURE_SKEW = 900;
  var FULL_SYNC_S = 86400;
  var HUB_SAVE_CAP = 3e6;
  var DOCSHUB_KEY = "trinityone.docshub.";
  var MEMHUB_KEY = "trinityone.memhub.";
  var DMSEEN_KEY = "trinityone.dmseen.";
  var _dtag = (e) => (e.tags.find((t) => t[0] === "d") || [])[1] || "";
  var _slimEvt = (e) => ({ id: e.id, pubkey: e.pubkey, created_at: e.created_at, kind: e.kind, tags: e.tags, content: e.content });
  var _hubCursor = (hub, e) => {
    const t = e.created_at || 0;
    if (t > hub.since && t <= Math.floor(Date.now() / 1e3) + FUTURE_SKEW) {
      hub.since = t;
      hub.dirty = true;
    }
  };
  var _hubSince = (hub) => {
    const nowS = Math.floor(Date.now() / 1e3);
    if ((hub.fullAt || 0) > nowS + FUTURE_SKEW) hub.fullAt = 0;
    hub.pendingRefull = !!(hub.fullPreAuth && _relayAuthedAt && !hub.refullDone);
    hub.pendingFull = !hub.since || nowS - (hub.fullAt || 0) > FULL_SYNC_S || hub.pendingRefull;
    return hub.pendingFull ? 0 : Math.max(0, hub.since - SINCE_SLOP);
  };
  var _hubSinceKind1 = (hub) => Math.max(0, (hub.since || 0) - SINCE_SLOP);
  var _hubEosed = (hub, full, unanswered, save, refull) => {
    hub.eosed = true;
    if (full || !hub.fullPreAuth) hub.eosedAt = Date.now();
    if (!full) return;
    Promise.resolve().then(() => {
      if (unanswered && unanswered()) return;
      if (refull) hub.refullDone = true;
      hub.fullAt = Math.floor(Date.now() / 1e3);
      hub.dirty = true;
      hub.fullPreAuth = !(_relayAuthOkAt && Date.now() >= _relayAuthOkAt);
      if (save) save(hub);
    });
  };
  var RESEAT_D = "trinityone/reseat:";
  var _reseatOld = /* @__PURE__ */ new Map();
  var _reseatAt = /* @__PURE__ */ new Map();
  var _nameKeys = /* @__PURE__ */ new Map();
  var _nameKeyTs = /* @__PURE__ */ new Map();
  var _sealedNames = /* @__PURE__ */ new Map();
  var _sealedMine = /* @__PURE__ */ new Map();
  function _ingestNameKey(cp, e) {
    if (e.pubkey !== cp && !(_churchRoster.get(cp) && _churchRoster.get(cp).has(e.pubkey))) return;
    if ((e.created_at || 0) < (_nameKeyTs.get(cp) || 0)) return;
    if (!sk) return;
    try {
      const env = JSON.parse(e.content || "{}");
      const mine = env.keys && pub && env.keys[pub];
      if (!mine) return;
      const r = JSON.parse(decrypt(mine, getConversationKey(sk, e.pubkey)));
      if (!Array.isArray(r)) return;
      _nameKeyTs.set(cp, e.created_at || 0);
      _nameKeys.set(cp, r.filter((x) => typeof x === "string" && /^[0-9a-f]+$/i.test(x)).map(_unhexF));
    } catch (x) {
      return;
    }
    for (const fn of [..._nameKeyListeners]) {
      try {
        fn(cp);
      } catch (x) {
      }
    }
  }
  var _nameKeyListeners = /* @__PURE__ */ new Set();
  function _onNameKey(fn) {
    _nameKeyListeners.add(fn);
    return () => _nameKeyListeners.delete(fn);
  }
  var _unhexF = (h) => new Uint8Array((String(h).match(/.{1,2}/g) || []).map((x) => parseInt(x, 16)));
  function _ringId(cp) {
    const k = (_nameKeys.get(cp) || [])[0];
    return k ? [...k.slice(0, 6)].map((b) => b.toString(16).padStart(2, "0")).join("") : "";
  }
  function _recoverOwnName(cp, e) {
    if (!sk || !pub || !e || e.pubkey !== pub) return false;
    if (((window.Fellowship.myProfile || {}).name || "").trim()) return false;
    const ct = _nameCipher(e.content, "m");
    if (!ct) return false;
    try {
      const o = JSON.parse(decrypt(ct, getConversationKey(sk, pub)));
      const nm = o && typeof o.name === "string" ? o.name.slice(0, 40).trim() : "";
      if (!nm) return false;
      const p2 = { ...window.Fellowship.myProfile || {}, name: nm };
      window.Fellowship.myProfile = p2;
      profiles[pub] = { ...profiles[pub] || {}, name: nm };
      try {
        localStorage.setItem(PROFILE_KEY, JSON.stringify(p2));
      } catch (x) {
      }
      try {
        saveProfiles();
      } catch (x) {
      }
      try {
        window.dispatchEvent(new CustomEvent("trinity-profiles", { detail: { pubkey: pub } }));
      } catch (x) {
      }
      return true;
    } catch (x) {
      return false;
    }
  }
  function _recoverOwnProfile(e) {
    if (!pub || !e || e.pubkey !== pub) return false;
    let m = null;
    try {
      m = JSON.parse(e.content || "{}");
    } catch (x) {
      return false;
    }
    if (!m || typeof m !== "object") return false;
    const cur = window.Fellowship.myProfile || {};
    const next = { ...cur };
    let changed = false;
    if (cur.hidden === void 0 && m.hidden !== void 0) {
      next.hidden = !!m.hidden;
      changed = true;
    }
    for (const k of ["about", "picture"]) {
      const v = k === "about" && typeof m[k] === "string" ? m[k].slice(0, 160).replace(/[\uD800-\uDBFF]$/, "") : m[k];
      if (!cur[k] && typeof v === "string" && v) {
        next[k] = v;
        changed = true;
      }
    }
    if (!cur.av && m.av && typeof m.av === "object") {
      next.av = m.av;
      changed = true;
    }
    if (!cur.pinnedVerse && m.pinnedVerse && typeof m.pinnedVerse === "object" && !Array.isArray(m.pinnedVerse)) {
      const pv = m.pinnedVerse;
      if (typeof pv.ref === "string" && typeof pv.text === "string" && typeof pv.version === "string" && pv.ref && pv.ref.length <= 80 && pv.text && pv.version.length <= 40) {
        next.pinnedVerse = { ref: pv.ref, text: pv.text.slice(0, 500).replace(/[\uD800-\uDBFF]$/, ""), version: pv.version };
        changed = true;
      }
    }
    if (!changed) return false;
    window.Fellowship.myProfile = next;
    try {
      localStorage.setItem(PROFILE_KEY, JSON.stringify(next));
    } catch (x) {
    }
    try {
      window.dispatchEvent(new CustomEvent("trinity-profiles", { detail: { pubkey: pub } }));
    } catch (x) {
    }
    return true;
  }
  function _replaySealedNames(cp, hub) {
    if (!hub || !hub.buf || !(_nameKeys.get(cp) || []).length) return;
    let n = 0;
    for (const e of hub.buf.values()) {
      if (_dtag(e) === NAME_D + cp) {
        _recoverOwnName(cp, e);
        if (_openSealedName(cp, e.pubkey, e.content)) n++;
      }
    }
    if (n) {
      try {
        window.dispatchEvent(new CustomEvent("trinity-profiles", { detail: { pubkey: null } }));
      } catch (x) {
      }
    }
  }
  var CHURCH_SEALED_PFXS = [
    "trinityone/event:",
    "trinityone/service:",
    "trinityone/runsheet:",
    "trinityone/rota:",
    "trinityone/roster:",
    "trinityone/room:",
    "trinityone/booking:",
    // careavail: is member-authored rather than church-authored, but it is sealed under the same church name
    // key and therefore has the same late-key problem — without this, "Ready to help" stays empty for a newly
    // admitted member until they restart the app.
    "trinityone/careavail:",
    // netkeyc: is the CHURCH's hop-2 re-seal of a joined network's ring (Networks N5b, ported 2026-11-18), sealed under this same name key.
    // Without this a member whose name key lands AFTER the document stays on "locked" until the app restarts.
    "trinityone/netkeyc:",
    // planning: is sealed under the same name key (steward.src.js publishPlanningDoc) — a late key must re-open it too.
    "trinityone/planning:",
    // bible-api-key: the church's licensed-Bible API key (steward.src.js publishBibleApi), sealed under this same name key. The
    // translation LIST (trinityone/bible-api) is cleartext and deliberately NOT here. A late name key must re-open the key too.
    "trinityone/bible-api-key"
  ];
  function _replayReseats(cp, hub) {
    try {
      for (const e of hub.buf.values()) {
        if (_dtag(e) === RESEAT_D + cp) _noteReseat(cp, e);
      }
    } catch (err) {
    }
  }
  function _replayChurchCalendar(cp, hub) {
    if (!hub || !hub.buf || !(_nameKeys.get(cp) || []).length) return;
    if (!hub.handlers || !hub.handlers.size) return;
    for (const e2 of hub.buf.values()) {
      const d2 = _dtag(e2);
      if (!CHURCH_SEALED_PFXS.some((p) => d2.startsWith(p))) continue;
      for (const h of [...hub.handlers]) {
        try {
          h.onevent(e2, d2);
        } catch (err) {
          _featureFailed("name-key calendar replay", d2, err);
        }
      }
    }
  }
  function _sealChurchDocMember(cp, obj) {
    const body = JSON.stringify(obj);
    const k = (_nameKeys.get(cp) || [])[0];
    if (!k) return body;
    try {
      return JSON.stringify({ e: encrypt(body, k) });
    } catch (e) {
      return body;
    }
  }
  function _openChurchDoc(cp, content) {
    let o;
    try {
      o = JSON.parse(content);
    } catch (e) {
      return null;
    }
    if (!o || typeof o.e !== "string") return o;
    for (const k of _nameKeys.get(cp) || []) {
      try {
        return JSON.parse(decrypt(o.e, k));
      } catch (e) {
      }
    }
    return null;
  }
  function _sealNameDoc(cp, nm, congKey) {
    if (!sk || !cp) return "";
    const body = JSON.stringify({ name: nm });
    let c = "", m = "";
    try {
      c = congKey ? encrypt(body, congKey) : encrypt(body, getConversationKey(sk, cp));
    } catch (e) {
      return "";
    }
    try {
      m = encrypt(body, getConversationKey(sk, pub));
    } catch (e) {
    }
    return JSON.stringify({ c, m });
  }
  function _nameCipher(content, which) {
    const raw = String(content || "");
    if (!raw.startsWith("{")) return which === "c" ? raw : "";
    try {
      const o = JSON.parse(raw);
      return o && typeof o[which] === "string" ? o[which] : "";
    } catch (x) {
      return "";
    }
  }
  function _openSealedName(cp, author, content) {
    const ct = _nameCipher(content, "c");
    if (!ct) return "";
    for (const k of _nameKeys.get(cp) || []) {
      try {
        const o = JSON.parse(decrypt(ct, k));
        if (o && typeof o.name === "string") {
          const nm = o.name.slice(0, 40);
          _sealedNames.set(cp + "|" + author, nm);
          if (!profiles[author]) profiles[author] = {};
          profiles[author].name = nm;
          try {
            saveProfiles();
          } catch (x) {
          }
          return nm;
        }
      } catch (x) {
      }
    }
    return "";
  }
  var _reseatNamed = /* @__PURE__ */ new Set();
  function _dropSupersededChildren(cp, olds) {
    if (!olds || !olds.size) return;
    const all = _loadChildren();
    const keep = all.filter((c) => !(c && c.churchPub === cp && olds.has(String(c.child || "").toLowerCase())));
    if (keep.length === all.length) return;
    try {
      localStorage.setItem(FAMILY_KEY, JSON.stringify(keep));
    } catch {
    }
    _familyChanged(cp);
  }
  function _noteReseat(cp, e) {
    if (e.pubkey !== cp && !(_churchRoster.get(cp) && _churchRoster.get(cp).has(e.pubkey))) return;
    if ((e.created_at || 0) < (_reseatAt.get(cp) || 0)) return;
    _reseatAt.set(cp, e.created_at || 0);
    const s = /* @__PURE__ */ new Set();
    let mine = "", minePic = "", mineAbout = "", minePin = null, mineAv = null;
    try {
      for (const p of (JSON.parse(e.content) || {}).pairs || []) {
        if (!p || !p.old || !p.new || p.old === p.new) continue;
        s.add(String(p.old).toLowerCase());
        if (pub && String(p.new).toLowerCase() === pub) {
          let nm = "";
          if (typeof p.n === "string" && p.n) {
            const o = _openChurchDoc(cp, JSON.stringify({ e: p.n }));
            if (o && o.name) nm = o.name;
          }
          if (!nm) nm = p.name || "";
          mine = String(nm).replace(/\s+/g, " ").trim().slice(0, 40);
          if (p.picture) minePic = String(p.picture).trim();
          if (p.about) mineAbout = _profileAbout(p.about);
          if (p.pinnedVerse) minePin = _profilePin(p.pinnedVerse);
          if (p.av && typeof p.av === "object" && p.av.kind) mineAv = p.av;
        }
      }
    } catch (x) {
    }
    _reseatOld.set(cp, s);
    _dropSupersededChildren(cp, s);
    if (!mine && !minePic && !mineAbout && !minePin && !mineAv || !pub) return;
    const key = cp + "|" + pub;
    if (_reseatNamed.has(key)) return;
    _reseatNamed.add(key);
    setTimeout(() => {
      const have = ((window.Fellowship.myProfile || profiles[pub] || {}).name || "").trim();
      if (have) return;
      const prof = {};
      if (mine) prof.name = mine;
      if (minePic) prof.picture = minePic;
      if (mineAbout) prof.about = mineAbout;
      if (minePin) prof.pinnedVerse = minePin;
      if (mineAv) prof.av = mineAv;
      try {
        window.Fellowship.setProfile(prof);
      } catch (x) {
      }
    }, 0);
  }
  function _superseded(cp, pubHex) {
    const s = _reseatOld.get(cp);
    return !!(s && s.has(pubHex));
  }
  var ADMITTED_D = "trinityone/admitted:";
  var ADMITTED_OK_LS = "trinityone.admitted.";
  var _admittedDone = /* @__PURE__ */ new Set();
  function _noteAdmitted(cp, content) {
    if (!pub) return;
    let list = [];
    try {
      const c = JSON.parse(content) || {};
      list = Array.isArray(c.pubkeys) ? c.pubkeys : [];
    } catch (e) {
      return;
    }
    if (!list.includes(pub)) return;
    const key = cp + "|" + pub;
    if (_admittedDone.has(key)) return;
    let already = false;
    try {
      already = localStorage.getItem(ADMITTED_OK_LS + key) === "1";
    } catch (e) {
    }
    if (already) {
      _admittedDone.add(key);
      return;
    }
    _admittedDone.add(key);
    setTimeout(() => {
      try {
        window.Fellowship.announceMembership(cp);
      } catch (e) {
      }
      try {
        _refullChurchHubs(cp);
      } catch (e) {
      }
      try {
        window.dispatchEvent(new CustomEvent("trinity-admitted", { detail: { church: cp } }));
      } catch (e) {
      }
      try {
        localStorage.setItem(ADMITTED_OK_LS + key, "1");
      } catch (e) {
      }
    }, 0);
  }
  var _docsHubs = /* @__PURE__ */ new Map();
  function _dkeyOf(d) {
    const s0 = String(d || "");
    if (s0.lastIndexOf("trinityone/", 0) !== 0) return "";
    const rest = s0.slice(11), c = rest.indexOf(":");
    return c === -1 ? rest : rest.slice(0, c);
  }
  function _hubBufSet(hub, key, e) {
    hub.buf.set(key, e);
    const dk = _dkeyOf(_dtag(e));
    let sl = hub.idx.get(dk);
    if (!sl) {
      sl = /* @__PURE__ */ new Map();
      hub.idx.set(dk, sl);
    }
    sl.set(key, e);
  }
  function _hubDropSlices(cp, prefixes) {
    const hub = _docsHubs.get(cp);
    if (!hub || !hub.buf) return 0;
    let n = 0;
    for (const [key, e] of [...hub.buf.entries()]) {
      const d = _dtag(e);
      if (!prefixes.some((p) => d.startsWith(p))) continue;
      hub.buf.delete(key);
      const sl = hub.idx.get(_dkeyOf(d));
      if (sl) sl.delete(key);
      n++;
    }
    if (n) {
      hub.dirty = true;
      _docsHubSaveNow(hub);
    }
    return n;
  }
  var _WSEEN_GAP_MS = 1e4;
  var _wSeenSt = /* @__PURE__ */ new Map();
  var _wSeenRead = (k) => {
    try {
      return (JSON.parse(localStorage.getItem(k) || "null") || {}).since || 0;
    } catch (e) {
      return 0;
    }
  };
  function _widgetSeen(cp, since) {
    try {
      const P = typeof window !== "undefined" && window.Capacitor && window.Capacitor.Plugins;
      const W = P && P.TrinityWidget;
      if (!W || typeof W.clearMessageCount !== "function") return;
      if (!cp || !window.Fellowship || window.Fellowship.churchPub !== cp) return;
      const persisted = Math.max(_wSeenRead(DOCSHUB_KEY + cp), _wSeenRead(MEMHUB_KEY + cp), _wSeenRead(DMSEEN_KEY + cp));
      let st = _wSeenSt.get(cp);
      if (!st) {
        st = { base: persisted, clearedAt: 0 };
        _wSeenSt.set(cp, st);
      }
      const cand = Math.max(persisted, since || 0);
      if (!(cand > st.base)) return;
      const now = Date.now();
      if (now - st.clearedAt < _WSEEN_GAP_MS) return;
      st.clearedAt = now;
      st.base = cand;
      try {
        Promise.resolve(W.clearMessageCount()).catch(() => {
        });
      } catch (e) {
      }
    } catch (e) {
    }
  }
  var _dmSeenSt = /* @__PURE__ */ new Map();
  function _dmSeenNote(e) {
    try {
      if (!_mayCache()) return;
      const cp = typeof window !== "undefined" && window.Fellowship && window.Fellowship.churchPub;
      if (!cp) return;
      const t = e && e.created_at || 0;
      let st = _dmSeenSt.get(cp);
      if (!st) {
        st = { since: _wSeenRead(DMSEEN_KEY + cp), t: null };
        _dmSeenSt.set(cp, st);
      }
      if (!(t > st.since) || t > Math.floor(Date.now() / 1e3) + FUTURE_SKEW) return;
      st.since = t;
      if (!st.t) st.t = setTimeout(() => {
        st.t = null;
        if (!_mayCache()) return;
        _widgetSeen(cp, st.since);
        try {
          localStorage.setItem(DMSEEN_KEY + cp, JSON.stringify({ since: st.since }));
        } catch (e2) {
        }
      }, 800);
    } catch (e2) {
    }
  }
  function _docsHubSaveNow(hub) {
    if (!_mayCache()) return;
    if (hub.saveT) {
      clearTimeout(hub.saveT);
      hub.saveT = null;
    }
    if (!hub.dirty) return;
    hub.dirty = false;
    const key = DOCSHUB_KEY + hub.cp;
    try {
      const s = JSON.stringify({ v: 2, since: hub.since, fullAt: hub.fullAt, events: [...hub.buf.values()] });
      if (s.length > HUB_SAVE_CAP) {
        localStorage.removeItem(key);
        return;
      }
      _widgetSeen(hub.cp, hub.since);
      localStorage.setItem(key, s);
    } catch {
      try {
        localStorage.removeItem(key);
      } catch {
      }
    }
  }
  function _docsHubSaveSoon(hub) {
    if (!hub.saveT && hub.dirty) hub.saveT = setTimeout(() => {
      hub.saveT = null;
      _docsHubSaveNow(hub);
    }, 800);
  }
  function _docsHub(cp) {
    let hub = _docsHubs.get(cp);
    if (hub) return hub;
    hub = { cp, handlers: /* @__PURE__ */ new Set(), refs: 0, eosed: false, buf: /* @__PURE__ */ new Map(), idx: /* @__PURE__ */ new Map(), since: 0, fullAt: 0, pendingFull: false, dirty: false, saveT: null, closer: null };
    _docsHubs.set(cp, hub);
    try {
      const raw = JSON.parse(localStorage.getItem(DOCSHUB_KEY + cp) || "null");
      if (raw && Array.isArray(raw.events)) {
        hub.since = raw.since || 0;
        hub.fullAt = (raw.v || 0) >= 2 ? raw.fullAt || 0 : 0;
        for (const e of raw.events) {
          if (e && e.pubkey && Array.isArray(e.tags)) _hubBufSet(hub, e.pubkey + "|" + _dtag(e), e);
        }
      }
    } catch {
    }
    for (const e of hub.buf.values()) {
      const dt = _dtag(e);
      _absorbRoster(cp, dt, e);
      _absorbVoice(cp, dt, e);
    }
    for (const e of hub.buf.values()) {
      const d0 = _dtag(e);
      if (d0.startsWith(GROUPKEY_D)) _ingestGroupKey(cp, e);
      else if (d0 === CAREKEY_D + cp) _ingestCareKey(cp, e);
    }
    for (const e of hub.buf.values()) {
      if (_dtag(e) === ADMITTED_D + cp) _noteAdmitted(cp, e.content);
    }
    for (const e of hub.buf.values()) {
      if (_dtag(e) === "trinityone/namekey:" + cp) _ingestNameKey(cp, e);
    }
    _replayChurchCalendar(cp, hub);
    for (const e of hub.buf.values()) {
      if (_dtag(e) === VOICE_D + cp) _absorbVoice(cp, _dtag(e), e);
    }
    _replayReseats(cp, hub);
    for (const e of hub.buf.values()) {
      const d0 = _dtag(e);
      if (d0 === "trinityone/name:" + cp) {
        _recoverOwnName(cp, e);
        _openSealedName(cp, e.pubkey, e.content);
      }
    }
    return hub;
  }
  function _docsHubOpen(hub) {
    if (hub.closer) return;
    const cp = hub.cp;
    const since = _hubSince(hub);
    const full = !!hub.pendingFull;
    const refull = !!hub.pendingRefull;
    const gen = hub.gen = (hub.gen || 0) + 1;
    let dead = false;
    const filters = [{ kinds: [30078], authors: [cp], "#t": [NET] }, { kinds: [30078], "#church": [cp], "#t": [NET] }];
    if (since) for (const f of filters) f.since = since;
    const urls = relaysForChurch(cp);
    let allClosed = !(Array.isArray(urls) ? urls : []).filter(Boolean).length;
    const sub = pool.subscribeMany(urls, filters, {
      // Phase 4: this church's relays (the shared pool is always included)
      onclose() {
        allClosed = true;
      },
      onevent(e) {
        const d = _dtag(e);
        const key = e.pubkey + "|" + d;
        const prev = hub.buf.get(key);
        if (prev && (e.created_at || 0) < (prev.created_at || 0)) return;
        _hubBufSet(hub, key, _slimEvt(e));
        hub.dirty = true;
        _hubCursor(hub, e);
        _docsHubSaveSoon(hub);
        if (d === "trinityone/namekey:" + cp) {
          _ingestNameKey(cp, e);
          setTimeout(() => {
            try {
              window.Fellowship.syncSealedNames([cp]);
            } catch (x) {
            }
          }, 0);
          for (const e2 of hub.buf.values()) {
            if (_dtag(e2) === "trinityone/name:" + cp) _openSealedName(cp, e2.pubkey, e2.content);
          }
          _replayChurchCalendar(cp, hub);
          _replayReseats(cp, hub);
          for (const e2 of hub.buf.values()) {
            if (_dtag(e2) === VOICE_D + cp) _absorbVoice(cp, _dtag(e2), e2);
          }
          try {
            window.dispatchEvent(new CustomEvent("trinity-profiles", { detail: { pubkey: null } }));
          } catch (x) {
          }
        } else if (d === "trinityone/name:" + cp) {
          _recoverOwnName(cp, e);
          if (_openSealedName(cp, e.pubkey, e.content)) {
            try {
              window.dispatchEvent(new CustomEvent("trinity-profiles", { detail: { pubkey: e.pubkey } }));
            } catch (x) {
            }
          }
        }
        if (_absorbVoice(cp, d, e)) {
        }
        if (_absorbRoster(cp, d, e)) {
          for (const e2 of hub.buf.values()) {
            const d2 = _dtag(e2);
            if (d2.startsWith(GROUPKEY_D)) _ingestGroupKey(cp, e2);
            else if (d2 === CAREKEY_D + cp) _ingestCareKey(cp, e2);
            else if (d2 === NAMEKEY_D + cp) {
              _ingestNameKey(cp, e2);
              _replaySealedNames(cp, hub);
              _replayChurchCalendar(cp, hub);
              _replayReseats(cp, hub);
            }
          }
          for (const h of [...hub.handlers]) {
            try {
              h.onroster && h.onroster();
            } catch (err) {
              _featureFailed("steward-roster refresh", d, err);
            }
          }
          return;
        }
        if (d === ADMITTED_D + cp) _noteAdmitted(cp, e.content);
        if (d === RESEAT_D + cp) _noteReseat(cp, e);
        if (d.startsWith(GROUPKEY_D)) {
          _ingestGroupKey(cp, e);
          return;
        }
        if (d === CAREKEY_D + cp) {
          _ingestCareKey(cp, e);
          for (const e2 of hub.buf.values()) {
            const d2 = _dtag(e2);
            if (d2.startsWith(CARE_D)) {
              for (const h of [...hub.handlers]) {
                try {
                  h.onevent(e2, d2);
                } catch (err) {
                  _featureFailed("care-key replay", d2, err);
                }
              }
            }
          }
          for (const h of [...hub.handlers]) {
            try {
              h.onroster && h.onroster();
            } catch (err) {
              _featureFailed("roster refresh", d, err);
            }
          }
          return;
        }
        for (const h of [...hub.handlers]) {
          try {
            h.onevent(e, d);
          } catch (err) {
            _featureFailed("live update", d, err);
          }
        }
      },
      oneose() {
        if (dead || hub.gen !== gen) return;
        _hubEosed(hub, full, () => allClosed, _docsHubSaveSoon, refull);
        _docsHubSaveSoon(hub);
        _maybeRebuildFamily(hub);
        for (const h of [...hub.handlers]) {
          try {
            h.oneose && h.oneose();
          } catch (err) {
            _featureFailed("load complete", "", err);
          }
        }
      }
    });
    hub.closer = () => {
      dead = true;
      try {
        sub.close();
      } catch {
      }
    };
  }
  var _FAILURES = [];
  function _featureFailed(where, dtag, err) {
    try {
      console.error("[trinityone] " + where + " failed on " + (dtag || "(no d-tag)"), err);
    } catch (e) {
    }
    const rec = {
      at: Date.now(),
      where,
      doc: String(dtag || ""),
      message: err && (err.message || String(err)) || "unknown error"
    };
    try {
      _FAILURES.push(rec);
      while (_FAILURES.length > 50) _FAILURES.shift();
    } catch (e) {
    }
    try {
      if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("trinity-feature-failed", { detail: rec }));
    } catch (e) {
    }
  }
  function _onChurchDocs(cp, h) {
    const hub = _docsHub(cp);
    hub.refs++;
    hub.handlers.add(h);
    _docsHubOpen(hub);
    let pool0;
    if (Array.isArray(h.want) && h.want.length) {
      const keys = new Set(h.want.map(_dkeyOf));
      pool0 = [];
      for (const k of keys) {
        const sl = hub.idx.get(k);
        if (sl) for (const e of sl.values()) pool0.push(e);
      }
    } else pool0 = [...hub.buf.values()];
    const replay = pool0.sort((a, b) => (a.created_at || 0) - (b.created_at || 0));
    for (const e of replay) {
      const d = _dtag(e);
      if (d === "trinityone/stewards:" + cp || d.startsWith(GROUPKEY_D)) continue;
      try {
        h.onevent(e, d);
      } catch (err) {
        _featureFailed("initial replay", d, err);
      }
    }
    if (hub.eosed && h.oneose) {
      try {
        h.oneose();
      } catch (err) {
        _featureFailed("load complete", "", err);
      }
    }
    let off = false;
    return () => {
      if (off) return;
      off = true;
      if (h.emit && h.emit.cancel) h.emit.cancel();
      hub.handlers.delete(h);
      if (--hub.refs <= 0) {
        hub.refs = 0;
        const close = hub.closer;
        hub.closer = null;
        if (close) close();
        _docsHubSaveNow(hub);
      }
    };
  }
  function refetchChurchDocs() {
    for (const hub of _docsHubs.values()) {
      if (!hub.closer) continue;
      const c = hub.closer;
      hub.closer = null;
      try {
        c();
      } catch (e) {
      }
      _docsHubOpen(hub);
    }
  }
  function _refullChurchHubs(cp) {
    const pairs = [[_docsHubs.get(cp), _docsHubSaveNow, _docsHubOpen], [_memHubs.get(cp), _memHubSaveNow, _memHubOpen]];
    for (const [hub, saveNow, open] of pairs) {
      if (!hub) continue;
      hub.fullAt = 0;
      hub.dirty = true;
      saveNow(hub);
      if (hub.closer) {
        const c = hub.closer;
        hub.closer = null;
        try {
          c();
        } catch (e) {
        }
        open(hub);
      }
    }
  }
  var _memHubs = /* @__PURE__ */ new Map();
  function _memHubSaveNow(hub) {
    if (!_mayCache()) return;
    if (hub.saveT) {
      clearTimeout(hub.saveT);
      hub.saveT = null;
    }
    if (!hub.dirty) return;
    hub.dirty = false;
    const key = MEMHUB_KEY + hub.cp;
    try {
      const s = JSON.stringify({ v: 3, since: hub.since, fullAt: hub.fullAt, members: [...hub.byPub.values()].slice(0, 500) });
      if (s.length > HUB_SAVE_CAP) {
        localStorage.removeItem(key);
        return;
      }
      _widgetSeen(hub.cp, hub.since);
      localStorage.setItem(key, s);
    } catch {
      try {
        localStorage.removeItem(key);
      } catch {
      }
    }
  }
  function _memHubSaveSoon(hub) {
    if (!hub.saveT && hub.dirty) hub.saveT = setTimeout(() => {
      hub.saveT = null;
      _memHubSaveNow(hub);
    }, 800);
  }
  function _isMember(m) {
    return !!(m && (m.joined || m.msgs > 0 && m.lastTs > 0));
  }
  function _memHubClean(m, resetJoined) {
    if (m.msgs > 0 && !m.lastTs) m.msgs = 0;
    if (resetJoined) m.joined = 0;
    return m;
  }
  function _memHub(cp) {
    let hub = _memHubs.get(cp);
    if (hub) return hub;
    hub = { cp, byPub: /* @__PURE__ */ new Map(), listeners: /* @__PURE__ */ new Set(), refs: 0, eosed: false, since: 0, fullAt: 0, pendingFull: false, dirty: false, saveT: null, closer: null };
    _memHubs.set(cp, hub);
    let seeded = false;
    try {
      const raw = JSON.parse(localStorage.getItem(MEMHUB_KEY + cp) || "null");
      if (raw && Array.isArray(raw.members)) {
        hub.since = raw.since || 0;
        const stale = (raw.v || 0) < 3;
        hub.fullAt = !stale && (raw.v || 0) >= 2 ? raw.fullAt || 0 : 0;
        for (const m of raw.members) {
          if (m && m.pubkey) {
            _memHubClean(m, stale);
            if (_isMember(m)) hub.byPub.set(m.pubkey, m);
          }
        }
        seeded = true;
      }
    } catch {
    }
    if (!seeded) {
      for (const m of loadMembersCache(cp)) {
        if (m && m.pubkey) hub.byPub.set(m.pubkey, _memHubClean(m, true));
      }
    }
    return hub;
  }
  function _memHubOpen(hub) {
    if (hub.closer) return;
    const cp = hub.cp;
    const since = _hubSince(hub);
    const full = !!hub.pendingFull;
    const refull = !!hub.pendingRefull;
    const gen = hub.gen = (hub.gen || 0) + 1;
    let dead = false;
    const filters = [{ kinds: [1], "#p": [cp] }, { kinds: [30078], "#p": [cp] }];
    if (since) filters[1].since = since;
    const k1since = _hubSinceKind1(hub);
    if (k1since) filters[0].since = k1since;
    const urls = relaysForChurch(cp);
    let allClosed = !(Array.isArray(urls) ? urls : []).filter(Boolean).length;
    const sub = pool.subscribeMany(urls, filters, {
      // Phase 4: this church's relays (the shared pool is always included)
      onclose() {
        allClosed = true;
      },
      onevent(e) {
        _hubCursor(hub, e);
        if (e.pubkey === cp) {
          _memHubSaveSoon(hub);
          return;
        }
        const m = hub.byPub.get(e.pubkey) || { pubkey: e.pubkey, npub: npubEncode(e.pubkey), name: (profiles[e.pubkey] || {}).name || "", nip05: (profiles[e.pubkey] || {}).nip05 || "", picture: (profiles[e.pubkey] || {}).picture || "", hidden: !!(profiles[e.pubkey] || {}).hidden, joined: 0, lastTs: 0, msgs: 0 };
        if (e.kind === 30078) {
          const d = _dtag(e);
          if (d.indexOf(MEMBER_D) !== 0) {
            _memHubSaveSoon(hub);
            return;
          }
          const left = e.tags.some((t) => t[0] === "deleted") || !e.content;
          if (left) m.joined = 0;
          else {
            let j = e.created_at;
            try {
              j = JSON.parse(e.content).joined || e.created_at;
            } catch {
            }
            m.joined = j;
          }
        } else {
          m.msgs++;
          if (e.created_at > m.lastTs) m.lastTs = e.created_at;
        }
        hub.byPub.set(e.pubkey, m);
        hub.dirty = true;
        _memHubSaveSoon(hub);
        for (const l of [...hub.listeners]) {
          try {
            l.onchange && l.onchange(e.pubkey);
          } catch (err) {
            console.error(err);
          }
        }
      },
      oneose() {
        if (dead || hub.gen !== gen) return;
        _hubEosed(hub, full, () => allClosed, _memHubSaveSoon, refull);
        _memHubSaveSoon(hub);
        for (const l of [...hub.listeners]) {
          try {
            l.oneose && l.oneose();
          } catch (err) {
            console.error(err);
          }
        }
      }
    });
    hub.closer = () => {
      dead = true;
      try {
        sub.close();
      } catch {
      }
    };
  }
  function _onChurchMembers(cp, l) {
    const hub = _memHub(cp);
    hub.refs++;
    hub.listeners.add(l);
    _memHubOpen(hub);
    if (hub.eosed && l.oneose) {
      try {
        l.oneose();
      } catch (err) {
        console.error(err);
      }
    }
    let off = false;
    return () => {
      if (off) return;
      off = true;
      hub.listeners.delete(l);
      if (--hub.refs <= 0) {
        hub.refs = 0;
        const close = hub.closer;
        hub.closer = null;
        if (close) close();
        _memHubSaveNow(hub);
      }
    };
  }
  var AV_SYMBOLS = ["halo", "dove", "fish", "flame", "vine", "wheat", "anchor", "crook", "chalice", "olive", "mountain", "well", "star"];
  var _noPhoto = /* @__PURE__ */ new Set();
  var _photosOffChurches = /* @__PURE__ */ new Set();
  var _churchNames = /* @__PURE__ */ new Map();
  function _notePhotoPolicy(churchPub, content) {
    try {
      const nm = content && String(content.name || content.display_name || "").trim();
      if (nm) _churchNames.set(String(churchPub).toLowerCase(), nm);
    } catch (e) {
    }
    const f = content && content.features;
    const off = !!(f && f.memberPhotos === false);
    const had = _photosOffChurches.has(churchPub);
    if (off) _photosOffChurches.add(churchPub);
    else _photosOffChurches.delete(churchPub);
    if (had !== off) {
      try {
        window.dispatchEvent(new CustomEvent("trinity-profiles", { detail: {} }));
      } catch (e) {
      }
    }
  }
  function _churchPhotosOff() {
    return _photosOffChurches.size > 0;
  }
  function _myPhotoReset() {
    return !!pub && isPhotoSuppressed(pub, _noPhoto);
  }
  function _stripPhoto(pubkey, av) {
    if (!av || av.kind !== "photo") return av;
    return { kind: "symbol", color: av.color, symbol: av.symbol || AV_SYMBOLS[hashStr(pubkey || "") % AV_SYMBOLS.length] };
  }
  function _avSuppressPhoto(pubkey, av) {
    if (_churchPhotosOff()) av = _stripPhoto(pubkey, av);
    return suppressPhotoAv(pubkey, av, _noPhoto, (pk) => AV_SYMBOLS[hashStr(pk || "") % AV_SYMBOLS.length]);
  }
  function displayFor(pubkey) {
    const base = profile(pubkey);
    const p = profiles[pubkey];
    const av = _avSuppressPhoto(pubkey, p && p.av || { kind: "symbol", color: base.color, symbol: AV_SYMBOLS[hashStr(pubkey || "") % AV_SYMBOLS.length] });
    let voice = churchVoiceFor(pubkey);
    if (!voice && pubkey && pubkey !== pub) {
      const pk = String(pubkey).toLowerCase();
      if (_churchNames.has(pk) || String(window.Fellowship && window.Fellowship.churchPub || "").toLowerCase() === pk) voice = { isChurch: true, churchName: _churchNames.get(pk) || "" };
      else {
        for (const set of _churchRoster.values()) {
          if (set && set.has(pubkey)) {
            voice = { isChurch: false, stewardFallback: true };
            break;
          }
        }
      }
    }
    const chosen = p && p.name || voice && voice.isChurch && (voice.churchName || "") || voice && voice.name || "";
    const handle = chosen || (voice && voice.isChurch ? "Your church" : voice && voice.stewardFallback ? "A church steward" : UNNAMED);
    return {
      pubkey,
      handle,
      name: handle,
      named: !!chosen,
      color: av.color || base.color,
      av,
      picture: p && p.picture,
      nip05: p && p.nip05 || "",
      // the member's one-line bio ('' when none). Re-checked here because a cached entry may predate the cap.
      about: _profileAbout(p && p.about),
      // the member's pinned verse ({ ref, text, version }) or null; validated again here like `about`.
      pinnedVerse: _profilePin(p && p.pinnedVerse),
      // true only when this record came from a kind-0 EVENT (k0), so '' above means "they cleared it" and not "we have not heard yet".
      // The record is replaced by setProfile and init (which copy myProfile) and those carry no k0, so a bio just saved here reads as unknown.
      aboutKnown: !!(p && p.k0),
      // who signed it, for the second line of the by-line — "St Bride's Church · Rev Ada, Vicar"
      signedBy: voice && voice.name ? voice.name : "",
      signedRole: voice && voice.office ? voice.office : "",
      isChurch: !!(voice && voice.isChurch)
    };
  }
  async function deriveFromIdentity() {
    const wasKeyless = !sk;
    const mnemonic = window.TrinityIdentity ? await window.TrinityIdentity.exportMnemonic() : null;
    if (!mnemonic) throw new Error("no identity available to sign with");
    const prevPub = pub;
    sk = privateKeyFromSeedWords(mnemonic);
    pub = getPublicKey2(sk);
    window.Fellowship.myPubkey = pub;
    if (prevPub && prevPub !== pub) _sgSelf = { cp: "", me: "", isMinor: false, known: false };
    if (_loadChildren().length) _needAuth = true;
    try {
      const mine = window.Fellowship.myProfile || {};
      if (pub && (!mine.av && !mine.picture)) window.Fellowship.requestProfiles([pub]);
    } catch (e) {
    }
    for (const hub of _docsHubs.values()) {
      for (const e of hub.buf.values()) {
        const d = _dtag(e);
        if (d.startsWith(GROUPKEY_D)) _ingestGroupKey(hub.cp, e);
        else if (d === CAREKEY_D + hub.cp) _ingestCareKey(hub.cp, e);
        else if (d === NAMEKEY_D + hub.cp) {
          _ingestNameKey(hub.cp, e);
          _replaySealedNames(hub.cp, hub);
          _replayChurchCalendar(hub.cp, hub);
          _replayReseats(hub.cp, hub);
        }
      }
    }
    for (const cp of memberChurchPubs()) {
      if (!_docsHubs.has(cp)) _docsHub(cp);
    }
    try {
      window.dispatchEvent(new CustomEvent("trinity-profiles", { detail: { pubkey: pub } }));
    } catch {
    }
    if (wasKeyless && sk && !_reconnectGuard) {
      for (const hub of _docsHubs.values()) {
        if (hub.closer) {
          _reconnectGuard = true;
          setTimeout(() => {
            _reconnectGuard = false;
          }, 1500);
          try {
            reconnectAll();
          } catch (e) {
          }
          break;
        }
      }
    }
    try {
      _consumeJoinIntents();
    } catch (e) {
    }
  }
  var _reconnectGuard = false;
  async function init() {
    if (window.TrinityIdentity && window.TrinityIdentity.ready) await window.TrinityIdentity.ready;
    await deriveFromIdentity();
    try {
      const raw = localStorage.getItem(PROFILE_KEY);
      if (raw) {
        const p = JSON.parse(raw);
        profiles[pub] = p;
        window.Fellowship.myProfile = p;
      }
    } catch {
    }
  }
  var _evtSeq = 0;
  window.addEventListener("trinity-identity", () => {
    deriveFromIdentity().catch(() => {
    });
  });
  function reconnectAll() {
    _authRefetchArmed = false;
    _relayAuthedAt = 0;
    _relayAuthOkAt = 0;
    _relayAuth.clear();
    for (const hub of _docsHubs.values()) {
      hub.familyRebuilt = false;
      const c = hub.closer;
      hub.closer = null;
      if (c) {
        try {
          c();
        } catch (e) {
        }
      }
    }
    for (const [k, e] of [..._sharedSubs]) {
      const c = e.closer;
      e.closer = null;
      if (c) {
        try {
          c();
        } catch (err) {
        }
      }
      _sharedSubs.delete(k);
    }
    const urls = /* @__PURE__ */ new Set([...window.Fellowship.relays || [], ...CANONICAL_RELAYS]);
    for (const m of _churchRelays.values()) for (const u of m.keys()) urls.add(u);
    for (const u of urls) {
      try {
        pool.close([u]);
      } catch (e) {
      }
    }
    try {
      window.dispatchEvent(new CustomEvent("trinity-reconnect"));
    } catch (e) {
    }
  }
  window.addEventListener("trinity-identity-lock", () => {
    const ID = window.TrinityIdentity;
    if (!(ID && ID.locked)) {
      deriveFromIdentity().catch(() => {
      });
      return;
    }
    sk = null;
    pub = null;
    window.Fellowship.myPubkey = null;
    reconnectAll();
  });
  var OUTBOX_KEY = "trinityone.outbox";
  var OUTBOX_FAILED_KEY = "trinityone.outbox.failed";
  var OUTBOX_MAX = 200;
  var _dmPlain = /* @__PURE__ */ new Map();
  var _dmIndex = /* @__PURE__ */ new Map();
  function _dmIdxNote(cid, kind4Id) {
    if (!cid) return null;
    const cur = _dmIndex.get(cid) || { cid, kind4Id: null };
    if (kind4Id) cur.kind4Id = kind4Id;
    _dmIndex.set(cid, cur);
    if (cur.kind4Id) _dmIndex.set(cur.kind4Id, cur);
    if (_dmIndex.size > 6e3) {
      let n = 0;
      for (const k of _dmIndex.keys()) {
        _dmIndex.delete(k);
        if (++n >= 1e3) break;
      }
    }
    return cur;
  }
  var DM_DELETED_KEY = "trinityone.dm.deleted";
  var DM_DELETED_MAX = 3e3;
  var _dmDeleted = null;
  var _dmDeletedFor = null;
  function _dmDeletedSet() {
    if (_dmDeleted && _dmDeletedFor === pub) return _dmDeleted;
    let a = [];
    try {
      a = JSON.parse(localStorage.getItem(DM_DELETED_KEY + ":" + pub) || "[]") || [];
    } catch (e) {
      a = [];
    }
    _dmDeleted = new Set(Array.isArray(a) ? a.filter((x) => typeof x === "string") : []);
    _dmDeletedFor = pub;
    return _dmDeleted;
  }
  function _dmDeletedHas() {
    const s = _dmDeletedSet();
    for (const id of arguments) if (id && s.has(id)) return true;
    return false;
  }
  function _dmDeletedAdd() {
    const s = _dmDeletedSet();
    for (const id of arguments) if (id) s.add(id);
    while (s.size > DM_DELETED_MAX) s.delete(s.values().next().value);
    try {
      localStorage.setItem(DM_DELETED_KEY + ":" + pub, JSON.stringify([...s]));
    } catch (e) {
    }
  }
  var _outbox = [];
  var _outboxFailed = [];
  var _outboxSubs = /* @__PURE__ */ new Set();
  function _outboxLoad() {
    try {
      _outbox = JSON.parse(localStorage.getItem(OUTBOX_KEY) || "[]") || [];
    } catch (e) {
      _outbox = [];
    }
    try {
      _outboxFailed = JSON.parse(localStorage.getItem(OUTBOX_FAILED_KEY) || "[]") || [];
    } catch (e) {
      _outboxFailed = [];
    }
  }
  function _outboxSave() {
    let saved = true;
    try {
      localStorage.setItem(OUTBOX_KEY, JSON.stringify(_outbox));
    } catch (e) {
      saved = false;
    }
    try {
      localStorage.setItem(OUTBOX_FAILED_KEY, JSON.stringify(_outboxFailed));
    } catch (e) {
    }
    for (const fn of [..._outboxSubs]) {
      try {
        fn(_outbox);
      } catch (e) {
      }
    }
    return saved;
  }
  function _mine(o) {
    return !!(o && o.evt && pub && (o.evt.pubkey === pub || o.wrap === true && o.owner === pub));
  }
  function _outboxFull() {
    let n = 0;
    for (const o of _outbox) if (o && !o.join && !o.leave && !o.profile && !o.pushtoken && !o.wrap && _mine(o)) n++;
    return n >= OUTBOX_MAX;
  }
  var FAILED_MAX = 500;
  var FAILED_WARN = 450;
  function _failedCount() {
    let n = 0;
    for (const o of _outboxFailed) if (_mine(o) && (o.groupId || o.peer)) n++;
    return n;
  }
  function _failedFull() {
    return _failedCount() >= FAILED_MAX;
  }
  function _outboxMineCount() {
    let n = 0;
    for (const o of _outbox) if (_mine(o) && !o.wrap) n++;
    return n;
  }
  function _outboxMineMsgCount() {
    let n = 0;
    for (const o of _outbox) if (_mine(o) && !o.wrap && !o.edit) n++;
    return n;
  }
  function _itemChurch(o) {
    if (!o) return "";
    if (o.leave) return o.leave;
    if (o.join) return o.join;
    if (o.peer && !o.groupId) return "";
    if (o.cp) return o.cp;
    if (o.groupId && o.evt && Array.isArray(o.evt.tags)) {
      const t = o.evt.tags.find((t2) => Array.isArray(t2) && t2[0] === "p");
      if (t && typeof t[1] === "string") {
        try {
          if (memberChurchPubs().includes(t[1])) return t[1];
        } catch (e) {
        }
      }
    }
    return "";
  }
  var _left = /* @__PURE__ */ new Set();
  function _leavingFor(cp) {
    if (!cp) return false;
    if (pub && _left.has(cp + "|" + pub)) return true;
    return _outbox.some((o) => o && o.leave === cp && o.evt && (!pub || o.evt.pubkey === pub));
  }
  function _announceBlocked(cp) {
    return _leavingFor(cp);
  }
  function _outboxDropJoins(cp) {
    const n = _outbox.length;
    _outbox = _outbox.filter((o) => !(o && o.join === cp && _mine(o)));
    return _outbox.length !== n;
  }
  function _outboxDropPushTokens(p) {
    const n = _outbox.length;
    _outbox = _outbox.filter((o) => !(o && o.pushtoken && o.evt && o.evt.pubkey === p));
    return _outbox.length !== n;
  }
  _outboxLoad();
  var _amBlocked = false;
  var _amBlockedChecking = false;
  var _blockedSubs = /* @__PURE__ */ new Set();
  var _blockedCp = "";
  function _notifyBlocked() {
    for (const fn of [..._blockedSubs]) {
      try {
        fn(_amBlocked, _blockedCp);
      } catch (e) {
      }
    }
  }
  var BLOCKED_CHURCHES_KEY = "trinityone.blockedchurches";
  function _blockedChurchMap() {
    try {
      const o = JSON.parse(localStorage.getItem(BLOCKED_CHURCHES_KEY) || "{}");
      return o && typeof o === "object" && !Array.isArray(o) ? o : {};
    } catch (e) {
      return {};
    }
  }
  function _noteBlockedChurch(cp) {
    try {
      const m = _blockedChurchMap();
      m[String(cp).toLowerCase()] = Date.now();
      localStorage.setItem(BLOCKED_CHURCHES_KEY, JSON.stringify(m));
    } catch (e) {
    }
  }
  function _isBlockedChurch(npubOrHex) {
    const cp = toPub(npubOrHex);
    if (!cp) return false;
    return !!Number(_blockedChurchMap()[String(cp).toLowerCase()] || 0);
  }
  function _forgetBlockedChurch(npubOrHex) {
    const cp = (toPub(npubOrHex) || String(npubOrHex || "")).toLowerCase();
    try {
      const m = _blockedChurchMap();
      delete m[cp];
      localStorage.setItem(BLOCKED_CHURCHES_KEY, JSON.stringify(m));
    } catch (e) {
    }
  }
  async function _checkIfBlocked() {
    if (_amBlocked || _amBlockedChecking || !pub) return;
    _amBlockedChecking = true;
    try {
      const cp = window.Fellowship.churchPub;
      if (!cp) {
        _amBlockedChecking = false;
        return;
      }
      const evs = await pool.querySync(churchRelays(), [{ kinds: [30078], authors: [cp], "#d": ["trinityone/blocked:" + cp] }]);
      let best = null;
      for (const e of evs || []) {
        if (e.pubkey !== cp) continue;
        if (((e.tags || []).find(function(t) {
          return t[0] === "d";
        }) || [])[1] !== "trinityone/blocked:" + cp) continue;
        if (!best || (e.created_at || 0) > (best.created_at || 0)) best = e;
      }
      if (!best) {
        _amBlockedChecking = false;
        return;
      }
      var o = JSON.parse(best.content || "{}");
      var list = Array.isArray(o.pubkeys) ? o.pubkeys : [];
      var myKey = String(pub || "").toLowerCase();
      if (list.some(function(p) {
        return String(p || "").toLowerCase() === myKey;
      })) {
        _amBlocked = true;
        _blockedCp = cp;
        _noteBlockedChurch(cp);
        _notifyBlocked();
      }
    } catch (e) {
    }
    _amBlockedChecking = false;
  }
  var _flushing = false;
  var JOINSENT_KEY = "trinityone.joinsent";
  var _joinSent = {};
  function _joinSentLoad() {
    try {
      _joinSent = JSON.parse(localStorage.getItem(JOINSENT_KEY) || "{}");
    } catch (e) {
      _joinSent = {};
    }
    if (!_joinSent || typeof _joinSent !== "object" || Array.isArray(_joinSent)) _joinSent = {};
  }
  function _joinSentSave() {
    try {
      localStorage.setItem(JOINSENT_KEY, JSON.stringify(_joinSent));
    } catch (e) {
    }
    try {
      window.dispatchEvent(new CustomEvent("trinity-join-state"));
    } catch (e) {
    }
  }
  function _markJoinSent(cp, evt) {
    _joinSent[cp] = { id: evt.id, at: evt.created_at, pub: evt.pubkey };
    _joinSentSave();
  }
  function _clearJoinSent(cp) {
    if (_joinSent[cp]) {
      delete _joinSent[cp];
      _joinSentSave();
    }
  }
  function _joinSentFor(cp) {
    const s = _joinSent[cp];
    return !!(s && s.pub && pub && s.pub === pub);
  }
  _joinSentLoad();
  var JOININTENT_KEY = "trinityone.joinintent";
  var _joinIntents = [];
  function _joinIntentLoad() {
    try {
      _joinIntents = JSON.parse(localStorage.getItem(JOININTENT_KEY) || "[]");
    } catch (e) {
      _joinIntents = [];
    }
    if (!Array.isArray(_joinIntents)) _joinIntents = [];
    _joinIntents = _joinIntents.filter((i3) => i3 && typeof i3.cp === "string" && typeof i3.forPub === "string");
  }
  function _joinIntentSave() {
    try {
      localStorage.setItem(JOININTENT_KEY, JSON.stringify(_joinIntents));
    } catch (e) {
    }
    try {
      window.dispatchEvent(new CustomEvent("trinity-join-state"));
    } catch (e) {
    }
  }
  function _lockedPubHex() {
    try {
      const n = window.TrinityIdentity && window.TrinityIdentity.lockedNpub && window.TrinityIdentity.lockedNpub();
      return n && toPub(n) || "";
    } catch (e) {
      return "";
    }
  }
  function _queueJoinIntent(cp) {
    const forPub = _lockedPubHex();
    if (!forPub) return false;
    if (!_joinIntents.some((i3) => i3.cp === cp && i3.forPub === forPub)) {
      _joinIntents.push({ cp, forPub, at: Math.floor(Date.now() / 1e3) });
      _joinIntentSave();
    }
    return true;
  }
  function _dropJoinIntent(cp) {
    const n = _joinIntents.length;
    _joinIntents = _joinIntents.filter((i3) => i3.cp !== cp);
    if (_joinIntents.length !== n) _joinIntentSave();
  }
  function _consumeJoinIntents() {
    if (!sk || !pub || !_joinIntents.length) return;
    const mine = _joinIntents.filter((i3) => i3.forPub === pub), theirs = _joinIntents.filter((i3) => i3.forPub !== pub);
    _joinIntents = [];
    _joinIntentSave();
    for (const i3 of theirs) {
      try {
        console.warn("[fellowship] refusing a queued join made for a different identity", i3.cp.slice(0, 8), i3.forPub.slice(0, 8));
      } catch (e) {
      }
      try {
        window.dispatchEvent(new CustomEvent("trinity-join-intent-refused", { detail: { cp: i3.cp, forPub: i3.forPub } }));
      } catch (e) {
      }
    }
    for (const i3 of mine) {
      try {
        Promise.resolve(window.Fellowship.announceMembership(i3.cp)).catch(() => {
        });
      } catch (e) {
      }
    }
  }
  _joinIntentLoad();
  var PUBLISH_TIMEOUT_MS = 12e3;
  var _PUB_FAILED = /^(connection failure|error|blocked|invalid|restricted|rate-limited|auth-required)/i;
  var _PUB_REFUSED = /^(error|blocked|invalid|restricted|rate-limited|auth-required)/i;
  var _wedge = /* @__PURE__ */ new Map();
  var WEDGE_SILENCES = 3;
  var WEDGE_WINDOW_MS = 6e4;
  var WEDGE_COOLDOWN_MS = 3e5;
  var WEDGE_ACK_MS = 11e3;
  var _wedgeLastRecovery = 0;
  function _poolSaysConnected(url) {
    try {
      const st = pool.listConnectionStatus();
      if (st.get(url) === true) return true;
      try {
        return st.get(normalizeURL2(url)) === true;
      } catch (e) {
        return false;
      }
    } catch (e) {
      return false;
    }
  }
  function _wedgeKey(url) {
    try {
      return normalizeURL2(url);
    } catch (e) {
      return url;
    }
  }
  function _noteSendResult(url, outcome) {
    const now2 = Date.now();
    const key = _wedgeKey(url);
    let w = _wedge.get(key);
    if (outcome !== "silent") {
      if (w) {
        w.silences = 0;
        w.firstAt = 0;
      }
      return;
    }
    if (!_poolSaysConnected(url)) return;
    try {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
    } catch (e) {
    }
    if (!w) {
      w = { silences: 0, firstAt: 0 };
      _wedge.set(key, w);
    }
    if (!w.silences) w.firstAt = now2;
    w.silences += 1;
    if (w.silences < WEDGE_SILENCES || now2 - w.firstAt < WEDGE_WINDOW_MS) return;
    if (now2 - _wedgeLastRecovery < WEDGE_COOLDOWN_MS) return;
    _wedgeLastRecovery = now2;
    for (const v of _wedge.values()) {
      v.silences = 0;
      v.firstAt = 0;
    }
    try {
      console.warn("[fellowship] uplink stalled on " + url + " \u2014 reconnecting");
    } catch (e) {
    }
    try {
      reconnectAll();
    } catch (e) {
    }
  }
  var _PUB_SILENT = /(timed out|timeout)/i;
  function _classify(r) {
    if (r.status === "fulfilled") {
      const v = String(r.value == null ? "" : r.value);
      return _PUB_FAILED.test(v) ? _PUB_SILENT.test(v) ? "silent" : "spoke" : "ok";
    }
    const why = String(r.reason && r.reason.message || r.reason || "");
    return _PUB_SILENT.test(why) ? "silent" : "spoke";
  }
  function _dedupeRelays(list) {
    const seen = /* @__PURE__ */ new Set(), out = [];
    for (const u of Array.isArray(list) ? list : []) {
      const k = _wedgeKey(u);
      if (seen.has(k)) continue;
      seen.add(k);
      out.push(u);
    }
    return out;
  }
  function _publishAny(relays, evt) {
    const candidates = _dedupeRelays(relays);
    const targets = _netRelays(candidates);
    if (!targets.length && (candidates.length || churchRelaysRaw().length)) {
      const e0 = new Error(NO_NETWORK_RELAY + ": none of this church's relays could be proved to be ours");
      e0.unsent = true;
      return Promise.reject(e0);
    }
    try {
      for (const u of targets) {
        const r = pool.relays && pool.relays.get(_wedgeKey(u));
        if (r && r.publishTimeout < WEDGE_ACK_MS) r.publishTimeout = WEDGE_ACK_MS;
      }
    } catch (e) {
    }
    return Promise.allSettled(pool.publish(targets, evt)).then((rs) => {
      let good = false;
      rs.forEach((r, i3) => {
        const out = _classify(r);
        if (out === "ok") good = true;
        if (targets[i3]) {
          try {
            _noteSendResult(targets[i3], out);
          } catch (e) {
          }
        }
      });
      if (!good) {
        const _spoke = (r) => r.status === "fulfilled" ? String(r.value == null ? "" : r.value) : String(r.reason && r.reason.message || r.reason || "");
        const _said = (r) => _spoke(r) && !/^connection failure/i.test(_spoke(r));
        const why = (rs.find(_said) ? _spoke(rs.find(_said)) : "") || (rs.find((r) => r.status === "fulfilled") || {}).value || ((rs.find((r) => r.status === "rejected") || {}).reason || {}).message || "no relay accepted this";
        const err = new Error(String(why));
        const _saidAny = (r) => String(r.status === "rejected" ? r.reason && r.reason.message || r.reason || "" : r.value == null ? "" : r.value);
        err.refused = rs.some((r) => _PUB_REFUSED.test(_saidAny(r)));
        if (rs.some(function(r) {
          return /^blocked/i.test(_saidAny(r));
        })) _checkIfBlocked();
        const _unreachable = (r) => r.status === "fulfilled" && /^connection failure/i.test(String(r.value == null ? "" : r.value));
        if (!targets.length || rs.length && rs.every(_unreachable)) err.unsent = true;
        throw err;
      }
      return true;
    });
  }
  function _pubReason(e) {
    if (e && e.unsent) return "not-sent";
    if (e && e.refused) return "refused";
    return "unconfirmed";
  }
  var WRAP_AUTH_WAIT_MS = 4e3;
  async function _awaitWrapAuth(relays) {
    _needAuth = true;
    const ok = () => relays.some((u) => {
      const st = _relayAuth.get(_relayKey2(u));
      return !!(st && st.okAt);
    });
    if (ok()) return true;
    let sub = null;
    try {
      sub = pool.subscribeMany(relays, [{ kinds: [1059], "#p": [pub], limit: 1 }], { onevent() {
      }, oneose() {
      } });
    } catch (e) {
    }
    const t0 = Date.now();
    while (!ok() && Date.now() - t0 < WRAP_AUTH_WAIT_MS) await new Promise((r) => setTimeout(r, 100));
    try {
      sub && sub.close();
    } catch (e) {
    }
    return ok();
  }
  function _publishBounded(relays, evt) {
    return Promise.race([
      _publishAny(relays, evt),
      new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), PUBLISH_TIMEOUT_MS))
    ]);
  }
  var _PERMANENT = /^(blocked|invalid|restricted)/i;
  var isPermanentRefusal = (e) => _PERMANENT.test(String(e && e.message || e || ""));
  var isRateLimited = (e) => /^rate-limited/i.test(String(e && e.message || e || ""));
  var _CONNECTION = /timeout|network|websocket|failed to (fetch|connect)|connection|econn|enotfound|socket|offline|unreachable/i;
  var isConnectionFailure = (e) => _CONNECTION.test(String(e && e.message || e || ""));
  var MAX_TRIES = 50;
  function _outboxRelays(item) {
    if (item.peer && !item.groupId) return dmSendRelays(item.peer);
    if (item.profile) {
      try {
        return profilePublishRelays();
      } catch (e) {
      }
    }
    const cp = _itemChurch(item);
    if (cp) {
      try {
        return publishSetFor(cp);
      } catch (e) {
      }
    }
    if (item.relays && item.relays.length) return item.relays;
    return _netRelays([...CANONICAL_RELAYS]);
  }
  var HOLD_UNPROVED_S = 600;
  async function _heldForUnprovedBoxes(item, cp, asked) {
    const persisted = (_churchRelays.get(cp) ? [..._churchRelays.get(cp).keys()] : []).concat(_loadChurchBoxes(cp));
    const own = persisted.filter((u) => u && !CANONICAL_RELAYS.includes(u));
    if (!own.length) return false;
    const hasOwn = () => {
      try {
        return publishSetFor(cp).some((u) => !CANONICAL_RELAYS.includes(u));
      } catch (e) {
        return false;
      }
    };
    if (hasOwn()) {
      if (item.heldSince) delete item.heldSince;
      return false;
    }
    if (!asked.has(cp)) {
      asked.add(cp);
      try {
        await _gate.refresh(window.Fellowship.relays || [], cp);
      } catch (e) {
      }
    }
    if (hasOwn()) {
      if (item.heldSince) delete item.heldSince;
      return false;
    }
    const nowS = Math.floor(Date.now() / 1e3);
    if (!item.heldSince) {
      item.heldSince = nowS;
      _outboxSave();
    }
    return nowS - item.heldSince < HOLD_UNPROVED_S;
  }
  function _leaveDelivered(cp, evt) {
    if (evt && evt.pubkey) _left.add(cp + "|" + evt.pubkey);
    try {
      localStorage.removeItem("trinityone.joinedAt:" + cp);
    } catch (e) {
    }
    _forgetChurch(cp);
    try {
      window.dispatchEvent(new CustomEvent("trinity-left", { detail: { cp } }));
    } catch (e) {
    }
  }
  async function _outboxFlush(only) {
    if (_flushing || !_outbox.length || !sk) return;
    _flushing = true;
    try {
      const pass = [..._outbox].filter((o) => o && o.evt && (!only || only(o)));
      const asked = /* @__PURE__ */ new Set();
      const wrapAuthed = /* @__PURE__ */ new Map();
      for (const item of [...pass.filter((o) => !o.leave && !o.wrap), ...pass.filter((o) => o.wrap && !o.leave), ...pass.filter((o) => o.leave)]) {
        if (!_outbox.includes(item)) continue;
        if (!_mine(item)) continue;
        if (item.join && _announceBlocked(item.join)) {
          _outbox = _outbox.filter((o) => o !== item);
          _outboxSave();
          continue;
        }
        const icp = _itemChurch(item);
        if (item.leave && _outbox.some((o) => o !== item && !o.leave && _mine(o) && _itemChurch(o) === item.leave)) continue;
        if (icp && !item.peer && await _heldForUnprovedBoxes(item, icp, asked)) continue;
        if (item.wrap) {
          const rl = _outboxRelays(item), k = rl.join("|");
          if (!wrapAuthed.has(k)) wrapAuthed.set(k, await _awaitWrapAuth(rl));
          if (!wrapAuthed.get(k)) continue;
        }
        try {
          await _publishBounded(_outboxRelays(item), item.evt);
          const owned = _outbox.some((o) => o.evt.id === item.evt.id);
          _outbox = _outbox.filter((o) => o.evt.id !== item.evt.id);
          _dmPlain.delete(item.evt.id);
          _outboxSave();
          if (item.leave && owned) _leaveDelivered(item.leave, item.evt);
          if (item.join) {
            const _cp = item.join;
            setTimeout(() => {
              const hub = _docsHubs.get(_cp);
              if (hub && hub.closer) {
                const c = hub.closer;
                hub.closer = null;
                try {
                  c();
                } catch {
                }
                _docsHubOpen(hub);
              }
            }, 500);
          }
        } catch (e) {
          const errs = e && e.errors ? e.errors : [e];
          const permanent = errs.length && errs.every(isPermanentRefusal);
          const outage = errs.length && errs.every((e2) => isConnectionFailure(e2) || isNoNetworkRelay(e2) || item.wrap && /^auth-required/i.test(String(e2 && e2.message || e2 || "")));
          const rateLimited = errs.some(isRateLimited);
          if (!outage) item.tries = (item.tries || 0) + 1;
          item.lastTry = Math.floor(Date.now() / 1e3);
          item.lastError = String(errs[0] && errs[0].message || "").slice(0, 120);
          if (permanent && !item.wrap && errs.some(function(e2) {
            return /^blocked/i.test(String(e2 && e2.message || ""));
          })) _checkIfBlocked();
          if (permanent || item.tries >= MAX_TRIES) {
            item.failed = true;
            item.permanent = !!permanent;
            _outbox = _outbox.filter((o) => o.evt.id !== item.evt.id);
            if (item.wrap) {
            } else if (item.leave) {
              try {
                window.dispatchEvent(new CustomEvent("trinity-leave-refused", { detail: { cp: item.leave } }));
              } catch (x) {
              }
            } else {
              _outboxFailed.push(item);
            }
          }
          _outboxSave();
          if (rateLimited) break;
        }
        if (_outbox.length > 1) await new Promise((r) => setTimeout(r, 150));
      }
    } finally {
      _flushing = false;
    }
  }
  if (typeof window !== "undefined") {
    window.addEventListener("trinity-relay-returned", () => {
      setTimeout(() => {
        _outboxFlush();
      }, 3e3);
    });
    window.addEventListener("online", () => {
      _outboxFlush();
    });
    window.addEventListener("trinity-relay-returned", () => {
      setTimeout(_retryInvitePending, 5e3);
    });
    window.addEventListener("online", () => {
      setTimeout(_retryInvitePending, 3e3);
    });
    window.addEventListener("focus", () => {
      setTimeout(_retryInvitePending, 2e3);
    });
    let _obFails = 0, _obTimer = null;
    const _obDelay = () => Math.min(9e5, 45e3 * Math.pow(2, Math.min(_obFails, 5)));
    window.__trinityOutboxOk = () => {
      _obFails = 0;
    };
    const _obTick = async () => {
      const before = _outboxMineCount();
      try {
        await _outboxFlush();
      } catch (e) {
      }
      const after = _outboxMineCount();
      if (after > 0 && after >= before) _obFails++;
      else _obFails = 0;
      _obTimer = setTimeout(_obTick, _obDelay());
    };
    _obTimer = setTimeout(_obTick, 45e3);
  }
  var BRINGKIDS_KEY = "trinityone.bringkids.";
  var MYKIDNAMES_KEY = "trinityone.mykidnames.";
  var ARRIVEDAT_KEY = "trinityone.arrivedat.";
  var MYKIDS_MAX = 12;
  var MYKID_NAME_MAX = 40;
  function _kidsChanged() {
    try {
      window.dispatchEvent(new Event("trinity-mykids"));
    } catch (e) {
    }
  }
  function _kidSlot(prefix, cp) {
    const me = _mePub();
    return cp && me ? prefix + cp + "|" + me : "";
  }
  function _kidNames(list) {
    if (!Array.isArray(list)) return [];
    const out = [];
    for (const raw of list) {
      if (typeof raw !== "string") continue;
      const n = raw.replace(/[\u0000-\u001F\u007F-\u009F\u00AD\u200B\u200E\u200F\u202A-\u202E\u2066-\u2069]/g, "").replace(/\s+/g, " ").trim().slice(0, MYKID_NAME_MAX);
      if (!n) continue;
      if (out.some((x) => x.toLowerCase() === n.toLowerCase())) continue;
      out.push(n);
      if (out.length >= MYKIDS_MAX) break;
    }
    return out;
  }
  function arrivalSessionNow(services, nowSec) {
    const now = Number.isFinite(nowSec) ? Math.floor(nowSec) : Math.floor(Date.now() / 1e3);
    let best = null;
    for (const s of Array.isArray(services) ? services : []) {
      if (!s || !s.id) continue;
      const w = lifetimeWindow(DEFAULT_HELPER_LIFETIME, s);
      if (!w) continue;
      if (now < w.from || w.until == null || now > w.until) continue;
      if (!best || w.from > best.from) best = { session: String(s.id), name: String(s.name || ""), from: w.from, until: w.until };
    }
    return best;
  }
  function buildArrivalQR(myPub, names) {
    if (!/^[0-9a-f]{64}$/.test(String(myPub || ""))) return "";
    const c = _kidNames(names);
    if (!c.length) return "";
    return JSON.stringify({ v: 1, g: String(myPub), c });
  }
  function parseArrivalQR(text) {
    if (typeof text !== "string" || text.length > 4096) return null;
    let o;
    try {
      o = JSON.parse(text);
    } catch (e) {
      return null;
    }
    if (!o || typeof o !== "object" || Array.isArray(o)) return null;
    if (o.v !== 1) return null;
    if (!/^[0-9a-f]{64}$/.test(String(o.g || ""))) return null;
    if (!Array.isArray(o.c)) return null;
    const c = _kidNames(o.c);
    if (!c.length) return null;
    return { g: String(o.g), c };
  }
  function _forgetChurch(cp) {
    const dHub = _docsHubs.get(cp);
    if (dHub) {
      if (dHub.closer) {
        try {
          dHub.closer();
        } catch {
        }
      }
      if (dHub.saveT) clearTimeout(dHub.saveT);
      _docsHubs.delete(cp);
    }
    const mHub = _memHubs.get(cp);
    if (mHub) {
      if (mHub.closer) {
        try {
          mHub.closer();
        } catch {
        }
      }
      if (mHub.saveT) clearTimeout(mHub.saveT);
      _memHubs.delete(cp);
    }
    _nameKeys.delete(cp);
    _nameKeyTs.delete(cp);
    _churchRoster.delete(cp);
    _churchRelays.delete(cp);
    _churchList.delete(cp);
    _dropChurchBoxes(cp);
    _applying.delete(cp);
    _relayNetCache.delete(cp);
    try {
      const rec = JSON.parse(localStorage.getItem("trinityone.relays.netdoc") || "{}") || {};
      if (rec[cp]) {
        const rows = Object.keys(rec[cp] && rec[cp].rows || {});
        delete rec[cp];
        localStorage.setItem("trinityone.relays.netdoc", JSON.stringify(rec));
        if (rows.length) _dropRevokedNetDocRows(cp, rows, rec);
      }
    } catch (e) {
    }
    _reseatOld.delete(cp);
    _reseatAt.delete(cp);
    _ckMemberKeys.delete(cp);
    _churchVoices.delete(cp);
    delete _carekeys[cp];
    delete _carekeyRev[cp];
    delete _carekeyTs[cp];
    for (const k of _sealedNames.keys()) {
      if (k.startsWith(cp + "|")) _sealedNames.delete(k);
    }
    for (const k of _sealedMine.keys()) {
      if (k.startsWith(cp + "|")) _sealedMine.delete(k);
    }
    for (const k of Object.keys(_gkeys)) {
      if (k.startsWith(cp + "|")) {
        delete _gkeys[k];
        delete _gkeyTs[k];
      }
    }
    const KEEP_PREFIX = ["trinityone.bringkids.", "trinityone.mykidnames.", "trinityone.arrivedat."];
    try {
      const npub = npubEncode(cp);
      const kill = [];
      for (let i3 = 0; i3 < localStorage.length; i3++) {
        const k = localStorage.key(i3);
        if (!k || !k.startsWith("trinityone.")) continue;
        if (KEEP_PREFIX.some((p) => k.startsWith(p))) continue;
        if (k.includes(cp) || k.includes(npub)) kill.push(k);
      }
      kill.forEach((k) => {
        try {
          localStorage.removeItem(k);
        } catch {
        }
      });
    } catch (e) {
    }
  }
  var _INVITE_PENDING_KEY = "trinityone.invitepending";
  var _INVITE_PENDING_EXPIRY = 7 * 24 * 60 * 60 * 1e3;
  var _INVITE_PENDING_MIN_GAP = 60 * 1e3;
  function _getInvitePending() {
    try {
      return JSON.parse(localStorage.getItem(_INVITE_PENDING_KEY) || "[]");
    } catch {
      return [];
    }
  }
  function _storeInvitePending(cp, url) {
    const list = _getInvitePending().filter((p) => !(p.cp === cp && p.url === url));
    list.push({ cp, url, firstAt: Date.now(), lastTry: Date.now() });
    try {
      localStorage.setItem(_INVITE_PENDING_KEY, JSON.stringify(list));
    } catch {
    }
  }
  function _clearInvitePending(cp, url) {
    const list = _getInvitePending().filter((p) => !(p.cp === cp && p.url === url));
    try {
      if (list.length) localStorage.setItem(_INVITE_PENDING_KEY, JSON.stringify(list));
      else localStorage.removeItem(_INVITE_PENDING_KEY);
    } catch {
    }
  }
  var _retryPendingRunning = false;
  async function _retryInvitePending() {
    if (_retryPendingRunning) return;
    _retryPendingRunning = true;
    try {
      const list = _getInvitePending();
      if (!list.length) return;
      const now = Date.now();
      const kept = [];
      for (const p of list) {
        if (now - p.firstAt > _INVITE_PENDING_EXPIRY) continue;
        if (now - (p.lastTry || 0) < _INVITE_PENDING_MIN_GAP) {
          kept.push(p);
          continue;
        }
        let ok = false;
        try {
          ok = await isNetworkRelay2(p.cp, p.url);
        } catch {
          ok = false;
        }
        if (ok) {
          if (!(window.Fellowship.relays || []).includes(p.url)) window.Fellowship.setRelays([...window.Fellowship.relays || [], p.url]);
          try {
            const _p = adoptChurchNetDocAddresses(p.cp, { again: true });
            if (_p && _p.catch) _p.catch(() => {
            });
          } catch (e) {
          }
          try {
            window.dispatchEvent(new CustomEvent("trinity-relay-returned", { detail: { url: p.url } }));
          } catch {
          }
        } else {
          p.lastTry = now;
          kept.push(p);
        }
      }
      try {
        if (kept.length) localStorage.setItem(_INVITE_PENDING_KEY, JSON.stringify(kept));
        else localStorage.removeItem(_INVITE_PENDING_KEY);
      } catch {
      }
    } finally {
      _retryPendingRunning = false;
    }
  }
  window.Fellowship = {
    relays: loadRelays(),
    // What the relay said about OUR proof, and how far this device's clock is from the relay's. A screen that
    // would otherwise tell a member they are "waiting to be let in" can ask instead whether we were ever able
    // to check. See authState(); measureRelaySkew() is best-effort and returns 0 when it cannot tell.
    authState,
    measureRelaySkew,
    clockLooksWrong,
    // Force fresh, authenticated sockets. Already used on the keyless->keyed transition; exposed because it is
    // ALSO the only way out of a refused AUTH — nostr-tools caches relay.authPromise, so nothing re-signs on a
    // socket that has already been refused, and correcting the clock alone changes nothing.
    reconnectAll,
    // C2. Proof of possession for a relay's advertised identity key — see src/relay-identity.src.js.
    // CONSUMED BY THE C4 GATE, which is what makes it more than a diagnostic: the gate proves every candidate
    // address through this before that address can receive anything. Still exposed so a device session can ask
    // a real relay the question by hand. `relayPub` from /status or NIP-11 remains an unproven claim; this is
    // the provable form.
    verifyRelayIdentity,
    // C3. "Is this relay one of ours?" — the C2 proof, which is what admits it. The canonical pin, the app's
    // own serving origin and this church's signed trinityone/relay-net document are still computed and still
    // reported as `root`, but they are diagnostics now, not a second gate (RELAY-ADMISSION.md, 2026-09-02). C4
    // consumes it: the answer, cached, IS the publish set — see _netRelays and the gate above.
    isNetworkRelay: isNetworkRelay2,
    // The church's own membership entries, [{pubkey, alwaysOn, url}]. Exposed for the same reason: so a device
    // session can read what the church actually signed, rather than inferring it from behaviour.
    churchRelayNet,
    // The GATED relay set (candidates minus anything that has not proved it runs our software). Exposed so the
    // separate mydata bundle can publish over the proved set instead of the raw `relays` list (rule 10).
    churchRelays,
    // Same gate, church's OWN configured list only (no shipped canonical addresses). Used by the mydata bundle.
    churchOwnProvedRelays,
    // A2. What has silently failed this session, newest last, capped at 50. A phone has no console, so without
    // this a swallowed throw leaves no trace anywhere a device session can reach — which is why "the feature
    // returns empty" has repeatedly been indistinguishable from "this church has nothing yet".
    recentFailures: () => _FAILURES.slice(),
    amBlocked() {
      return _amBlocked;
    },
    subscribeAmBlocked(fn) {
      _blockedSubs.add(fn);
      fn(_amBlocked, _blockedCp);
      return function() {
        _blockedSubs.delete(fn);
      };
    },
    // The app calls this once it has dropped the church and shown "follow a church", so the NEXT church can be checked.
    ackAmBlocked() {
      _amBlocked = false;
      _blockedCp = "";
      _notifyBlocked();
    },
    isBlockedChurch(npubOrHex) {
      return _isBlockedChurch(npubOrHex);
    },
    // Is this author the ACTIVE church's own key, or a steward on its church-key-signed roster? The chat screen asks
    // before drawing a card type only the church may post (a finance statement), so a member cannot dress a message
    // up as an official statement. Read-only; grants nothing.
    isChurchVoice(pubkey) {
      const cp = window.Fellowship.churchPub;
      if (!pubkey || !cp) return false;
      return pubkey === cp || !!(_churchRoster.get(cp) && _churchRoster.get(cp).has(pubkey));
    },
    forgetBlockedChurch(npubOrHex) {
      return _forgetBlockedChurch(npubOrHex);
    },
    refetchChurchDocs,
    // force church-doc hubs to re-fetch on app resume (updates without a full restart)
    CANONICAL_RELAY,
    CANONICAL_RELAYS,
    toPub,
    // validate/normalise an npub-or-hex → 64-hex (or null on a bad bech32 checksum); used by the UI to reject a mistyped church code
    // The member app's 90s reconnect tick only re-subscribes when this is FALSE — so a healthy socket never
    // triggers the full re-REQ storm (perf #2). Mirrors the steward console.
    // "Is there a live socket?" — and it has to MEAN that. The first version asked the opposite question ("is any
    // relay explicitly reported as down?") and answered `true` for a relay that had never been dialled at all,
    // because pool.listConnectionStatus() only contains relays it has opened, so `st.get(url)` was `undefined`.
    // It also returned `true` on exception. Every caller reads it as "we're connected, go ahead", so on a phone
    // with no connection whatsoever it green-lit the restore-recovery loop (AUDIT-2026-07-26 CRITICAL 4) and
    // suppressed the 90s reconnect beat — the two places that exist to recover exactly that state.
    // Now: at least one of the relays we want must actually be connected.
    relaysHealthy() {
      try {
        const st = pool.listConnectionStatus();
        const want = churchRelays();
        if (!want.length) return !churchRelaysRaw().length;
        for (const url of want) {
          if (st.get(url) === true) return true;
          try {
            if (st.get(normalizeURL2(url)) === true) return true;
          } catch (e) {
          }
        }
        return false;
      } catch (e) {
        return false;
      }
    },
    myPubkey: null,
    myProfile: null,
    churchPub: null,
    // hex pubkey of the active church; messages are tagged ['p', churchPub]
    ready: null,
    // IS THE CHURCH REACHABLE RIGHT NOW?
    //
    // The comment that used to sit here said _relayAuthedAt is "reset to 0 on every disconnect", and that was
    // simply not true: it is set once when the relay proves who we are, and the ONLY thing that clears it is
    // reconnectAll() on a PIN unlock. So after one successful authentication this answered "reachable" for the
    // rest of the page's life. Confirmed on a real phone (2026-08-12): with wifi AND mobile data switched off,
    // an empty room still invited the member to "Say hello". The wrong comment is most of why it went unnoticed
    // — it described the behaviour the name promises rather than the behaviour the code has.
    //
    // "Ever authenticated" is still the right question for the correctness gates that read _relayAuthedAt
    // directly (an empty answer from an unauthenticated relay must never be mistaken for "the church has none"),
    // so those are deliberately left alone. This one is the UI's question, which is a different question, and it
    // needs BOTH: we have proved who we are, AND there is a socket alive to prove it to. relaysHealthy() already
    // answers the second half properly — it was hardened for exactly this class of lie (AUDIT-2026-07-26).
    relayReady() {
      return !!_relayAuthedAt && window.Fellowship.relaysHealthy();
    },
    // WHAT WILL ACTUALLY HAPPEN TO MY NEXT MESSAGE IN THIS ROOM — the one question the encryption label should
    // be answering, and did not. The label read the room's `encrypted` setting, which is what the STEWARD asked
    // for; whether a message is really sealed depends on whether THIS member holds the room's key. Those came
    // apart in exactly the direction that matters: "End-to-end encrypted" over a message about to be sent in
    // clear. Both now read this, so the label cannot promise what the send will not do.
    //   'sealed'  — a key is held; the next message is encrypted (whatever the room's setting says)
    //   'nokey'   — the room is meant to be encrypted and this member has no key; sending is refused
    //   'clear'   — an ordinary church room: the relay can read it
    groupEncState(groupId) {
      try {
        const gkey = (_gkeys[_gkKey(window.Fellowship.churchPub, groupId)] || [])[0];
        if (gkey) return "sealed";
        const gdoc = _groupDoc(groupId);
        return gdoc && gdoc.encrypted ? "nokey" : "clear";
      } catch (e) {
        return "clear";
      }
    },
    profile,
    displayFor,
    // http(s) base of the church's gateway (derived from its relay) — for the /feed video proxy
    gatewayBase() {
      const r = (window.Fellowship.relays || [])[0] || "";
      try {
        const u = new URL(r);
        return (u.protocol === "wss:" ? "https:" : "http:") + "//" + u.host;
      } catch {
        return "";
      }
    },
    // Phase 5 Tier 2: this church's SELF-HOSTED media items (sermons) — church-signed docs referencing a
    // content-addressed blob by sha256 + host(s). Read via the church's OWN relays (Phase 4-aware).
    // Shared: Watch and Extras both want this list — one REQ, one download, both screens fed. See _shared().
    subscribeSermons(churchNpub, onSermons) {
      const cp0 = toPub(churchNpub);
      if (!cp0) {
        onSermons([]);
        return () => {
        };
      }
      return _shared("sermons|" + cp0, (emit) => window.Fellowship._openSermons(cp0, emit))(onSermons);
    },
    // OPTION A, PHASE 2 (2026-09-25): widened from `authors:[cp]` + an in-handler `e.pubkey !== cp` refusal to
    // the SAME shape as subscribeChurchGroups/subscribeChurchCategories (further DOWN this file, ~1,400 lines
    // below — NOT "just above", which is what this said until 2026-09-25) — the shared church-docs
    // hub (`_onChurchDocs`, filters `authors:[cp]` OR `'#church':[cp]`), one version per author
    // (`versions`/`_absorbById`/`_forgetById`, src/church-doc-store.src.js) and `_churchVoice` deciding which
    // author's copy of a given sermon id is ever shown. `_churchVoice` is fail-CLOSED on an unknown roster: a
    // steward-authored sermon does not render until the hub has actually absorbed this church's `stewards:`
    // roster (`_absorbRoster`, which every hub with ANY handler open receives automatically, since it shares
    // the same `authors:[cp]` filter) — a sermon rendered before that is a sermon rendered on no authority at
    // all (`cached-paints-before-authority-arrives`). `onroster()` re-derives every winner the moment the
    // roster changes, so a revoked steward's sermon stops being the one shown (promoting the church's own
    // copy, if there is one) without waiting for a new event.
    //
    // ONE FIELD WAS DOING TWO JOBS, AND `contentTs` IS THE SECOND ONE (2026-09-25, later the same day). The
    // note here used to end "re-saving a sermon's title now moves it back to the top of the list, which it did
    // not before … every OTHER content type here already works this way", and treated that as a cosmetic
    // side effect. It is not, because a sermon is the one content type that carries a date a PERSON chose:
    //   · `ts` is the STORE's ordering key. It must stay the event's `created_at` — `_pickWinner`,
    //     `_absorbById` and `_forgetById` (src/church-doc-store.src.js) compare it to decide which of two
    //     authors' copies is shown and whether a tombstone is newer than the edit it withdraws. Back-date it
    //     and a forward-dated copy beats the church's own, and a stale tombstone un-deletes a sermon.
    //   · `contentTs` is WHEN IT WAS PREACHED — the `ts` the console wrote into the document's own content.
    //     That is what the screens show and order by.
    // MEASURED before this fix, driving the shipped bundles against a real relay: a sermon published on 31 Jul
    // and retitled on 25 Sep was read back by a member's app as 25 Sep, in the Watch & Listen row, the video
    // player header and the Listen tab's episode date, and it jumped above a sermon preached seven weeks later.
    // The relay's copy of the ORIGINAL date survives one edit and is destroyed by the second (the console
    // spreads the row it is showing back into publishSermon, and by then that row's `ts` is edit 1's clock).
    // It falls back to `created_at` so a document with no `ts` of its own reads exactly as it did before.
    _openSermons(churchNpub, onSermons) {
      const cp = toPub(churchNpub);
      if (!cp) {
        onSermons([]);
        return () => {
        };
      }
      const byId = /* @__PURE__ */ new Map();
      const versions = /* @__PURE__ */ new Map();
      const _trust = (rec) => _churchVoice(cp, rec);
      let eosed = false;
      const pending = /* @__PURE__ */ new Map();
      const PEND_CAP = 500;
      const emit = _coalesce(() => {
        const v = [...byId.values()].filter((s) => _churchVoice(cp, s));
        if (!eosed && !v.length) return;
        onSermons(v.sort((a, b) => (b.contentTs || 0) - (a.contentTs || 0)));
      });
      return _onChurchDocs(cp, {
        emit,
        // so the hub can cancel a queued emit when this handler tears down
        want: [SERMON_D],
        // replay only this slice of the hub (see _hubBufSet)
        onevent(e, d) {
          if (!d.startsWith(SERMON_D)) return;
          const id = d.slice(SERMON_D.length);
          if (e.tags.some((t) => t[0] === "deleted") || !e.content) {
            if (_churchVoice(cp, { _by: e.pubkey })) {
              _forgetById(versions, byId, id, e.pubkey, e.created_at, _trust, { churchPub: cp, targets: _tombstoneTargets(e) });
              emit();
              return;
            }
            if (!_churchRoster.has(cp) && pending.size < PEND_CAP) pending.set(id + "|" + e.pubkey, { id, by: e.pubkey, ts: e.created_at, targets: _tombstoneTargets(e) });
            return;
          }
          try {
            const s = JSON.parse(e.content);
            if (s && s.sha256) {
              _absorbById(versions, byId, id, { ...s, id, at: e.created_at, ts: e.created_at, contentTs: Number(s.ts) || e.created_at, _by: e.pubkey }, _trust);
              emit();
            }
          } catch {
          }
        },
        // a revocation must promote the church's copy, not just hide theirs — and the roster rules, once, on
        // every delete that arrived before it (M3). Honoured or refused, the note goes either way.
        // The `_churchVoice` below is defence in depth and is meant to stay: MEASURED (sabotage row S3,
        // 2026-09-26) that removing it alone changes nothing a screen can see, because `_forgetById` asks the
        // same question again — an unvouched author's delete binds only their own copy, and a copy of theirs
        // can never be the one on show. It is the gate every other delete in this file goes through, so a
        // reader arriving here does not have to reconstruct that argument to know this is safe.
        //
        // ...AND ONLY WHEN IT REALLY IS THE ROSTER. `onroster()` CURRENTLY MEANS TWO DIFFERENT EVENTS, and
        // that is the whole of this bug. `_docsHubOpen` fires this same fan-out from two branches: the one
        // that absorbs the church-signed `stewards:` document (`_absorbRoster`, which sets `_churchRoster`
        // first), and the one that ingests the church CARE KEY (`d === CAREKEY_D + cp`), which sets nothing.
        // The notes above are cleared unconditionally and get exactly one chance, so a care key arriving
        // between a tombstone and the roster consumed that chance and the delete was thrown away — putting
        // back, on an entirely ordinary path, the bug `5ff5819` had just fixed. MEASURED on the shipped
        // bundle, driving `_openSermons`, every callback shown:
        //     church sermon → steward delete → roster                  [["Sunday"],[]]            cleared
        //     church sermon → steward delete → CARE KEY → roster       [["Sunday"],["Sunday"]]    STILL LISTED
        //     steward sermon → her own delete → CARE KEY → roster      [[],["Sunday"]]            BACK on screen
        // Both relay orderings are ordinary: the two documents are church-signed, share the hub's filters and
        // arrive in whatever order a multi-relay pool produces.
        //
        // The guard is the roster's own arrival, not a flag: until `_churchRoster` holds an entry for this
        // church nothing has ruled on anything, so there is nothing to consume. The safeguarding direction is
        // unchanged and measured — a stranger's early delete still hides nothing, before or after the roster.
        // Skipping `_reduceAll`/`emit()` on the care-key path is deliberate and harmless: sermons are not
        // sealed under the care key, and `_reduceAll` with an unchanged roster is a no-op.
        //
        // THE FOLLOW-UP IS TO RENAME THE OTHER ONE. One callback meaning two events is how this happened and
        // is how it will happen again; the care-key fan-out wants its own hook so `onroster()` can mean the
        // roster and nothing else. Deliberately NOT done here — it reaches every `onroster()` in this file
        // plus `subscribeCareNeeds`, whose care-key replay exists for a measured reason of its own.
        onroster() {
          if (!_churchRoster.has(cp)) return;
          for (const p of pending.values()) if (_churchVoice(cp, { _by: p.by })) _forgetById(versions, byId, p.id, p.by, p.ts, _trust, { churchPub: cp, targets: p.targets });
          pending.clear();
          _reduceAll(versions, byId, _trust);
          emit();
        },
        // EOSE ALWAYS EMITS HERE, EVEN EMPTY — and that is the one place this reader must NOT copy
        // subscribeChurchGroups/subscribeChurchCategories, which guard the same line with `if (byId.size)`.
        // Two differences make the guard wrong here, both measured 2026-09-25:
        //   1. THE CALLER GATES A WHOLE TAB ON THE FIRST CALLBACK. app/screens-watch.jsx holds `sermonsReady`
        //      false until onSermons fires (U8: tell "still loading" apart from "genuinely none"), and renders
        //      the channel feed behind the same gate. Never calling back leaves Watch & Listen spinning, then
        //      claiming "Can't reach {church} right now — check your connection" over a relay that answered
        //      perfectly, with a Try again that loops. A church with NO sermons is the normal case in the
        //      pilot, so that was most churches. The groups/categories readers gate no such flag.
        //   2. THERE IS NO CACHE TO PROTECT. The sticky guard exists so a reconnect's EOSE-before-events
        //      cannot blank a list already painted from localStorage (`_seedFromCache`). This reader seeds
        //      from no cache — byId is only ever filled by live/replayed events — so an empty byId at EOSE
        //      means "this church has no sermons", never "the cache has not been overwritten yet".
        // `emit`'s own `!eosed && !v.length` guard still suppresses every PRE-EOSE empty, so the empty state
        // cannot flash on a slow relay. Restores what this reader did before option A (`oneose() { emit(); }`).
        oneose() {
          eosed = true;
          emit();
        }
      });
    },
    // the church's currently-featured/pinned sermon (or null) — drives a Today card + a notification. Widened
    // the same way and for the same reason as _openSermons above; one constant store id ('pinned') because
    // this is a single per-church document, not a list, so `_absorbById`'s per-author versioning picks the
    // newest TRUSTED pin rather than whichever author's copy the relay happens to answer with first.
    subscribePinnedSermon(churchNpub, onPinned) {
      const cp = toPub(churchNpub);
      if (!cp) {
        onPinned(null);
        return () => {
        };
      }
      const id = "pinned";
      const versions = /* @__PURE__ */ new Map();
      const byId = /* @__PURE__ */ new Map();
      const _trust = (rec) => _churchVoice(cp, rec);
      const emit = () => {
        const rec = byId.get(id);
        onPinned(rec && rec.sha256 ? rec : null);
      };
      return _onChurchDocs(cp, {
        emit,
        want: [PINSERMON_D],
        onevent(e, d) {
          if (d !== PINSERMON_D + cp) return;
          if (e.tags.some((t) => t[0] === "deleted") || !e.content) {
            if (_churchVoice(cp, { _by: e.pubkey })) {
              _forgetById(versions, byId, id, e.pubkey, e.created_at, _trust, { churchPub: cp, targets: _tombstoneTargets(e) });
              emit();
            }
            return;
          }
          try {
            const p = JSON.parse(e.content);
            _absorbById(versions, byId, id, { ...p, at: e.created_at, ts: e.created_at, _by: e.pubkey }, _trust);
            emit();
          } catch {
          }
        },
        onroster() {
          _reduceAll(versions, byId, _trust);
          emit();
        },
        oneose() {
          emit();
        }
      });
    },
    // fetch a member-gated blob: sign a NIP-98 proof bound to the URL, download it, VERIFY the sha256 (content-
    // addressing = tamper-evident), optionally decrypt, and return an object URL the <audio>/<video> can play.
    async fetchBlob(url, opts) {
      opts = opts || {};
      if (!sk) {
        try {
          await window.Fellowship.ready;
        } catch {
        }
      }
      const native = !!(typeof window !== "undefined" && window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
      const furl = native ? url + (url.indexOf("?") >= 0 ? "&" : "?") + "b64=1" : url;
      const auth = finalizeEvent2({ kind: 27235, created_at: Math.floor(Date.now() / 1e3), tags: [["u", furl], ["method", "GET"]], content: "" }, sk);
      const res = await fetch(furl, { headers: { Authorization: "Nostr " + btoa(JSON.stringify(auth)) }, signal: opts.signal });
      if (!res.ok) throw new Error("media " + res.status);
      const onp = typeof opts.onProgress === "function" ? opts.onProgress : null;
      let bytes;
      if (native) {
        const b = atob(await res.text());
        bytes = new Uint8Array(b.length);
        for (let i3 = 0; i3 < b.length; i3++) bytes[i3] = b.charCodeAt(i3);
        if (onp) onp(bytes.length, bytes.length);
      } else if (onp && res.body && typeof res.body.getReader === "function") {
        const total = Number(res.headers.get("content-length") || 0) || Number(opts.total || 0);
        const reader = res.body.getReader();
        const chunks = [];
        let loaded = 0;
        for (; ; ) {
          const { done, value } = await reader.read();
          if (done) break;
          chunks.push(value);
          loaded += value.length;
          onp(loaded, total);
        }
        bytes = new Uint8Array(loaded);
        let off = 0;
        for (const c of chunks) {
          bytes.set(c, off);
          off += c.length;
        }
      } else {
        bytes = new Uint8Array(await res.arrayBuffer());
      }
      if (opts.expectSha) {
        const got = await _sha256hex(bytes);
        if (got !== opts.expectSha) throw new Error("media integrity failed");
      }
      if (typeof opts.decrypt === "function") bytes = await opts.decrypt(bytes);
      return URL.createObjectURL(new Blob([bytes], { type: opts.mime || res.headers.get("content-type") || "application/octet-stream" }));
    },
    // BACKUP/redundancy: fetch a sermon by trying each of its hosts in turn (primary → mirrors → cloud), so one
    // host being down/offline never loses the media. Content-addressed, so every host serves the identical bytes.
    async fetchSermon(s, opts) {
      const hosts = s.hosts && s.hosts.length ? s.hosts : s.host ? [s.host] : [];
      if (!hosts.length || !s.sha256) throw new Error("sermon has no host");
      let lastErr;
      for (const h of hosts) {
        try {
          return await window.Fellowship.fetchBlob(String(h).replace(/\/+$/, "") + "/blob/" + s.sha256, { expectSha: s.sha256, mime: opts && opts.mime || s.mime || "audio/mpeg", decrypt: opts && opts.decrypt, onProgress: opts && opts.onProgress, signal: opts && opts.signal, total: opts && opts.total });
        } catch (e) {
          lastErr = e;
        }
      }
      throw lastErr || new Error("all hosts failed");
    },
    // Tier 2 encryption: fetch this church's media key (wrapped to me), unwrap it, and return an AES-GCM decryptor
    // (strips the 12-byte IV). Returns null if there's no key for me — so the UI can say "encrypted, no key yet".
    async mediaDecryptor(churchNpub) {
      const cp = toPub(churchNpub);
      if (!cp) return null;
      if (!sk) {
        try {
          await window.Fellowship.ready;
        } catch {
        }
      }
      if (!sk) return null;
      let ring = [];
      try {
        const evs = await pool.querySync(relaysForChurch(cp), [{ kinds: [30078], authors: [cp], "#d": [MEDIAKEY_D + cp] }]);
        for (const e of evs || []) {
          if (e.pubkey !== cp) continue;
          try {
            const o = JSON.parse(e.content);
            const mine = o.keys && o.keys[pub];
            if (mine) {
              const plain = decrypt(mine, getConversationKey(sk, cp));
              let r = null;
              try {
                const q = JSON.parse(plain);
                if (Array.isArray(q)) r = q.filter((k) => typeof k === "string" && k);
              } catch (e2) {
              }
              ring = r && r.length ? r : [plain];
            }
          } catch {
          }
        }
      } catch {
      }
      if (!ring.length) return null;
      const keys = [];
      for (const kh of ring) {
        try {
          keys.push(await crypto.subtle.importKey("raw", _unhex(kh), "AES-GCM", false, ["decrypt"]));
        } catch (e) {
        }
      }
      if (!keys.length) return null;
      return async (bytes) => {
        const iv = bytes.slice(0, 12), ct = bytes.slice(12);
        let lastErr = null;
        for (const key of keys) {
          try {
            return new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, ct));
          } catch (e) {
            lastErr = e;
          }
        }
        throw lastErr || new Error("media: no usable key");
      };
    },
    // resolve a church reference → npub. A bare npub / invite link returns as-is; a NIP-05 "nice name"
    // ("@yourchurch" or "name@host") is looked up via the relay's /.well-known/nostr.json
    // (served by the gateway). A bare @name is resolved against the shared relay pool (first match wins).
    async resolveChurch(input) {
      const raw = String(input || "").trim();
      const m = raw.match(/npub1[0-9a-z]{20,}/);
      if (m) return m[0];
      const nm = raw.replace(/^@/, "");
      if (!/^[a-z0-9._-]{2,}(@[a-z0-9.-]+)?$/i.test(nm)) return null;
      let name, hosts;
      if (nm.includes("@")) {
        const [n, h] = nm.split("@");
        name = n.toLowerCase();
        hosts = [h];
      } else {
        name = nm.toLowerCase();
        const urls = [.../* @__PURE__ */ new Set([...window.Fellowship.CANONICAL_RELAYS || [], ...window.Fellowship.relays || []])];
        hosts = urls.map((u) => {
          try {
            return new URL(u).host;
          } catch {
            return null;
          }
        }).filter(Boolean);
      }
      for (const host of hosts) {
        try {
          const r = await fetch("https://" + host + "/.well-known/nostr.json?name=" + encodeURIComponent(name), { mode: "cors" });
          if (!r.ok) continue;
          const j = await r.json();
          const names = j && j.names || {};
          const hex = names[name] || names[Object.keys(names).find((k) => k.toLowerCase() === name) || ""];
          if (hex && /^[0-9a-f]{64}$/i.test(hex)) {
            try {
              return npubEncode(hex);
            } catch {
              return null;
            }
          }
        } catch (e) {
        }
      }
      return null;
    },
    // scope outgoing messages to a church (so its steward can see who's participating). The member
    // app calls this with the active church's npub whenever it changes; null clears the scope.
    // Switching church re-asks the gate, because membership is per church: a relay admitted by the signature of
    // the congregation we just left is not admitted for this one, and the answer for the new church is not in
    // the cache yet.
    setChurch(npubOrHex) {
      window.Fellowship.churchPub = toPub(npubOrHex);
      try {
        _gate.refresh(churchRelaysRaw(), window.Fellowship.churchPub);
      } catch (e) {
      }
      try {
        _watchChurchRelays(window.Fellowship.churchPub);
      } catch (e) {
      }
      try {
        const _p = adoptChurchNetDocAddresses(window.Fellowship.churchPub);
        if (_p && _p.catch) _p.catch(() => {
        });
      } catch (e) {
      }
      try {
        const _r = _retireDeadRows(window.Fellowship.churchPub);
        if (_r && _r.catch) _r.catch(() => {
        });
      } catch (e) {
      }
      return window.Fellowship.churchPub;
    },
    // C4, for the Relays sheet: is this address carrying this church's traffic? A relay the gate has not
    // proved is still IN the list and still retried — it is simply not published to, and the sheet says so
    // rather than the address quietly ceasing to matter.
    relayVerified(url) {
      try {
        return _gate.admits(url, window.Fellowship.churchPub);
      } catch (e) {
        return false;
      }
    },
    // C3, audit finding 17: PER-URL VERIFIED DETAIL, so the Relays sheet can group one row per BOX rather than
    // one per address — a self-hosting box reached by several addresses (a tunnel name plus a LAN address, say)
    // proves ONE key, and the sheet dedupes on that key, not the URL. `relayVerified` is a boolean and cannot
    // answer "which of these two rows are the same machine".
    //
    // STRICTLY READ-ONLY (CLAUDE.md rule 10). It reads the gate's CACHE only — `_gate.admits` and
    // `_gate.provedKey` are the two cache-only getters on the gate (admit()/refresh() are the ones that schedule
    // or await a proof; neither is called here). It opens no socket, writes no store, mutates no map, and never
    // touches an admission/read/bootstrap path. `key` is the pubkey the gate has an ADMITTED proof for — never
    // an unauthenticated `relayPub` from /status or NIP-11, which the gate does not store as a proof.
    relayDetail(url) {
      const cp = window.Fellowship.churchPub;
      let verified = false, key = "";
      try {
        verified = _gate.admits(url, cp);
      } catch (e) {
      }
      try {
        key = _gate.provedKey(url, cp) || "";
      } catch (e) {
      }
      return { verified: !!verified, key };
    },
    // PROVE THESE ADDRESSES NOW, AND WAIT FOR THE ANSWER. Audit 2026-09-02 #10.
    //
    // `relayVerified` above only reports what the gate ALREADY knows; it starts nothing. So a caller that had
    // just added a relay and immediately read over the gated set saw nothing from it — the proof had not been
    // asked for yet. That is the "my church runs its own relay" recovery: it adds the address, reads, finds
    // no church, and tells the member "No church found" while the relay it was handed is sitting there
    // unproved. On a slow link all three of its passes can land inside that window.
    //
    // Returns the subset that proved. Never throws: a recovery screen must not die because a relay was down.
    proveRelays(urls) {
      try {
        return Promise.resolve(_gate.refresh(urls || [], window.Fellowship.churchPub)).catch(() => []);
      } catch (e) {
        return Promise.resolve([]);
      }
    },
    forgetChurch(npubOrHex) {
      const cp = toPub(npubOrHex);
      if (cp) _forgetChurch(cp);
    },
    // Community-PIN forensic hygiene: wipe the cached community CONTENT a locked phone should not be holding —
    // profiles, member rosters, group/category lists, doc + member hubs, chat-seen markers, family links, the
    // serving/rota caches and the care module's cached needs, slots, skips and settings. Called on lock and at
    // a locked boot. Bible/study/reading caches are deliberately untouched — the app must still work as an
    // offline Bible reader.
    //
    // AUDIT-2026-07-28 F8. This comment used to claim it wiped "every localStorage cache that would reveal
    // church membership", and that was not true in two ways. `trinityone.serv.*` (events, rotas, rosters,
    // RSVPs, replies, runsheets) and `trinityone.care.*` (needs, slots, skips — pastoral, sometimes medical)
    // survived it, each with the church's npub in the key NAME. Those are now wiped: every one of them
    // re-fetches from the relay after unlock, so nothing is lost by dropping them.
    //
    // WHAT DELIBERATELY REMAINS, stated plainly rather than claimed away: `trinityone.followedChurches` and
    // `trinityone.activeChurch`. They name the congregation, and a locked phone still gives that away. They are
    // kept because NOTHING rebuilds them on unlock — only a 12-word restore reconstructs the church list from
    // member: documents — so wiping them would strand a member with no way back into their own church. That is
    // a real limit on the hygiene claim, not an oversight, and ARCHITECTURE.md already says the PIN "is not
    // plausible deniability" for exactly this reason. Encrypting them at rest under the PIN is the fix that
    // would close it properly; it is not this change.
    clearCommunityCache() {
      const PREFIXES = [
        "trinityone.profile",
        "trinityone.members.",
        "trinityone.membercount.",
        "trinityone.docshub.",
        "trinityone.memhub.",
        "trinityone.dmseen.",
        "trinityone.groups.",
        "trinityone.cats.",
        "trinityone.chatSeen",
        "trinityone.family",
        "trinityone.serv.",
        "trinityone.care."
      ];
      const IDENTIFIER = /(npub1[02-9ac-hj-np-z]{20,}|[0-9a-f]{64})/i;
      const KEEP = /* @__PURE__ */ new Set([
        "trinityone.followedChurches",
        "trinityone.activeChurch",
        "trinityone.outbox",
        "trinityone.outbox.failed",
        "trinityone.nostr.mnemonic.enc",
        "trinityone.joinsent",
        "trinityone.joinintent",
        "trinityone.guardnoticeSeen"
      ]);
      const FORCE_WIPE = /* @__PURE__ */ new Set(["trinityone.mydata:data/chatseen"]);
      const KEEP_PREFIX = [
        "trinityone.bringkids.",
        "trinityone.mykidnames.",
        "trinityone.arrivedat.",
        "trinityone.joinedAt:"
      ];
      const doomed = (k) => !!k && k.startsWith("trinityone.") && !KEEP.has(k) && !KEEP_PREFIX.some((p) => k.startsWith(p)) && (FORCE_WIPE.has(k) || !k.startsWith("trinityone.mydata:") && !k.startsWith("trinityone.backedup.") && !k.startsWith("trinityone.approvedToast.") && (PREFIXES.some((p) => k.startsWith(p)) || IDENTIFIER.test(k)));
      try {
        const kill = [];
        for (let i3 = 0; i3 < localStorage.length; i3++) {
          const k = localStorage.key(i3);
          if (doomed(k)) kill.push(k);
        }
        kill.forEach((k) => {
          try {
            localStorage.removeItem(k);
          } catch (e) {
          }
        });
        for (const k of Object.keys(profiles)) delete profiles[k];
        _k0Seen.clear();
        _nameHubOpened.clear();
        _forgetFamilySession();
        window.Fellowship.myProfile = null;
      } catch (e) {
        console.warn("[fellowship] clearCommunityCache failed", e);
      }
    },
    // NIP-98-style signed proof that we control this key, bound to a URL/endpoint — so a push
    // subscription can't be registered under another member's pubkey. Returns a signed event or null.
    async signAuth(url) {
      if (!sk) {
        try {
          await window.Fellowship.ready;
        } catch {
          return null;
        }
      }
      if (!sk) return null;
      return finalizeEvent2({
        kind: 27235,
        created_at: Math.floor(Date.now() / 1e3),
        tags: [["u", String(url || "")], ["method", "POST"]],
        content: ""
      }, sk);
    },
    // announce membership of a church (a signed, addressable presence event) so the steward can see
    // people who joined even if they never post. Idempotent (addressable, d=member:<churchPub>).
    // This makes the member's pseudonymous npub visible as a member of this church.
    //
    // ── A LEAVE IN FLIGHT IS NEVER UNDONE BY AN ANNOUNCE (G2, 2026-10-27). Every membership announce on this phone
    // comes through here, so the guard is ONE check (_announceBlocked), not one per caller. The callers:
    //   app/app.jsx followChurch — confirmed church, after 3 "unknown" answers, and the no-checkChurch fallback
    //     (each calls clearLeaving FIRST: an explicit follow is the one thing that ends a leave);
    //   app/app.jsx heartbeat beat(); app/app.jsx retryConnection;
    //   _resendMembershipToNewBoxes; _resendJoinToBoxesGainedInFlight; the admitted-doc recovery; _consumeJoinIntents.
    // …and the one path that sends a join WITHOUT coming here: _outboxFlush re-sending a queued join, which checks
    // the same guard. The leave generation is read BEFORE signing and compared again before "sent" is recorded, so
    // an announce whose ack lands after a Leave was signed neither marks the join sent nor re-sends it.
    async announceMembership(npubOrHex) {
      const cp = toPub(npubOrHex);
      if (!cp) return;
      if (_announceBlocked(cp)) return null;
      if (!sk) {
        try {
          await window.Fellowship.ready;
        } catch {
        }
      }
      if (_announceBlocked(cp)) return null;
      const gen = _leaveGen[cp] || 0;
      if (!sk) {
        _queueJoinIntent(cp);
        return;
      }
      const now = Math.floor(Date.now() / 1e3);
      const jk = "trinityone.joinedAt:" + cp;
      let firstJoined = 0;
      try {
        firstJoined = Number(localStorage.getItem(jk)) || 0;
      } catch {
      }
      const content = firstJoined > 0 ? { joined: firstJoined, seen: now, hb: 1 } : { joined: now };
      if (!firstJoined) {
        try {
          localStorage.setItem(jk, String(now));
        } catch {
        }
      }
      const evt = finalizeEvent2(_monotonicF({
        kind: 30078,
        created_at: now,
        tags: [["d", "trinityone/member:" + cp], ["t", NET], ["p", cp]],
        content: JSON.stringify(content)
      }), sk);
      const dup = _outbox.some((o) => o && o.evt && o.evt.id === evt.id);
      if (!dup) {
        _outboxDropJoins(cp);
        _outbox.push({ evt, groupId: null, join: cp, at: Math.floor(Date.now() / 1e3), tries: 0, relays: [] });
        _outboxSave();
      }
      let ok = false;
      try {
        const sentTo = publishSetFor(cp).slice();
        await _publishAny(sentTo, evt);
        if ((_leaveGen[cp] || 0) !== gen || _announceBlocked(cp)) {
          _outbox = _outbox.filter((o) => o.evt.id !== evt.id);
          _outboxSave();
          return null;
        }
        ok = true;
        const wasSent = _joinSentFor(cp);
        _markJoinSent(cp, evt);
        _resendJoinToBoxesGainedInFlight(cp, sentTo, gen);
        _outbox = _outbox.filter((o) => o.evt.id !== evt.id);
        _outboxSave();
        if (!wasSent) {
          const _cp = cp;
          setTimeout(() => {
            try {
              _refullChurchHubs(_cp);
            } catch (e) {
            }
          }, 500);
        }
      } catch (e) {
        console.warn("[fellowship] membership publish failed \u2014 queued for retry", e);
      }
      return ok ? evt : null;
    },
    // leave a church: tombstone the membership event (they vanish from the steward's list unless they
    // have posted). Wired for when an unfollow action exists.
    //
    // ── "YOU'RE STILL A MEMBER THERE" WAS FALSE IN THE ONE DIRECTION THAT MATTERS. 2026-09-15, chunk 2. ────
    // This returned `evt | null` and leaveChurch turned the null into "Couldn't tell your church you've left —
    // you're still a member there." `_publishAny` throws when nobody acknowledged inside WEDGE_ACK_MS as well
    // as when a relay refused, and in the first case the tombstone is signed, on the wire, and may already have
    // been honoured: the church has dropped them and the app tells them it has not. A member who wanted to leave
    // a church — sometimes for reasons that are the whole point of an unfollow button — is told they are still
    // in it. NOW: `{ ok, reason }` from the shared `_pubReason`, and the caller says "we couldn't confirm".
    //
    // ⚠ EVERY RETURN IS AN OBJECT NOW, INCLUDING THE TWO THAT WERE BARE `return;`. leaveChurch read `if (!told)`
    // and an object is always truthy, so a half-converted caller would drop the church from the phone over a
    // tombstone nobody accepted — the exact optimism audit #6 removed. Its one caller now reads `told.ok`, and
    // a-reply-that-did-not-send-is-not-a-reply.test.mjs fails if a failure ever comes back with `ok` true.
    // The locked-with-an-unsent-intent path still answers `local: true` alongside `ok: true` (nothing is at the
    // church to tombstone, so the unfollow is allowed through) — join-while-locked.test.mjs pins that.
    //
    // NO RETRY: the tombstone is a replaceable doc at a fixed d-tag, so leaving twice is a no-op — but the
    // person decides. See the note above the moderation writers for why there is no shared retry helper.
    async leaveMembership(npubOrHex) {
      if (!sk) await window.Fellowship.ready;
      const cp = toPub(npubOrHex);
      if (!cp) return { ok: false, reason: "not-sent" };
      if (!sk) {
        if (!_joinSent[cp] && _joinIntents.some((i3) => i3.cp === cp)) {
          _dropJoinIntent(cp);
          return { ok: true, local: true };
        }
        return { ok: false, reason: "not-sent" };
      }
      const evt = finalizeEvent2(_monotonicF({
        kind: 30078,
        created_at: Math.floor(Date.now() / 1e3),
        tags: [["d", "trinityone/member:" + cp], ["t", NET], ["p", cp], ["deleted", "1"]],
        content: ""
      }), sk);
      _leaveGen[cp] = (_leaveGen[cp] || 0) + 1;
      _outboxDropJoins(cp);
      _outbox = _outbox.filter((o) => !(o && o.leave === cp && _mine(o)));
      _outboxFailed = _outboxFailed.filter((o) => !(o && o.join === cp && _mine(o)));
      _outbox.push({ evt, groupId: null, leave: cp, at: Math.floor(Date.now() / 1e3), tries: 0, relays: [] });
      const saved = _outboxSave();
      _clearJoinSent(cp);
      _dropJoinIntent(cp);
      for (let i3 = 0; _flushing && i3 < 400; i3++) await new Promise((r) => setTimeout(r, 50));
      try {
        await _outboxFlush((o) => o !== null && !o.leave && _mine(o) && _itemChurch(o) === cp);
      } catch (e) {
      }
      const deliveredElsewhere = () => _left.has(cp + "|" + evt.pubkey);
      const entry = _outbox.find((o) => o && o.leave === cp && o.evt.id === evt.id);
      if (!entry) return deliveredElsewhere() ? { ok: true, evt } : { ok: false, reason: "not-sent" };
      if (_outbox.some((o) => o && !o.leave && _mine(o) && _itemChurch(o) === cp)) return { ok: false, queued: true, reason: "not-sent", ...saved ? {} : { unsaved: true } };
      try {
        await _publishAny(publishSetFor(cp), evt);
      } catch (e) {
        if (deliveredElsewhere()) return { ok: true, evt };
        const errs = e && e.errors ? e.errors : [e];
        const why = _pubReason(e);
        if (why === "refused" || errs.length && errs.every(isPermanentRefusal)) {
          _outbox = _outbox.filter((o) => o.evt.id !== evt.id);
          _outboxSave();
          return { ok: false, reason: "refused" };
        }
        entry.lastTry = Math.floor(Date.now() / 1e3);
        entry.lastError = String(errs[0] && errs[0].message || "").slice(0, 120);
        const saved2 = _outboxSave();
        return { ok: false, queued: true, reason: why, ...saved2 ? {} : { unsaved: true } };
      }
      const owned = _outbox.some((o) => o.evt.id === evt.id);
      _outbox = _outbox.filter((o) => o.evt.id !== evt.id);
      _outboxSave();
      if (owned) _leaveDelivered(cp, evt);
      else if (!deliveredElsewhere()) return { ok: false, reason: "not-sent" };
      return { ok: true, evt };
    },
    // live count of a church's members — matches the steward's rule: distinct people (not the church)
    // who posted (kind-1) or explicitly joined (member:<church>), minus those who left without posting.
    subscribeChurchMemberCount(churchNpub, cb) {
      const cp = toPub(churchNpub);
      if (!cp) {
        cb(0);
        return () => {
        };
      }
      const cached = loadCountCache(cp);
      if (cached != null) cb(cached);
      const hub = _memHub(cp);
      const tally = () => {
        let n = 0;
        for (const v of hub.byPub.values()) if (v.pubkey !== cp && _isMember(v) && !_superseded(cp, v.pubkey) && (v.name || (profiles[v.pubkey] || {}).name || v.msgs > 0)) n++;
        saveCountCache(cp, n);
        cb(n);
      };
      const profTally = () => tally();
      window.addEventListener("trinity-profiles", profTally);
      const off = _onChurchMembers(cp, { onchange: tally, oneose: tally });
      if (hub.byPub.size) tally();
      return () => {
        window.removeEventListener("trinity-profiles", profTally);
        off();
      };
    },
    // the church's people, for a member-facing directory: distinct folks (not the church) who joined
    // (member:<church>) or posted (kind-1 p-tagged), with their kind-0 profile resolved. Same rule the
    // steward uses. Blocked members are withheld by the relay. The UI filters out the current user.
    subscribeChurchMembers(churchNpub, onMembers) {
      const cp = toPub(churchNpub);
      if (!cp) {
        onMembers([]);
        return () => {
        };
      }
      const hub = _memHub(cp);
      let profSub = null;
      const profAuthors = /* @__PURE__ */ new Set();
      let profTimer = null;
      let lastProfCount = 0;
      const emit = (done) => {
        const visible = [...hub.byPub.values()].filter((m) => m.pubkey !== cp && !m.hidden && _isMember(m) && !_superseded(cp, m.pubkey) && (m.name || (profiles[m.pubkey] || {}).name || m.msgs > 0)).sort((a, b) => (b.lastTs || b.joined || 0) - (a.lastTs || a.joined || 0));
        if (!hub.eosed && !done && !visible.length) return;
        saveMembersCache(cp, [...hub.byPub.values()]);
        onMembers(visible, !!done);
      };
      const emitSoon = _coalesce(() => emit(false));
      const profChanged = () => emitSoon();
      window.addEventListener("trinity-profiles", profChanged);
      const refreshProfiles = () => {
        profTimer = null;
        const authors = [...profAuthors];
        if (!authors.length) return;
        if (profSub && authors.length === lastProfCount) return;
        lastProfCount = authors.length;
        try {
          profSub && profSub.close();
        } catch {
        }
        profSub = pool.subscribeMany(churchRelays(), [{ kinds: [0], authors }], {
          // MERGE, and never let an empty name win. A kind-0 carries no name since Stage 2, and this overwrote
          // the whole cached entry AND the roster row — so a profile arriving after _openSealedName had resolved
          // someone flipped them straight back to Anonymous. Worse than the sibling in _flushProfiles, because
          // this is the roster the member app actually renders.
          onevent(e) {
            try {
              const meta = JSON.parse(e.content);
              const had = profiles[e.pubkey] || {};
              const nm = meta.name || meta.display_name || had.name || "";
              profiles[e.pubkey] = { ...had, name: nm, picture: meta.picture || "", about: _profileAbout(meta.about), pinnedVerse: _profilePin(meta.pinnedVerse), k0: true, nip05: meta.nip05 || "", hidden: !!meta.hidden, av: meta.av || void 0 };
              saveProfiles();
              const m = hub.byPub.get(e.pubkey);
              if (m) {
                if (nm) m.name = nm;
                m.picture = profiles[e.pubkey].picture;
                m.nip05 = profiles[e.pubkey].nip05;
                m.hidden = !!meta.hidden;
                hub.dirty = true;
                _memHubSaveSoon(hub);
              }
              emit();
            } catch {
            }
          },
          oneose() {
          }
        });
      };
      const ensureProfile = (pk) => {
        if (profAuthors.has(pk)) return;
        profAuthors.add(pk);
        if (!profTimer) profTimer = setTimeout(refreshProfiles, 300);
      };
      const off = _onChurchMembers(cp, {
        // AUDIT-2026-07-31 P8. This ran the WHOLE emit per incoming event: spread the roster Map, filter, sort,
        // JSON.stringify it into localStorage, and setState — for every member arriving during a load. The
        // console's identical path was fixed on 2026-07-18 with a comment naming the cost, and _coalesce has sat
        // 1,700 lines above in this same file all along, used by a dozen of this function's siblings.
        //
        // EOSE is deliberately NOT coalesced. It carries `done`, which is how a screen knows the initial load
        // finished — delaying or dropping it leaves a spinner up. _coalesce ignores arguments, so wrapping emit
        // wholesale would have silently turned every `emit(true)` into `emit(undefined)`: the roster would arrive
        // and the screen would still be waiting for it.
        onchange(pk) {
          ensureProfile(pk);
          emitSoon();
        },
        oneose() {
          emitSoon.cancel();
          emit(true);
        }
        // initial load complete — immediate, and drops a stale pending emit
      });
      for (const pk of hub.byPub.keys()) ensureProfile(pk);
      if (hub.byPub.size) emit(false);
      return () => {
        emitSoon.cancel();
        window.removeEventListener("trinity-profiles", profChanged);
        off();
        if (profTimer) clearTimeout(profTimer);
        try {
          profSub && profSub.close();
        } catch {
        }
      };
    },
    // relay configuration (persisted) — accepts ws:// or wss:// URLs
    setRelays(urls) {
      const list = [...new Set((urls || []).map((u) => (u || "").trim()).filter((u) => /^wss?:\/\//i.test(u)))];
      window.Fellowship.relays = list.length ? list : (DEFAULT_RELAYS.length ? DEFAULT_RELAYS : CANONICAL_RELAYS).slice();
      try {
        localStorage.setItem(RELAYS_KEY, JSON.stringify(window.Fellowship.relays));
      } catch {
      }
      window.dispatchEvent(new CustomEvent("trinity-relays", { detail: window.Fellowship.relays }));
      try {
        _gate.refresh(window.Fellowship.relays, window.Fellowship.churchPub);
      } catch (e) {
      }
      return window.Fellowship.relays;
    },
    addRelay(url) {
      return window.Fellowship.setRelays([...window.Fellowship.relays, url]);
    },
    // ── C5: AN ADDRESS THAT ARRIVES IN AN INVITE IS A CANDIDATE, NEVER AN INSTRUCTION ──────────────────────
    //
    // WHAT THIS STOPS. Somebody scans a code at the church door and their phone starts publishing their DMs
    // and their child's care request to a machine of the code's choosing — and nothing on screen changes.
    // Until this, `?relay=` was adopted on sight: a wss:// scheme check (L5) and nothing else, so any QR could
    // put a relay into a member's set before they had followed anything at all.
    //
    // WHAT "VERIFY" MEANS HERE is the C3 predicate and nothing new: the C2 possession proof at the address we
    // dialled, and the PUBKEY it proved vouched by one of the three roots — the canonical pin, the page's own
    // serving origin, or this church's own signed relay-net document. The invite says WHERE TO ASK. The
    // church's signature says WHO COUNTS. A hint costs nothing; an instruction is what this removes.
    //
    // WHY IT LIVES HERE AND NOT IN app/app.jsx. Those files ship unbundled, so a `false && ` in front of a
    // condition leaves every word of it in place and any text-matching test still passes (CLAUDE.md rule 3).
    // The decision belongs where a test can lift it and run it against a real relay; the screen keeps only the
    // call.
    //
    // AND THE REFUSAL IS LEGIBLE. `trinity-relay-refused` carries the addresses that were turned away, so a
    // printed slip naming a box the church has not enrolled reads as "that relay isn't in this church's
    // network yet" at the moment it is scanned, rather than as a member discovering weeks later that their
    // messages went nowhere. Backwards compatibility (plan C5): enrol the pilot churches' relays BEFORE this
    // ships, or every printed invite naming one stops working.
    //
    // → { added: [url], refused: [url], pending: [url] }
    async adoptInviteRelays(npubOrHex, raw) {
      const out = { added: [], refused: [], pending: [] };
      const cp = toPub(npubOrHex);
      if (!cp) return out;
      const s = String(raw || "");
      let inviteUrl = "";
      const rm = s.match(/[?&]relay=([^&\s]+)/);
      if (rm) {
        try {
          const u = decodeURIComponent(rm[1]);
          if (/^wss:\/\//i.test(u)) inviteUrl = u;
        } catch (e) {
        }
      }
      const take = async (url) => {
        if (!url) return false;
        let detail;
        try {
          detail = await verifyRelayIdentityDetailed(url);
        } catch (e) {
          detail = { proof: null, reached: false };
        }
        if (detail.proof) {
          const ok = await isNetworkRelay(cp, url, {
            verify: async () => detail.proof,
            netEntries: churchRelayNet,
            origin: _adoptionOrigin(),
            pins: CANONICAL_RELAY_PUBS
          });
          if (ok) {
            if (!(window.Fellowship.relays || []).includes(url)) window.Fellowship.setRelays([...window.Fellowship.relays || [], url]);
            _saveChurchBoxes(cp, [..._loadChurchBoxes(cp), url]);
            out.added.push(url);
            _clearInvitePending(cp, url);
            try {
              const _p = adoptChurchNetDocAddresses(cp, { again: true });
              if (_p && _p.catch) _p.catch(() => {
              });
            } catch (e) {
            }
            return true;
          }
          out.refused.push(url);
          return false;
        }
        if (!detail.reached) {
          _storeInvitePending(cp, url);
          out.pending.push(url);
          return false;
        }
        out.refused.push(url);
        return false;
      };
      const got = await take(inviteUrl);
      if (got) {
        const nm0 = s.match(/[?&]relayname=([^&\s]+)/);
        if (nm0) {
          try {
            const ns = JSON.parse(localStorage.getItem("trinityone.relaynames") || "{}");
            ns[cp] = decodeURIComponent(nm0[1]);
            localStorage.setItem("trinityone.relaynames", JSON.stringify(ns));
          } catch {
          }
        }
        return out;
      }
      const nm = s.match(/[?&]relayname=([^&\s]+)/);
      if (nm) {
        const relayName = decodeURIComponent(nm[1]);
        let hit = null;
        try {
          hit = await window.Fellowship.resolveRelayName(relayName);
        } catch (e) {
          hit = null;
        }
        if (hit && hit.url) await take(hit.url);
        try {
          const ns = JSON.parse(localStorage.getItem("trinityone.relaynames") || "{}");
          ns[cp] = relayName;
          localStorage.setItem("trinityone.relaynames", JSON.stringify(ns));
        } catch {
        }
      }
      if (out.refused.length) {
        try {
          window.dispatchEvent(new CustomEvent("trinity-relay-refused", { detail: { cp, urls: out.refused.slice() } }));
        } catch (e) {
        }
      }
      if (out.pending.length) {
        try {
          window.dispatchEvent(new CustomEvent("trinity-relay-pending", { detail: { cp, urls: out.pending.slice() } }));
        } catch (e) {
        }
      }
      return out;
    },
    removeRelay(url) {
      return window.Fellowship.setRelays(window.Fellowship.relays.filter((r) => r !== url));
    },
    // Resolve a church's memorable relay NAME to the relay's CURRENT wss:// url, via the shared directory.
    //
    // This is the way back for a member whose church runs its OWN relay: a fresh install only knows the shared
    // relays, so their 12 words restore the identity and find no church — through no fault of the words. A name
    // is stable across restarts where a tunnel URL is not, which is the whole reason the directory exists.
    //
    // L5: only ever adopt a wss:// url. A cleartext ws:// would put the whole church's fellowship traffic in the
    // open, and this input comes from a stranger's directory entry.
    //
    // C5 — WHO GATES THE ANSWER, AND WHY THE TWO CALLERS DIFFER. This returns a candidate; it does not admit
    // one. Its callers:
    //   • adoptInviteRelays() above, which verifies before adopting. That is the invite path C5 closes.
    //   • app/identity.jsx's "my church runs its own relay" box — the ONLY route back for a member with no old
    //     phone and nobody nearby to show them a QR. It is NOT verified, deliberately, and the reason is
    //     structural rather than an omission: at that moment this device follows no church, so there is no
    //     church signature to check against and the gate could only ever refuse. Gating it would delete the
    //     recovery route rather than harden it. What bounds the risk is C4: the address lands in the CANDIDATE
    //     list, and the publish set still admits nothing that has not proved itself, so a wrong answer here
    //     costs a wasted socket and no church data at all. The console's equivalent (connect-by-name) IS
    //     gated, because a console always knows which church it is.
    async resolveRelayName(name) {
      const h = String(name || "").trim().toLowerCase().replace(/[^a-z0-9-]/g, "");
      if (!h) return null;
      for (const u of CANONICAL_RELAYS) {
        const base = u.replace(/^wss:\/\//i, "https://").replace(/^ws:\/\//i, "http://").replace(/\/relay\/?$/i, "");
        try {
          const ctrl = new AbortController();
          const to = setTimeout(() => {
            try {
              ctrl.abort();
            } catch (e) {
            }
          }, 6e3);
          const r = await Promise.race([
            fetch(base + "/relay-names/resolve/" + encodeURIComponent(h), { cache: "no-store", signal: ctrl.signal }),
            new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), 6500))
          ]);
          clearTimeout(to);
          if (!r || !r.ok) continue;
          const j = await r.json();
          if (j && typeof j.url === "string" && /^wss:\/\//i.test(j.url)) return { handle: h, url: j.url, pub: j.pub || "" };
        } catch (e) {
        }
      }
      return null;
    },
    // RESTORE: find what this identity already IS, from the relay.
    //
    // Until now nothing ever asked the relay for the member's OWN documents — the only authors:[pub] queries in
    // this file are DMs and the wallet. So even after re-deriving the right key from the 12 words, a member came
    // back with no churches and no name, because both were only ever kept in this device's localStorage. The data
    // was always published (announceMembership writes member:<cp>, publishProfile writes kind-0); nobody read it.
    //
    // Returns { churches: [hexpub], name } — churches are the ones this key has announced membership of, newest
    // first. Read-only: the caller decides what to do with them.
    toNpub(hex) {
      try {
        return npubEncode(hex);
      } catch (e) {
        return hex;
      }
    },
    // hex -> npub, for the restore flow
    // UNVERIFIED (2026-07-26): the church half of this is NOT proven end-to-end. Driving it against a real relay
    // recovered the NAME (kind-0 is public) but zero churches, because a member's own kind-30078 docs are
    // read-gated — canRead grants them via `authed === e.pubkey`, i.e. only over a NIP-42-authenticated socket.
    // The harness read anonymously. In the app the key exists by this point (importMnemonic ran first) so the
    // pool should answer the challenge and the docs should arrive — but "should" is exactly the word that has
    // been wrong repeatedly today. Verify on a device with a real church before relying on it. If it turns out
    // the socket is not authenticated here, the fix is to force an auth round-trip before this read.
    async recoverIdentity(ms) {
      if (!sk) {
        try {
          await window.Fellowship.ready;
        } catch (e) {
        }
      }
      const me = pub;
      if (!me) return { churches: [], name: "" };
      const fold = _restoreFold();
      await new Promise((resolve) => {
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          try {
            sub.close();
          } catch (e) {
          }
          resolve();
        };
        const sub = pool.subscribeMany(churchRelays(), [
          { kinds: [30078], authors: [me] },
          // every doc this key has written; we filter for member:<cp> below
          { kinds: [0], authors: [me] }
          // the display name
        ], { onevent: fold.add, oneose: finish });
        setTimeout(finish, Math.max(2e3, ms || 9e3));
      });
      return fold.result();
    },
    // The one above is a single pass, and on a cold connection that is not enough — CONFIRMED on device: the
    // member's NAME came back (kind-0 is public) while their churches did not, because their own member: docs
    // are gated and the relay only serves them over a NIP-42-authenticated socket. Auth here is LAZY: the relay
    // challenges when a gated read is withheld, pool.automaticallyAuth signs it, and _armAuthRefetch re-runs the
    // church-doc subscriptions — but nothing re-runs a one-off query like ours, so the first pass is answered
    // with an empty EOSE and we conclude the member belongs to nothing.
    //
    // So: ask again. The second pass rides the connection the first pass just caused to authenticate. This is
    // why a restored member could see a message notification arrive from a church the app insisted they were not
    // in — the relay knew, the app had simply asked before it had proved who it was.
    async recoverIdentityRetry(tries, gap) {
      const n = Math.max(1, tries || 3);
      let best = { churches: [], name: "" };
      for (let i3 = 0; i3 < n; i3++) {
        let r = { churches: [], name: "" };
        try {
          r = await window.Fellowship.recoverIdentity(i3 === 0 ? 7e3 : 5e3);
        } catch (e) {
        }
        if (r.name && !best.name) best.name = r.name;
        if (r.churches.length) {
          best.churches = r.churches;
          break;
        }
        if (i3 < n - 1) await new Promise((res) => setTimeout(res, gap || 2500));
      }
      return best;
    },
    // Seal MY display name for one church under its congregation key. This is what replaces putting the name in
    // a public profile: the relay stores ciphertext, and only people the church wrapped a key for can read it.
    // Silently does nothing when the church has not published a key yet (an older church, or before setup
    // finishes) — the caller still writes kind-0, so the name is never simply lost. AUDIT-2026-07-27.
    async publishSealedName(churchNpub, name) {
      const cp = toPub(churchNpub);
      if (!cp) return null;
      if (!sk) {
        try {
          await window.Fellowship.ready;
        } catch (e) {
        }
      }
      const ring = _nameKeys.get(cp) || [];
      if (!sk) return null;
      const nm = String(name || "").replace(/\s+/g, " ").trim().slice(0, 40);
      const payload = _sealNameDoc(cp, nm, ring[0]);
      if (!payload) return null;
      const evt = finalizeEvent2({
        kind: 30078,
        created_at: Math.floor(Date.now() / 1e3),
        tags: [["d", "trinityone/name:" + cp], ["t", NET], ["church", cp]],
        content: payload
      }, sk);
      try {
        await _publishAny(publishSetFor(cp), evt);
      } catch (e) {
        return null;
      }
      _sealedNames.set(cp + "|" + pub, nm);
      _sealedMine.set(cp, nm + "|" + _ringId(cp));
      return evt;
    },
    // ONE NAME, FANNED OUT. A member belongs to one or more churches, and their name is theirs — not a different
    // name per church they have to remember to keep in step. The wire still carries a SEPARATE sealed copy per
    // church, deliberately: church A cannot read church B's copy, so two churches (or two mirror operators)
    // cannot match the same person up by comparing name ciphertext. One shared blob would hand them exactly that.
    // So the split stays on the wire and disappears in the app — set your name once, and it is re-sealed
    // everywhere you belong, including churches you join later and churches whose key arrives later.
    async syncSealedNames(churchNpubs) {
      const nm = ((window.Fellowship.myProfile || {}).name || "").trim();
      if (!nm) return 0;
      const list = churchNpubs && churchNpubs.length ? churchNpubs : [.../* @__PURE__ */ new Set([..._nameKeys.keys(), ..._docsHubs.keys()])];
      let n = 0;
      for (const c of list) {
        const cp = toPub(c) || c;
        if (!cp) continue;
        const ring = _nameKeys.get(cp) || [];
        if (!ring.length) {
          const hub = _docsHubs.get(cp);
          if (!hub || !hub.eosedAt || !_relayAuthedAt || hub.eosedAt < _relayAuthedAt) continue;
        }
        const stamp = nm + "|" + _ringId(cp);
        if (_sealedMine.get(cp) === stamp) continue;
        try {
          if (await window.Fellowship.publishSealedName(cp, nm)) {
            _sealedMine.set(cp, stamp);
            n++;
          }
        } catch (e) {
        }
      }
      return n;
    },
    // Has this church published a name key we hold a copy of? NO UI CALLS THIS YET — the comment here used to
    // claim "the UI uses it to explain why a name is public", which was never true. Left in place because Stage 2
    // (dropping the cleartext name from kind-0) needs exactly this to tell a member whether their name is sealed
    // or still public, but until that screen exists this is an unused accessor and should be described as one.
    sealedNamesReady(churchNpub) {
      const cp = toPub(churchNpub);
      return !!(cp && (_nameKeys.get(cp) || []).length);
    },
    // publish this user's kind-0 profile (display name etc.) and cache it
    async setProfile(meta) {
      if (!sk) await window.Fellowship.ready;
      let known = !pub || _k0Seen.has(pub);
      if (!known) {
        try {
          window.Fellowship.requestProfiles([pub]);
          const t0 = Date.now();
          while (!_k0Seen.has(pub) && Date.now() - t0 < 6e3) await new Promise((r) => setTimeout(r, 150));
        } catch (e) {
        }
        known = _k0Seen.has(pub);
      }
      const prev = profiles[pub] || {};
      const p = {
        name: (meta.name != null ? meta.name : prev.name || "").trim(),
        // missing `about` keeps the stored one, '' clears it; either way capped to 160 - _profileAbout's rule,
        // inline for the reason given in _recoverOwnProfile
        about: (meta.about != null ? meta.about : prev.about || "").trim().slice(0, 160).replace(/[\uD800-\uDBFF]$/, ""),
        picture: (meta.picture != null ? meta.picture : prev.picture || "").trim()
      };
      if (meta.av || prev.av) p.av = meta.av || prev.av;
      {
        const raw = meta.pinnedVerse !== void 0 ? meta.pinnedVerse : prev.pinnedVerse;
        if (raw && typeof raw === "object" && !Array.isArray(raw) && typeof raw.ref === "string" && typeof raw.text === "string" && typeof raw.version === "string" && raw.ref && raw.ref.length <= 80 && raw.text && raw.version.length <= 40) {
          p.pinnedVerse = { ref: raw.ref, text: raw.text.slice(0, 500).replace(/[\uD800-\uDBFF]$/, ""), version: raw.version };
        }
      }
      if (_churchPhotosOff() || _myPhotoReset()) {
        p.picture = "";
        if (p.av) p.av = _stripPhoto(pub, p.av);
      }
      const hidden = meta.hidden != null ? meta.hidden : prev.hidden;
      if (hidden) p.hidden = true;
      const wire = { about: p.about, picture: p.picture };
      if (p.av) wire.av = p.av;
      if (p.hidden) wire.hidden = true;
      if (p.pinnedVerse) wire.pinnedVerse = p.pinnedVerse;
      const body = JSON.stringify(wire);
      const wireUnchanged = _profilePubFor === pub && _profilePubBody === body;
      let evt = null, sent = false, lost = false, queued = false;
      if (wireUnchanged) {
      } else if (known) {
        evt = finalizeEvent2({ kind: 0, created_at: Math.floor(Date.now() / 1e3), tags: [], content: body }, sk);
        sent = true;
        {
          const n0 = _outbox.length;
          _outbox = _outbox.filter((o) => !(o && o.profile && o.evt && o.evt.pubkey === pub));
          if (_outbox.length !== n0) _outboxSave();
        }
        try {
          await _publishAny(profilePublishRelays(), evt);
        } catch (e) {
          sent = false;
          lost = true;
          console.warn("[fellowship] profile publish failed", e);
          if (_pubReason(e) === "unconfirmed" || e && e.unsent && isConnectionFailure(e) && !isNoNetworkRelay(e)) {
            _outbox.push({ evt, groupId: null, profile: true, at: Math.floor(Date.now() / 1e3), tries: 0, relays: [] });
            _outboxSave();
            queued = true;
            lost = false;
            {
              try {
                if (window.trinityToast) window.trinityToast(meta && meta.hidden === true ? "Waiting for signal \u2014 you\u2019re still listed in the directory until this reaches your church." : meta && meta.hidden === false ? "Waiting for signal \u2014 you\u2019re still hidden from the directory until this reaches your church." : "Waiting for signal \u2014 your profile change will reach your church when this phone has signal.");
              } catch (x) {
              }
            }
          } else if (["about", "picture", "av", "hidden"].some((k) => meta && meta[k] != null) || meta && meta.pinnedVerse !== void 0) {
            let why = "Couldn\u2019t save your profile details \u2014 this phone can\u2019t reach your church\u2019s relay right now.";
            const _why = _pubReason(e);
            const _advice = _why === "not-sent" ? "It didn\u2019t leave this phone \u2014 none of your church\u2019s relays could be confirmed. Ask a steward." : _why === "refused" ? "Your church\u2019s relay refused it, so trying again won\u2019t help. Ask a steward." : "Try again when you have a signal.";
            if (meta && meta.hidden === true) why = "Couldn\u2019t save that \u2014 you are still listed in the directory. " + _advice;
            else if (meta && meta.hidden === false) why = "Couldn\u2019t save that \u2014 you are still hidden from the directory. " + _advice;
            else why = "Couldn\u2019t save your profile details. " + _advice;
            try {
              if (window.trinityToast) window.trinityToast(why);
            } catch (x) {
            }
          }
        }
      } else {
        console.warn("[fellowship] profile publish withheld \u2014 our own kind-0 has not arrived, publishing now would blank it");
        if (["about", "picture", "av", "hidden"].some((k) => meta && meta[k] != null) || meta && meta.pinnedVerse !== void 0) {
          lost = true;
          try {
            if (window.trinityToast) window.trinityToast("Your photo and profile details aren\u2019t saved yet \u2014 this phone is still connecting to your church\u2019s relay. Try again in a moment.");
          } catch (x) {
          }
        }
      }
      if (sent) {
        _profilePubFor = pub;
        _profilePubBody = body;
      }
      profiles[pub] = p;
      window.Fellowship.myProfile = p;
      if (p.name) setTimeout(() => {
        try {
          window.Fellowship.syncSealedNames();
        } catch (x) {
        }
      }, 0);
      try {
        localStorage.setItem(PROFILE_KEY, JSON.stringify(p));
      } catch {
      }
      window.dispatchEvent(new CustomEvent("trinity-profiles", { detail: { pubkey: pub } }));
      if (lost) return null;
      if (queued) return { queued: true, evt };
      return evt || true;
    },
    // fetch kind-0 for pubkeys we haven't resolved yet; fires 'trinity-profiles' on arrival
    requestProfiles(pubkeys) {
      _ensureCrossChurchNames(pubkeys);
      const need = [...new Set(pubkeys)].filter((pk) => pk && !pendingProfiles.has(pk) && !_k0Seen.has(pk));
      if (!need.length) return;
      need.forEach((pk) => {
        pendingProfiles.add(pk);
        _profQueue.add(pk);
      });
      if (!_profTimer) _profTimer = setTimeout(_flushProfiles, 250);
    },
    // publish a message to a group (kind 1, tagged with the network + group ids)
    async publishMessage(groupId, content, extraTags = [], opts = {}) {
      if (!sk) await window.Fellowship.ready;
      const cp = window.Fellowship.churchPub;
      const churchTag = cp ? [["p", cp]] : [];
      let body = content, encTag = [];
      const gkey = (_gkeys[_gkKey(window.Fellowship.churchPub, groupId)] || [])[0];
      const wantsEnc = _wantsEncrypted(groupId, opts.encrypted);
      if (wantsEnc && !gkey) return { _refused: "nokey" };
      if (cp && _leavingFor(cp)) return { _refused: "leaving" };
      if (_outboxFull()) return { _refused: "queue-full" };
      if (_failedFull()) return { _refused: "failed-full" };
      if (gkey) {
        try {
          body = encrypt(content, gkey);
          encTag = [["enc", "1"]];
        } catch (e) {
          if (wantsEnc) return { _refused: "sealfailed" };
        }
      }
      let cardTags = [];
      const card = opts.card ? _chatCardClean(opts.card) : null;
      if (card) {
        const js = JSON.stringify(card);
        if (encTag.length) {
          try {
            cardTags = [["card", "1", encrypt(js, gkey), "enc"]];
          } catch (e) {
            if (wantsEnc) return { _refused: "sealfailed" };
          }
        } else cardTags = [["card", "1", js]];
      }
      const evt = finalizeEvent2({
        kind: 1,
        created_at: Math.floor(Date.now() / 1e3),
        tags: [["t", NET], ["t", groupId], ...churchTag, ...encTag, ...extraTags, ...cardTags],
        content: body
      }, sk);
      const msgRelays = publishSetFor(cp);
      _outbox.push({ evt, groupId, cp: cp || "", at: Math.floor(Date.now() / 1e3), tries: 0, relays: [] });
      _outboxSave();
      try {
        await _publishBounded(msgRelays, evt);
        evt._delivered = true;
        _outbox = _outbox.filter((o) => o.evt.id !== evt.id);
        _outboxSave();
      } catch (e) {
        console.warn("[fellowship] publish failed \u2014 queued for retry", e);
        evt._delivered = false;
      }
      return evt;
    },
    // EDIT one of MY OWN already-sent group messages, in place (KIND_EDIT — see the EDITING block beside NET). Text only. It never
    // creates a bubble: readers fold it onto the message named by ['e', origId], newest edit wins, and only if the edit's author
    // is the message's author. Sealed under the room's CURRENT key exactly as publishMessage seals (so an edit in an encrypted
    // room is ciphertext on the relay); refused, never sent in clear, when the room wants encryption and this phone has no key.
    // opts.encrypted = what the screen knows (as publishMessage); opts.privateRoom (invite-only/team) is accepted now that the
    // relay's KIND_EDIT read gate serves these only to members (owner 2026-12-08 enabled edit in private/team rooms; the
    // pre-2026-07-29-relay R2 leak cannot occur on the current fleet). An edit in an UNSEALED private room goes out in clear,
    // exactly as that room's own messages already do. Queued first (edit:true: never drawn as a pending bubble).
    async editMessage(groupId, origId, newText, opts = {}) {
      if (!sk) await window.Fellowship.ready;
      const text = typeof newText === "string" ? newText.trim() : "";
      if (!groupId || !origId || !text) return { _refused: "empty" };
      const cp = window.Fellowship.churchPub;
      const churchTag = cp ? [["p", cp]] : [];
      const gkey = (_gkeys[_gkKey(cp, groupId)] || [])[0];
      const wantsEnc = _wantsEncrypted(groupId, opts.encrypted);
      if (wantsEnc && !gkey) return { _refused: "nokey" };
      if (cp && _leavingFor(cp)) return { _refused: "leaving" };
      if (_outboxFull()) return { _refused: "queue-full" };
      if (_failedFull()) return { _refused: "failed-full" };
      let body = text, encTag = [];
      if (gkey) {
        try {
          body = encrypt(text, gkey);
          encTag = [["enc", "1"]];
        } catch (e) {
          if (wantsEnc || opts.privateRoom) return { _refused: "sealfailed" };
        }
      }
      const evt = finalizeEvent2({
        kind: KIND_EDIT,
        created_at: Math.floor(Date.now() / 1e3),
        tags: [["e", origId], ["t", NET], ["t", groupId], ...churchTag, ...encTag],
        content: body
      }, sk);
      _outbox.push({ evt, groupId, cp: cp || "", edit: true, at: Math.floor(Date.now() / 1e3), tries: 0, relays: [] });
      _outboxSave();
      try {
        await _publishBounded(publishSetFor(cp), evt);
        evt._delivered = true;
        _outbox = _outbox.filter((o) => o.evt.id !== evt.id);
        _outboxSave();
      } catch (e) {
        console.warn("[fellowship] edit publish failed \u2014 queued for retry", e);
        evt._delivered = false;
      }
      return evt;
    },
    // the queue, for the UI: pending messages for one group (oldest first), and a change subscription
    // Is this church's join announce still waiting to send? The pending screen used to say "has been sent" in
    // the past tense with the publish result discarded, which is the one claim it could not make.
    joinQueued(npubOrHex) {
      const cp = toPub(npubOrHex);
      return !!(cp && _outbox.some((o) => o && o.join === cp && _mine(o)));
    },
    // this identity's (owner 2026-10-27)
    // Is this identity leaving this church — a Leave queued and not yet delivered, or delivered this launch?
    leaving(npubOrHex) {
      const cp = toPub(npubOrHex);
      return !!(cp && _leavingFor(cp));
    },
    // Is the Leave still WAITING to be sent (the "Leaving…" row)? Narrower than leaving(): once delivered it is false.
    leaveQueued(npubOrHex) {
      const cp = toPub(npubOrHex);
      return !!(cp && _outbox.some((o) => o && o.leave === cp && _mine(o)));
    },
    // AN EXPLICIT RE-FOLLOW ENDS A LEAVE — the only thing that does (owner 2026-10-27). followChurch calls this
    // before it announces. A queued tombstone is withdrawn (they have changed their mind before it went), and the
    // delivered-this-launch mark is lifted so the announce that follows is let through.
    clearLeaving(npubOrHex) {
      const cp = toPub(npubOrHex);
      if (!cp) return false;
      const had = _leavingFor(cp);
      if (pub) _left.delete(cp + "|" + pub);
      const n = _outbox.length;
      _outbox = _outbox.filter((o) => !(o && o.leave === cp && _mine(o)));
      if (_outbox.length !== n) _outboxSave();
      return had;
    },
    // …and whether we GAVE UP on it. _outboxFlush moves a permanently-refused item out of _outbox and into
    // _outboxFailed, so joinQueued alone reads false in that case and the screen falls through to "has been
    // sent — a steward usually lets people in within a day." Nothing is retrying and that day never comes.
    // Three states, three answers: queued (trying), failed (stopped), neither (it landed).
    joinFailed(npubOrHex) {
      const cp = toPub(npubOrHex);
      return !!(cp && _outboxFailed.some((o) => o && o.join === cp && _mine(o)));
    },
    // …and whether a relay has ACCEPTED this identity's announce for this church — the positive fact the pending
    // screen must have before it says "sent". Neither of the two above answers that: an empty queue is also what
    // a join that was never attempted looks like. See JOINSENT_KEY.
    joinSent(npubOrHex) {
      const cp = toPub(npubOrHex);
      return !!(cp && _joinSentFor(cp));
    },
    // …and whether a join was asked for while this phone could not sign — a promise waiting on the PIN. Not the
    // same as joinQueued: nothing is in the outbox yet, and nothing will be until the right key arrives.
    joinIntent(npubOrHex) {
      const cp = toPub(npubOrHex);
      return !!(cp && _joinIntents.some((i3) => i3.cp === cp));
    },
    // Try a refused join again, at the member's request — the announce is the only thing that makes them
    // visible, so "we stopped trying" must come with a way to start again.
    //
    // DISCARD the old event and re-announce, rather than requeue it (which is what `requeue` does for a chat
    // message, where the member's actual words must be preserved). Two reasons this one is different:
    //   - the announce is addressable (d=member:<cp>) and carries no content worth keeping, so a fresh event
    //     is strictly better than the stale one;
    //   - a replaceable event with an old created_at can legitimately be refused as older than what the relay
    //     already holds — retrying the stale bytes is the one thing that reliably fails again.
    // Requeuing it also leaves a second, doomed entry alongside the fresh announce: it fails, lands back in
    // _outboxFailed, and joinFailed() goes true again on a join that actually succeeded.
    retryJoin(npubOrHex) {
      const cp = toPub(npubOrHex);
      if (!cp) return false;
      const had = _outboxFailed.some((o) => o && o.join === cp && _mine(o));
      if (!had) return false;
      _outboxFailed = _outboxFailed.filter((o) => !(o && o.join === cp && _mine(o)));
      _outbox = _outbox.filter((o) => !(o && o.join === cp && _mine(o)));
      _outboxSave();
      return true;
    },
    outboxFor(groupId) {
      return [
        ..._outbox.filter((o) => o.groupId === groupId && !o.edit && _mine(o)).map((o) => ({ ...o.evt, _pending: true, _tries: o.tries || 0 })),
        ..._outboxFailed.filter((o) => o.groupId === groupId && !o.edit && _mine(o)).map((o) => ({ ...o.evt, _failed: true, _reason: o.lastError || "" }))
      ];
    },
    // an EDIT (edit:true) is never drawn as its own pending bubble: it rewrites an existing one
    // The DM thread's equivalent of outboxFor(groupId). A private conversation is keyed by the PEER, not by a
    // group id, so without this the queue exists and the member still stares at an empty thread — the same
    // silence with extra steps. Same shape as outboxFor so the screen can share one rendering path.
    outboxForPeer(peerPub) {
      const p = toPub(peerPub) || peerPub;
      return [
        ..._outbox.filter((o) => o.peer === p && !o.wrap && !o.edit && _mine(o)).map((o) => ({ ...o.evt, _pending: true, _tries: o.tries || 0 })),
        ..._outboxFailed.filter((o) => o.peer === p && !o.edit && _mine(o)).map((o) => ({ ...o.evt, _failed: true, _reason: o.lastError || "", _permanent: !!o.permanent }))
      ];
    },
    dmPlaintextOf(id) {
      return _dmPlain.get(id) || "";
    },
    outboxCount() {
      return _outboxMineMsgCount();
    },
    // this identity's (another's parked entries are not theirs to wait on)
    // the didn't-send bin, for the threads' notice: this identity's count, and where the notice starts / the cap is
    failedCount() {
      return _failedCount();
    },
    failedWarnAt() {
      return FAILED_WARN;
    },
    failedMax() {
      return FAILED_MAX;
    },
    onOutbox(fn) {
      _outboxSubs.add(fn);
      return () => _outboxSubs.delete(fn);
    },
    flushOutbox() {
      return _outboxFlush();
    },
    // give up on one queued message (the member chose to discard it)
    dropQueued(id) {
      _outbox = _outbox.filter((o) => o.evt.id !== id && o.twin !== id);
      _outboxFailed = _outboxFailed.filter((o) => o.evt.id !== id);
      _dmPlain.delete(id);
      _outboxSave();
    },
    // retry something we gave up on, at the member's request
    requeue(id) {
      const f = _outboxFailed.find((o) => o.evt.id === id);
      if (!f) return false;
      _outboxFailed = _outboxFailed.filter((o) => o.evt.id !== id);
      f.tries = 0;
      f.failed = false;
      _outbox.push(f);
      _outboxSave();
      _outboxFlush();
      return true;
    },
    // ── direct messages (1:1, encrypted) ──
    // NIP-04 encrypted kind-4: the content is private to the two parties; the relay sees only that two
    // pubkeys are talking (full metadata privacy = NIP-17, a later/Stage-6 upgrade). Peer = a hex pubkey.
    // A DM THAT QUOTES ANOTHER DM. The reply reference goes INSIDE the ciphertext, not into an `e` tag the way
    // group messages do it. A kind-4's tags are public, so a NIP-10 reply tag would publish "these two
    // ciphertexts are part of one exchange" to anyone holding the relay — real metadata about a private
    // conversation, in a product whose threat model is a seized relay. Encrypted, it costs nothing.
    //
    // Backward compatible in BOTH directions: every DM ever sent is a bare string, so a body that does not
    // parse as an envelope is simply the message; and an older build receiving an envelope shows the JSON
    // rather than losing the words. Hence `t` carries the full text and nothing is stored only in the wrapper.
    // `meta` (church event messages, 2026-10-14) ADDS two optional fields to the same v:1 envelope: `nr:1` =
    // "announcement, no replies" and `ev` = the event id it is about. Additive only: an older build reads `t`
    // and ignores the rest; a body with neither a reply nor meta is still the bare string.
    // `meta.card` (share-chat-cards 2026-11-17) ADDS `cd`: a member-shared verse/commentary card, inside the
    // ciphertext like everything else here. Additive in the same way: `t` still carries the full words, so an older
    // build and the steward console's own unwrap show the text. The cleaner is inline (same reason as the care
    // offer) and is kept in step with _chatCardClean above.
    // B6: the DM-seen marker writer (see _dmSeenNote), reachable from subscribeThread/subscribeDMs the same
    // way _dmUnwrap is — through window.Fellowship. Tests lift those two subscriptions out of the bundle with
    // a hand-stubbed window.Fellowship, and a bare module-name call inside them would throw there (the same
    // trap the MEMHUB_KEY literal note records), so the call sites guard on the property existing.
    _dmSeen: _dmSeenNote,
    _dmWrap(text, replyTo, meta) {
      const hasR = !!(replyTo && replyTo.id);
      const nr = !!(meta && meta.noReply), ev = meta && meta.eventId ? String(meta.eventId).slice(0, 64) : "";
      const cx = meta && meta.careOffer;
      const co = cx && cx.needId && /^\d{4}-\d{2}-\d{2}$/.test(String(cx.isoDate || "")) ? { n: String(cx.needId).slice(0, 64), d: String(cx.isoDate) } : null;
      const kx = meta && meta.card;
      const ed = meta && meta.editOf ? String(meta.editOf).slice(0, 64) : "";
      let cd = null;
      if (kx && typeof kx === "object" && !Array.isArray(kx) && (kx.type === "verse" || kx.type === "commentary")) {
        cd = { type: kx.type };
        for (const [k, n] of [["ref", 120], ["text", 4e3], ["version", 40], ["source", 120], ["credit", 1e3]]) {
          const v = typeof kx[k] === "string" ? kx[k].replace(/[\u200B\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]/g, "") : "";
          if (v && v.length <= n) cd[k] = v;
        }
        if (!cd.text) cd = null;
      }
      if (!hasR && !nr && !ev && !co && !cd && !ed) return text;
      try {
        const o = { v: 1, t: String(text) };
        if (ed) o.ed = ed;
        if (hasR) o.r = String(replyTo.id).slice(0, 64);
        if (nr) o.nr = 1;
        if (ev) o.ev = ev;
        if (co) o.co = co;
        if (cd) o.cd = cd;
        return JSON.stringify(o);
      } catch (e) {
        return text;
      }
    },
    _dmUnwrap(body) {
      if (typeof body !== "string" || body[0] !== "{") return { text: body, replyTo: null, noReply: false, eventId: null, careOffer: null };
      try {
        const o = JSON.parse(body);
        if (o && o.v === 1 && typeof o.t === "string") {
          const kx = o.cd;
          let card = null;
          if (kx && typeof kx === "object" && !Array.isArray(kx) && (kx.type === "verse" || kx.type === "commentary")) {
            card = { type: kx.type };
            for (const [k, n] of [["ref", 120], ["text", 4e3], ["version", 40], ["source", 120], ["credit", 1e3]]) {
              const v = typeof kx[k] === "string" ? kx[k].replace(/[\u200B\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]/g, "") : "";
              if (v && v.length <= n) card[k] = v;
            }
            if (!card.text) card = null;
          }
          return { text: o.t, replyTo: o.r || null, noReply: o.nr === 1, eventId: o.ev || null, careOffer: o.co && o.co.n && /^\d{4}-\d{2}-\d{2}$/.test(String(o.co.d || "")) ? { needId: String(o.co.n).slice(0, 64), isoDate: String(o.co.d) } : null, ...card ? { card } : {}, ...typeof o.ed === "string" && o.ed ? { edit: o.ed.slice(0, 64) } : {} };
        }
      } catch (e) {
      }
      return { text: body, replyTo: null, noReply: false, eventId: null, careOffer: null };
    },
    _unwrapDM(wrap) {
      return _unwrapDM(sk, wrap);
    },
    // Is this kind-4 (from another member) an EDIT of an earlier DM? -> the cid it edits, else null. For the background notification reader, which
    // must not wake the phone for an edit (owner 2026-12-08). Decrypts with this identity's key; never throws.
    async _dmEditOf(e) {
      try {
        return window.Fellowship._dmUnwrap(await _dmDecrypt(sk, e.pubkey, e.content)).edit || null;
      } catch (err) {
        return null;
      }
    },
    async sendDM(peerPub, content, replyTo, meta) {
      if (!sk) await window.Fellowship.ready;
      if (_outboxFull()) return { _refused: "queue-full" };
      if (_failedFull()) return { _refused: "failed-full" };
      const body = window.Fellowship._dmWrap(content, replyTo, meta);
      let ciphertext;
      try {
        ciphertext = _dmEncrypt(sk, peerPub, body);
      } catch (e) {
        console.warn("[fellowship] DM encrypt failed", e);
        return null;
      }
      const _ts = Math.floor(Date.now() / 1e3);
      const rumor = _nip59Rumor({ kind: 14, created_at: _ts, tags: [["p", peerPub]], content: body }, sk);
      const evt = finalizeEvent2({ kind: 4, created_at: _ts, tags: [["p", peerPub], ["cid", rumor.id]], content: ciphertext }, sk);
      _outbox.push({ evt, groupId: null, peer: peerPub, ...meta && meta.editOf ? { edit: true } : {}, at: Math.floor(Date.now() / 1e3), tries: 0, relays: dmSendRelays(peerPub) });
      try {
        for (const r of peerPub === pub ? [pub] : [peerPub, pub]) {
          const w = _nip59Wrap(_nip59Seal(rumor, sk, r), r);
          _outbox.push({ evt: w, groupId: null, peer: peerPub, wrap: true, ...meta && meta.editOf ? { edit: true } : {}, owner: pub, twin: evt.id, at: Math.floor(Date.now() / 1e3), tries: 0, relays: dmSendRelays(peerPub) });
        }
      } catch (e) {
        console.warn("[fellowship] gift-wrap build failed (kind-4 unaffected)", e);
      }
      _dmIdxNote(rumor.id, evt.id);
      _dmPlain.set(evt.id, content);
      _outboxSave();
      try {
        await _publishBounded(dmSendRelays(peerPub), evt);
        evt._delivered = true;
        _outbox = _outbox.filter((o) => o.evt.id !== evt.id);
        _dmPlain.delete(evt.id);
        _outboxSave();
      } catch (e) {
        console.warn("[fellowship] DM publish failed", e);
        evt._delivered = false;
        if (isPermanentRefusal(e)) {
          evt._refused = String(e && e.message || e || "").trim();
          const item = _outbox.find((o) => o.evt.id === evt.id);
          if (item) {
            item.failed = true;
            item.permanent = true;
            item.lastError = evt._refused.slice(0, 120);
            _outbox = _outbox.filter((o) => o.evt.id !== evt.id);
            _outboxFailed.push(item);
            _outboxSave();
          }
        }
      }
      Object.defineProperty(evt, "_wraps", { value: _outboxFlush((o) => o.wrap && o.twin === evt.id).catch(() => {
      }), enumerable: false });
      return evt;
    },
    // EDIT one of MY OWN already-sent DMs, in place. NOT a new transport: an ordinary DM through the UNCHANGED sendDM (so it
    // double-sends a cleartext kind-4 + two NIP-17 wraps, dedups on its own new ['cid'], goes through the same safeguarding gates
    // — a minor's edit can no more enter a gift-wrap than the original could — and survives offline in the same outbox), whose
    // v:1 envelope carries `ed:<cid of the message edited>` and whose `t` is the NEW text. Readers fold it onto the original
    // bubble instead of drawing one. msgId is whatever the screen holds (rumor id or kind-4 id), resolved through _dmIndex.
    async editDM(peerPub, msgId, newText) {
      const text = typeof newText === "string" ? newText.trim() : "";
      if (!peerPub || !msgId || !text) return { _refused: "empty" };
      const ix = _dmIndex.get(msgId) || null;
      const cid = ix && ix.cid || msgId;
      return window.Fellowship.sendDM(peerPub, text, null, { editOf: cid });
    },
    // a 1:1 thread with one peer; onMsg({ id, mine, content, ts, pubkey, reactions, myReaction }).
    // kind-7 reactions on either side are folded in and re-emitted against their target message.
    subscribeThread(peerPub, onMsg, onEose) {
      if (!pub) return () => {
      };
      const seen = /* @__PURE__ */ new Set();
      const msgs = /* @__PURE__ */ new Map();
      const alias = /* @__PURE__ */ new Map();
      const rx = /* @__PURE__ */ new Map();
      const k4ByCid = /* @__PURE__ */ new Map();
      const keysOf = (m) => [m.id, m.cid, m.kind4Id, m.cid && k4ByCid.get(m.cid)].filter(Boolean);
      const edits = /* @__PURE__ */ new Map();
      const editFold = (origId, ed) => {
        if (!origId || !ed || typeof ed.text !== "string" || !ed.author) return false;
        const prev = edits.get(origId);
        if (prev && (prev.ts > ed.ts || prev.ts === ed.ts && prev.id >= ed.id)) return false;
        edits.set(origId, { text: ed.text, ts: ed.ts, id: ed.id, author: ed.author });
        return true;
      };
      const editFor = (keys, authorPub) => {
        let best = null;
        for (const k of keys) {
          const ed = edits.get(k);
          if (!ed || ed.author !== authorPub) continue;
          if (!best || ed.ts > best.ts || ed.ts === best.ts && ed.id > best.id) best = ed;
        }
        return best;
      };
      const push = (m0) => {
        if (_dmDeletedHas(m0.cid, m0.id, m0.kind4Id)) return;
        const ed = editFor(keysOf(m0), m0.pubkey);
        const m = ed ? { ...m0, content: ed.text, edited: true } : m0;
        const per = /* @__PURE__ */ new Map();
        for (const k of keysOf(m)) {
          const r = rx.get(k);
          if (r) for (const [who, v] of r) {
            const c = per.get(who);
            if (!c || v.t >= c.t) per.set(who, v);
          }
        }
        const reactions = [...per.values()].map((v) => v.e).filter(Boolean);
        const mine = per.get(pub);
        try {
          onMsg({ ...m, reactions, myReaction: mine ? mine.e || "" : "" });
        } catch (err) {
        }
      };
      const cids = /* @__PURE__ */ new Set();
      const foldEdit = (origId, ed) => {
        if (!origId || _dmDeletedHas(origId)) return;
        if (editFold(origId, ed)) {
          const msg = alias.get(origId);
          if (msg) push(msg);
        }
      };
      const foldRx = (tid, who, emoji, t) => {
        let m = rx.get(tid);
        if (!m) {
          m = /* @__PURE__ */ new Map();
          rx.set(tid, m);
        }
        const cur = m.get(who);
        if (!cur || t >= cur.t) m.set(who, { e: emoji === "-" || emoji === "" ? "" : emoji, t });
        const msg = alias.get(tid);
        if (msg) push(msg);
      };
      const deliverWrap = async (e) => {
        if (seen.has(e.id)) return;
        seen.add(e.id);
        const u = window.Fellowship._unwrapDM ? window.Fellowship._unwrapDM(e) : null;
        if (!u) return;
        const r = u.rumor, to = (r.tags.find((t) => t[0] === "p") || [])[1];
        if (!(r.pubkey === peerPub && to === pub || r.pubkey === pub && to === peerPub)) return;
        if (!await _wrapSenderAllowed(r.pubkey)) return;
        const k = r.pubkey + ":" + r.id;
        if (cids.has(k)) return;
        cids.add(k);
        if (r.kind === 7) {
          const tid = (r.tags.find((t) => t[0] === "e") || [])[1];
          if (tid) foldRx(tid, r.pubkey, r.content, r.created_at);
          return;
        }
        if (_dmDeletedHas(r.id)) return;
        const mine = r.pubkey === pub;
        const un = window.Fellowship._dmUnwrap(r.content);
        if (un.edit) {
          foldEdit(un.edit, { text: un.text, ts: r.created_at, id: r.id, author: r.pubkey });
          return;
        }
        if (!mine && window.Fellowship._dmSeen) window.Fellowship._dmSeen({ created_at: r.created_at });
        const idx = _dmIdxNote(r.id, null);
        const m = { id: r.id, cid: r.id, kind4Id: idx.kind4Id || k4ByCid.get(r.id) || null, mine, content: un.text, replyTo: un.replyTo, noReply: !!un.noReply, eventId: un.eventId || null, careOffer: un.careOffer || null, card: un.card || null, ts: r.created_at, pubkey: r.pubkey };
        msgs.set(m.id, m);
        for (const x of keysOf(m)) alias.set(x, m);
        push(m);
      };
      const deliver = async (e) => {
        if (seen.has(e.id)) return;
        seen.add(e.id);
        const mine = e.pubkey === pub;
        const cid = (e.tags.find((t) => t[0] === "cid") || [])[1];
        if (cid) {
          _dmIdxNote(cid, e.id);
          k4ByCid.set(cid, e.id);
        } else _dmIdxNote(e.id, e.id);
        if (_dmDeletedHas(cid, e.id)) return;
        if (cid) {
          const k = e.pubkey + ":" + cid;
          if (cids.has(k)) {
            const ex = alias.get(cid);
            if (ex && !ex.kind4Id) {
              ex.kind4Id = e.id;
              alias.set(e.id, ex);
              if (rx.has(e.id)) push(ex);
            }
            return;
          }
          cids.add(k);
        }
        let content = "";
        try {
          content = await _dmDecrypt(sk, peerPub, e.content);
        } catch (err) {
          content = "\u{1F512} (could not decrypt)";
        }
        const un = window.Fellowship._dmUnwrap(content);
        if (un.edit) {
          foldEdit(un.edit, { text: un.text, ts: e.created_at, id: cid || e.id, author: e.pubkey });
          return;
        }
        if (!mine && window.Fellowship._dmSeen) window.Fellowship._dmSeen(e);
        const m = { id: e.id, cid: cid || e.id, kind4Id: e.id, mine, content: un.text, replyTo: un.replyTo, noReply: !!un.noReply, eventId: un.eventId || null, careOffer: un.careOffer || null, card: un.card || null, ts: e.created_at, pubkey: e.pubkey };
        msgs.set(e.id, m);
        for (const x of keysOf(m)) alias.set(x, m);
        push(m);
      };
      const deliverRx = (e) => {
        const tid = (e.tags.find((t) => t[0] === "e") || [])[1];
        if (!tid) return;
        foldRx(tid, e.pubkey, e.content, e.created_at);
      };
      const sub = pool.subscribeMany(dmReadRelays(), [
        { kinds: [4], authors: [pub], "#p": [peerPub] },
        // sent by me to peer
        { kinds: [4], authors: [peerPub], "#p": [pub] },
        // sent by peer to me
        { kinds: [7], authors: [pub], "#p": [peerPub] },
        // my reactions to their DMs (legacy bare kind-7)
        { kinds: [7], authors: [peerPub], "#p": [pub] },
        // their reactions to my DMs (legacy bare kind-7)
        { kinds: [1059], "#p": [pub] }
        // gift wraps to me (their messages AND my own self-copies, AND wrapped reactions); the sender is hidden, so scoped after unwrap
      ], { onevent(e) {
        if (e.kind === 7) deliverRx(e);
        else if (e.kind === 1059) deliverWrap(e);
        else deliver(e);
      }, oneose() {
        try {
          if (onEose) onEose();
        } catch {
        }
      } });
      return () => {
        try {
          sub.close();
        } catch {
        }
      };
    },
    // react to a DM from a peer. A REACTION IS DOUBLE-SENT, exactly like a message (kind-4 <-> kind-7, 1059 <-> wrapped kind-7):
    //   1. the BARE kind-7 (NIP-25, ['e', <kind-4 id if known else cid>], ['p', peer]) is the DELIVERY leg: best-effort, as it
    //      always was; it is the only leg a minor<->adult pair can use (the relay refuses their wraps) and the only one an old
    //      client reads;
    //   2. a kind-7 RUMOR ['e', <cid>] sealed and wrapped to the peer AND to myself (so my other device sees it) is the PRIVACY
    //      leg, queued as durable outbox wrap legs exactly like a message's (wrap-once, verbatim retry, pre-auth, silent).
    // WHY THE BARE LEG COSTS NO PRIVACY IN PHASE 1: every message already double-sends a cleartext kind-4, so each thread's
    // A<->B edge is already on the relay; a reaction only ever targets a message in an existing thread, so a bare kind-7 exposes
    // no edge the kind-4 does not. kind-7 retires in the SAME later phase as kind-4. The reader folds both legs into ONE
    // reaction (same reactor pubkey, newest wins per reactor). emoji '' or '-' retracts.
    // msgId is whatever the screen holds (rumor id or kind-4 id): it is resolved through _dmIndex; an id with no known cid
    // (an old kind-4 with no cid tag) is used as written. The steward console's own reactDM is a separate function and still
    // sends only the bare form, which this client reads.
    async reactDM(peerPub, msgId, emoji) {
      if (!sk) await window.Fellowship.ready;
      if (!peerPub || !msgId) return null;
      const ix = _dmIndex.get(msgId) || null;
      const target = ix && ix.cid || msgId;
      const peer = toPub(peerPub) || peerPub;
      const ts = Math.floor(Date.now() / 1e3);
      const rumor = _nip59Rumor({ kind: 7, created_at: ts, tags: [["e", target], ["p", peer], ["k", "14"]], content: emoji || "-" }, sk);
      try {
        for (const r of peer === pub ? [pub] : [peer, pub]) {
          const w = _nip59Wrap(_nip59Seal(rumor, sk, r), r);
          _outbox.push({ evt: w, groupId: null, peer, wrap: true, owner: pub, twin: rumor.id, at: ts, tries: 0, relays: dmSendRelays(peer) });
        }
        _outboxSave();
      } catch (e) {
        console.warn("[fellowship] reactDM wrap build failed (the bare kind-7 below still goes)", e);
      }
      const evt = finalizeEvent2({ kind: 7, created_at: ts, tags: [["e", ix && ix.kind4Id || target], ["p", peer], ["t", NET], ["k", "4"]], content: emoji || "-" }, sk);
      try {
        await _publishAny(dmSendRelays(peer), evt);
      } catch (e) {
        console.warn("[fellowship] reactDM failed", e);
      }
      try {
        await _outboxFlush((o) => o.wrap && o.twin === rumor.id);
      } catch (e) {
        console.warn("[fellowship] reactDM wraps failed", e);
      }
      return evt;
    },
    // inbox: every DM involving me, grouped by peer; onConvos([{ peer, lastTs, preview }]). Unsub fn.
    subscribeDMs(onConvos) {
      if (!pub) {
        onConvos([]);
        return () => {
        };
      }
      const byPeer = /* @__PURE__ */ new Map();
      const dmEdit = /* @__PURE__ */ new Map();
      const stashEdit = (cid, text, ts, author) => {
        if (!cid || _dmDeletedHas(cid)) return;
        const prev = dmEdit.get(cid);
        if (prev && prev.ts >= ts) return;
        dmEdit.set(cid, { text, ts, author });
      };
      const applyEditToPreview = (peer) => {
        const row = byPeer.get(peer);
        if (!row || !row.cid) return false;
        const ed = dmEdit.get(row.cid);
        if (!ed || ed.author !== row.author) return false;
        const np = (row.author === pub ? "You: " : "") + ed.text;
        if (row.preview === np) return false;
        row.preview = np;
        return true;
      };
      const emit = _coalesce(() => onConvos([...byPeer.values()].sort((a, b) => (b.lastTs || 0) - (a.lastTs || 0))));
      const handleWrap = async (e) => {
        const u = window.Fellowship._unwrapDM ? window.Fellowship._unwrapDM(e) : null;
        if (!u) return;
        const r = u.rumor, to = (r.tags.find((t) => t[0] === "p") || [])[1];
        if (r.kind !== 14) return;
        if (!(r.pubkey === pub ? !!to : to === pub)) return;
        if (!await _wrapSenderAllowed(r.pubkey)) return;
        if (_dmDeletedHas(r.id)) return;
        let _un = null;
        try {
          _un = window.Fellowship._dmUnwrap(r.content);
        } catch (err) {
        }
        if (_un && _un.edit) {
          stashEdit(_un.edit, _un.text, r.created_at, r.pubkey);
          const ep = r.pubkey === pub ? to : r.pubkey;
          if (applyEditToPreview(ep)) emit();
          return;
        }
        if (r.pubkey !== pub && window.Fellowship._dmSeen) window.Fellowship._dmSeen({ created_at: r.created_at });
        const peer = r.pubkey === pub ? to : r.pubkey;
        const prev = byPeer.get(peer);
        if (prev && prev.lastTs >= r.created_at) return;
        let preview = "";
        try {
          preview = window.Fellowship._dmUnwrap(r.content).text;
        } catch (err) {
          preview = "\u{1F512}";
        }
        byPeer.set(peer, { peer, lastTs: r.created_at, preview: (r.pubkey === pub ? "You: " : "") + preview, author: r.pubkey, cid: r.id });
        applyEditToPreview(peer);
        emit();
      };
      const handle = async (e) => {
        if (e.kind === 1059) return handleWrap(e);
        if (e.pubkey !== pub && window.Fellowship._dmSeen) window.Fellowship._dmSeen(e);
        const peer = e.pubkey === pub ? (e.tags.find((t) => t[0] === "p") || [])[1] : e.pubkey;
        if (!peer) return;
        if (_dmDeletedHas((e.tags.find((t) => t[0] === "cid") || [])[1], e.id)) return;
        const prev = byPeer.get(peer);
        if (prev && prev.lastTs >= e.created_at) return;
        let preview = "", _isEdit = false, _editTgt = null;
        try {
          const _un = window.Fellowship._dmUnwrap(await _dmDecrypt(sk, peer, e.content));
          preview = _un.text;
          _isEdit = !!_un.edit;
          _editTgt = _un.edit || null;
        } catch (err) {
          preview = "\u{1F512}";
        }
        if (_isEdit) {
          stashEdit(_editTgt, preview, e.created_at, e.pubkey);
          if (applyEditToPreview(peer)) emit();
          return;
        }
        const cid = (e.tags.find((t) => t[0] === "cid") || [])[1];
        byPeer.set(peer, { peer, lastTs: e.created_at, preview: (e.pubkey === pub ? "You: " : "") + preview, author: e.pubkey, cid });
        applyEditToPreview(peer);
        emit();
      };
      const sub = pool.subscribeMany(dmReadRelays(), [
        // PERF-AUDIT-2026-07-20 HIGH-4: these carried NO limit, so the relay shipped up to its 5000-event
        // default cap of DM envelopes on EVERY app open, just to render an inbox preview.
        //
        // The limit is a deliberate TRADE, not a free win, so it is set generously. The inbox is one row per
        // peer built by aggregating messages client-side — a filter can't express "newest per peer" — and
        // there is NO persisted inbox cache, so any conversation whose latest message falls outside the
        // window silently vanishes from the list, with no search to find it again. 1000 bounds the
        // pathological case (a 5x cut) while leaving realistic congregation-sized inboxes untouched; a
        // member would need >1000 DM events before a quiet conversation could drop off.
        // The proper fix is a persisted inbox (peer -> {lastTs, preview}) plus a `since` cursor, which would
        // make this near-zero on a returning launch. Not attempted here: without the cache first, a cursor
        // turns "slow" into "messages missing", which is the worse failure for a church.
        { kinds: [4], authors: [pub], limit: 1e3 },
        { kinds: [4], "#p": [pub], limit: 1e3 },
        { kinds: [1059], "#p": [pub], limit: 1e3 }
        // gift wraps to me (incl. my own self-copies); grouped by the DECRYPTED sender
      ], { onevent: handle, oneose() {
        emit();
      } });
      return () => {
        emit.cancel();
        try {
          sub.close();
        } catch {
        }
      };
    },
    // live connection status of each configured relay (throwaway WS probe)
    async relayStatus() {
      return Promise.all(window.Fellowship.relays.map((url) => new Promise((res) => {
        let done = false;
        const finish = (status) => {
          if (done) return;
          done = true;
          try {
            ws.close();
          } catch {
          }
          res({ url, status });
        };
        let ws;
        try {
          ws = new WebSocket(url);
        } catch {
          return res({ url, status: "off" });
        }
        const t = setTimeout(() => finish("off"), 2500);
        ws.onopen = () => {
          clearTimeout(t);
          finish("on");
        };
        ws.onerror = () => {
          clearTimeout(t);
          finish("off");
        };
      })));
    },
    // watch several groups at once (for the group-list previews/unread); onEvent(groupId, e).
    // Scoped to the active church (read live so church switches don't miss events): churches that
    // happen to share a group id (e.g. "prayer") don't cross-contaminate each other's chat.
    subscribeGroups(groupIds, onEvent) {
      const set = new Set(groupIds);
      const sub = pool.subscribeMany(groupReadRelays(window.Fellowship.churchPub), [{ kinds: [1], "#t": groupIds, limit: 500 }], {
        onevent(e) {
          const cp = window.Fellowship.churchPub;
          if (cp && !e.tags.some((t) => t[0] === "p" && t[1] === cp)) return;
          const gid = (e.tags.find((t) => t[0] === "t" && set.has(t[1])) || [])[1];
          if (gid) {
            const dec = _decEvt(cp, e);
            if (!dec) return;
            try {
              onEvent(gid, dec);
            } catch (err) {
              console.error(err);
            }
          }
        },
        oneose() {
        }
      });
      return () => {
        try {
          sub.close();
        } catch {
        }
      };
    },
    // react to a message (NIP-25 kind 7). content = emoji, or '-' to retract.
    async react(groupId, targetId, targetPubkey, content) {
      if (!sk) await window.Fellowship.ready;
      const cp = window.Fellowship.churchPub;
      const evt = finalizeEvent2({
        kind: 7,
        created_at: Math.floor(Date.now() / 1e3),
        tags: [["e", targetId], ["p", targetPubkey || ""], ["t", NET], ["t", groupId]],
        content
      }, sk);
      try {
        await _publishAny(publishSetFor(cp), evt);
      } catch (e) {
        console.warn("[fellowship] react failed", e);
      }
      return evt;
    },
    // live reactions in a group; onReaction({ targetId, pubkey, content, ts })
    subscribeReactions(groupId, onReaction) {
      const sub = pool.subscribeMany(groupReadRelays(window.Fellowship.churchPub), [{ kinds: [7], "#t": [groupId], limit: 400 }], {
        onevent(e) {
          const targetId = (e.tags.find((t) => t[0] === "e") || [])[1];
          if (targetId) {
            try {
              onReaction({ targetId, pubkey: e.pubkey, content: e.content, ts: e.created_at });
            } catch (err) {
              console.error(err);
            }
          }
        },
        oneose() {
        }
      });
      return () => {
        try {
          sub.close();
        } catch {
        }
      };
    },
    // live subscription to a group's messages; returns an unsubscribe fn
    subscribeGroup(groupId, onEvent, onEose) {
      const sub = pool.subscribeMany(groupReadRelays(window.Fellowship.churchPub), [{ kinds: [1, 5, KIND_EDIT], "#t": [groupId], limit: 200 }], {
        onevent(e) {
          if (!e.tags.some((t) => t[0] === "t" && t[1] === groupId)) return;
          const cp = window.Fellowship.churchPub;
          if (cp && !e.tags.some((t) => t[0] === "p" && t[1] === cp)) return;
          if (e.kind === 5) {
            try {
              onEvent(e);
            } catch (err) {
              console.error(err);
            }
            return;
          }
          const dec = _decEvt(cp, e);
          if (!dec) return;
          try {
            onEvent(dec);
          } catch (err) {
            console.error(err);
          }
        },
        oneose() {
          try {
            if (onEose) onEose();
          } catch {
          }
        }
      });
      return () => {
        try {
          sub.close();
        } catch {
        }
      };
    },
    // NIP-09: retract one of MY OWN messages. The relay verifies self-authorship before deleting, and echoes
    // the kind-5 so every open client drops it live. Tagged to the group so it rides the group subscription.
    async deleteOwnMessage(groupId, msgId) {
      if (!sk) await window.Fellowship.ready;
      const cp = window.Fellowship.churchPub;
      const churchTag = cp ? [["p", cp]] : [];
      const evt = finalizeEvent2({ kind: 5, created_at: Math.floor(Date.now() / 1e3), tags: [["e", msgId], ["t", NET], ["t", groupId], ...churchTag], content: "" }, sk);
      try {
        await _publishAny(publishSetFor(cp), evt);
      } catch (e) {
        console.warn("[fellowship] deleteOwnMessage failed", e);
        return null;
      }
      return evt;
    },
    // NIP-09 for a 1:1 DM — retract one of MY OWN kind-4 messages. A SIBLING of deleteOwnMessage, not an overload:
    // a DM has no group, its deletion must reach the same boxes the DM went to (dmSendRelays(peer), not the group
    // publish set), and it carries ['p', peerPub] rather than a group/church tag. The relay verifies self-authorship
    // (applyDeletion checks the stored row) and tombstones the sender's own copy, so this is DURABLE FOR THE
    // SENDER — a fresh thread subscription will not re-serve it. It is only BEST-EFFORT for the recipient: they
    // already received and decrypted the message, and the DM thread/inbox subscriptions request kinds [4]/[7],
    // not kind-5, so no open client reflects it live. The UI wording therefore promises "for you", never "for
    // everyone" (unlike the group room, where subscribeGroup honours the kind-5). Recipient-side honour is a v2.
    //
    // GIFT-WRAP ERA (M5), HONESTLY. The same DM also exists as 1059 wraps (the sender's SELF-WRAP and the recipient's). A wrap is
    // signed by a throwaway key nobody can reproduce, so the relay will not accept a kind-5 against it. What "delete" does:
    //   1. retracts the kind-4 twin with a kind-5 (as before), now also carrying ['cid', <cid>] for a future recipient-honour v2;
    //   2. records the cid in a PERSISTED local tombstone set (DM_DELETED_KEY), which every read path filters BOTH legs by —
    //      so the self-wrap on the relay does not bring the message back on reload.
    // What it does NOT do: remove either 1059 from the relay. The sender's self-wrap and the recipient's wrap PERSIST there
    // until retention culls them, and the recipient's wrap is not retracted — exactly as the recipient's kind-4 copy never
    // was. "Delete" remains "for you", never "for everyone". msgId is whatever the screen holds (rumor id or kind-4 id).
    async deleteOwnDM(peerPub, msgId) {
      if (!sk) await window.Fellowship.ready;
      const peer = toPub(peerPub) || peerPub;
      const ix = _dmIndex.get(msgId) || null;
      const cid = ix && ix.cid || msgId;
      const k4 = ix ? ix.kind4Id : msgId;
      _dmDeletedAdd(cid, msgId, k4);
      if (!k4) return null;
      const evt = finalizeEvent2({ kind: 5, created_at: Math.floor(Date.now() / 1e3), tags: [["e", k4], ["t", NET], ["p", peer], ["cid", cid]], content: "" }, sk);
      try {
        await _publishAny(dmSendRelays(peer), evt);
      } catch (e) {
        console.warn("[fellowship] deleteOwnDM failed", e);
        return null;
      }
      return evt;
    },
    // ── moderation: pinned message + removed (hidden) messages (read-only on the member side) ──
    // Pin/hide docs are kind-30078 written by the church (steward) OR a group's leaders. The relay only
    // accepts them from the church/network or that group's leaders, so anything that arrives is trustworthy;
    // we still scope to the active church (authored by it, or p-tagged to it) to avoid cross-church bleed.
    // the current pin for a group → cb({ msgId, text, by, ts }) or cb(null) when unpinned. Unsub fn.
    subscribeGroupPin(groupId, cb) {
      if (!groupId) {
        cb(null);
        return () => {
        };
      }
      const PIN_D = "trinityone/pin:";
      let latest = 0;
      const sub = pool.subscribeMany(groupReadRelays(window.Fellowship.churchPub), [{ kinds: [30078], "#d": [PIN_D + groupId] }], {
        onevent(e) {
          const cp = window.Fellowship.churchPub;
          if (cp && !_groupEventTrusted(cp, groupId, e.pubkey)) return;
          if (e.created_at < latest) return;
          latest = e.created_at;
          if (e.tags.some((t) => t[0] === "deleted") || !e.content) {
            cb(null);
            return;
          }
          try {
            cb(JSON.parse(e.content));
          } catch {
            cb(null);
          }
        },
        oneose() {
        }
      });
      return () => {
        try {
          sub.close();
        } catch {
        }
      };
    },
    // the set of removed message ids for the active church → cb(Set<msgId>) on change. Unsub fn.
    // PERF (audit 2026-07-24): this asked for `{kinds:[30078], '#p':[cp]}` — EVERY member-authored doc in the
    // church (joins, RSVPs, serving replies, unavailability, pins) with no limit and no cursor — to learn which
    // message ids a steward had hidden, and it runs on every chat-room open. In an established church that is
    // thousands of docs, megabytes over a 2G link, per room, per open. hideMessage() tags the group it belongs
    // to, and this only ever runs inside one room, so ask for that group's docs instead.
    // Caveat: a legacy hide published before the ['t',gid] tag existed is no longer matched — hiding is rare and
    // re-hiding is one tap, which is a fair trade for not re-downloading the church on every room open.
    subscribeHidden(groupId, cb) {
      const cp = window.Fellowship.churchPub;
      if (!cp || !groupId) {
        cb(/* @__PURE__ */ new Set());
        return () => {
        };
      }
      const HIDE_D = "trinityone/hidden:";
      const hidden = /* @__PURE__ */ new Map();
      const emit = _coalesce(() => cb(new Set([...hidden.entries()].filter(([, v]) => v && v.hidden).map(([id]) => id))));
      const sub = pool.subscribeMany(groupReadRelays(cp), [{ kinds: [30078], "#t": [groupId] }], {
        onevent(e) {
          const d = (e.tags.find((t) => t[0] === "d") || [])[1] || "";
          if (!d.startsWith(HIDE_D)) return;
          const gid = (e.tags.find((t) => t[0] === "t" && t[1] !== NET) || [])[1];
          if (!_groupEventTrusted(cp, gid, e.pubkey)) return;
          const _mid = d.slice(HIDE_D.length), _at = Number(e.created_at) || 0, _prev = hidden.get(_mid);
          if (_prev && _prev.at > _at) return;
          hidden.set(_mid, { at: _at, hidden: !(e.tags.some((t) => t[0] === "deleted") || !e.content) });
          emit();
        },
        oneose() {
          emit();
        }
      });
      return () => {
        emit.cancel();
        try {
          sub.close();
        } catch {
        }
      };
    },
    // ── moderation actions a GROUP LEADER may take (signed by me, scoped to the group, p-tagged to the
    // church). The relay only accepts these from the group's leaders (or the church), like group events. ──
    //
    // _publishBounded, NOT _publishAny — every one of these four is a UI path with a leader waiting on it.
    // _publishAny raises each relay's give-up to WEDGE_ACK_MS (11s) and then waits on all of them, so a silent
    // relay left the room's "Removing…" line spinning for eleven seconds with the abusive post still on screen.
    // Bounded settles at PUBLISH_TIMEOUT_MS (12s) at worst and, far more importantly, CANNOT sit longer than
    // that if a socket never settles at all. A timeout is a failure and must read as one — but see the note
    // below on WHICH failure, because that used to be flattened and the room said the wrong thing about it.
    // Callers (CLAUDE.md rule 2 — complete list): app/screens-chat.jsx doPin / doUnpin / doRemove. The console's
    // pin/unpin/hide are window.Steward's own implementations in src/steward.src.js and do not come through
    // here. unhideMessage has no caller in app/ at all (app/stew-dashboard.jsx calls window.Steward's); it is
    // changed with its three siblings so the next one written does not inherit the unbounded wait.
    //
    // ── AND THEY MUST NOT ASSERT A STATE THEY CANNOT KNOW. 2026-09-15, chunk 2. ────────────────────────────
    // All four returned `evt | null`, and the room turned that single `null` into a sentence about the world:
    // "Couldn't remove that — IT'S STILL VISIBLE TO THE GROUP." `_publishBounded` rejects when a relay refused
    // AND when nobody answered in time, and the second is not a verdict — the tombstone is signed, on the wire,
    // and usually lands a moment later. So a leader who has just hidden an abusive post is told it is still up.
    // He leaves it up, or removes it a second time. (Removing twice is harmless — see below — but being lied to
    // at that moment is not.)
    // NOW: `{ ok: true, evt }` or `{ ok: false, reason }`, reason from the shared `_pubReason`.
    //
    // ⚠ AN OBJECT, AND EVERY CALLER CHANGED IN THE SAME COMMIT. `_moderated` branched on `evt ? done : failed`,
    // so ANY truthy failure value — an object OR a string like 'unconfirmed' — would take the SUCCESS arm and
    // toast "Message removed" over a post that is still there. That is worse than the bug. The object forces
    // the caller to change, and moderation-does-not-assert-what-it-cannot-know.test.mjs fails if one truth-tests
    // it. (Same trap, same remedy as markSafe in chunk 1.)
    //
    // ⚠ AND NO RETRY. All four write one REPLACEABLE doc at a fixed d-tag, so a second attempt is a no-op — but
    // a shared "retry on unconfirmed" helper around every writer in this file would be wrong: four writers here
    // are NOT idempotent, and setEventRsvp is a toggle whose retry reverses the member's own answer. `_pubReason`
    // is the shared piece; the SENTENCE stays with each writer, because what to say depends on what the document
    // means. The person decides whether to act again; the wording now lets them.
    async pinPost(churchNpub, groupId, msg) {
      if (!sk) await window.Fellowship.ready;
      const cp = toPub(churchNpub);
      if (!cp || !groupId || !msg || !msg.id) return { ok: false, reason: "not-sent" };
      const _pc = msg.card;
      const pinText = _pc && _pc.type === "finance" ? [typeof _pc.title === "string" ? _pc.title.trim() : "", "Financial statement", typeof _pc.periodLabel === "string" ? _pc.periodLabel.trim() : ""].filter(Boolean).join(" \xB7 ") : _pc && _pc.type === "planning" && typeof _pc.title === "string" && _pc.title.trim() ? "Planning \xB7 " + _pc.title.trim().slice(0, 120) : msg.text || "";
      const content = JSON.stringify({ msgId: msg.id, text: pinText, by: msg.pubkey || msg.by || "", ts: msg._ts || msg.ts || Math.floor(Date.now() / 1e3) });
      const evt = finalizeEvent2(_monotonicF({ kind: 30078, created_at: Math.floor(Date.now() / 1e3), tags: [["d", "trinityone/pin:" + groupId], ["t", NET], ["t", groupId], ["p", cp]], content }), sk);
      try {
        await _publishBounded(publishSetFor(cp), evt);
      } catch (e) {
        console.warn("[fellowship] pinPost failed", e);
        return { ok: false, reason: _pubReason(e) };
      }
      return { ok: true, evt };
    },
    async unpin(churchNpub, groupId) {
      if (!sk) await window.Fellowship.ready;
      const cp = toPub(churchNpub);
      if (!cp || !groupId) return { ok: false, reason: "not-sent" };
      const evt = finalizeEvent2(_monotonicF({ kind: 30078, created_at: Math.floor(Date.now() / 1e3), tags: [["d", "trinityone/pin:" + groupId], ["t", NET], ["t", groupId], ["p", cp], ["deleted", "1"]], content: "" }), sk);
      try {
        await _publishBounded(publishSetFor(cp), evt);
      } catch (e) {
        console.warn("[fellowship] unpin failed", e);
        return { ok: false, reason: _pubReason(e) };
      }
      return { ok: true, evt };
    },
    async hideMessage(churchNpub, groupId, msgId) {
      if (!sk) await window.Fellowship.ready;
      const cp = toPub(churchNpub);
      if (!cp || !msgId) return { ok: false, reason: "not-sent" };
      const tags = [["d", "trinityone/hidden:" + msgId], ["t", NET], ["p", cp]];
      if (groupId) tags.push(["t", groupId]);
      const evt = finalizeEvent2(_monotonicF({ kind: 30078, created_at: Math.floor(Date.now() / 1e3), tags, content: JSON.stringify({ groupId: groupId || "" }) }), sk);
      try {
        await _publishBounded(publishSetFor(cp), evt);
      } catch (e) {
        console.warn("[fellowship] hideMessage failed", e);
        return { ok: false, reason: _pubReason(e) };
      }
      return { ok: true, evt };
    },
    async unhideMessage(churchNpub, groupId, msgId) {
      if (!sk) await window.Fellowship.ready;
      const cp = toPub(churchNpub);
      if (!cp || !msgId) return { ok: false, reason: "not-sent" };
      const tags = [["d", "trinityone/hidden:" + msgId], ["t", NET], ["p", cp], ["deleted", "1"]];
      if (groupId) tags.push(["t", groupId]);
      const evt = finalizeEvent2(_monotonicF({ kind: 30078, created_at: Math.floor(Date.now() / 1e3), tags, content: "" }), sk);
      try {
        await _publishBounded(publishSetFor(cp), evt);
      } catch (e) {
        console.warn("[fellowship] unhideMessage failed", e);
        return { ok: false, reason: _pubReason(e) };
      }
      return { ok: true, evt };
    },
    // ── PUSH-NOTIFICATION DEVICE TOKEN (iOS/APNs; the "Prompt alerts" tier only). See reference/SCOPE-notifications.md §15.
    // The member signs a REPLACEABLE kind-30078 doc that binds their own pubkey -> APNs device token. The relay-side
    // registry (Linux) verifies the signature and that the author is the <pub> in the d-suffix, then the push hook at
    // ingest (gateway.mjs) looks the token up and sends a CONTENTLESS "New message" push. An APNs token is a routing
    // handle, not a secret, so the content is cleartext — nothing here encrypts and nothing reads the member's key.
    //
    // PUSH-ONLY, BY OWNER DECISION (2026-11-25): only the Prompt-alerts tier calls this. The On-device polling tier never
    // does — it must not, because registering a token is unrelated to (and must not arm) the lock-readable "Stay open 30
    // days" Keychain path that polling needs and push exists to remove. Keep the two code paths apart.
    //
    // CALLERS: publishPushToken — screens-extras.jsx dpSetTier() 'push' branch + the apnsToken listener (1 logical site).
    //          deletePushToken  — screens-extras.jsx dpSetTier() leaving-'push' branch (1 site).
    //          _buildPushTokenEvent — publishPushToken (here) + scripts/the-push-token-doc-binds-the-members-own-pubkey.test.mjs (lifted).
    // MULTI-CHURCH NOTE: queued to the outbox and retried to the ACTIVE church's publish set (publishSetFor(churchPub),
    // re-derived at send time); a member who follows several churches registers on the active one's relay. Per-church
    // fan-out is a later concern (iOS pilot is single-church).
    _buildPushTokenEvent({ pub: pub2, token, env, ts }) {
      const t = ts || Math.floor(Date.now() / 1e3);
      return {
        kind: 30078,
        created_at: t,
        tags: [["d", "trinityone/pushtoken:" + pub2], ["t", NET], ["p", pub2]],
        content: JSON.stringify({ token: String(token || "").toLowerCase(), platform: "ios", env: env === "sandbox" ? "sandbox" : "production", ts: t })
      };
    },
    // QUEUE FIRST, THEN ATTEMPT — the same rule as announceMembership and a group message. This WAS a bare one-shot
    // `_publishBounded(churchRelays(), evt)` with a console.warn on failure: no retry, no persistence, nothing on
    // screen. That is the exact silent-failure the join path was fixed out of (UX audit 2026-08-04): a member who
    // enables Prompt alerts right after joining hits a COLD gate cache (the church's own box is not proved yet, or
    // the socket is still coming up), the one send is refused as an outage, and the token is LOST — so the relay
    // never learns where to push and the member gets no notifications, with no error anywhere. The outbox retries
    // across reconnects and restarts (trinity-relay-returned / online / the 45s tick) and re-derives the relay set
    // at send time via publishSetFor(cp), so a box the church proves LATER still gets the token. The item carries
    // `cp` (the active church) so _itemChurch routes it exactly where announceMembership's join goes.
    // RETRY-PATH USERS (rule 2): _outbox / _outboxSave / _outboxFlush / _itemChurch / _outboxRelays(→publishSetFor)
    // / _outboxFull / _outboxDropPushTokens — a pushtoken item is just a church item to all of them (cp set, no
    // groupId/peer/join/leave), so none needed a pushtoken branch except the one-per-device replace rules above.
    async publishPushToken(token, env) {
      if (!sk) await window.Fellowship.ready;
      const tok = String(token || "").toLowerCase();
      if (!/^[0-9a-f]{8,}$/.test(tok)) return { ok: false, reason: "bad-token" };
      const evt = finalizeEvent2(_monotonicF(window.Fellowship._buildPushTokenEvent({ pub, token: tok, env })), sk);
      _outboxDropPushTokens(pub);
      _outbox.push({ evt, groupId: null, pushtoken: true, cp: window.Fellowship.churchPub || "", at: Math.floor(Date.now() / 1e3), tries: 0, relays: [] });
      _outboxSave();
      try {
        await _outboxFlush((o) => o && o.evt && o.evt.id === evt.id);
      } catch (e) {
      }
      const delivered = !_outbox.some((o) => o && o.evt && o.evt.id === evt.id);
      return { ok: true, evt, delivered };
    },
    async deletePushToken() {
      if (!sk) await window.Fellowship.ready;
      _outboxDropPushTokens(pub);
      const evt = finalizeEvent2(_monotonicF({ kind: 30078, created_at: Math.floor(Date.now() / 1e3), tags: [["d", "trinityone/pushtoken:" + pub], ["t", NET], ["p", pub], ["deleted", "1"]], content: "" }), sk);
      _outbox.push({ evt, groupId: null, pushtoken: true, cp: window.Fellowship.churchPub || "", at: Math.floor(Date.now() / 1e3), tries: 0, relays: [] });
      _outboxSave();
      try {
        await _outboxFlush((o) => o && o.evt && o.evt.id === evt.id);
      } catch (e) {
      }
      const delivered = !_outbox.some((o) => o && o.evt && o.evt.id === evt.id);
      return { ok: true, evt, delivered };
    },
    // ── read a church's published GROUP definitions (kind 30078, by the steward console) ──
    // onGroups([{id,name,kind,sub}]) fires on change; returns an unsubscribe fn.
    subscribeChurchGroups(churchNpub, onGroups) {
      const pubk = toPub(churchNpub);
      if (!pubk) {
        onGroups([]);
        return () => {
        };
      }
      const byId = /* @__PURE__ */ new Map();
      const versions = /* @__PURE__ */ new Map();
      const _trust = (rec) => _churchVoice(pubk, rec);
      _seedFromCache(versions, byId, loadDocCache("groups", pubk), _trust);
      let eosed = false;
      const emit = _coalesce(() => {
        const v = [...byId.values()].filter((g) => _churchVoice(pubk, g));
        if (!eosed && !v.length) return;
        saveDocCache("groups", pubk, v);
        onGroups(v.sort((a, b) => (a.order ?? 1e9) - (b.order ?? 1e9) || (a.ts || 0) - (b.ts || 0)));
      });
      if (byId.size) emit();
      return _onChurchDocs(pubk, {
        emit,
        // so the hub can cancel a queued emit when this handler tears down
        want: [GROUP_D],
        // replay only this slice of the hub (see _hubBufSet)
        onevent(e, d) {
          if (!d.startsWith(GROUP_D)) return;
          const id = d.slice(GROUP_D.length);
          if (e.tags.some((t) => t[0] === "deleted") || !e.content) {
            if (_churchVoice(pubk, { _by: e.pubkey })) {
              _forgetById(versions, byId, id, e.pubkey, e.created_at, _trust, { churchPub: pubk, targets: _tombstoneTargets(e) });
              emit();
            }
            return;
          }
          try {
            const c = JSON.parse(e.content);
            _absorbById(versions, byId, id, { id, ...c, ts: e.created_at, _by: e.pubkey }, _trust);
            _noteGroupLeaders(pubk, id, c, e.pubkey);
            if (!_needAuth && pub && c.visibility === "invite" && Array.isArray(c.members) && c.members.some((p) => toPub(p) === pub)) _needAuth = true;
            emit();
          } catch {
          }
        },
        onroster() {
          _reduceAll(versions, byId, _trust);
          emit();
        },
        // a revocation must promote the church's copy, not just hide theirs   // the church-signed steward roster arrived/changed — re-filter
        oneose() {
          eosed = true;
          if (byId.size) emit();
        }
        // sticky: don't blank cards on a reconnect's EOSE-before-events; genuine removals come via the delete path
      });
    },
    // ── read the church's group categories (named containers, kind-30078) ──
    // onCats([{ id, name, order, ts }]) sorted by the steward's order. Members section the group list by these.
    subscribeChurchCategories(churchNpub, onCats) {
      const pubk = toPub(churchNpub);
      if (!pubk) {
        onCats([]);
        return () => {
        };
      }
      const byId = /* @__PURE__ */ new Map();
      const versions = /* @__PURE__ */ new Map();
      const _trust = (rec) => _churchVoice(pubk, rec);
      _seedFromCache(versions, byId, loadDocCache("categories", pubk), _trust);
      let eosed = false;
      const emit = _coalesce(() => {
        const v = [...byId.values()].filter((c) => _churchVoice(pubk, c));
        if (!eosed && !v.length) return;
        saveDocCache("categories", pubk, v);
        onCats(v.sort((a, b) => (a.order ?? 1e9) - (b.order ?? 1e9) || (a.ts || 0) - (b.ts || 0)));
      });
      if (byId.size) emit();
      return _onChurchDocs(pubk, {
        emit,
        // so the hub can cancel a queued emit when this handler tears down
        want: [CATEGORY_D],
        // replay only this slice of the hub (see _hubBufSet)
        onevent(e, d) {
          if (!d.startsWith(CATEGORY_D)) return;
          const id = d.slice(CATEGORY_D.length);
          if (e.tags.some((t) => t[0] === "deleted") || !e.content) {
            if (_churchVoice(pubk, { _by: e.pubkey })) {
              _forgetById(versions, byId, id, e.pubkey, e.created_at, _trust, { churchPub: pubk, targets: _tombstoneTargets(e) });
              emit();
            }
            return;
          }
          try {
            const c = JSON.parse(e.content);
            _absorbById(versions, byId, id, { id, ...c, ts: e.created_at, _by: e.pubkey }, _trust);
            emit();
          } catch {
          }
        },
        onroster() {
          _reduceAll(versions, byId, _trust);
          emit();
        },
        // a revocation must promote the church's copy, not just hide theirs   // re-filter once the steward roster lands (steward-authored categories)
        oneose() {
          eosed = true;
          if (byId.size) emit();
        }
        // sticky: don't blank cards on a reconnect's EOSE-before-events; genuine removals come via the delete path
      });
    },
    // ── safeguarding: read the church's minors + approved-adults lists (kind-30078) ──
    // onLists({ minors:[…], approved:[…], isMinor:bool }) — isMinor reflects THIS member's pubkey. The
    // member app uses it to show a child only child-safe groups and to hide/disable disallowed DMs. The
    // real enforcement is on the relay (gateway accept/canRead); this is the client-side experience.
    subscribeChurchSafeguard(churchNpub, onLists) {
      const pubk = toPub(churchNpub);
      if (!pubk) {
        _noPhoto = /* @__PURE__ */ new Set();
        onLists({ minors: [], approved: [], guardians: {}, nophoto: [], isMinor: false });
        return () => {
        };
      }
      let minors = [], approved = [], guardians = {}, nophoto = [];
      const me = window.Fellowship.myPubkey || pub;
      const _sgTs = { minors: 0, approved: 0, guardians: 0, nophoto: 0 };
      let clr = null;
      let _clrTs = 0, _clrId = "";
      let sawMinors = false;
      const _sgHub = _docsHub(pubk);
      const emit = () => {
        _noPhoto = pubSet(nophoto);
        const isMinor = clr ? !!clr.minor : !!(me && minors.includes(me));
        const cleared = clr ? !!clr.cleared : !!(me && approved.includes(me));
        const myGuardians = clr && Array.isArray(clr.guardians) ? clr.guardians.slice() : me && guardians && Array.isArray(guardians[me]) ? guardians[me].slice() : [];
        _sgSelf = { cp: pubk, me: me || "", isMinor, known: !!clr };
        const minorsKnown = sawMinors || !!(_sgHub && _sgHub.eosedAt && _relayAuthOkAt && _sgHub.eosedAt >= _relayAuthOkAt);
        onLists({ minors, approved, guardians, myGuardians, nophoto, isMinor, cleared, clearanceKnown: !!clr, minorsKnown, photoBlocked: !!(me && nophoto.includes(me)) });
      };
      return _onChurchDocs(pubk, {
        onevent(e, d) {
          if (e.pubkey !== pubk && !(_churchRoster.get(pubk) && _churchRoster.get(pubk).has(e.pubkey))) return;
          if (e.pubkey !== pubk && !(d || "").startsWith("trinityone/clearance:") && d !== "trinityone/nophoto:" + pubk) return;
          const _ts = e.created_at || 0;
          if (d === "trinityone/minors:" + pubk) {
            if (_ts < _sgTs.minors) return;
            _sgTs.minors = _ts;
            sawMinors = true;
            try {
              minors = JSON.parse(e.content).pubkeys || [];
            } catch {
              minors = [];
            }
            emit();
          } else if (d === APPROVED_D + pubk) {
            if (_ts < _sgTs.approved) return;
            _sgTs.approved = _ts;
            try {
              approved = JSON.parse(e.content).pubkeys || [];
            } catch {
              approved = [];
            }
            emit();
          } else if (d === "trinityone/guardians:" + pubk) {
            if (_ts < _sgTs.guardians) return;
            _sgTs.guardians = _ts;
            try {
              guardians = JSON.parse(e.content).links || {};
            } catch {
              guardians = {};
            }
            emit();
          } else if (d === "trinityone/nophoto:" + pubk) {
            if (_ts < _sgTs.nophoto) return;
            _sgTs.nophoto = _ts;
            try {
              nophoto = JSON.parse(e.content).pubkeys || [];
            } catch {
              nophoto = [];
            }
            emit();
          } else if (me && d === "trinityone/clearance:" + me) {
            if (_ts > Math.floor(Date.now() / 1e3) + 600) return;
            if (_ts < _clrTs) return;
            if (_ts === _clrTs && !(String(e.id || "") > _clrId)) return;
            _clrTs = _ts;
            _clrId = String(e.id || "");
            try {
              clr = JSON.parse(decrypt(e.content, getConversationKey(sk, e.pubkey)));
            } catch (x) {
              return;
            }
            emit();
          }
        },
        oneose() {
          emit();
        }
      });
    },
    // safeguarding v2: receive the church's GUARDIAN NOTICES — church-signed, NIP-44-encrypted, p-tagged to this
    // parent, one replaceable slot per (church, parent). From a current console every notice carries the parent's
    // whole list of linked children in that church, and _applyGuardianList makes this phone match it exactly (owner,
    // 2026-10-01). From an older console it names one child linked (`child`) or removed (`removed`), applied the
    // old way. Either way _needAuth flips so the parent authenticates to read the church's confirmation.
    subscribeGuardianNotices() {
      if (!pub) return () => {
      };
      const sub = pool.subscribeMany(churchRelays(), [{ kinds: [30078], "#d": [GUARDNOTICE_D + pub] }], {
        onevent(e) {
          if (!sk) return;
          const d = (e.tags.find((t) => t[0] === "d") || [])[1] || "";
          if (d !== GUARDNOTICE_D + pub) return;
          let dec;
          try {
            dec = JSON.parse(decrypt(e.content, getConversationKey(sk, e.pubkey)));
          } catch {
            return;
          }
          if (!dec || typeof dec !== "object") return;
          const cp = e.pubkey;
          const key = cp + "|" + pub;
          const prevN = _noticeSeenGet(key);
          if (prevN && prevN.id !== e.id && _newerDoc(prevN, e)) return;
          _noticeSeenSet(key, { created_at: e.created_at || 0, id: String(e.id || "") });
          _noticeApplied.add(key);
          if (Array.isArray(dec.children)) {
            _applyGuardianList(cp, dec, e);
            if (dec.children.length) _needAuth = true;
            return;
          }
          if (dec.removed) {
            const child = _hex64(dec.removed);
            if (!child) return;
            const entry = _loadChildren().find((c) => c && c.child === child);
            _removeChildLink(child);
            if (_ownRequestKnown(entry, child)) _retractGuardReq(child, cp, entry && entry.ts);
            _releaseHeld(cp);
            try {
              window.dispatchEvent(new CustomEvent("trinity-guardian-removed", { detail: { child } }));
            } catch (x) {
            }
            _familyChanged(cp);
            return;
          }
          if (!dec.child || dec.child === pub) return;
          const ex = _loadChildren().find((c) => c && c.child === dec.child);
          if (ex && ex.viaSteward) return;
          _saveChildLink({ child: dec.child, name: dec.name || ex && ex.name || "", churchPub: cp, ts: ex && ex.ts || e.created_at || Math.floor(Date.now() / 1e3), viaSteward: true });
          _unlinkedNow.delete(dec.child);
          _releaseHeld(cp);
          _needAuth = true;
          try {
            window.dispatchEvent(new CustomEvent("trinity-guardian-added", { detail: { child: dec.child } }));
          } catch (x) {
          }
          _familyChanged(cp);
        },
        oneose() {
        }
      });
      return () => {
        try {
          sub.close();
        } catch {
        }
      };
    },
    // HAS THIS CHURCH ANSWERED "WHO ARE MY CHILDREN" YET, THIS SESSION? True once a whole-list notice from it has
    // been applied or the rebuild of this parent's own requests got a genuine answer — and true at once with no
    // key, when neither can ever happen. The Family sheet uses it to say "checking" instead of "no children
    // linked … you can make one below", which invited a second account for a child whose link simply had not
    // arrived yet. NOT answered while a stamped notice exists that this session has not applied (NEW-1, see
    // _noticeApplied): the rebuild answering for the parent's own requests says nothing about the links.
    familyAnswered(churchNpub) {
      if (!sk) return true;
      const cp = toPub(churchNpub) || churchNpub;
      return !!cp && _familyAnswered.has(cp) && !_stampUnapplied(cp);
    },
    // ── safeguarding v2: a parent creates a child account they own (sets the child up in the church and asks
    // the steward to confirm the link). Returns { childPub, mnemonic, npub, name, published, ok } so the UI can
    // show the child's recovery words + a one-scan login QR (handoff to the child's device).
    // The mnemonic is NOT persisted (paper stays foundational) — the parent saves it at creation.
    // `opts.mnemonic` — the child's key, OWNED BY THE CALLER so that a retry finishes the same child's account
    // instead of minting a second one. Omit it and a fresh key is minted here, as it always was. ──
    async createChildAccount(churchNpub, childName, opts) {
      if (!sk) await window.Fellowship.ready;
      const cp = toPub(churchNpub);
      if (!cp || !sk) throw new Error("Join a church first.");
      const _me = _sgMine(cp);
      if (_me && _me.isMinor) throw new Error("A young person\u2019s account can\u2019t set up another account.");
      const name = String(childName || "").trim();
      if (!name) throw new Error("Enter the child\u2019s name.");
      const mnemonic = opts && opts.mnemonic || window.TrinityIdentity.makeInvite().mnemonic;
      const childSk = privateKeyFromSeedWords(mnemonic);
      const childPub = getPublicKey2(childSk);
      const ts = Math.floor(Date.now() / 1e3);
      const childProfile = {};
      const k0 = finalizeEvent2(_monotonicF({ kind: 0, created_at: ts, tags: [], content: JSON.stringify(childProfile) }), childSk);
      let childNameDoc = null;
      try {
        const body = JSON.stringify({ name });
        const ct = encrypt(body, getConversationKey(childSk, cp));
        const own = encrypt(body, getConversationKey(childSk, childPub));
        childNameDoc = finalizeEvent2(_monotonicF({ kind: 30078, created_at: ts, tags: [["d", "trinityone/name:" + cp], ["t", NET], ["church", cp]], content: JSON.stringify({ c: ct, m: own }) }), childSk);
      } catch (e) {
      }
      const join2 = finalizeEvent2(_monotonicF({ kind: 30078, created_at: ts, tags: [["d", "trinityone/member:" + cp], ["t", NET], ["p", cp]], content: JSON.stringify({ joined: ts }) }), childSk);
      const ack = finalizeEvent2({ kind: 30078, created_at: ts, tags: [["d", "trinityone/guardreq:ack:" + cp], ["p", pub]], content: JSON.stringify({ parent: pub, church: cp }) }, childSk);
      const req = finalizeEvent2(_monotonicF({ kind: 30078, created_at: ts, tags: [["d", "trinityone/guardreq:" + childPub], ["t", NET], ["p", cp], ["p", childPub]], content: JSON.stringify({ child: childPub, parent: pub, ack }) }), sk);
      const why = { join: "", k0: "", name: "", req: "" };
      const sent = async (e, key) => {
        if (!e) return false;
        try {
          await _publishAny(publishSetFor(cp), e);
          return true;
        } catch (err) {
          console.warn("[fellowship] child publish failed", err);
          if (key) why[key] = _pubReason(err);
          return false;
        }
      };
      const published = { join: false, k0: false, name: false, req: false };
      published.join = await sent(join2, "join");
      if (published.join) {
        const both = await Promise.all([sent(k0, "k0"), sent(childNameDoc, "name")]);
        published.k0 = both[0];
        published.name = both[1];
        if (published.name) published.req = await sent(req, "req");
      }
      const ok = !!(published.join && published.name && published.req);
      if (ok) _saveChildLink({ child: childPub, name, churchPub: cp, ts });
      _needAuth = true;
      return { childPub, mnemonic, npub: npubEncode(childPub), name, published, why, ok };
    },
    // the children this parent has set up (local record; no secrets) — [{ child, name, churchPub, ts }]
    myChildren(churchNpub) {
      const list = _loadChildren().map((c) => c && !c.name && c.child ? { ...c, name: (displayFor(c.child) || {}).name || "" } : c);
      if (!churchNpub) return list;
      const cp = toPub(churchNpub);
      return cp ? list.filter((c) => c.churchPub === cp) : list;
    },
    // ── joining: read whether a church gates joining behind steward approval, and where I stand ──
    // onState({ approval, isAdmitted, isPending }). isPending = the church requires approval and I'm not
    // on its admitted list yet (the relay withholds my posting until the steward approves me).
    subscribeChurchJoin(churchNpub, onState) {
      const pubk = toPub(churchNpub);
      if (!pubk) {
        onState({ approval: false, isAdmitted: true, isPending: false });
        return () => {
        };
      }
      const admittedByAuthor = /* @__PURE__ */ new Map();
      const _admittedUnion = () => {
        const all = /* @__PURE__ */ new Set();
        for (const v of admittedByAuthor.values()) for (const pk of v.pubkeys) if (pk) all.add(pk);
        return all;
      };
      const me = window.Fellowship.myPubkey || pub;
      const policyByAuthor = /* @__PURE__ */ new Map();
      const _openKnown = () => {
        const roster = _churchRoster.get(pubk);
        let win = null;
        let winBy = "";
        for (const [author, v] of policyByAuthor) {
          if (!win || v.at > win.at || v.at === win.at && String(v.id) < String(win.id)) {
            win = v;
            winBy = author;
          }
        }
        if (!win) return false;
        if (winBy !== pubk && !(roster && roster.has(winBy))) return false;
        return !!win.open;
      };
      const _approval = () => {
        const roster = _churchRoster.get(pubk);
        let win = null;
        for (const [author, v] of policyByAuthor) {
          if (author !== pubk && !(roster && roster.has(author))) continue;
          if (!win || v.at > win.at || v.at === win.at && String(v.id) < String(win.id)) win = v;
        }
        return win ? !!win.approval : false;
      };
      const emit = () => {
        const isAdmitted = !!(me && _admittedUnion().has(me));
        const approval = _approval();
        onState({ approval, isAdmitted, isPending: approval && !isAdmitted, authFailed: authState().failed, openKnown: _openKnown() });
      };
      return _onChurchDocs(pubk, {
        onevent(e, d) {
          if (d === "trinityone/admitted:" + pubk) {
            const prev = admittedByAuthor.get(e.pubkey);
            if (prev && e.created_at < prev.at) return;
            let list = [];
            try {
              list = JSON.parse(e.content).pubkeys || [];
            } catch {
              list = [];
            }
            admittedByAuthor.set(e.pubkey, { at: e.created_at, pubkeys: Array.isArray(list) ? list : [] });
            emit();
            return;
          }
          if (d === "trinityone/joinpolicy:" + pubk) {
            const prev = policyByAuthor.get(e.pubkey);
            const at = e.created_at || 0, id = String(e.id || "");
            if (!prev || at > prev.at || at === prev.at && id < prev.id) {
              let open = false, approval = false;
              if (!e.tags.some((t) => t[0] === "deleted") && e.content) {
                try {
                  const j = JSON.parse(e.content);
                  open = !!(j && typeof j === "object" && j.approval === false);
                  approval = !!(j && typeof j === "object" && j.approval);
                } catch {
                  open = false;
                  approval = false;
                }
              }
              policyByAuthor.set(e.pubkey, { at, id, open, approval });
            }
            emit();
            return;
          }
        },
        onroster() {
          emit();
        },
        oneose() {
          emit();
        }
      });
    },
    // ── WHERE A HOME-SCREEN WIDGET MAY FETCH THIS CHURCH'S PUBLIC VERSE PROMPT (reference/PLAN-phone-widget-
    // 2026-11-16.html §4b; CLAUDE.md rule 10, reference/RELAY-ADMISSION.md) ──
    // ONLY relays this church's read set ADMITTED: relaysForChurch(cp), which is the candidate list AFTER the
    // admission gate (_netRelays -> _gate.admit). This adds no candidate and never reads churchRelaysRaw() (the
    // deliberately UNGATED bootstrap list), so it cannot widen which machines a church talks to. wss:// only —
    // turned into the https:// origin the relay serves /public/ on (the console's _webFeedBase does the same).
    // An empty list (nothing proved yet) is an honest answer: the caller writes no address.
    widgetFeedBases(churchNpub) {
      const cp = toPub(churchNpub);
      if (!cp) return null;
      let list = [];
      try {
        list = relaysForChurch(cp) || [];
      } catch (e) {
        list = [];
      }
      const bases = [...new Set(list.map((u) => String(u || "")).filter((u) => /^wss:\/\//i.test(u)).map((u) => u.replace(/^wss:/i, "https:").replace(/\/relay\/?$/i, "").replace(/\/+$/, "")))];
      return { npub: npubEncode(cp), bases };
    },
    // ── WHICH RELAY A MEMBER'S INVITE LINK NAMES (PLAN-member-invite-open-church-2026-11-17, amendments M1-M3;
    // CLAUDE.md rule 10, reference/RELAY-ADMISSION.md) ──
    // For a self-hosted church the link must name the church's OWN box, as the console's Steward.joinUrl() does,
    // not the shared pool. A link's &relay= is only a HINT on the receiving phone (it must pass admission there),
    // but what this phone puts in it is still chosen as narrowly as publishSetFor chooses a box to write to:
    //   · candidates are relaysForChurch(cp) — the set AFTER this phone's admission gate — and nothing else;
    //   · a candidate counts only if the key it PROVED (_gate.provedKey) is named in this church's own signed
    //     relay-net document, read from the cache churchRelayNet keeps, and only a document really read
    //     (docAt > 0). Matched on the key, never the URL (RELAY-ADMISSION trap 2);
    //   · never a shipped/canonical relay (address or key), wss:// only, never a private/LAN host;
    //   · several → alwaysOn first, then URL order, so two members of one church share the same link.
    // `relayname` comes from the MATCHED SIGNED entry, never from trinityone.relaynames (link-planted, unverified),
    // and only when an own box was chosen. No match, or a cold cache → the shared relay with no name: exactly the
    // link this app always made. Adds no candidate, reads nothing new, writes nothing.
    inviteRelayFor(churchNpub) {
      const fallback = { relay: CANONICAL_RELAY, relayname: "" };
      const cp = toPub(churchNpub);
      if (!cp) return fallback;
      try {
        const doc = _relayNetCache.get(cp);
        if (!doc || !(doc.docAt > 0)) return fallback;
        const byKey = /* @__PURE__ */ new Map();
        for (const e of doc.entries || []) {
          const k = String(e && e.pubkey || "").toLowerCase();
          if (k && !byKey.has(k)) byKey.set(k, e);
        }
        if (!byKey.size) return fallback;
        const key = (u) => {
          try {
            return normalizeURL2(u);
          } catch (e) {
            return String(u || "");
          }
        };
        const shippedUrls = new Set([...CANONICAL_RELAYS, ...Object.keys(CANONICAL_RELAY_PUBS || {})].map(key));
        const shippedKeys = new Set(Object.values(CANONICAL_RELAY_PUBS || {}).flat().map((k) => String(k || "").toLowerCase()));
        const picks = [];
        for (const u of relaysForChurch(cp) || []) {
          if (typeof u !== "string" || !/^wss:\/\//i.test(u)) continue;
          if (shippedUrls.has(key(u)) || _inviteHostIsPrivate(u)) continue;
          const k = _gate.provedKey(u, cp);
          if (!k || shippedKeys.has(k)) continue;
          const entry = byKey.get(k);
          if (entry) picks.push({ u, entry });
        }
        if (!picks.length) return fallback;
        picks.sort((a, b) => (b.entry.alwaysOn !== false) - (a.entry.alwaysOn !== false) || (a.u < b.u ? -1 : a.u > b.u ? 1 : 0));
        const best = picks[0];
        const nm = typeof best.entry.name === "string" && /^[a-z0-9][a-z0-9-]{0,62}$/.test(best.entry.name) ? best.entry.name : "";
        return { relay: best.u, relayname: nm };
      } catch (e) {
        return fallback;
      }
    },
    // ── read the reading plans a church shares (kind-30078, d=plan:) ──
    subscribeChurchVersePrompt(churchNpub, cb) {
      const pubk = toPub(churchNpub);
      if (!pubk) {
        cb(null);
        return () => {
        };
      }
      let current = null, newest = null;
      const _trust = (e) => _churchVoice(pubk, { _by: e.pubkey });
      const stop = _onChurchDocs(pubk, {
        want: ["trinityone/verse-prompt"],
        onevent(e, d) {
          if (d !== "trinityone/verse-prompt") return;
          if (!_trust(e)) return;
          if (newest && (newest.ts > e.created_at || newest.ts === e.created_at && String(newest.id || "") <= String(e.id || ""))) return;
          newest = { ts: e.created_at, id: e.id };
          if (e.tags.some((t) => t[0] === "deleted") || !e.content) {
            if (current) {
              current = null;
              cb(null);
            }
            return;
          }
          try {
            const j = JSON.parse(e.content);
            current = { ref: j.ref || "", note: j.note || "", schedule: Array.isArray(j.schedule) ? j.schedule : j.showAt ? [{ at: j.showAt, ref: j.ref || "", note: j.note || "" }] : [], ts: e.created_at, id: e.id };
            cb(current);
          } catch {
          }
        },
        oneose() {
          cb(current);
        }
      });
      return stop;
    },
    subscribeChurchPlans(churchNpub, onPlans) {
      const pubk = toPub(churchNpub);
      if (!pubk) {
        onPlans([]);
        return () => {
        };
      }
      const PLAN_D = "trinityone/plan:";
      const byId = /* @__PURE__ */ new Map();
      const versions = /* @__PURE__ */ new Map();
      const _trust = (rec) => _churchVoice(pubk, rec);
      _seedFromCache(versions, byId, loadDocCache("plans", pubk), _trust);
      let timer = null;
      let eosed = false;
      const emit = () => {
        const all = [...byId.values()].filter((x) => _churchVoice(pubk, x));
        if (!eosed && !all.length) return;
        saveDocCache("plans", pubk, all);
        onPlans(scheduleVisible(all).sort((a, b) => (a.created || a.ts || 0) - (b.created || b.ts || 0)));
        timer = scheduleNextReveal(all, timer, emit);
      };
      if (byId.size) emit();
      const stop = _onChurchDocs(pubk, {
        want: [PLAN_D],
        // replay only this slice of the hub (see _hubBufSet)
        onevent(e, d) {
          if (!d.startsWith(PLAN_D)) return;
          const id = d.slice(PLAN_D.length);
          if (e.tags.some((t) => t[0] === "deleted") || !e.content) {
            if (_churchVoice(pubk, { _by: e.pubkey })) {
              _forgetById(versions, byId, id, e.pubkey, e.created_at, _trust, { churchPub: pubk, targets: _tombstoneTargets(e) });
              emit();
            }
            return;
          }
          try {
            _absorbById(versions, byId, id, { id, ...JSON.parse(e.content), ts: e.created_at, _by: e.pubkey }, _trust);
            emit();
          } catch {
          }
        },
        onroster() {
          _reduceAll(versions, byId, _trust);
          emit();
        },
        // a revocation must promote the church's copy, not just hide theirs
        oneose() {
          eosed = true;
          if (byId.size) emit();
        }
        // sticky: don't blank cards on a reconnect's EOSE-before-events; genuine removals come via the delete path
      });
      return () => {
        stop();
        if (timer) clearTimeout(timer);
      };
    },
    // ── read the devotionals a church shares (kind-30078, d=devotional:) — full content for rendering ──
    subscribeChurchDevotionals(churchNpub, onDevos) {
      const pubk = toPub(churchNpub);
      if (!pubk) {
        onDevos([]);
        return () => {
        };
      }
      const DEVO_D = "trinityone/devotional:";
      const byId = /* @__PURE__ */ new Map();
      const versions = /* @__PURE__ */ new Map();
      const _trust = (rec) => _churchVoice(pubk, rec);
      _seedFromCache(versions, byId, loadDocCache("devos", pubk), _trust);
      const ord = (d) => typeof d.order === "number" ? d.order : Infinity;
      let timer = null;
      let eosed = false;
      const emit = () => {
        const all = [...byId.values()].filter((x) => _churchVoice(pubk, x));
        if (!eosed && !all.length) return;
        saveDocCache("devos", pubk, all);
        onDevos(scheduleVisible(all).sort((a, b) => ord(a) - ord(b) || (b.ts || 0) - (a.ts || 0)));
        timer = scheduleNextReveal(all, timer, emit);
      };
      if (byId.size) emit();
      const stop = _onChurchDocs(pubk, {
        want: [DEVO_D],
        // replay only this slice of the hub (see _hubBufSet)
        onevent(e, d) {
          if (!d.startsWith(DEVO_D)) return;
          const id = d.slice(DEVO_D.length);
          if (e.tags.some((t) => t[0] === "deleted") || !e.content) {
            if (_churchVoice(pubk, { _by: e.pubkey })) {
              _forgetById(versions, byId, id, e.pubkey, e.created_at, _trust, { churchPub: pubk, targets: _tombstoneTargets(e) });
              emit();
            }
            return;
          }
          try {
            _absorbById(versions, byId, id, { id, ...JSON.parse(e.content), ts: e.created_at, _by: e.pubkey }, _trust);
            emit();
          } catch {
          }
        },
        onroster() {
          _reduceAll(versions, byId, _trust);
          emit();
        },
        // a revocation must promote the church's copy, not just hide theirs
        oneose() {
          eosed = true;
          if (byId.size) emit();
        }
        // sticky: don't blank cards on a reconnect's EOSE-before-events; genuine removals come via the delete path
      });
      return () => {
        stop();
        if (timer) clearTimeout(timer);
      };
    },
    // ── generic reader for the church's own addressable docs with a given d-prefix ──
    _subChurchAddr(churchNpub, prefix, map, onItems) {
      const pubk = toPub(churchNpub);
      if (!pubk) {
        onItems([]);
        return () => {
        };
      }
      const byId = /* @__PURE__ */ new Map();
      const versions = /* @__PURE__ */ new Map();
      const _trust = (rec) => _churchVoice(pubk, rec);
      let eosed = false;
      const emit = _coalesce(() => {
        const v = [...byId.values()].filter((x) => _churchVoice(pubk, x)).sort((a, b) => (b.ts || 0) - (a.ts || 0));
        if (!eosed && !v.length) return;
        onItems(v);
      });
      return _onChurchDocs(pubk, {
        emit,
        // so the hub can cancel a queued emit when this handler tears down
        want: [prefix],
        // replay only this slice of the hub (see _hubBufSet)
        onevent(e, d) {
          if (!d.startsWith(prefix)) return;
          const id = d.slice(prefix.length);
          if (e.tags.some((t) => t[0] === "deleted") || !e.content) {
            if (_churchVoice(pubk, { _by: e.pubkey })) {
              _forgetById(versions, byId, id, e.pubkey, e.created_at, _trust, { churchPub: pubk, targets: _tombstoneTargets(e) });
              emit();
            }
            return;
          }
          try {
            const c = _openChurchDoc(pubk, e.content);
            if (c === null) {
              _absorbById(versions, byId, id, { id, _locked: true, ts: e.created_at, _by: e.pubkey }, _trust);
              emit();
              return;
            }
            _absorbById(versions, byId, id, { id, ...map(c, id), ts: e.created_at, _by: e.pubkey }, _trust);
            emit();
          } catch {
          }
        },
        onroster() {
          _reduceAll(versions, byId, _trust);
          emit();
        },
        // a revocation must promote the church's copy, not just hide theirs
        oneose() {
          eosed = true;
          if (byId.size) emit();
        }
        // sticky: don't blank cards on a reconnect's EOSE-before-events; genuine removals come via the delete path
      });
    },
    // ── serving: services, per-service rotas, rosters, events the church publishes ──
    // ── PLANNING DOCUMENTS of ONE group (2026-11-30): the master documents behind the planning cards in that group's chat ──
    // Read through _subChurchAddr (which opens the sealed body under the church name key, honours a tombstone only from a church
    // voice, and keeps every copy through _churchVoice trust), then narrowed to THIS group. A document with no group (a steward-only
    // note) or another group's is never returned; a draft is held back from members. The relay gates the same documents on read
    // (canRead PLANNING_D), so this is the second wall, not the first.
    // CALLERS (rule 2): none in app/ yet — the chat card (PlanningCard) carries its own text; this is the engine for a reader that
    // wants the live document. Tested by a-planning-document-engine-roundtrip.
    subscribeGroupPlanningDocs(churchNpub, groupId, onDocs) {
      if (!groupId) {
        onDocs([]);
        return () => {
        };
      }
      return window.Fellowship._subChurchAddr(
        churchNpub,
        "trinityone/planning:",
        (c, id) => ({ id, groupId: c.groupId || "", title: c.title || "", subtitle: c.subtitle || "", text: c.text || "", draft: !!c.draft, created: c.created || 0 }),
        (docs) => onDocs(docs.filter((d) => !d._locked && d.groupId === groupId && !d.draft).sort((a, b) => (b.created || b.ts || 0) - (a.created || a.ts || 0)))
      );
    },
    subscribeChurchServices(churchNpub, cb) {
      return window.Fellowship._subChurchAddr(churchNpub, "trinityone/service:", (c, id) => ({ id, date: c.date, time: c.time, name: c.name, calendarHidden: !!c.calendarHidden, eventId: c.eventId || "" }), cb);
    },
    // The church's LICENSED Bible config (steward.src.js publishBibleApi): the cleartext list 'trinityone/bible-api' and the name-key-sealed
    // 'trinityone/bible-api-key'. cb({ provider, translations:[{id,providerBibleId,name,abbreviation?,default?}], key }) or cb(null) when the church
    // has no list. `key` is '' until the sealed key opens (name key not here yet) or when it names a different provider than the list. The caller
    // hands the key to Bible.setLicensed and must NOT put it in UI state. CALLERS (rule 2): app/app.jsx (one effect) only.
    subscribeChurchBibleApi(churchNpub, cb) {
      return window.Fellowship._subChurchAddr(
        churchNpub,
        "trinityone/bible-api",
        (c, id) => {
          if (id === "") return { translations: Array.isArray(c.translations) ? c.translations : [], provider: c.provider || "" };
          if (id === "-key") return { keys: c.keys && typeof c.keys === "object" ? c.keys : c.provider && c.key ? { [c.provider]: c.key } : {} };
          return { _other: true };
        },
        (docs) => {
          const list = docs.find((d) => d.id === "" && !d._locked && !d._other);
          if (!list) {
            cb(null);
            return;
          }
          const kd = docs.find((d) => d.id === "-key" && !d._locked && !d._other);
          const keysMap = kd && kd.keys ? kd.keys : {};
          const tr = list.translations.filter((t) => t && typeof t.id === "string" && t.id && typeof t.providerBibleId === "string" && t.providerBibleId).map((t) => ({ id: t.id, providerBibleId: t.providerBibleId, name: String(t.name || t.id), abbreviation: t.abbreviation ? String(t.abbreviation) : "", default: !!t.default, provider: String(t.provider || list.provider || "") }));
          cb({ translations: tr, keys: keysMap });
        }
      );
    },
    subscribeChurchRunsheets(churchNpub, cb) {
      return window.Fellowship._subChurchAddr(churchNpub, "trinityone/runsheet:", (c, id) => ({ service: id, items: Array.isArray(c.items) ? c.items : [] }), cb);
    },
    subscribeChurchRotas(churchNpub, cb) {
      return window.Fellowship._subChurchAddr(churchNpub, "trinityone/rota:", (c, id) => ({ service: id, published: !!c.published, assign: c.assign || {} }), cb);
    },
    // UNION of both lines: rosters keep `pods` (console pod-filter feature, from integration); events take the
    // calendar branch's richer mapper — imgPos/imgZoom (focal-point + zoom) and exceptions (move/skip one occurrence).
    subscribeChurchRosters(churchNpub, cb) {
      return window.Fellowship._subChurchAddr(churchNpub, "trinityone/roster:", (c, id) => ({ team: id, roles: c.roles || [], people: c.people || [], pods: c.pods || [], hidden: !!c.hidden }), cb);
    },
    subscribeChurchEvents(churchNpub, cb) {
      return window.Fellowship._subChurchAddr(churchNpub, "trinityone/event:", (c) => ({ date: c.date, time: c.time, title: c.title, where: c.where, blurb: c.blurb, accent: c.accent, image: c.image || "", imgPos: c.imgPos && typeof c.imgPos === "object" ? c.imgPos : null, imgZoom: typeof c.imgZoom === "number" && c.imgZoom > 1 ? c.imgZoom : 1, groupId: c.groupId || "", recur: c.recur || "", day: c.day, nth: c.nth || null, exceptions: _evExceptions(c.exceptions), noRsvp: !!c.noRsvp, serviceId: c.serviceId || "", until: c.until || "" }), cb);
    },
    // ── Meal trains / Care module (member side) ──
    // Read the church's Care config so the member app knows whether to show the Care card (and, for
    // 'team' visibility, that the church chose to keep needs to the care team). Church-signed → church-voice.
    subscribeMealsSettings(churchNpub, cb) {
      const pubk = toPub(churchNpub);
      const OFF = { enabled: false, visibility: "all", openedBy: "steward", adminGroupId: "" };
      if (!pubk) {
        cb({ ...OFF });
        return () => {
        };
      }
      let best = { ts: 0, doc: { ...OFF } };
      return _onChurchDocs(pubk, {
        want: [MEALS_SETTINGS_D],
        // replay only this slice of the hub (see _hubBufSet)
        onevent(e, d) {
          if (d !== MEALS_SETTINGS_D) return;
          if ((e.created_at || 0) <= best.ts) return;
          try {
            const c = JSON.parse(e.content || "{}");
            best = { ts: e.created_at || 0, doc: { enabled: !!c.enabled, visibility: c.visibility === "team" ? "team" : "all", openedBy: c.openedBy === "member" ? "member" : "steward", adminGroupId: String(c.adminGroupId || "") } };
            cb({ ...best.doc });
          } catch {
          }
        },
        oneose() {
          if (best.ts) cb({ ...best.doc });
        }
        // sticky: only emit on EOSE if we actually received settings — don't flip the card off on a reconnect's empty
      });
    },
    // ── Rota visibility (member side) ──
    // The church's choice of who may see the rota. Church-signed, and the RELAY is what enforces it — this
    // subscription only lets the app avoid offering a screen the relay will refuse to fill, and tell "your
    // church keeps this to the teams" apart from "nothing is published yet".
    //
    // Defaults to 'church' and stays there unless a document says otherwise, which matters twice over: every
    // church that existed before this setting has no such document and must not lose its rota, and a relay
    // that simply never serves the settings doc must not be able to blank the screen by silence.
    subscribeRotaSettings(churchNpub, cb) {
      const pubk = toPub(churchNpub);
      const OPEN = { visibility: "church" };
      if (!pubk) {
        cb({ ...OPEN });
        return () => {
        };
      }
      let best = { ts: 0, doc: { ...OPEN } };
      return _onChurchDocs(pubk, {
        want: [ROTA_SETTINGS_D],
        onevent(e, d) {
          if (d !== ROTA_SETTINGS_D) return;
          if ((e.created_at || 0) <= best.ts) return;
          try {
            const v = String((JSON.parse(e.content || "{}") || {}).visibility || "");
            best = { ts: e.created_at || 0, doc: { visibility: v === "team" || v === "stewards" ? v : "church" } };
            cb({ ...best.doc });
          } catch {
          }
        },
        oneose() {
          if (best.ts) cb({ ...best.doc });
        }
      });
    },
    // The church's steward-defined chat message tags (Testimony, Praise, …). cb([{ id, label, icon, accent }]).
    // Newest-wins; the relay write-gates the doc to the church/stewards, so trust what it serves. Sanitized on
    // read (allowlisted icon/accent, reserved ids dropped) so a hostile relay/forged doc can't inject anything.
    // cb(tags) with the church's configured tags, or cb(null) when the church has NO tags doc — the caller
    // then falls back to the built-in default (Prayer request), so a church that never touched tags still has it.
    subscribeMessageTags(churchNpub, cb) {
      const pubk = toPub(churchNpub);
      if (!pubk) {
        cb(null);
        return () => {
        };
      }
      let bestTs = 0;
      return _onChurchDocs(pubk, {
        onevent(e, d) {
          if (d !== MSGTAGS_D || (e.created_at || 0) <= bestTs) return;
          bestTs = e.created_at || 0;
          let tags = [];
          try {
            tags = _sanitizeMsgTags(JSON.parse(e.content || "{}").tags);
          } catch {
          }
          cb(tags);
        },
        oneose() {
          if (!bestTs) cb(null);
        }
        // no doc → signal "use the default", never leave the caller hanging
      });
    },
    // ── THE CHILDREN'S REGISTER, FOR SOMEBODY THE CHURCH HAS CLEARED TO WORK THE DOOR ──────────────────────
    // Slice 3 of reference/SCOPE-CHECKIN-SURFACES-2026-09-09.md, read half only. THE FIRST PRODUCT CALLER of
    // helperKeyFor and readCheckinHelperCopy: the whole chain existed and nothing in src/ or app/ consulted it.
    //
    // WHAT THIS IS NOT. It is not a gate. The relay serves a check-in record to a worker only when BOTH hold —
    // they are named in that session's envelope AND their clearance is live (gateway.mjs, canRead's CHECKIN_D
    // and CHECKINHELPER_D rules, and checkinPermitted() between them) — and both are enforced on the box. This
    // subscription cannot widen that and must not pretend to narrow it: everything below decides what a screen
    // can HONESTLY SAY about what arrived, and nothing below decides who may read anything.
    //
    // AND IT MUST NOT BLOCK. reference/DOMAIN.md, "Check-in supports a safeguarded church; it does not enforce
    // safeguarding": a lapsed clearance, a rota gap, a ratio outside policy — none may stop a child being
    // checked in. This is a read view, so the discipline is narrower and still real: it never refuses to show
    // what it can open, it never hides a register because a clearance has since lapsed, and it never reports an
    // absence as a fault.
    //
    // ── ROUTE BY THE RECORD'S OWN SESSION TAG, NEVER BY "ANY KEY I HOLD" ───────────────────────────────────
    // The red-team pass of 2026-09-10 found that exact fallback leaks a MORNING register to an EVENING helper:
    // trying each held key in turn opens whatever it happens to fit. So `checkinSessionOf(e.tags)` decides which
    // key is reached for — the cleartext tag, because the answer is needed before anything can be opened, and it
    // is the same tag the relay keys its own read rule on, so the box and the phone agree by construction — and
    // when we hold no key for THAT session nothing is tried at all.
    //
    // ── FOUR THINGS A WORKER'S PHONE CAN HONESTLY BE IN, AND THEY LOOK NOTHING ALIKE ───────────────────────
    // "Refused" and "served but unreadable" are different failures (both scope docs say so, in those words), so
    // the emitted shape distinguishes them rather than collapsing them into an empty list:
    //
    //   cleared:false, keys 0        — the church has not cleared this person. Nothing is served and nothing is
    //                                  shown; the screen does not exist. This is the state a parent persona
    //                                  hunted for on 2026-09-10 and correctly found nothing of.
    //   cleared:true,  keys 0        — cleared, and NO SESSION KEY HAS BEEN ISSUED. Nothing is wrong. Today this
    //                                  is the commonest state of all: `issueCheckinSessionKeys` runs only while
    //                                  an OWNER console is open, so a church whose console never opens has
    //                                  cleared helpers with no keys, for any Sunday, ever.
    //   foreign > 0                  — records arrived whose session tag names a session this phone holds NO key
    //                                  for. Counted, never opened, never listed. It is the honest form of "a key
    //                                  held, but this session is not one of them".
    //   unreadable > 0               — a record in a session we DO hold the key for whose ['ck'] copy is absent
    //                                  or will not open. Served ciphertext that will not open: the register is
    //                                  not empty and this phone cannot show it. Every record written before the
    //                                  double-lock landed, and every record written by a console that held no
    //                                  session key, is in this state — publishCheckin OMITS the copy rather than
    //                                  refusing to write, because nothing may block a check-in.
    //
    // ── WHY THE RAW EVENTS ARE KEPT AND RE-TRIED ───────────────────────────────────────────────────────────
    // The records and the envelopes RACE, and on a cold start the records usually win: the hub replays its
    // persisted corpus oldest-first before any envelope can be unwrapped. A reader that decided once, at arrival,
    // would report a whole register as unreadable for ever. So each record is remembered with its tags and
    // re-tried the moment a key for ITS session lands — which is the console's holding pen, whose one measured
    // defect (it stored only { content, ts } and lost the tags, so a retry could never find the ck copy) this
    // deliberately does not repeat. Re-tried per session, so a key arriving is O(that session), not O(corpus).
    //
    // ── WHAT THIS DOES NOT DO, on purpose ──────────────────────────────────────────────────────────────────
    //   • IT DOES NOT FILTER BY AUTHOR, and that is a known unfixed relay defect rather than a choice made here.
    //     Red-team F1 (2026-09-10): accept()'s CHECKIN_D helper clause binds a helper's write to the ['session']
    //     tag the WRITER chooses and never to the record the d-tag addresses, so a helper cleared for one Sunday
    //     can rewrite any record on any date — including its pickup code. Filtering to `_churchVoice` here would
    //     NOT fix it (it would hide legitimate helper-written records the relay permits) and would give the
    //     screen a boundary it must not claim to be. `_by` is carried on every row so the fix, when it comes,
    //     has somewhere to land. Newest-wins per address, as the console's own register does.
    //   • IT MAKES NO CLAIM FROM THE ABSENCE OF A TOMBSTONE. `removeCheckin` publishes a tombstone with no tags
    //     at all, so canRead's CHECKIN_D branch finds no ['session'] and no ['p'] and refuses it: a worker is
    //     never served the deletion of a record they can read. A tombstone from an author whose ordinary records
    //     we already trust is honoured if one ever arrives; "no tombstone" is not evidence a child is present.
    //   • THE LIVENESS BOOLEANS ARE COMPUTED AT EMIT TIME and do not re-fire on the clock alone, exactly as the
    //     console's do. The raw window travels with them so a screen can be honest about what it is reading.
    subscribeCheckinRegister(churchNpub, cb) {
      const pubk = toPub(churchNpub);
      const EMPTY = { cleared: false, lapsed: false, notYet: false, withdrawn: false, from: null, until: null, lifetime: "", sessions: [], keysHeld: 0, unreadable: 0, foreign: 0, settled: false };
      if (!pubk) {
        cb({ ...EMPTY });
        return () => {
        };
      }
      const me = String(pub || "").toLowerCase();
      if (!me || !sk) {
        cb({ ...EMPTY });
        return () => {
        };
      }
      let perm = null;
      let permTomb = false;
      let permTs = 0;
      let purged = false;
      const grants = /* @__PURE__ */ new Map();
      const keys = /* @__PURE__ */ new Map();
      const recs = /* @__PURE__ */ new Map();
      const arrivals = /* @__PURE__ */ new Map();
      const rows = /* @__PURE__ */ new Map();
      let eosed = false;
      const openRec = (id, r) => {
        if (!r.sid) return "unreadable";
        const keyHex = keys.get(r.sid) || "";
        if (!keyHex) return "foreign";
        const obj = readCheckinHelperCopy(r.tags, keyHex, (ct, k) => decrypt(ct, _unhex(k)));
        if (!obj) return "unreadable";
        const _str = (v) => typeof v === "string" ? v : typeof v === "number" && Number.isFinite(v) ? String(v) : "";
        const _when = (v) => typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && /^\d{1,12}$/.test(v) ? Number(v) : void 0;
        rows.set(id, {
          ...obj,
          id,
          session: r.sid,
          ts: r.ts,
          _by: r.by,
          childName: _str(obj.childName),
          code: _str(obj.code),
          in: _when(obj.in),
          out: _when(obj.out),
          // slice C: a RELEASE record carries `rel` (the check-in it collects) and `manual` (by hand, no code).
          // Typed here for the same reason as the rest — a hostile body must not reach a row as an object.
          rel: _str(obj.rel),
          manual: obj.manual === true,
          // STEP 2: the guardians this record names, normalised by the SAME shared function the writers seal
          // by, so the checkout the worker writes from this row can carry the parent's ['p'] tag and their
          // ['gk'] copy. Typed here with everything else — a sealed body is a helper's to write (F-B), so
          // `guardians: {…}` must reach neither a tag nor a cipher.
          guardians: checkinGuardianPubs(obj)
        });
        return "ok";
      };
      const emit = _coalesce(() => {
        const at = Math.floor(Date.now() / 1e3);
        const live = permissionAdmits(perm, at);
        let unreadable = 0, foreign = 0;
        const bySession = /* @__PURE__ */ new Map();
        const releaseByRel = /* @__PURE__ */ new Map();
        for (const [id, r] of recs) {
          const state = rows.has(id) ? "ok" : openRec(id, r);
          if (state === "foreign") {
            foreign++;
            continue;
          }
          if (state === "unreadable") {
            unreadable++;
            continue;
          }
          const row = rows.get(id);
          const relId = (r.tags.find((t) => t[0] === "rel") || [])[1] || "";
          if (relId) {
            const key = r.sid + "|" + relId;
            const prev = releaseByRel.get(key);
            if (!prev || (row.ts || 0) >= (prev.ts || 0)) releaseByRel.set(key, { out: row.out, manual: row.manual, by: row._by, ts: row.ts });
            continue;
          }
          if (!bySession.has(r.sid)) bySession.set(r.sid, []);
          bySession.get(r.sid).push(row);
        }
        const heldSids = [...keys.keys()];
        const clash = roomCodesCollide(heldSids);
        const sessions = heldSids.map((sid) => {
          const g = grants.get(sid);
          const checkedFor = /* @__PURE__ */ new Map();
          for (const [, r] of recs) {
            if (r.sid !== sid) continue;
            if ((r.tags.find((t) => t[0] === "rel") || [])[1]) continue;
            for (const t of r.tags) if (t[0] === "p" && t[1]) checkedFor.set(String(t[1]).toLowerCase(), (checkedFor.get(String(t[1]).toLowerCase()) || 0) + 1);
          }
          return {
            session: sid,
            roomCode: roomCode(sid),
            roomClash: clash.has(sid),
            // THE ARRIVALS QUEUE. `name` is resolved from the same `profiles` map every other screen in this
            // app resolves a pubkey through, and is '' when this phone has not opened that member's sealed
            // name yet -- which the screen must say honestly rather than paper over, because the name is what
            // the worker confirms the child-to-parent pairing against.
            arrivals: [...arrivals.values()].filter((a) => a.session === sid).map((a) => ({
              pub: a.pub,
              name: String((profiles[a.pub] || {}).name || ""),
              at: a.at,
              checkedIn: checkedFor.get(a.pub) || 0
            })).sort((x, y) => (x.at || 0) - (y.at || 0)),
            from: g ? g.grant.from : null,
            until: g ? g.grant.until : null,
            helpers: g ? g.grant.pubs.length : 0,
            // FOLD A RELEASE ONTO ITS CHILD ROW — a new object, never mutating the `rows` memo. A collected
            // child keeps their row (so the register stays a legible record of who was in the room) and gains
            // `out` / `manual` / `releasedBy`.
            //
            // ⚠ A RELEASE DOCUMENT IS A COLLECTION, so `out` is truthy whatever its body says: the release's
            // own time when usable, else whatever the record carried, else the RELEASE EVENT'S created_at.
            // This was `rel.out != null ? rel.out : r0.out`, which on a release carrying `out: 0`, `false` or
            // no `out` fell back to `null` and painted a RELEASED CHILD AS STILL IN THE ROOM. Corrected
            // 2026-09-12 at all three folds at once (this one, subscribeMyChildrenCheckins below, and
            // subscribeCheckins in src/steward.src.js) so the worker's register, the parent's screen and the
            // console cannot disagree about whether a child has left.
            rows: (bySession.get(sid) || []).map((r0) => {
              const rel = releaseByRel.get(sid + "|" + r0.id);
              return rel ? { ...r0, out: rel.out || r0.out || rel.ts, manual: !!rel.manual, releasedBy: rel.by } : r0;
            }).sort((a, b) => String(a.childName || "").localeCompare(String(b.childName || "")) || (a.ts || 0) - (b.ts || 0))
          };
        }).sort((a, b) => (a.from || 0) - (b.from || 0));
        cb({
          cleared: live,
          // A CLEARANCE THAT EXISTS AND IS NOT LIVE, told apart from one that was never granted — AND ENDED TOLD
          // APART FROM NOT STARTED YET. DOMAIN.md: say a key has expired, do not lock somebody out of a room
          // mid-session, so a phone still holding a key goes on showing the register and says plainly that the
          // clearance has ended.
          //
          // ⚠ THE THIRD STATE IS NOT DECORATION. The console shipped this as a BINARY on 2026-09-10 —
          // `{r.live ? runsTo(r) : 'Ended ' + fmtD(r.until)}` — and a churchwarden sim clearing a helper for
          // NEXT SUNDAY, which is the likeliest thing a warden ever does, was told four times over that the
          // clearance had already ENDED. A window entirely in the future is not live and has not ended.
          lapsed: !!perm && !live && perm.until != null && at > perm.until,
          notYet: !!perm && !live && Number.isFinite(perm.from) && at < perm.from,
          // WITHDRAWN, TOLD APART FROM NEVER CLEARED. Measured on the Oppo, 2026-09-11 (device finding D3): the
          // church withdrew a helper's clearance, the relay refused her everything from that moment — and the
          // phone, which had the register already, went on showing it through a resume AND a cold start with
          // no line saying anything had changed. The tombstone DID arrive (perm went to null); the screen just
          // had no word for it. A TOMBSTONE for me is a withdrawal; nothing else is — not the cold-start race
          // where nothing has arrived yet, and not a clearance body this parser refuses (the 2026-09-11 audit
          // showed relay/app version skew would otherwise read as "your church withdrew your clearance").
          withdrawn: !perm && permTomb,
          from: perm ? perm.from : null,
          until: perm ? perm.until == null ? null : perm.until : null,
          lifetime: perm ? String(perm.lifetime || "") : "",
          sessions,
          keysHeld: keys.size,
          unreadable,
          foreign,
          settled: eosed
        });
      });
      const onNames = () => {
        try {
          emit();
        } catch (err) {
        }
      };
      try {
        window.addEventListener("trinity-profiles", onNames);
      } catch (err) {
      }
      const offDocs = _onChurchDocs(pubk, {
        emit,
        // so the hub can cancel a queued emit when this handler tears down
        want: [CHECKINPERM_D, CHECKINHELPER_D, CHECKIN_D, CHECKINARRIVAL_D],
        // replay only these four slices (see _hubBufSet)
        onevent(e, d) {
          if (d.startsWith(CHECKINPERM_D)) {
            if (String(d.slice(CHECKINPERM_D.length) || "").toLowerCase() !== me) return;
            if ((e.created_at || 0) < permTs) return;
            permTs = e.created_at || 0;
            if (e.tags.some((t) => t[0] === "deleted") || !e.content) {
              perm = null;
              permTomb = true;
              grants.clear();
              keys.clear();
              _ckMemKeyClear(pubk);
              recs.clear();
              rows.clear();
              arrivals.clear();
              _hubDropSlices(pubk, [CHECKINHELPER_D, CHECKIN_D, CHECKINARRIVAL_D]);
              purged = true;
              emit();
              return;
            }
            permTomb = false;
            perm = readCheckinPermission(e.content);
            if (perm && purged) {
              purged = false;
              setTimeout(() => {
                const hub = _docsHubs.get(pubk);
                if (hub) {
                  hub.since = 0;
                  hub.fullAt = 0;
                }
                try {
                  refetchChurchDocs();
                } catch (err) {
                }
              }, 0);
            }
            emit();
            return;
          }
          if (d.startsWith(CHECKINHELPER_D)) {
            const sid = d.slice(CHECKINHELPER_D.length);
            if (!sid || e.pubkey !== pubk) return;
            const held = grants.get(sid);
            if (held && (held.ts || 0) > (e.created_at || 0)) return;
            if (e.tags.some((t) => t[0] === "deleted") || !e.content) {
              grants.delete(sid);
              keys.delete(sid);
              _ckMemKeyDel(pubk, sid);
              emit();
              return;
            }
            const grant = readHelperGrant(e.content);
            if (!grant || grant.session !== sid) return;
            grants.set(sid, { grant, ts: e.created_at || 0 });
            const at = Math.floor(Date.now() / 1e3);
            let k = "";
            try {
              k = helperKeyFor(grant, me, at, (ct) => decrypt(ct, getConversationKey(sk, e.pubkey)));
            } catch (err) {
              k = "";
            }
            if (k) {
              keys.set(sid, k);
              _ckMemKeySet(pubk, sid, k);
            } else {
              keys.delete(sid);
              _ckMemKeyDel(pubk, sid);
            }
            emit();
            return;
          }
          if (d.startsWith(CHECKINARRIVAL_D)) {
            const rest = d.slice(CHECKINARRIVAL_D.length);
            const cut = rest.lastIndexOf(":");
            const sid = cut > 0 ? rest.slice(0, cut) : "";
            const who = cut > 0 ? rest.slice(cut + 1).toLowerCase() : "";
            if (!sid || !/^[0-9a-f]{64}$/.test(who) || who !== String(e.pubkey || "").toLowerCase()) return;
            if (checkinSessionOf(e.tags) !== sid) return;
            const key = sid + "|" + who;
            const held = arrivals.get(key);
            if (held && (held.ts || 0) > (e.created_at || 0)) return;
            if (e.tags.some((t) => t[0] === "deleted") || !e.content) {
              arrivals.delete(key);
              emit();
              return;
            }
            arrivals.set(key, { pub: who, session: sid, at: e.created_at || 0, ts: e.created_at || 0 });
            emit();
            return;
          }
          if (d.startsWith(CHECKIN_D)) {
            const id = d.slice(CHECKIN_D.length);
            if (!id) return;
            const held = recs.get(id);
            if (held && (held.ts || 0) > (e.created_at || 0)) return;
            if (e.tags.some((t) => t[0] === "deleted") || !e.content) {
              if (_churchVoice(pubk, { _by: e.pubkey })) {
                recs.delete(id);
                rows.delete(id);
                emit();
              }
              return;
            }
            rows.delete(id);
            recs.set(id, { sid: checkinSessionOf(e.tags), tags: e.tags, ts: e.created_at || 0, by: e.pubkey });
            openRec(id, recs.get(id));
            emit();
            return;
          }
        },
        onroster() {
          emit();
        },
        // a roster arriving changes which tombstones are honoured
        // NOT STICKY, and this one is deliberately unlike its siblings. Elsewhere an EOSE with nothing to show
        // is swallowed so a reconnect cannot blank a card. Here the empty answer IS the answer a worker needs —
        // "you are cleared and no key has reached this phone" is the state to report, and holding it back would
        // leave the screen on a loading state that never resolves.
        oneose() {
          eosed = true;
          emit();
        }
      });
      return () => {
        try {
          window.removeEventListener("trinity-profiles", onNames);
        } catch (err) {
        }
        offDocs();
      };
    },
    // ── WHAT THIS PHONE'S OWNER HAS TOLD IT ABOUT THEIR OWN FAMILY ───────────────────────────────────────────
    // §3b. All of it is localStorage and NOTHING HERE PUBLISHES: no relay call, no event, no document, no
    // outbox entry. The church is never told that a member brings children, and never told their names. That
    // is not a nicety — it is why this slice needs no new read gate, no new prefix and no new sealing, and it
    // is asserted on the TRANSPORT (a publishing proxy that throws) rather than by reading a screen.
    //
    // The five below are the whole surface. `arrivalSessionNow` and `parseArrivalQR` are the pure module
    // functions above, exposed by reference so the worker's screen and the parent's screen read ONE definition
    // of the payload — two would drift, and the drift would show as a name the parent could not have typed.
    arrivalSessionNow,
    parseArrivalQR,
    // DOES THIS MEMBER BRING CHILDREN TO THIS CHURCH? Default NO, so a congregation that has nothing to do
    // with children's work is offered nothing — the "no dead ends" finding from the parent persona of
    // 2026-09-10, which found the ABSENCE of check-in correct.
    bringsChildren(churchNpub) {
      const slot = _kidSlot(BRINGKIDS_KEY, toPub(churchNpub));
      if (!slot) return false;
      try {
        return localStorage.getItem(slot) === "1";
      } catch (e) {
        return false;
      }
    },
    setBringsChildren(churchNpub, on) {
      const slot = _kidSlot(BRINGKIDS_KEY, toPub(churchNpub));
      if (!slot || !_mayCache()) return false;
      try {
        localStorage.setItem(slot, on ? "1" : "0");
      } catch (e) {
        return false;
      }
      _kidsChanged();
      return !!on;
    },
    // ── DID I ALREADY SAY WE ARE HERE? ──────────────────────────────────────────────────────────────────────
    // The outcome of the LAST arrival this phone wrote, so that leaving the Today screen does not throw it
    // away. It was React state alone, which meant: tap "We're here", look at any other tab, come back — and
    // the square was gone and the button offered again over an arrival ALREADY ON THE WORKER'S SCREEN. Tap
    // again on a flaky socket and the card says "that was turned away, take them to the desk" about a
    // check-in the worker is looking at. `app.jsx` renders one screen at a time, so leaving Today unmounts
    // everything it was remembering. The fold was fixed on 2026-09-12; this is the same harm through the tab
    // and through an app restart.
    //
    // ⚠ THIS IS A MIRROR, NOT THE STATE ITSELF, AND THE DIFFERENCE IS A DOOR. The first design deleted the
    // React state and read from here instead — which means a storage that is full or refused leaves the
    // parent with NO SQUARE AT THE MOMENT OF THE TAP, not merely after a tab switch. This origin is already
    // documented shedding avatars at the browser's ~5MB limit for a church of ~500, which is exactly the
    // church that has a children's ministry. So the card keeps its own state and this is written alongside:
    // if it fails, nothing is worse than before it existed.
    //
    // ⚠ ONE RECORD PER (church, member), OVERWRITTEN BY THE NEXT SESSION. Not a key per session — that grows
    // without bound against the same 5MB, and a parent needs exactly one answer: "the last thing I said, and
    // which service I said it for". The reader hands back the session so the caller can refuse a stale one,
    // the same rule `landed` and `inARoom` both apply.
    //
    // `_kidSlot` is the same per-member slot `bringsChildren` and `myChildNames` use. A church-only key would
    // hand one member's landed arrival to the next identity on a shared phone.
    arrivalOutcome(churchNpub) {
      const slot = _kidSlot(ARRIVEDAT_KEY, toPub(churchNpub));
      if (!slot) return null;
      try {
        const o = JSON.parse(localStorage.getItem(slot) || "null");
        if (!o || typeof o !== "object" || typeof o.session !== "string" || !o.session) return null;
        return { session: o.session, ok: !!o.ok, reason: String(o.reason || ""), at: Number(o.at) || 0 };
      } catch (e) {
        return null;
      }
    },
    setArrivalOutcome(churchNpub, session, res) {
      const slot = _kidSlot(ARRIVEDAT_KEY, toPub(churchNpub));
      const sid = String(session || "");
      if (!slot || !sid || !_mayCache()) return false;
      try {
        localStorage.setItem(slot, JSON.stringify({
          session: sid,
          ok: !!(res && res.ok),
          reason: String(res && res.reason || ""),
          at: Math.floor(Date.now() / 1e3)
        }));
      } catch (e) {
        return false;
      }
      return true;
    },
    // THE NAMES. Returned normalised, so a caller can never be handed something it could not render.
    myChildNames(churchNpub) {
      const slot = _kidSlot(MYKIDNAMES_KEY, toPub(churchNpub));
      if (!slot) return [];
      try {
        return _kidNames(JSON.parse(localStorage.getItem(slot) || "[]"));
      } catch (e) {
        return [];
      }
    },
    setMyChildNames(churchNpub, names) {
      const slot = _kidSlot(MYKIDNAMES_KEY, toPub(churchNpub));
      const clean4 = _kidNames(names);
      if (!slot || !_mayCache()) return clean4;
      try {
        localStorage.setItem(slot, JSON.stringify(clean4));
      } catch (e) {
      }
      _kidsChanged();
      return clean4;
    },
    // THE QR ITSELF — built from this phone's own pubkey and this phone's own list. '' when there is nothing to
    // show (no key, no names), and the screen then offers the desk instead of a square that means nothing.
    arrivalQR(churchNpub) {
      return buildArrivalQR(_mePub(), window.Fellowship.myChildNames(churchNpub));
    },
    // ── A PARENT SAYS "WE ARE HERE" ──────────────────────────────────────────────────────────────────────────
    // STEP 1 of the parent surface. reference/DESIGN-CHECKIN-IN-THE-MEMBER-APP-2026-09-09.md section 3: a
    // parent announces themselves at the door of the children's room, and the WORKER turns that into the
    // register row.
    //
    // WHY THIS IS NOT A CHECK-IN, and the whole reason the document exists. Design section 7, the owner: "most
    // children getting checked in will not have a phone." So in the ordinary case nothing at the relay links a
    // parent to a child -- `guardianOfIn` is keyed on the CHILD's pubkey, and `guardians:` is owner-only and is
    // never served to an ordinary member. A parent-authored `checkin:` row would therefore have had no
    // authority to be checked against and would have reduced to "ANY MEMBER MAY INVENT A CHILD AND A PICKUP
    // CODE" -- the hole F-B (90c4bf5) closed. Forging an arrival buys a spurious line on a worker's screen, the
    // same data-quality nuisance the printed room code already knowingly accepts. Forging a register row buys a
    // child.
    //
    // IT CARRIES NO KEY MATERIAL AND NO CHILD'S NAME. The body is sealed to the author's OWN key -- non-empty
    // (an empty content is the tombstone convention; see writeCheckin's sentinel for what that cost once) and
    // opaque to every reader including the worker, who never opens it and does not need to. The document's only
    // job is to deliver the parent's pubkey provably, and the signature has already done that. The worker types
    // the child's name at the desk exactly as she does today.
    //
    // ⚠ IT HAS A PRODUCT CALLER FROM 2026-09-12, AND UNTIL THEN IT HAD NONE. `ctx.checkinArrive` in
    // app/app.jsx, called by WereHereSection in app/screens-today.jsx — §3b of
    // reference/PLAN-CHECKIN-NO-TYPING-2026-09-11.md. The comment that stood here said "NOTHING IN app/ CALLS
    // THIS YET" and named the reason: reading a record back needed a guardian-sealed copy that did not exist.
    // That copy shipped, and §3b then removed the rest of the obstacle by carrying the children's names
    // OPTICALLY, in a QR, so nothing new has to be published or sealed for the parent's surface to exist.
    // Corrected rather than deleted, so the next reader learns the constraint moved and when.
    // The screen is scripts/a-parent-shows-a-code-instead-of-typing.test.mjs.
    //
    // IT FAILS LOUD, NEVER OPTIMISTICALLY (design section 8). _publishAny THROWS unless a relay accepted the
    // write, so a refusal (not a member, a closed session, somebody else's address) and a mid-service outage
    // both land here as { ok:false } -- the parent is told to see the desk rather than believing they are
    // expected in a room that has never heard of them.
    //
    // Returns { ok:true, id } or { ok:false, reason }.
    async writeArrival(churchNpub, rec) {
      const cp = toPub(churchNpub);
      if (!cp || !sk || !pub) return { ok: false, reason: "no-identity" };
      const _me = _sgMine(cp);
      if (_me && _me.isMinor) return { ok: false, reason: "minor" };
      const sid = String((rec || {}).session || "").trim();
      if (!sid) return { ok: false, reason: "no-session" };
      const d = CHECKINARRIVAL_D + sid + ":" + pub;
      let body;
      try {
        body = encrypt(JSON.stringify({ at: Math.floor(Date.now() / 1e3) }), getConversationKey(sk, pub));
      } catch (e) {
        return { ok: false, reason: "seal-failed" };
      }
      const evt = finalizeEvent2({
        kind: 30078,
        created_at: Math.floor(Date.now() / 1e3),
        tags: [["d", d], ["t", NET], ["church", cp], ["session", sid]],
        content: body
      }, sk);
      try {
        await _publishAny(publishSetFor(cp), evt);
      } catch (e) {
        return {
          ok: false,
          reason: _pubReason(e),
          message: String(e && e.message || e),
          id: d
        };
      }
      return { ok: true, id: d };
    },
    // ── A WORKER CHECKS A CHILD IN, FROM HER OWN PHONE ───────────────────────────────────────────────────────
    // slice B of reference/SCOPE-CHECKIN-MEMBER-ACTIONS-2026-09-11.md. The write half of slice 3: a cleared,
    // in-window worker adds a named child to the register. §7 of the design: most children have no phone, so the
    // child is NAMED here (typed at the desk) and has no account.
    //
    // KNOT 1 — ONLY THE ['ck'] COPY. She holds the SESSION key (unwrapped from her envelope slot, kept in
    // _ckMemberKeys by the reader) and NOT the safeguarding ring key, so she seals ONLY the ck copy and leaves
    // `content` empty. The safeguarding ring still reads her record: the ring stewards are KEEPERS of this
    // session's envelope, so they hold the session key and open her ck copy through it (the console's
    // encSubscribe falls back to it, gateway serves it). She writes no ring copy because she cannot make one.
    //
    // THE ['p'] GUARDIAN TAG COMES FROM A SIGNED ARRIVAL, OR IT DOES NOT COME AT ALL. 2026-09-11, step 1 of the
    // parent surface. The console names guardians from the church's guardian map; a WORKER's phone does not hold
    // that map and must not gain it (the relay withholds minors:/guardians: from ordinary members, on purpose).
    // So this writer NEVER GUESSES A GUARDIAN. `rec.guardian` is only ever the pubkey the WORKER CONFIRMED off an
    // arrival on her screen — a document the relay admitted only from that pubkey's own address, so the link
    // between the tag and the person is a signature and not an inference. Absent or malformed, the record is
    // written with no guardian link at all, exactly as it was before today: DOMAIN.md and design §10, nothing in
    // this feature blocks a child reaching the room, and "the family has no app" is the ordinary Sunday.
    //
    // WHAT THE TAG BUYS AND WHAT IT DOES NOT. canRead's CHECKIN_D branch serves a p-tagged pubkey the record, so
    // the named guardian is handed CIPHERTEXT they cannot open — there is no guardian-sealed copy, which is
    // STEP 2 and deliberately not built here (a `gk` written with no reader is an engine nobody consults). That
    // delivery is not new: a console-written record has carried p-tags since the feature shipped.
    //
    // IT FAILS LOUD, NEVER OPTIMISTICALLY (design §8). No session key held → her turn is not on, or no envelope
    // has reached this phone: she is not a writer the relay would admit, so this returns { ok:false } at once
    // rather than pretending. And _publishAny THROWS unless a relay actually accepted the write — a relay
    // refusal (not a helper, out of window) and a mid-session outage both land here as { ok:false }, so the
    // screen tells her it did not work and to see the desk, rather than showing a child as checked in when the
    // room does not. This is NOT "blocking a check-in": a worker with a live key is never refused by us; a
    // phone with no key has no cryptographic means to write a readable record in the first place.
    //
    // Returns { ok:true, id } or { ok:false, reason }.
    async writeCheckin(churchNpub, rec) {
      const cp = toPub(churchNpub);
      if (!cp || !sk || !pub) return { ok: false, reason: "no-identity" };
      const o = rec || {};
      const sid = String(o.session || "").trim();
      if (!sid) return { ok: false, reason: "no-session" };
      const keyHex = _ckMemKeyGet(cp, sid);
      if (!/^[0-9a-f]{64}$/.test(keyHex)) return { ok: false, reason: "no-key" };
      const childName = String(o.childName || "").replace(/\s+/g, " ").trim().slice(0, 80);
      if (!childName) return { ok: false, reason: "no-name" };
      const guardian = typeof o.guardian === "string" && /^[0-9a-f]{64}$/.test(o.guardian.toLowerCase()) ? o.guardian.toLowerCase() : "";
      const id = "ci" + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
      const body = {
        id,
        child: "",
        childName,
        date: String(o.date || "") || _todayISO(),
        in: Math.floor(Date.now() / 1e3),
        out: null,
        code: String(o.code || "").trim(),
        room: String(o.room || "").trim(),
        note: String(o.note || "").trim(),
        session: sid,
        guardians: guardian ? [guardian] : []
      };
      const gks = checkinGuardianCopies(body, (plain, gp) => encrypt(plain, getConversationKey(sk, gp)));
      let ck, sentinel;
      try {
        ck = encrypt(JSON.stringify(body), _unhex(keyHex));
        sentinel = encrypt(JSON.stringify({ enc: 2 }), _unhex(keyHex));
      } catch (e) {
        return { ok: false, reason: "seal-failed" };
      }
      const evt = finalizeEvent2({
        kind: 30078,
        created_at: Math.floor(Date.now() / 1e3),
        tags: [
          ["d", CHECKIN_D + id],
          ["t", NET],
          ["church", cp],
          ["session", sid],
          ["enc", "2"],
          // EXACTLY THE ONE PUBKEY THE SIGNED ARRIVAL DELIVERED, and never a second. A list here would be a
          // guess about a family, and a guess is what this writer has no map to make.
          ...guardian ? [["p", guardian]] : [],
          ["ck", ck],
          ...gks
        ],
        content: sentinel
      }, sk);
      try {
        await _publishAny(publishSetFor(cp), evt);
      } catch (e) {
        return { ok: false, reason: _pubReason(e), message: String(e && e.message || e) };
      }
      return { ok: true, id };
    },
    // ── A WORKER RELEASES A CHILD — CHECKOUT AND MANUAL RELEASE ───────────────────────────────────────────────
    // slice C / KNOT 2 of reference/SCOPE-CHECKIN-MEMBER-ACTIONS-2026-09-11.md. A checkout must NOT rewrite the
    // check-in record: F-B refuses a helper writing at an address the church already holds one at, and a child
    // checked in by the console lives at a church-held address. So a release is its OWN document — a fresh
    // `checkin:<newId>` carrying a cleartext ['rel', <checkinId>] tag — authored by the helper, admitted by the
    // SAME already-audited CHECKIN_D helper gate (fresh address → F-B and F1 both pass), and folded onto the
    // check-in row by the reader when their SESSION tags match.
    //
    // THE CODE MATCH HAPPENS ON THE SCREEN, NOT HERE. The relay holds no keys, so it cannot compare a code; the
    // worker's phone holds the record's ck copy and compares `rec.code` there (KidsRow), and a failed match is
    // LOUD and writes nothing (§6 rule 5). This function is the WRITE that follows a match, or a MANUAL release
    // (`manual:true`) for a dead phone / a grandparent — recorded distinctly so a register that omits it is not
    // incomplete, NOT because we suspect the helper (§7 / §10).
    //
    // Returns { ok:true, id } or { ok:false, reason }.
    async releaseCheckin(churchNpub, rec) {
      const cp = toPub(churchNpub);
      if (!cp || !sk || !pub) return { ok: false, reason: "no-identity" };
      const o = rec || {};
      const sid = String(o.session || "").trim();
      const rel = String(o.rel || "").trim();
      if (!sid) return { ok: false, reason: "no-session" };
      if (!rel) return { ok: false, reason: "no-rel" };
      const keyHex = _ckMemKeyGet(cp, sid);
      if (!/^[0-9a-f]{64}$/.test(keyHex)) return { ok: false, reason: "no-key" };
      const id = "cr" + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
      const gpubs = checkinGuardianPubs(o);
      const body = { id, rel, session: sid, out: Math.floor(Date.now() / 1e3), manual: o.manual === true, by: pub, guardians: gpubs };
      const gks = checkinGuardianCopies(body, (plain, gp) => encrypt(plain, getConversationKey(sk, gp)));
      let ck, sentinel;
      try {
        ck = encrypt(JSON.stringify(body), _unhex(keyHex));
        sentinel = encrypt(JSON.stringify({ enc: 2 }), _unhex(keyHex));
      } catch (e) {
        return { ok: false, reason: "seal-failed" };
      }
      const evt = finalizeEvent2({
        kind: 30078,
        created_at: Math.floor(Date.now() / 1e3),
        tags: [
          ["d", CHECKIN_D + id],
          ["t", NET],
          ["church", cp],
          ["session", sid],
          ["rel", rel],
          ["enc", "2"],
          ...gpubs.map((h) => ["p", h]),
          ["ck", ck],
          ...gks
        ],
        content: sentinel
      }, sk);
      try {
        await _publishAny(publishSetFor(cp), evt);
      } catch (e) {
        return { ok: false, reason: _pubReason(e), message: String(e && e.message || e) };
      }
      return { ok: true, id };
    },
    // ── MY OWN CHILDREN, AT TODAY'S SESSION — THE PARENT'S SIDE ────────────────────────────────────────────
    // STEP 2 of the parent surface. reference/DESIGN-CHECKIN-IN-THE-MEMBER-APP-2026-09-09.md §2 ("parents get
    // check-in for their own children only, with no new key at all") and §4 ("the parent shows the code from
    // their phone; the worker checks it matches"). The owner's constraint, in his words: *"parents don't have
    // any records surfaced to them… the code must still be shown as we designed."*
    //
    // ── WHAT THIS IS, AND THE FOUR THINGS IT IS NOT ────────────────────────────────────────────────────────
    // It is ONE thing: the children a parent's own key can prove are theirs, with the pickup code the worker
    // will ask for. It is NOT a register — there is no list of the room, no other family, no roll, and nothing
    // here can widen into one, because the only records it ever renders are the ones a ciphertext SEALED TO
    // THIS PHONE'S OWN KEY opened. It is NOT a gate: the relay decided who is served what long before this ran
    // (canRead's CHECKIN_D branch, unchanged, serves a ['p']-tagged guardian). It is NOT a writer: a parent
    // never authors a `checkin:` record (that is what `writeArrival` exists for) and there is deliberately NO
    // release control anywhere on this path — a parent checking their own child out would route straight round
    // the pickup code, which is the one thing the code is for. And it is NOT a claim about absence: see the
    // tombstone note below.
    //
    // ── TWO CONDITIONS, BOTH REQUIRED, AND THE SECOND IS THE CRYPTOGRAPHIC ONE ─────────────────────────────
    //   1. the record ['p']-tags ME — read from the CLEARTEXT tag, so it costs no key and it is the same field
    //      the relay's own read rule keys on; and
    //   2. one of its ['gk'] copies opens with MY OWN secret against the record's AUTHOR.
    // The p-tag makes the phone agree with the box about which records are about my family, so a record reaching
    // me down canRead's OTHER two routes — an in-window helper of the session, or a `guardianOfIn` parent of a
    // pubkey the record names — is never rendered here as one of mine. The gk is the cryptographic half: only a
    // ciphertext sealed to my key opens at all.
    //
    // ⚠ AND HERE IS WHAT THE CONJUNCTION DOES NOT BUY, corrected 2026-09-11 after an audit refuted the claim
    // that stood here. It said requiring the p-tag defeated a hostile in-window helper (red-team F1), on the
    // reasoning that "she has to name me there too". SHE CAN: she writes both fields. A helper the relay admits
    // under accept()'s CHECKIN_D branch can write a record at a fresh address, ['p']-tag any member, and seal a
    // ['gk'] to them — and that member's phone renders a child who does not exist, with a code that releases
    // nobody.
    //
    // THIS READER DOES NOT FILTER BY AUTHOR, and that is the SAME known relay defect subscribeCheckinRegister
    // records above, not a new one and not a choice made here. Filtering to `_churchVoice` would hide every
    // WORKER-WRITTEN record — which is the ordinary path, since a worker's phone is what turns an arrival into
    // a row — and this phone cannot tell a cleared helper from any other member, because it holds no envelope
    // and no roster. `_by` is carried on every row so the fix, when the relay gets one, has somewhere to land.
    //
    // WHAT IT IS WORTH, stated rather than glossed: forging one buys a spurious line on a parent's screen —
    // the same data-quality nuisance the printed room code and the arrival queue already knowingly accept. It
    // does not buy a child: the code is compared at the door against the WORKER's copy of the register, and a
    // child who was never checked in has no row there. And a false "collected" needs the release's ['session']
    // tag to equal the check-in's, which means an in-window helper OF THAT SESSION — who can check that child
    // out for real, so it is not an escalation.
    //
    // ── EVERY `gk`, NOT THE FIRST ──────────────────────────────────────────────────────────────────────────
    // `readCheckinGuardianCopy` iterates. A child with two parents carries two copies, and taking the first
    // hands the mother's ciphertext to the father: she reads the code and he reads nothing, which looks exactly
    // like "the app is broken for me". The rule and its contrast with the ['ck'] reader are written up in
    // scripts/checkin-role-source.mjs.
    //
    // ── "COLLECTED" ARRIVES AS A DOCUMENT, NEVER AS AN ABSENCE ─────────────────────────────────────────────
    // A guardian is never served a tombstone (`removeCheckin` publishes no tags at all, so canRead finds no
    // ['session'] and no ['p'] and refuses it). So a parent's screen CANNOT learn "collected" from a record
    // going away, and must learn it from a RELEASE it can read — its own gk copy on the release document,
    // routed by the release's cleartext ['rel'] tag and folded only when the two SESSION tags agree (the same
    // structural guard the worker's register applies, so a release scoped to one session can never mark a
    // child collected in another). A console checkout is different and needs no fold: it rewrites the record
    // itself with `out` set, and the parent's copy of the rewrite carries it.
    //
    // ── AND A WINDOW, WHICH IS LOAD-BEARING RATHER THAN TIDINESS ───────────────────────────────────────────
    // Because no tombstone ever arrives, a record with nothing to fold onto it would sit on a parent's screen
    // saying a child is in a room, for ever — three Sundays later included. So only TODAY'S records are shown.
    //
    // ⚠ ONE MEASURE, AND IT IS THE EVENT'S OWN created_at — NEVER THE SEALED BODY'S `in`. Corrected 2026-09-11
    // after an audit measured two faults in reading `in`:
    //   • IT IS UNBOUNDED IN THE FUTURE. A body carrying `in: now + 400 days` sat on a parent's screen at +0,
    //     +30, +200 and +399 days. The one thing between a stale record and "a child is in a room for ever" was
    //     itself a field a helper writes.
    //   • AND IT SILENTLY EMPTIED THE SCREEN. A record published NOW whose body said `in` was 17 hours ago —
    //     an ordinary console clock drift — vanished entirely, with `askAtDesk` at 0: indistinguishable from
    //     "no children here", which is the exact conflation the three states below exist to prevent.
    // `created_at` is the timestamp every reader in this app already routes by (newest-wins, the hub's cursor),
    // it is present whether or not the copy opened — so the shown and the counted branches now use the SAME
    // measure, which they did not — and it is the one thing about a record this reader was already trusting.
    //
    // AND IT IS SYMMETRIC. A record dated in the FUTURE is shown for one window from now and then ages out,
    // rather than for ever. It hides nothing a parent needs: the code they need is today's.
    //
    // ── AND THE STATE THAT HAS NO COPY AT ALL ──────────────────────────────────────────────────────────────
    // A walk-up at the desk, a dead phone, a record written before this shipped, a console that could not seal
    // — all produce a record that names me and that I cannot open. That is `askAtDesk`, counted separately and
    // never conflated with an empty screen: "served and unreadable" and "no children here" are different
    // things, and the screen has words for the first. It is emitted from the first event onward rather than
    // waiting for EOSE, because a parent standing at a door must not be shown a spinner that never resolves.
    //
    // cb({ children, askAtDesk, settled }).
    subscribeMyChildrenCheckins(churchNpub, cb) {
      const pubk = toPub(churchNpub);
      const EMPTY = { children: [], askAtDesk: 0, settled: false };
      if (!pubk) {
        cb({ ...EMPTY });
        return () => {
        };
      }
      const me = String(pub || "").toLowerCase();
      if (!me || !sk) {
        cb({ ...EMPTY });
        return () => {
        };
      }
      const recs = /* @__PURE__ */ new Map();
      const rows = /* @__PURE__ */ new Map();
      let eosed = false;
      const openRec = (id, r) => {
        if (!r.mine) return "not-mine";
        let obj = null;
        try {
          obj = readCheckinGuardianCopy(r.tags, (ct) => decrypt(ct, getConversationKey(sk, r.by)));
        } catch (err) {
          obj = null;
        }
        if (!obj) return "sealed-to-someone-else";
        const _str = (v) => typeof v === "string" ? v : typeof v === "number" && Number.isFinite(v) ? String(v) : "";
        const _when = (v) => typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && /^\d{1,12}$/.test(v) ? Number(v) : void 0;
        rows.set(id, {
          id,
          session: r.sid,
          ts: r.ts,
          _by: r.by,
          childName: _str(obj.childName),
          code: _str(obj.code),
          in: _when(obj.in),
          out: _when(obj.out),
          rel: _str(obj.rel),
          manual: obj.manual === true
        });
        return "ok";
      };
      const emit = _coalesce(() => {
        const at = Math.floor(Date.now() / 1e3);
        const fresh = (r, _row) => Math.abs(at - (r.ts || 0)) <= MYKIDS_WINDOW;
        let askAtDesk = 0;
        const kids = [];
        const releaseByRel = /* @__PURE__ */ new Map();
        for (const [id, r] of recs) {
          const state = rows.has(id) ? "ok" : openRec(id, r);
          if (state === "not-mine") continue;
          if (state === "sealed-to-someone-else") {
            if (!r.rel && fresh(r, null)) askAtDesk++;
            continue;
          }
          const row = rows.get(id);
          if (!fresh(r, row)) continue;
          if (r.rel) {
            const k = r.sid + "|" + r.rel;
            const prev = releaseByRel.get(k);
            if (!prev || (row.ts || 0) >= (prev.ts || 0)) releaseByRel.set(k, row);
            continue;
          }
          kids.push(row);
        }
        cb({
          children: kids.map((r0) => {
            const rel = releaseByRel.get(r0.session + "|" + r0.id);
            return rel ? { ...r0, out: rel.out || r0.out || rel.ts, manual: !!rel.manual } : r0;
          }).sort((a, b) => String(a.childName || "").localeCompare(String(b.childName || "")) || (a.ts || 0) - (b.ts || 0)),
          askAtDesk,
          settled: eosed
        });
      });
      return _onChurchDocs(pubk, {
        emit,
        // so the hub can cancel a queued emit when this handler tears down
        want: [CHECKIN_D],
        // replay only this slice (see _hubBufSet)
        onevent(e, d) {
          if (!d.startsWith(CHECKIN_D)) return;
          const id = d.slice(CHECKIN_D.length);
          if (!id) return;
          const held = recs.get(id);
          if (held && (held.ts || 0) > (e.created_at || 0)) return;
          if (e.tags.some((t) => t[0] === "deleted") || !e.content) {
            if (_churchVoice(pubk, { _by: e.pubkey })) {
              recs.delete(id);
              rows.delete(id);
              emit();
            }
            return;
          }
          rows.delete(id);
          recs.set(id, {
            sid: checkinSessionOf(e.tags),
            // BOTH ROUTING FACTS COME FROM CLEARTEXT TAGS THE RELAY ITSELF ENFORCES ON, never from a sealed
            // body a helper wrote — so a release cannot claim a session it was not admitted under, and a
            // record cannot claim a guardian the relay did not serve it to.
            rel: (e.tags.find((t) => t[0] === "rel") || [])[1] || "",
            mine: e.tags.some((t) => t[0] === "p" && String(t[1] || "").toLowerCase() === me),
            tags: e.tags,
            ts: e.created_at || 0,
            by: e.pubkey
          });
          emit();
        },
        onroster() {
          emit();
        },
        // a roster arriving changes which tombstones are honoured
        // NOT STICKY, like the worker's register and unlike most cards in this app: the empty answer IS an
        // answer here, and holding it back would leave a parent at a door on a state that never resolves.
        oneose() {
          eosed = true;
          emit();
        }
      });
    },
    // Open care needs. Authored by the church, a steward, or a care-team admin — all relay-enforced, so a
    // need present on the church's relay was written by an authorised pubkey. cb([{ id, displayLabel, type,
    // startDate, endDate, recipient, notes, ts }]).
    subscribeCareNeeds(churchNpub, cb) {
      const pubk = toPub(churchNpub);
      if (!pubk) {
        cb([]);
        return () => {
        };
      }
      const byId = /* @__PURE__ */ new Map();
      const versions = /* @__PURE__ */ new Map();
      let _trust = () => true;
      const rosterPeople = /* @__PURE__ */ new Map();
      let openedBy = "steward", adminGroupId = "", eosed = false;
      const _newestAt = /* @__PURE__ */ new Map();
      const _isNewest = (k, e) => {
        const p = _newestAt.get(k), at = e.created_at || 0, id = String(e.id || "");
        if (p && p.id !== id && _churchVoice(pubk, { _by: p.by }) && (at < p.at || at === p.at && !(id < p.id))) return false;
        _newestAt.set(k, { at, id, by: e.pubkey });
        return true;
      };
      const careTrusted = (by) => _churchVoice(pubk, { _by: by }) || openedBy === "member" || !!adminGroupId && !!rosterPeople.get(adminGroupId) && rosterPeople.get(adminGroupId).has(by);
      _trust = (rec) => careTrusted(rec && rec._by);
      const tombs = /* @__PURE__ */ new Map();
      const careDelOk = (by, need) => _churchVoice(pubk, { _by: by }) || !!adminGroupId && !!rosterPeople.get(adminGroupId) && rosterPeople.get(adminGroupId).has(by) || !!need && need._by === by;
      const retracted = (id, need) => {
        const s = tombs.get(id);
        if (!s) return false;
        for (const by of s) {
          if (careDelOk(by, need)) return true;
        }
        return false;
      };
      const emit = _coalesce(() => {
        const v = [...byId.entries()].filter(([id, n]) => careTrusted(n._by) && !retracted(id, n)).map(([, n]) => n).sort((a, b) => (a.startDate || "").localeCompare(b.startDate || "") || (a.ts || 0) - (b.ts || 0));
        if (!eosed && !v.length) return;
        cb(v);
      });
      return _onChurchDocs(pubk, {
        emit,
        // so the hub can cancel a queued emit when this handler tears down
        onevent(e, d) {
          if (d === MEALS_SETTINGS_D) {
            if (_churchVoice(pubk, { _by: e.pubkey }) && _isNewest("meals", e)) {
              try {
                const c = JSON.parse(e.content || "{}");
                openedBy = c.openedBy === "member" ? "member" : "steward";
                adminGroupId = String(c.adminGroupId || "");
              } catch {
              }
              _reduceAll(versions, byId, _trust);
              emit();
            }
            return;
          }
          if (d.startsWith(ROSTER_PFX)) {
            if (_churchVoice(pubk, { _by: e.pubkey }) && _isNewest("roster:" + d.slice(ROSTER_PFX.length), e)) {
              const team = d.slice(ROSTER_PFX.length);
              const set = /* @__PURE__ */ new Set();
              try {
                (JSON.parse(e.content || "{}").people || []).forEach((p) => {
                  const h = toPub(p && p.pub);
                  if (h) set.add(h);
                });
              } catch {
              }
              rosterPeople.set(team, set);
              _reduceAll(versions, byId, _trust);
              emit();
            }
            return;
          }
          if (!d.startsWith(CARE_D)) return;
          const id = d.slice(CARE_D.length);
          if (e.tags.some((t) => t[0] === "deleted") || !e.content) {
            const s = tombs.get(id) || /* @__PURE__ */ new Set();
            s.add(e.pubkey);
            tombs.set(id, s);
            emit();
            return;
          }
          try {
            const c = JSON.parse(e.content);
            let s2 = null, sealed = false;
            if (c.enc) {
              s2 = _careOpen(pubk, c.enc);
              sealed = !s2;
            }
            const f = s2 ? { ...c, ...s2 } : c;
            _absorbById(versions, byId, id, { id, _by: e.pubkey, _sealed: sealed, _skipEnc: c.skipEnc || "", displayLabel: f.displayLabel || "", type: f.type || "meals", types: Array.isArray(f.types) && f.types.length ? f.types : [f.type || "meals"], startDate: f.startDate || "", endDate: f.endDate || "", recipient: (f.recipient || "").toLowerCase(), notes: f.notes || "", dietary: Array.isArray(f.dietary) ? f.dietary : [], dates: Array.isArray(f.dates) ? f.dates : [], meals: Array.isArray(f.meals) ? f.meals : [], dayMeals: f.dayMeals && typeof f.dayMeals === "object" ? f.dayMeals : {}, slotTimes: f.slotTimes && typeof f.slotTimes === "object" ? f.slotTimes : {}, ts: e.created_at }, _trust);
            emit();
          } catch {
          }
        },
        onroster() {
          _reduceAll(versions, byId, _trust);
          emit();
        },
        // a revocation must promote the church's copy, not just hide theirs
        oneose() {
          eosed = true;
          if (byId.size) emit();
        }
        // sticky: never blank live needs on a reconnect's EOSE-before-events; genuine closes come via the delete path
      });
    },
    // member offers to help (careslot:) + recipient skip-days (careskip:) — both member-signed, church-tagged.
    // Keyed needId|iso|pubkey so each member's fill for a (need,date) is one entry. No church-voice filter:
    // these are members' own events, not church content.
    _subCareTagged(churchNpub, prefix, map, cb) {
      const pubk = toPub(churchNpub);
      if (!pubk) {
        cb([]);
        return () => {
        };
      }
      const byKey = /* @__PURE__ */ new Map();
      let eosed = false;
      const emit = _coalesce(() => {
        const v = [...byKey.values()];
        if (!eosed && !v.length) return;
        cb(v);
      });
      return _onChurchDocs(pubk, {
        emit,
        // so the hub can cancel a queued emit when this handler tears down
        want: [prefix],
        // replay only this slice of the hub (see _hubBufSet)
        onevent(e, d) {
          if (!d.startsWith(prefix)) return;
          const rest = d.slice(prefix.length).split(":");
          const needId = rest[0] || "", isoDate = rest[1] || "", meal = rest[2] || "";
          if (!needId || !isoDate) return;
          const key = needId + "|" + isoDate + "|" + meal + "|" + e.pubkey;
          if (e.tags.some((t) => t[0] === "deleted") || !e.content) {
            byKey.delete(key);
            emit();
            return;
          }
          try {
            byKey.set(key, { needId, isoDate, meal, pubkey: e.pubkey, ts: e.created_at, ...map(JSON.parse(e.content || "{}")) });
            emit();
          } catch {
          }
        },
        oneose() {
          eosed = true;
          if (byKey.size) emit();
        }
        // sticky: don't blank slots/skips on a reconnect's empty EOSE; genuine clears come via the delete path
      });
    },
    subscribeCareSlots(churchNpub, cb) {
      return window.Fellowship._subCareTagged(churchNpub, CARESLOT_D, (o) => ({ note: String(o.note || "").trim() }), cb);
    },
    subscribeCareSkips(churchNpub, cb) {
      return window.Fellowship._subCareTagged(churchNpub, CARESKIP_D, (o) => ({ reason: String(o.reason || "").trim() }), cb);
    },
    // sign up to bring a meal / give a ride on one date of a need (idempotent per member+need+date).
    // ── "Ask for help": a member opens a private care REQUEST, sealed to the care team (never the whole church).
    // Fetch the church's care-team roster (careteam:<cp> — recipient pubkeys), wrap a one-off content key to each
    // recipient + to ourselves (so we can read our own status back), and publish a member-signed carereq:<id>.
    // The relay read-gates it to the care team; the content is NIP-44-sealed on top. Returns { id, ...body } | null.
    // CAN A CHILD IN THIS CHURCH REACH ANYONE AT ALL? Returns null when we could not find out (offline, not yet
    // authenticated), [] when the church has genuinely cleared nobody, and the list otherwise. The screen asks
    // this BEFORE offering a child a form, because the alternative — a form, a send, a thank-you, and no reader
    // — is the worst outcome this feature has. It is not a permission check: publishCareRequest asks again for
    // itself, since a screen is not a boundary.
    async childCareAudience(churchNpub) {
      const cp = toPub(churchNpub) || window.Fellowship.churchPub;
      if (!cp) return null;
      const aud = await _fetchChildCareAudience(cp);
      return Array.isArray(aud) ? _withoutBlocked(cp, aud) : aud;
    },
    async publishCareRequest(fields) {
      const cp = window.Fellowship.churchPub;
      if (!sk) {
        try {
          await window.Fellowship.ready;
        } catch {
        }
      }
      if (!sk || !cp) return null;
      const mine = _sgMine(cp);
      let childish = !!(mine && mine.isMinor);
      const sure = !!(mine && (mine.isMinor || mine.known));
      let audience = null;
      if (!sure) {
        const clr = await _fetchMyClearance(cp);
        if (clr === null) return { error: "unknown-clearance" };
        if (clr.found) {
          childish = !!clr.minor;
        } else {
          audience = await _fetchChildCareAudience(cp);
          if (audience === null) return { error: "unknown-clearance" };
          if (audience.length) return { error: "unknown-clearance" };
        }
      }
      const team0 = childish ? audience !== null ? audience : await _fetchChildCareAudience(cp) : await _fetchCareTeam(cp);
      const team = Array.isArray(team0) ? await _withoutBlocked(cp, team0) : team0;
      if (childish && team === null) return { error: "unknown-audience" };
      if (childish && (!team || !team.length)) return { error: "no-one-cleared" };
      const pubs = Array.isArray(team) ? team.filter(Boolean) : [];
      const recips = [...new Set([cp, pub, ...pubs].filter(Boolean))];
      const types = (Array.isArray(fields.types) ? fields.types : [fields.type]).map((t) => String(t || "").trim()).filter(Boolean);
      const uniq = [...new Set(types)];
      const body = {
        v: 1,
        type: uniq[0] || "other",
        types: uniq.length ? uniq : ["other"],
        forSelf: fields.forSelf !== false,
        forName: String(fields.forName || "").trim(),
        when: String(fields.when || "").trim(),
        urgency: String(fields.urgency || "").trim(),
        note: String(fields.note || "").trim(),
        by: pub,
        at: Math.floor(Date.now() / 1e3)
      };
      const keyBytes = crypto.getRandomValues(new Uint8Array(32));
      const keyHex = _hex(keyBytes);
      let enc;
      try {
        enc = encrypt(JSON.stringify(body), keyBytes);
      } catch (e) {
        return null;
      }
      const keys = {};
      for (const p of recips) {
        try {
          keys[p] = encrypt(keyHex, getConversationKey(sk, p));
        } catch (e) {
        }
      }
      const draft = String(fields.draftId || "").toLowerCase();
      const id = pub.slice(0, 16) + "-" + (/^[0-9a-f]{8,32}$/.test(draft) ? draft : _hex(crypto.getRandomValues(new Uint8Array(8))));
      const evt = finalizeEvent2({ kind: 30078, created_at: body.at, tags: [["d", CAREREQ_D + id], ["t", NET], ["t", "carereq"], ["church", cp], ["aud", childish ? "cleared" : "team"]], content: JSON.stringify({ keys, enc }) }, sk);
      try {
        await _publishAny(publishSetFor(cp), evt);
      } catch (e) {
        console.warn("[fellowship] care request publish failed", e);
        if (/update the app/i.test(String(e && e.message || ""))) return { error: "stale-app" };
        if (isNoNetworkRelay(e)) return { error: "no-network-relay" };
        if (e && e.unsent && isConnectionFailure(e)) return { error: "no-signal" };
        return { error: _pubReason(e) };
      }
      return { id, ...body, teamCount: pubs.length, narrowed: !Array.isArray(team), toChildAudience: childish };
    },
    // Subscribe to care requests. A member receives their OWN (the relay serves the author); the care team gets
    // all. cb(list) with [{ id, from, at, sealed, ...body }] newest-first; entries we can decrypt carry the body.
    // The care team gets ALL requests (they can decrypt — they're on the roster); a member gets only their own.
    // We merge the care team's resolution (carereqstatus:) so a resolved request drops out of the open queue and
    // the asker sees "approved"/"handled". cb(list) newest-first; each carries { status:'open'|'approved'|
    // 'declined'|'handled', needId, sealed, ...body }.
    // Shared: Today opens this twice (the care-team list and the asker's own requests, filtered differently
    // from the SAME stream) — one REQ, both fed. See _shared().
    // `churchNpub` is optional and should be passed by any caller that knows which church it is rendering.
    // AUDIT 2026-07-25: these read `Fellowship.churchPub`, which an effect in <App> sets. React runs CHILD passive
    // effects before the parent's, so on a church switch the Today panels re-subscribed while the global still
    // held the PREVIOUS church — and since their dep had already changed, they never re-ran. The panels then
    // watched the old church for the rest of the session. Passing the church removes the ordering dependency.
    subscribeCareRequests(cb, churchNpub) {
      const cp0 = churchNpub && toPub(churchNpub) || window.Fellowship.churchPub;
      if (!cp0) return () => {
      };
      return _shared("carereq|" + cp0, (emit) => window.Fellowship._openCareRequests(emit, cp0))(cb);
    },
    _openCareRequests(cb, forChurch) {
      const cp = forChurch || window.Fellowship.churchPub;
      if (!cp) return () => {
      };
      const byId = /* @__PURE__ */ new Map();
      const statusById = /* @__PURE__ */ new Map();
      const tomb = /* @__PURE__ */ new Map();
      const chat = /* @__PURE__ */ new Map();
      const emit = () => {
        try {
          cb([...byId.values()].map((r) => {
            const s = statusById.get(r.id) || {};
            const status = s.status || "open";
            let askerAt = 0, teamAt = 0;
            for (const m of (chat.get(r.id) || /* @__PURE__ */ new Map()).values()) {
              if (m.from === r.from) askerAt = Math.max(askerAt, m.at);
              else teamAt = Math.max(teamAt, m.at);
            }
            const att = careThreadAttention({ status, statusTs: s._ts || 0, askerAt, teamAt });
            return { ...r, status, needId: s.needId || "", newMessage: att.returned };
          }).sort((a, b) => (b.at || 0) - (a.at || 0)));
        } catch (e) {
        }
      };
      const sub = pool.subscribeMany(churchRelays(), [{ kinds: [30078], "#t": ["carereq", "carereqstatus"], "#church": [cp] }, { kinds: [30078], "#t": ["carechat"], "#church": [cp] }], {
        onevent(e) {
          const d = (e.tags.find((t) => t[0] === "d") || [])[1] || "";
          if (d.startsWith(CARECHAT_D)) {
            const rest = d.slice(CARECHAT_D.length), at = rest.lastIndexOf(":");
            if (at < 1) return;
            const rid = rest.slice(0, at), mid = rest.slice(at + 1);
            let b = null;
            try {
              b = _openSealed(JSON.parse(e.content), e.pubkey);
            } catch (x) {
            }
            if (!b || !b.text) return;
            let m = chat.get(rid);
            if (!m) {
              m = /* @__PURE__ */ new Map();
              chat.set(rid, m);
            }
            if (m.has(mid)) return;
            m.set(mid, { from: e.pubkey, at: e.created_at || 0 });
            if (byId.has(rid)) emit();
            return;
          }
          if (d.startsWith(CAREREQSTATUS_D)) {
            const id2 = d.slice(CAREREQSTATUS_D.length);
            const prev2 = statusById.get(id2);
            if (prev2 && prev2._ts >= e.created_at) return;
            try {
              const s = JSON.parse(e.content || "{}");
              statusById.set(id2, { status: String(s.status || "handled"), needId: String(s.needId || ""), _ts: e.created_at });
              emit();
            } catch (e2) {
            }
            return;
          }
          if (!d.startsWith(CAREREQ_D)) return;
          const id = d.slice(CAREREQ_D.length);
          if (e.tags.some((t) => t[0] === "deleted")) {
            tomb.set(id, Math.max(tomb.get(id) || 0, e.created_at));
            byId.delete(id);
            emit();
            return;
          }
          if ((tomb.get(id) || 0) >= e.created_at) return;
          const prev = byId.get(id);
          if (prev && prev._ts >= e.created_at) return;
          let body = null, recipients = 0;
          try {
            const o = JSON.parse(e.content);
            recipients = Object.keys(o.keys || {}).length;
            const mine = o.keys && o.keys[pub];
            if (mine) {
              const kh = decrypt(mine, getConversationKey(sk, e.pubkey));
              body = JSON.parse(decrypt(o.enc, _unhex(kh)));
            }
          } catch (e2) {
          }
          byId.set(id, { id, from: e.pubkey, at: body && body.at || e.created_at, _ts: e.created_at, sealed: !body, recipients, ...body || {} });
          emit();
        },
        oneose() {
          emit();
        }
      });
      return () => {
        try {
          sub.close();
        } catch {
        }
      };
    },
    // Member withdraws their own pending request.
    async cancelCareRequest(id) {
      const cp = window.Fellowship.churchPub;
      if (!sk || !cp || !id) return null;
      const evt = finalizeEvent2({ kind: 30078, created_at: Math.floor(Date.now() / 1e3), tags: [["d", CAREREQ_D + id], ["t", NET], ["t", "carereq"], ["church", cp], ["deleted", "1"]], content: "" }, sk);
      try {
        await _publishAny(publishSetFor(cp), evt);
      } catch (e) {
        console.warn("[fellowship] cancel request publish failed", e);
        return null;
      }
      return evt;
    },
    // ── care-team actions (careAdmin/steward): resolve a request, or approve it INTO a care need ──
    async setCareRequestStatus(reqId, requesterPub, opts) {
      const cp = window.Fellowship.churchPub;
      if (!sk) {
        try {
          await window.Fellowship.ready;
        } catch {
        }
      }
      if (!sk || !cp || !reqId) return null;
      const o = opts || {};
      const tags = [["d", CAREREQSTATUS_D + reqId], ["t", NET], ["t", "carereqstatus"], ["church", cp]];
      if (requesterPub) tags.push(["p", requesterPub]);
      const evt = finalizeEvent2({ kind: 30078, created_at: Math.floor(Date.now() / 1e3), tags, content: JSON.stringify({ status: String(o.status || "handled"), needId: String(o.needId || ""), by: pub, at: Math.floor(Date.now() / 1e3) }) }, sk);
      try {
        await _publishAny(publishSetFor(cp), evt);
      } catch (e) {
        console.warn("[fellowship] care request status publish failed", e);
        return null;
      }
      return evt;
    },
    async declineCareRequest(req) {
      if (!req || !req.id) return null;
      return window.Fellowship.setCareRequestStatus(req.id, req.from, { status: "declined" });
    },
    // Approve a request INTO a care need. fields: { dates:[iso…], notes }. The identifying half (who it's for +
    // notes) is sealed with the church care key — requires this device to hold it (a care-admin does).
    async approveCareRequest(req, fields) {
      const cp = window.Fellowship.churchPub;
      if (!sk) {
        try {
          await window.Fellowship.ready;
        } catch {
        }
      }
      if (!sk || !cp || !req) return null;
      if (!_carekeys[cp]) throw new Error("This church\u2019s care key hasn\u2019t reached this device yet \u2014 open the church once so it syncs, then approve.");
      const f = fields || {};
      const dates = [...new Set((Array.isArray(f.dates) ? f.dates : []).filter((x) => /^\d{4}-\d{2}-\d{2}$/.test(x)))].sort();
      const who = req.forSelf ? (profiles[req.from] || {}).name || "A member" : req.forName || "A member";
      const enc = _careSeal(cp, { displayLabel: who, recipient: req.forSelf ? req.from : "", notes: String(f.notes != null ? f.notes : req.note || "").trim(), dietary: [] });
      if (!enc) throw new Error("Couldn\u2019t seal the need \u2014 care key missing.");
      const id = "care" + _hex(crypto.getRandomValues(new Uint8Array(6)));
      const body = { id, type: req.type || "other", dates, startDate: dates[0] || "", endDate: dates[dates.length - 1] || "", meals: req.type === "meals" ? ["dinner"] : [], dayMeals: {}, enc };
      const tags = [["d", CARE_D + id], ["t", NET], ["church", cp], ["enc", "care1"]];
      const recip = req.forSelf ? req.from : "";
      if (recip) {
        try {
          const secret = _hex(crypto.getRandomValues(new Uint8Array(32)));
          const skipTo = encrypt(JSON.stringify({ s: secret }), getConversationKey(sk, recip));
          if (skipTo) {
            body.skipEnc = skipTo;
            for (const day of dates) {
              const tokDay = await _sha256hex(new TextEncoder().encode(secret + ":" + day));
              tags.push(["skiphash", day, await _sha256hex(new TextEncoder().encode(tokDay))]);
            }
          }
        } catch (e) {
          console.warn("[fellowship] skip token failed", e);
        }
      }
      const evt = finalizeEvent2({ kind: 30078, created_at: Math.floor(Date.now() / 1e3), tags, content: JSON.stringify(body) }, sk);
      try {
        await _publishAny(publishSetFor(cp), evt);
      } catch (e) {
        console.warn("[fellowship] approve\u2192need publish failed", e);
        return null;
      }
      const st = await window.Fellowship.setCareRequestStatus(req.id, req.from, { status: "approved", needId: id });
      return { id, stillOpen: !st };
    },
    // MAY THIS PERSON OPEN A PUBLIC NEED? One rule, asked at two doors — the engine below, and the sheet that
    // fronts it. The sheet used to restate it as `!ctx.safeguard.isMinor`, and that is not the same question:
    // `isMinor` has no cache, defaults to false, and its subscription waits on a 1.2s timer plus a relay
    // round-trip, while the `openedBy` setting beside it is restored from localStorage instantly. So on every
    // cold start there was a window in which a CHILD was shown "Everyone at your church will see this" over a
    // button reading "Open this need". Nothing leaked — this engine and the relay both refuse — but a child
    // working up to a disclosure was told, on the one screen where it matters, that the congregation would
    // read it. Asking here instead means the screen cannot drift from the rule again.
    //
    // Returns '' when a need may be opened, or the reason it may not — see _careNeedRefusal at module scope.
    // What the sheet asks before it promises anything. Starts from the same guard, so there is no second copy.
    // What a screen asks before it shows a child a room the church marked adults-only. The relay withholds a
    // group's MESSAGES from a minor, but not the group DEFINITION — so the names are the client's to hide.
    async assumeMinor(churchNpub) {
      const cp = toPub(churchNpub) || window.Fellowship.churchPub;
      try {
        return await _assumeMinor(cp);
      } catch (e) {
        return true;
      }
    },
    // 'marked' | 'unmarked' | 'unknown' -- see _minorStanding. A failure is 'unknown', never an answer.
    async minorStanding(churchNpub) {
      const cp = toPub(churchNpub);
      if (!cp) return "unknown";
      try {
        return await _minorStanding(cp);
      } catch (e) {
        return "unknown";
      }
    },
    async canOpenCareNeed() {
      const cp = window.Fellowship.churchPub;
      if (!sk) {
        try {
          await window.Fellowship.ready;
        } catch (e) {
        }
      }
      if (!sk || !cp) return false;
      try {
        return await _careNeedRefusal(cp) === "";
      } catch (e) {
        return false;
      }
    },
    // ── a member opens a need themselves, when the church has said they may ──────────────────────────────
    // The church setting is `openedBy: 'member'`. Everything behind this was already built — the relay accepts
    // a non-minor member's care: write when the church allows it, and the care key reaches every member for
    // exactly this purpose ("so every member can open a need and volunteer", stew-dashboard) — but no control
    // ever called it, so choosing "member" changed nothing anybody could see. SWEEP DEFECT 1.
    //
    // A NEED IS PUBLIC AND A REQUEST IS NOT. That is the whole difference from publishCareRequest above, and
    // it is why the safeguarding test here is the same one, read the same way, and NEVER the screen's opinion:
    // a screen is not a boundary. A child must never open a need — the relay says so too ("children never open
    // needs") — and "we have not heard whether they are a child" is not "adult". Both refuse, and the caller
    // falls back to sending a private request, which is the behaviour that already existed.
    //
    // The id carries no owner prefix on purpose. `idOwnerOk` reads `<hex>-` as "this church owns it", so an
    // asker-prefixed id — the shape carereq: uses — would be refused here, where the author is a member and
    // the named church is the church. Same mint as the care team's, so both routes produce one kind of need.
    async publishCareNeed(fields) {
      const cp = window.Fellowship.churchPub;
      if (!sk) {
        try {
          await window.Fellowship.ready;
        } catch (e) {
        }
      }
      if (!sk || !cp || !fields) return null;
      const refusal = await _careNeedRefusal(cp);
      if (refusal) return { error: refusal };
      if (!_carekeys[cp]) return { error: "no-care-key" };
      const types = (Array.isArray(fields.types) ? fields.types : [fields.type]).map((t) => String(t || "").trim()).filter(Boolean);
      const uniq = [...new Set(types)];
      const type = uniq[0] || "other";
      const forSelf = fields.forSelf !== false;
      const who = forSelf ? (profiles[pub] || {}).name || "A member" : String(fields.forName || "").trim() || "A member";
      const dates = [...new Set((Array.isArray(fields.dates) ? fields.dates : []).filter((x) => /^\d{4}-\d{2}-\d{2}$/.test(x)))].sort();
      if (!dates.length) return { error: "no-dates" };
      const wantsMeals = uniq.includes("meals");
      const meals = wantsMeals ? Array.isArray(fields.meals) && fields.meals.length ? fields.meals.filter(Boolean) : ["dinner"] : [];
      const enc = _careSeal(cp, {
        displayLabel: who,
        recipient: forSelf ? pub : "",
        notes: String(fields.note != null ? fields.note : "").trim(),
        dietary: wantsMeals && Array.isArray(fields.dietary) ? fields.dietary.filter(Boolean) : []
      });
      if (!enc) return { error: "no-care-key" };
      const id = "care" + _hex(crypto.getRandomValues(new Uint8Array(6)));
      const body = { id, type, types: uniq.length ? uniq : [type], dates, startDate: dates[0] || "", endDate: dates[dates.length - 1] || "", meals, dayMeals: {}, enc, by: pub, openedByMember: true };
      const tags = [["d", CARE_D + id], ["t", NET], ["church", cp], ["enc", "care1"]];
      if (forSelf) {
        try {
          const secret = _hex(crypto.getRandomValues(new Uint8Array(32)));
          const skipTo = encrypt(JSON.stringify({ s: secret }), getConversationKey(sk, pub));
          if (skipTo) {
            body.skipEnc = skipTo;
            for (const day of dates) {
              const tokDay = await _sha256hex(new TextEncoder().encode(secret + ":" + day));
              tags.push(["skiphash", day, await _sha256hex(new TextEncoder().encode(tokDay))]);
            }
          }
        } catch (e) {
          console.warn("[fellowship] skip token failed", e);
        }
      }
      const evt = finalizeEvent2({ kind: 30078, created_at: Math.floor(Date.now() / 1e3), tags, content: JSON.stringify(body) }, sk);
      try {
        await _publishAny(publishSetFor(cp), evt);
      } catch (e) {
        console.warn("[fellowship] member need publish failed", e);
        return { error: _pubReason(e) };
      }
      return { id, need: true };
    },
    // The person a need is FOR closes it themselves ("I'm sorted, thanks"). Dignity: someone who asked for help
    // shouldn't have to wait for a steward to stop the church organising around them. The relay's care: gate
    // means this only lands when the church allows member-opened needs OR they're a steward/care-admin; when it
    // can't, the caller falls back to telling them to ask the care team. Only ever for a need about THEM.
    async closeMyCareNeed(need) {
      const cp = window.Fellowship.churchPub;
      if (!sk) {
        try {
          await window.Fellowship.ready;
        } catch {
        }
      }
      if (!sk || !cp || !need || !need.id) return false;
      if ((need.recipient || "").toLowerCase() !== (pub || "").toLowerCase()) return false;
      const evt = finalizeEvent2({ kind: 30078, created_at: Math.floor(Date.now() / 1e3), tags: [["d", CARE_D + need.id], ["t", NET], ["church", cp], ["deleted", "1"]], content: "" }, sk);
      try {
        await _publishAny(publishSetFor(cp), evt);
      } catch (e) {
        return { ok: false, reason: _pubReason(e) };
      }
      return { ok: true, evt };
    },
    // ── shared care-team↔asker thread for a request (the "Message" action). Sealed to the care team + the asker
    // (+ the church + ourselves), so any care member can join in and the asker can reply. ──
    async sendCareChat(reqId, requesterPub, text, opts) {
      const cp = window.Fellowship.churchPub;
      if (!sk) {
        try {
          await window.Fellowship.ready;
        } catch {
        }
      }
      const body = String(text || "").trim();
      const reaction = opts && opts.reaction ? String(opts.reaction) : "";
      const replyTo = opts && opts.replyTo ? String(opts.replyTo) : "";
      if (!sk || !cp || !reqId || !body && !reaction) return null;
      const audience = await _fetchCareThreadAudience(cp, reqId, requesterPub);
      if (!audience) return null;
      const extra = audience.team ? await _fetchCareTeam(cp) || [] : [];
      const toPubs = await _withoutBlocked(cp, [...audience.pubs, ...extra]);
      const msgId = _hex(crypto.getRandomValues(new Uint8Array(6)));
      const tags = [["d", CARECHAT_D + reqId + ":" + msgId], ["t", NET], ["t", "carechat"], ["church", cp]];
      if (requesterPub) tags.push(["p", requesterPub]);
      const tmpl = _monotonicF({ kind: 30078, created_at: Math.floor(Date.now() / 1e3), tags, content: "" });
      const payload = { by: pub, at: tmpl.created_at };
      if (body) payload.text = body;
      if (reaction) payload.reaction = reaction;
      if (replyTo) payload.replyTo = replyTo;
      const sealed = _sealToPubs([...toPubs, cp, pub], payload);
      if (!sealed) return null;
      const evt = finalizeEvent2({ ...tmpl, content: JSON.stringify(sealed) }, sk);
      try {
        await _publishAny(publishSetFor(cp), evt);
      } catch (e) {
        return null;
      }
      return { id: msgId };
    },
    subscribeCareChat(reqId, cb) {
      const cp = window.Fellowship.churchPub;
      if (!cp || !reqId) return () => {
      };
      const prefix = CARECHAT_D + reqId + ":";
      const byId = /* @__PURE__ */ new Map();
      const emit = _coalesce(() => {
        try {
          cb([...byId.values()].sort((a, b) => (a.at || 0) - (b.at || 0)));
        } catch (e) {
        }
      });
      const sub = pool.subscribeMany(churchRelays(), [{ kinds: [30078], "#t": ["carechat"], "#church": [cp] }], {
        onevent(e) {
          const d = (e.tags.find((t) => t[0] === "d") || [])[1] || "";
          if (!d.startsWith(prefix)) return;
          const id = d.slice(prefix.length);
          if (byId.has(id)) return;
          let body = null;
          try {
            body = _openSealed(JSON.parse(e.content), e.pubkey);
          } catch (e2) {
          }
          if (!body || !body.text && !body.reaction) return;
          const entry = { id, from: e.pubkey, mine: e.pubkey === pub, at: body.at || e.created_at };
          if (body.text) entry.text = String(body.text);
          if (body.reaction) entry.reaction = String(body.reaction);
          if (body.replyTo) entry.replyTo = String(body.replyTo);
          byId.set(id, entry);
          emit();
        },
        oneose() {
          emit();
        }
      });
      return () => {
        emit.cancel();
        try {
          sub.close();
        } catch {
        }
      };
    },
    async fillCareSlot(careId, iso, note, meal) {
      const cp = window.Fellowship.churchPub;
      if (!sk) {
        try {
          await window.Fellowship.ready;
        } catch {
        }
      }
      if (!sk || !cp || !careId || !iso) return null;
      const _me = _sgMine(cp);
      if (_me && _me.isMinor) return { ok: false, reason: "minor" };
      const _meal = String(meal || "").trim();
      const _slotD = CARESLOT_D + careId + ":" + iso + (_meal ? ":" + _meal : "");
      const evt = finalizeEvent2(_monotonicF({ kind: 30078, created_at: Math.floor(Date.now() / 1e3), tags: [["d", _slotD], ["t", NET], ["church", cp]], content: JSON.stringify({ careId, isoDate: iso, meal: _meal, note: String(note || "").trim() }) }), sk);
      try {
        await _publishAny(publishSetFor(cp), evt);
      } catch (e) {
        console.warn("[fellowship] care slot publish failed", e);
        return { ok: false, reason: _pubReason(e) };
      }
      return { ok: true, evt };
    },
    async clearCareSlot(careId, iso, meal) {
      const cp = window.Fellowship.churchPub;
      if (!sk) {
        try {
          await window.Fellowship.ready;
        } catch {
        }
      }
      if (!sk || !cp || !careId || !iso) return null;
      const _meal = String(meal || "").trim();
      const _slotD = CARESLOT_D + careId + ":" + iso + (_meal ? ":" + _meal : "");
      const evt = finalizeEvent2(_monotonicF({ kind: 30078, created_at: Math.floor(Date.now() / 1e3), tags: [["d", _slotD], ["t", NET], ["church", cp], ["deleted", "1"]], content: "" }), sk);
      try {
        await _publishAny(publishSetFor(cp), evt);
      } catch (e) {
        console.warn("[fellowship] clear care slot publish failed", e);
        return { ok: false, reason: _pubReason(e) };
      }
      return { ok: true, evt };
    },
    // SAFETY CHECK — subscribe to the church's active emergency roll-call. cb(check) with the newest OPEN check
    // {id, message, by, at}, or cb(null) when there's none / it was closed. The relay only serves it to
    // authenticated members (roster-gated), so an outsider never learns the church declared an emergency.
    // Shared: Today renders the safety check in two places — one REQ, both fed. See _shared().
    subscribeSafetyCheck(cb, churchNpub) {
      const cp0 = churchNpub && toPub(churchNpub) || window.Fellowship.churchPub;
      if (!cp0) return () => {
      };
      return _shared("safety|" + cp0, (emit) => window.Fellowship._openSafetyCheck(emit, cp0))(cb);
    },
    _openSafetyCheck(cb, forChurch) {
      const cp = forChurch || window.Fellowship.churchPub;
      if (!cp) return () => {
      };
      let best = null;
      const sub = pool.subscribeMany(churchRelays(), [{ kinds: [30078], "#d": [SAFETY_D + cp] }], {
        onevent(e) {
          try {
            const o = JSON.parse(e.content || "{}");
            if (best && e.created_at < best.createdAt) return;
            best = { id: o.id || e.id, message: String(o.message || ""), by: e.pubkey, at: o.at || e.created_at, audience: o.audience === "care" ? "care" : "stewards", open: o.open !== false, createdAt: e.created_at };
            cb(best.open ? { id: best.id, message: best.message, by: best.by, at: best.at, audience: best.audience } : null);
          } catch {
          }
        }
      });
      return () => {
        try {
          sub.close();
        } catch {
        }
      };
    },
    // mark yourself SAFE or NEEDING HELP for `check`. The response body is NIP-44-encrypted to the check's
    // CREATOR (check.by) — only they can read who's safe / in danger; not the relay, not other members.
    async markSafe(check, status, note) {
      const cp = window.Fellowship.churchPub;
      if (!sk) {
        try {
          await window.Fellowship.ready;
        } catch {
        }
      }
      if (!sk || !cp || !check || !check.by) return { ok: false, narrowed: false, reason: "not-sent" };
      const body = JSON.stringify({ status: status === "help" ? "help" : "safe", note: String(note || "").trim().slice(0, 240), at: Math.floor(Date.now() / 1e3), checkId: check.id });
      const aud = check.audience === "care" ? "care" : "stewards";
      let group = null;
      try {
        if (aud === "care") group = await _fetchCareTeam(cp);
        else {
          const st = _churchRoster.get(cp);
          group = st ? [...st] : null;
        }
      } catch (e) {
        group = null;
      }
      if (group === null && aud !== "care") {
        await new Promise((r) => setTimeout(r, 1200));
        try {
          const st = _churchRoster.get(cp);
          group = st ? [...st] : null;
        } catch (e) {
        }
      }
      const picked = _safeReaders(cp, check.by, group);
      let readers = picked.readers;
      const to = {};
      for (const r of readers) {
        try {
          to[r] = _dmEncrypt(sk, r, body);
        } catch (e) {
        }
      }
      if (!Object.keys(to).length) return { ok: false, narrowed: false, reason: "no-readers" };
      const ct = JSON.stringify({ v: 2, to });
      const evt = finalizeEvent2({ kind: 30078, created_at: Math.floor(Date.now() / 1e3), tags: [["d", SAFE_D + cp], ["t", NET], ["church", cp], ["p", check.by]], content: ct }, sk);
      try {
        await _publishAny(publishSetFor(cp), evt);
        return { ok: true, narrowed: !!picked.narrowed, reason: "" };
      } catch (e) {
        console.warn("[fellowship] markSafe publish failed", e);
        return { ok: false, narrowed: false, reason: _pubReason(e) };
      }
    },
    // the RECIPIENT marks a day they don't need help (relay rejects this from anyone but the recipient).
    // H3: "I don't need help that day" is RECIPIENT-ONLY, and the relay enforces it — but it can no longer
    // see who the recipient is, because that field is now sealed. So the need carries an opaque
    // sha256(token) tag, and the token itself is encrypted to the recipient ALONE (not under the church-wide
    // care key). Presenting the token proves you are the recipient without telling the relay who that is.
    // `skipEnc` comes from the need (subscribeCareNeeds carries it through as _skipEnc).
    async markCareSkip(careId, iso, reason, skipEnc, needAuthor) {
      const cp = window.Fellowship.churchPub;
      if (!sk) {
        try {
          await window.Fellowship.ready;
        } catch {
        }
      }
      if (!sk || !cp || !careId || !iso) return null;
      const tags = [["d", CARESKIP_D + careId + ":" + iso], ["t", NET], ["church", cp]];
      let signingKey = sk;
      if (skipEnc) {
        try {
          const authorPub = needAuthor || cp;
          const o = JSON.parse(decrypt(skipEnc, getConversationKey(sk, authorPub)));
          if (o && o.s) {
            tags.push(["skiptok", await _sha256hex(new TextEncoder().encode(o.s + ":" + iso))]);
            signingKey = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode("careskip-signer:" + o.s + ":" + iso)));
          } else if (o && o.tok) tags.push(["skiptok", String(o.tok)]);
        } catch (e) {
        }
      }
      const evt = finalizeEvent2(_monotonicF({ kind: 30078, created_at: Math.floor(Date.now() / 1e3), tags, content: JSON.stringify({ careId, isoDate: iso, reason: String(reason || "").trim() }) }), signingKey);
      try {
        await _publishBounded(publishSetFor(cp), evt);
        evt._delivered = true;
      } catch (e) {
        console.warn("[fellowship] care skip publish failed", e);
        evt._delivered = false;
      }
      return evt;
    },
    async clearCareSkip(careId, iso, skipEnc, needAuthor) {
      const cp = window.Fellowship.churchPub;
      if (!sk) {
        try {
          await window.Fellowship.ready;
        } catch {
        }
      }
      if (!sk || !cp || !careId || !iso) return null;
      const tags = [["d", CARESKIP_D + careId + ":" + iso], ["t", NET], ["church", cp], ["deleted", "1"]];
      let signingKey = sk;
      if (skipEnc) {
        try {
          const authorPub = needAuthor || cp;
          const o = JSON.parse(decrypt(skipEnc, getConversationKey(sk, authorPub)));
          if (o && o.s) {
            tags.push(["skiptok", await _sha256hex(new TextEncoder().encode(o.s + ":" + iso))]);
            signingKey = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode("careskip-signer:" + o.s + ":" + iso)));
          } else if (o && o.tok) tags.push(["skiptok", String(o.tok)]);
        } catch (e) {
        }
      }
      const evt = finalizeEvent2(_monotonicF({ kind: 30078, created_at: Math.floor(Date.now() / 1e3), tags, content: "" }), signingKey);
      try {
        await _publishAny(publishSetFor(cp), evt);
      } catch (e) {
        console.warn("[fellowship] clear care skip publish failed", e);
        return { ok: false, reason: _pubReason(e) };
      }
      return { ok: true, evt };
    },
    // ── "I'm here to help" availability — a member signals they're willing to help, so people who need
    // something are encouraged to ask. One replaceable doc per member per church (keyed by the member's own
    // pubkey), church-readable. Minors are excluded at the relay (being listed would invite contact).
    subscribeCareAvail(churchNpub, cb) {
      const pubk = toPub(churchNpub);
      if (!pubk) {
        cb([]);
        return () => {
        };
      }
      const dtag = CAREAVAIL_D + pubk;
      const byPub = /* @__PURE__ */ new Map();
      let eosed = false;
      const emit = () => {
        const v = [...byPub.values()];
        if (!eosed && !v.length) return;
        cb(v);
      };
      return _onChurchDocs(pubk, {
        onevent(e, d) {
          if (d !== dtag) return;
          if (e.tags.some((t) => t[0] === "deleted") || !e.content) {
            byPub.delete(e.pubkey);
            emit();
            return;
          }
          try {
            const o = _openChurchDoc(pubk, e.content || "{}");
            if (o === null) return;
            if (!o.available) {
              byPub.delete(e.pubkey);
              emit();
              return;
            }
            byPub.set(e.pubkey, { pubkey: e.pubkey, tags: Array.isArray(o.tags) ? o.tags : [], note: String(o.note || "").trim(), dates: (() => {
              const d2 = o.dates;
              const f = String(d2 && d2.from || ""), t = String(d2 && d2.to || ""), re = /^\d{4}-\d{2}-\d{2}$/;
              return re.test(f) && re.test(t) && f <= t ? { from: f, to: t } : null;
            })(), ts: e.created_at });
            emit();
          } catch {
          }
        },
        oneose() {
          eosed = true;
          if (byPub.size) emit();
        }
        // sticky: don't blank the "ready to help" list on a reconnect's empty EOSE
      });
    },
    // publish (or refresh) my availability. tags = short list like ['meals','lifts','visits','prayer','childcare'].
    async setCareAvail(tags, note, dates) {
      const cp = window.Fellowship.churchPub;
      if (!sk) {
        try {
          await window.Fellowship.ready;
        } catch {
        }
      }
      if (!sk || !cp) return null;
      if (!(_nameKeys.get(cp) || [])[0]) return { ok: false, reason: "no-key" };
      const clean4 = Array.isArray(tags) ? tags.map((t) => String(t || "").trim()).filter(Boolean).slice(0, 8) : [];
      const availDates = (() => {
        const f = String(dates && dates.from || ""), t = String(dates && dates.to || ""), re = /^\d{4}-\d{2}-\d{2}$/;
        return re.test(f) && re.test(t) && f <= t ? { from: f, to: t } : null;
      })();
      const evt = finalizeEvent2(_monotonicF({ kind: 30078, created_at: Math.floor(Date.now() / 1e3), tags: [["d", CAREAVAIL_D + cp], ["t", NET], ["church", cp]], content: _sealChurchDocMember(cp, Object.assign({ available: true, tags: clean4, note: String(note || "").trim().slice(0, 240) }, availDates ? { dates: availDates } : {})) }), sk);
      try {
        await _publishAny(publishSetFor(cp), evt);
      } catch (e) {
        console.warn("[fellowship] care avail publish failed", e);
        return { ok: false, reason: _pubReason(e) };
      }
      return { ok: true, evt };
    },
    async clearCareAvail() {
      const cp = window.Fellowship.churchPub;
      if (!sk) {
        try {
          await window.Fellowship.ready;
        } catch {
        }
      }
      if (!sk || !cp) return null;
      const evt = finalizeEvent2(_monotonicF({ kind: 30078, created_at: Math.floor(Date.now() / 1e3), tags: [["d", CAREAVAIL_D + cp], ["t", NET], ["church", cp], ["deleted", "1"]], content: "" }), sk);
      try {
        await _publishAny(publishSetFor(cp), evt);
      } catch (e) {
        return { ok: false, reason: _pubReason(e) };
      }
      return { ok: true, evt };
    },
    // events posted by a GROUP'S leaders (members the church empowered) — authored by the member, scoped to
    // a group. Client-verified (M2): we only show events from the church, a current roster steward, or an
    // empowered leader of that group (per the trusted group def). onEvents([{ id, ...fields, byMember }]).
    subscribeGroupEvents(churchNpub, groupIds, onEvents) {
      const cp = toPub(churchNpub);
      const groups = (groupIds || []).filter(Boolean);
      if (!cp || !groups.length) {
        onEvents([]);
        return () => {
        };
      }
      const byId = /* @__PURE__ */ new Map();
      const versions = /* @__PURE__ */ new Map();
      const _gidOf = (e) => (e.tags.find((t) => t[0] === "t" && t[1] !== NET) || [])[1];
      const _evTrust = (rec) => _groupEventTrusted(cp, rec && rec._gid, rec && rec._by);
      let eosed = false;
      const emit = () => {
        const v = [...byId.values()].filter((x) => _groupEventTrusted(cp, x._gid, x._by)).sort((a, b) => (a.date || "").localeCompare(b.date || ""));
        if (!eosed && !v.length) return;
        onEvents(v);
      };
      const onTrust = () => {
        _reduceAll(versions, byId, _evTrust);
        emit();
      };
      window.addEventListener("trinity-church-trust", onTrust);
      const sub = pool.subscribeMany(groupReadRelays(cp), [{ kinds: [30078], "#t": groups }], {
        onevent(e) {
          const d = (e.tags.find((t) => t[0] === "d") || [])[1] || "";
          if (!d.startsWith("trinityone/event:")) return;
          const gid = (e.tags.find((t) => t[0] === "t" && groups.includes(t[1])) || [])[1] || "";
          const id = d.slice("trinityone/event:".length);
          if (e.tags.some((t) => t[0] === "deleted") || !e.content) {
            if (_groupEventTrusted(cp, _gidOf(e), e.pubkey)) {
              _forgetById(versions, byId, id, e.pubkey, e.created_at, _evTrust, { churchPub: cp, targets: _tombstoneTargets(e) });
              emit();
            }
            return;
          }
          try {
            const c = JSON.parse(e.content);
            _absorbById(versions, byId, id, { id, date: c.date, time: c.time, title: c.title, where: c.where, blurb: c.blurb, accent: c.accent, image: c.image || "", imgPos: c.imgPos && typeof c.imgPos === "object" ? c.imgPos : null, imgZoom: typeof c.imgZoom === "number" && c.imgZoom > 1 ? c.imgZoom : 1, groupId: c.groupId || "", exceptions: _evExceptions(c.exceptions), noRsvp: !!c.noRsvp, until: c.until || "", byMember: e.pubkey !== cp, ts: e.created_at, _by: e.pubkey, _gid: gid }, _evTrust);
            emit();
          } catch {
          }
        },
        oneose() {
          eosed = true;
          if (byId.size) emit();
        }
        // sticky: don't blank cards on a reconnect's EOSE-before-events; genuine removals come via the delete path
      });
      return () => {
        window.removeEventListener("trinity-church-trust", onTrust);
        try {
          sub.close();
        } catch {
        }
      };
    },
    // MAY I ADD AN EVENT TO THIS GROUP? Asked by the UI so the button appears exactly where the write would be
    // accepted. Deliberately one function rather than a rule re-typed in a screen: a chat room offering a button
    // the relay will refuse is worse than no button, because the member writes the whole thing before finding out.
    //
    // It answers the AUTHORITY question only. The relay additionally refuses a minor outright, and — in a
    // child-safe group — anyone not on the church's cleared-adults list. Those lists are church-key-only and are
    // NOT published to members (a member app cannot be told who the children are), so this cannot pre-empt them
    // and must not pretend to: see the caller, which states the safeguarding rule in the failure message.
    canAddGroupEvent(churchNpub, group) {
      const cp = toPub(churchNpub);
      if (!cp || !group || !group.id || !pub) return false;
      if (String(group.kind || "").toLowerCase() === "broadcast") return false;
      if (pub === cp) return true;
      if (_churchRoster.get(cp) && _churchRoster.get(cp).has(pub)) return true;
      const policy = ["stewards", "leaders", "everyone"].includes(group.eventPolicy) ? group.eventPolicy : "leaders";
      if (policy === "stewards") return false;
      if (Array.isArray(group.leaders) && group.leaders.includes(pub)) return true;
      if (policy !== "everyone") return false;
      if (group.visibility === "invite" || group.invite) {
        const allow = Array.isArray(group.memberPubs) ? group.memberPubs : Array.isArray(group.members) ? group.members : null;
        return !!allow && allow.some((p) => toPub(p) === pub);
      }
      return true;
    },
    // a group leader posts an event for their group: signed by ME, scoped to the group, p-tagged to the church.
    async publishGroupEvent(churchNpub, groupId, ev) {
      if (!sk) await window.Fellowship.ready;
      const cp = toPub(churchNpub);
      if (!cp || !groupId) return null;
      const id = ev.id || "evt" + Date.now().toString(36) + (++_evtSeq).toString(36) + Math.random().toString(36).slice(2, 6);
      const content = JSON.stringify({ date: ev.date || "", time: ev.time || "", title: ev.title || "Event", where: ev.where || "", blurb: ev.blurb || "", accent: ev.accent || "var(--clay)", image: ev.image || "", imgPub: String(ev.imgPub || ""), imgPos: ev.imgPos && typeof ev.imgPos === "object" ? { x: +ev.imgPos.x || 0, y: +ev.imgPos.y || 0 } : null, imgZoom: typeof ev.imgZoom === "number" && ev.imgZoom > 1 ? ev.imgZoom : 1, groupId, exceptions: _evExceptions(ev.exceptions), noRsvp: !!ev.noRsvp, until: ev.until || "", recur: ev.recur || "", day: ev.date ? (/* @__PURE__ */ new Date(ev.date + "T12:00")).getDay() : 0, nth: ev.recur === "monthly" ? (/* @__PURE__ */ new Date(ev.date + "T12:00")).getDate() >= 29 ? -1 : Math.ceil((/* @__PURE__ */ new Date(ev.date + "T12:00")).getDate() / 7) : null });
      const evt = finalizeEvent2({ kind: 30078, created_at: Math.floor(Date.now() / 1e3), tags: [["d", "trinityone/event:" + id], ["t", NET], ["t", groupId], ["p", cp]], content }, sk);
      try {
        await _publishAny(publishSetFor(cp), evt);
      } catch (e) {
        console.warn("[fellowship] publishGroupEvent failed", e);
        return null;
      }
      return { id, ...JSON.parse(content) };
    },
    // the wider networks/groups-of-churches this church belongs to (it publishes network:<networkPub>)
    subscribeChurchNetworks(churchNpub, cb) {
      return window.Fellowship._subChurchAddr(churchNpub, "trinityone/network:", (c, id) => ({ networkPub: id, npub: (() => {
        try {
          return npubEncode(id);
        } catch {
          return "";
        }
      })() }), cb);
    },
    // a network's broadcast announcements (kind-1 authored by the network, tagged net-announce); newest first
    subscribeNetworkAnnouncements(networkNpub, onPosts) {
      const pubk = toPub(networkNpub);
      if (!pubk) {
        onPosts([]);
        return () => {
        };
      }
      const byId = /* @__PURE__ */ new Map();
      const emit = () => onPosts([...byId.values()].sort((a, b) => (b.ts || 0) - (a.ts || 0)));
      const sub = pool.subscribeMany(_netRelays(window.Fellowship.relays), [{ kinds: [1], authors: [pubk], "#t": ["net-announce"] }], {
        onevent(e) {
          byId.set(e.id, { id: e.id, text: e.content, ts: e.created_at, networkPub: pubk });
          emit();
        },
        oneose() {
          emit();
        }
      });
      return () => {
        try {
          sub.close();
        } catch {
        }
      };
    },
    // ── a network's announcements + events, SEALED (Networks N5b, 365dff7a; ported 2026-11-18). The cleartext reader above is refused by every
    // walled relay; since member step 1 (2026-11-19) the member app reads only this, and the one above has no caller in app/.
    //   REQ authors:[network], kind 30078, t=trinityone -- the d-prefix (netann: / netevent:) is filtered here, because a relay filter matches
    //   `#d` exactly. The relay serves these to a member of a church that JOINED the network with the matching scope, and never to that
    //   church's marked children (netReader, scripts/gateway.mjs). The ring that opens them arrives as the CHURCH's hop-2 document
    //   (netkeyc:<network>, church-authored, sealed under the church name key) through the church-docs hub. Until it has, cb gets state
    //   'locked' -- never an error, never an empty list dressed up as "nothing posted".
    // cb({ state: 'locked' | 'ready', announcements: [{id, text, ts, networkPub}], events: [{id, ...event fields, ts, networkPub}], unreadable })
    // Callers (rule 2): app/app.jsx's network-content effect (behind NETWORKS_ENABLED, and only once the member is cleared as not a child).
    subscribeNetworkContent(networkNpub, churchNpub, cb) {
      const np = toPub(networkNpub), cp = toPub(churchNpub);
      if (!np || !cp) {
        try {
          cb({ state: "locked", announcements: [], events: [], unreadable: 0 });
        } catch {
        }
        return () => {
        };
      }
      const raw = /* @__PURE__ */ new Map();
      const dead = /* @__PURE__ */ new Map();
      let ring = null, ringAt = 0, eosed = false;
      const emit = _coalesce(() => {
        const announcements = [], events = [];
        let unreadable = 0;
        if (ring) {
          for (const [d, e] of raw) {
            const body = openPost(e.content, ring);
            if (!body) {
              unreadable++;
              continue;
            }
            if (d.startsWith(NETEVENT_D)) events.push({ id: d.slice(NETEVENT_D.length), ...netEventFields(body), ts: e.created_at, networkPub: np });
            else announcements.push({ id: d.slice(NETANN_D.length), text: String(body.text || ""), ts: e.created_at, networkPub: np });
          }
        }
        announcements.sort((a, b) => (b.ts || 0) - (a.ts || 0));
        events.sort((a, b) => (a.date || "").localeCompare(b.date || ""));
        if (!ring && !eosed) return;
        try {
          cb({ state: ring ? "ready" : "locked", announcements, events, unreadable });
        } catch (err) {
          _featureFailed("network content", np, err);
        }
      });
      const stopKey = _onChurchDocs(cp, {
        emit,
        want: [NETKEYC_D],
        onevent(e, d) {
          if (d !== NETKEYC_D + np || e.pubkey !== cp) return;
          if ((e.created_at || 0) < ringAt) return;
          if (e.tags.some((t) => t[0] === "deleted") || !e.content) {
            ringAt = e.created_at || 0;
            ring = null;
            emit();
            return;
          }
          const r = openHop2(e.content, _nameKeys.get(cp) || []);
          if (!r) return;
          ringAt = e.created_at || 0;
          ring = r;
          emit();
        },
        oneose() {
          eosed = true;
          emit();
        }
      });
      const sub = pool.subscribeMany(_netRelays(window.Fellowship.relays), [{ kinds: [30078], authors: [np], "#t": [NET] }], {
        onevent(e) {
          const d = (e.tags.find((t) => t[0] === "d") || [])[1] || "";
          if (e.pubkey !== np || !d.startsWith(NETANN_D) && !d.startsWith(NETEVENT_D)) return;
          const prev = raw.get(d);
          if (prev && ((prev.created_at || 0) > (e.created_at || 0) || (prev.created_at || 0) === (e.created_at || 0) && prev.id < e.id)) return;
          if ((dead.get(d) || -1) >= (e.created_at || 0)) return;
          if (e.tags.some((t) => t[0] === "deleted") || !e.content) {
            raw.delete(d);
            dead.set(d, Math.max(dead.get(d) || 0, e.created_at || 0));
          } else raw.set(d, e);
          emit();
        },
        oneose() {
          eosed = true;
          emit();
        }
      });
      return () => {
        try {
          emit.cancel();
        } catch {
        }
        try {
          stopKey();
        } catch {
        }
        try {
          sub.close();
        } catch {
        }
      };
    },
    // ── serving requests the church p-tagged to ME ("can you serve?") ──
    subscribeMyServingRequests(onReqs) {
      const me = window.Fellowship.myPubkey;
      if (!me) {
        onReqs([]);
        return () => {
        };
      }
      const REQUEST_D = "trinityone/request:";
      const byId = /* @__PURE__ */ new Map();
      const lockedRaw = /* @__PURE__ */ new Map();
      const emit = () => onReqs([...byId.values()].sort((a, b) => (b.ts || 0) - (a.ts || 0)));
      const handlers = {
        onevent(e) {
          const d = (e.tags.find((t) => t[0] === "d") || [])[1] || "";
          if (!d.startsWith(REQUEST_D)) return;
          const id = d.slice(REQUEST_D.length);
          if (e.tags.some((t) => t[0] === "deleted") || !e.content) {
            if (e.pubkey === (window.Fellowship.churchPub || "")) {
              byId.delete(id);
              emit();
            }
            return;
          }
          const cp = (e.tags.find((t) => t[0] === "church") || [])[1] || e.pubkey;
          const c = _openChurchDoc(cp, e.content);
          if (c === null) {
            lockedRaw.set(id, e);
            const waiting = !(_nameKeys.get(cp) || []).length || (e.created_at || 0) > (_nameKeyTs.get(cp) || 0);
            byId.set(id, { id, church: cp, ...waiting ? { _locked: true } : { _unreadable: true }, ts: e.created_at });
            emit();
            return;
          }
          lockedRaw.delete(id);
          byId.set(id, { id, church: cp, ...c, ts: e.created_at });
          emit();
        },
        oneose() {
          if (byId.size) emit();
        }
        // sticky: don't blank the "you're serving" card on a reconnect's empty EOSE
      };
      const sub = pool.subscribeMany(_netRelays(window.Fellowship.relays), [{ kinds: [30078], "#p": [me], "#t": [NET] }], handlers);
      const stopKey = _onNameKey(() => {
        for (const e of [...lockedRaw.values()]) handlers.onevent(e);
      });
      return () => {
        try {
          sub.close();
        } catch {
        }
        stopKey();
      };
    },
    // member -> church: reply to a serving request (accept/decline/swap) — p-tagged to the church
    async respondToServingRequest(churchNpub, requestId, verdict, swapTo, slot) {
      if (!sk) await window.Fellowship.ready;
      const cp = toPub(churchNpub);
      if (!cp || !sk) return;
      const swapHex = verdict === "swap" ? toPub(swapTo) || "" : "";
      const body = { request: requestId, v: verdict, swapTo: swapTo || "" };
      if (swapHex && slot && typeof slot === "object") {
        body.slot = {};
        for (const f of ["serviceId", "teamId", "roleId", "teamName", "role", "date", "time", "service"]) {
          if (typeof slot[f] === "string") body.slot[f] = slot[f].slice(0, 80);
        }
      }
      const content = _sealChurchDocMember(cp, body);
      const replyTags = [["d", "trinityone/reqreply:" + requestId], ["t", NET], ["p", cp]];
      if (swapHex && swapHex !== cp && swapHex !== window.Fellowship.myPubkey) replyTags.push(["p", swapHex]);
      const evt = finalizeEvent2(_monotonicF({ kind: 30078, created_at: Math.floor(Date.now() / 1e3), tags: replyTags, content }), sk);
      try {
        await _publishAny(publishSetFor(cp), evt);
      } catch (e) {
        return { ok: false, reason: _pubReason(e) };
      }
      return { ok: true, evt };
    },
    // ── THE TEAMMATE'S HALF OF A SWAP (owner, 2026-10-02) ───────────────────────────────────────────────────
    // The asker's reply (respondToServingRequest, verdict 'swap') now reaches the named teammate's phone, and this
    // is how the teammate answers it. The answer is one more member-authored doc under the SAME prefix the relay
    // already admits from members — `reqreply:swapans~<askerRequestId>` — so it needs no new document type and no
    // relay change: it is p-tagged to the church (so the console reads it, which is what lets a steward confirm the
    // swap with one tap) and to the asker (so their phone can say "Colin said yes").
    //
    // THE ANSWER CONFIRMS NOTHING BY ITSELF. It is a member saying "yes, I'd cover that"; the rota changes only when
    // a steward confirms from the rota the church holds, and the console checks the answer's AUTHOR is the person
    // the asker named. One document per (teammate, request), at a fixed d-tag, so answering again replaces it.
    async answerSwapAsk(churchNpub, ask, yes) {
      if (!sk) await window.Fellowship.ready;
      const cp = toPub(churchNpub);
      if (!cp || !sk) return { ok: false, reason: "not-sent" };
      const to = toPub(ask && ask.from) || "";
      const rid = ask && typeof ask.id === "string" ? ask.id.slice(0, 100) : "";
      if (!to || !rid) return { ok: false, reason: "not-sent" };
      const content = _sealChurchDocMember(cp, { request: rid, v: yes ? "swapyes" : "swapno", for: to });
      const tags = [["d", "trinityone/reqreply:swapans~" + rid], ["t", NET], ["p", cp]];
      if (to !== cp) tags.push(["p", to]);
      const evt = finalizeEvent2(_monotonicF({ kind: 30078, created_at: Math.floor(Date.now() / 1e3), tags, content }), sk);
      try {
        await _publishAny(publishSetFor(cp), evt);
      } catch (e) {
        return { ok: false, reason: _pubReason(e) };
      }
      return { ok: true, evt };
    },
    // Swap asks addressed to ME, and answers to MY asks. onTraffic({ asks: [{ id, from, church, slot, ts }],
    // answers: { <myRequestId>: { <authorPubkey>: { by, yes, ts } } } }).
    //
    // ANSWERS ARE KEPT PER AUTHOR, NOT PER REQUEST. Any member can write a `swapans~` document for any request, so a
    // map keyed by request alone let one stranger's forged answer overwrite the real teammate's — and the asker's
    // screen, which only trusts the person it named, would then have shown neither. Held per author, a forgery sits
    // beside the real answer and the reader picks the one that counts.
    //
    // WHAT MAKES A DOC AN ASK: authored by someone else, `reqreply:<id>`, opens under the church's name key, says
    // `v: 'swap'` and names ME in `swapTo`. WHAT MAKES ONE AN ANSWER: `reqreply:swapans~<id>`, says swapyes/swapno
    // and names ME in `for`. Everything else under that prefix (the church's other members' accepts and declines,
    // which this phone is also served) is ignored, never shown.
    //
    // KNOWN LIMIT, stated: if the asker later changes their reply (accepts, declines, or asks someone else), the new
    // document no longer p-tags this teammate, so THIS live subscription never sees it and the ask stays on the
    // teammate's screen until the app next restarts. It is harmless — the console confirms a swap only while the
    // asker's CURRENT reply still names this teammate — but it can show one stale card.
    subscribeSwapTraffic(onTraffic) {
      const me = window.Fellowship.myPubkey;
      if (!me) {
        onTraffic({ asks: [], answers: {} });
        return () => {
        };
      }
      const RR = "trinityone/reqreply:", ANS = "swapans~";
      const asks = /* @__PURE__ */ new Map();
      const answers = /* @__PURE__ */ new Map();
      const lockedRaw = /* @__PURE__ */ new Map();
      const clip = (v) => typeof v === "string" ? v.slice(0, 80) : "";
      const emit = () => onTraffic({
        asks: [...asks.values()].sort((a, b) => (b.ts || 0) - (a.ts || 0)),
        answers: Object.fromEntries([...answers].map(([rid, byAuthor]) => [rid, { ...byAuthor }]))
      });
      const handlers = {
        onevent(e) {
          const d = (e.tags.find((t) => t[0] === "d") || [])[1] || "";
          if (!d.startsWith(RR) || e.pubkey === me || !e.content) return;
          const rest = d.slice(RR.length);
          const cp = e.tags.filter((t) => t[0] === "p").map((t) => t[1]).find((x) => x && x !== me) || "";
          if (!cp) return;
          const o = _openChurchDoc(cp, e.content);
          if (o === null) {
            lockedRaw.set(e.id, e);
            return;
          }
          lockedRaw.delete(e.id);
          if (rest.startsWith(ANS)) {
            const rid = rest.slice(ANS.length);
            if (!rid || toPub(o.for) !== me || o.v !== "swapyes" && o.v !== "swapno") return;
            const byAuthor = answers.get(rid) || {};
            const prev2 = byAuthor[e.pubkey];
            if (prev2 && prev2.ts >= e.created_at) return;
            byAuthor[e.pubkey] = { id: rid, by: e.pubkey, yes: o.v === "swapyes", ts: e.created_at };
            answers.set(rid, byAuthor);
            emit();
            return;
          }
          if (!rest || o.v !== "swap" || toPub(o.swapTo) !== me) return;
          const key = e.pubkey + "|" + rest;
          const prev = asks.get(key);
          if (prev && prev.ts >= e.created_at) return;
          const sl = o.slot && typeof o.slot === "object" ? o.slot : {};
          asks.set(key, {
            id: rest,
            from: e.pubkey,
            church: cp,
            ts: e.created_at,
            slot: {
              serviceId: clip(sl.serviceId),
              teamId: clip(sl.teamId),
              roleId: clip(sl.roleId),
              teamName: clip(sl.teamName),
              role: clip(sl.role),
              date: clip(sl.date),
              time: clip(sl.time),
              service: clip(sl.service)
            }
          });
          emit();
        },
        oneose() {
          emit();
        }
      };
      const sub = pool.subscribeMany(_netRelays(window.Fellowship.relays), [{ kinds: [30078], "#p": [me], "#t": [NET] }], handlers);
      const stopKey = _onNameKey(() => {
        for (const e of [...lockedRaw.values()]) handlers.onevent(e);
      });
      return () => {
        try {
          sub.close();
        } catch {
        }
        stopKey();
      };
    },
    // my replies to serving requests (own reqreply docs) -> { requestId: verdict }
    subscribeMyReqReplies(onReplies) {
      const me = window.Fellowship.myPubkey;
      if (!me) {
        onReplies({});
        return () => {
        };
      }
      const RR = "trinityone/reqreply:";
      const byReq = {};
      const swapTo = {};
      const lockedRaw = /* @__PURE__ */ new Map();
      const handlers = {
        // C-4: my own replies are sealed under the church name key now. The church is the ['p'] tag — these
        // are MY documents addressed to it. _openChurchDoc opens the cleartext ones written before C-4 too.
        // A reply I cannot open yet is recorded as 'locked', never dropped: I DID answer, and dropping it put the
        // request back in front of me as unanswered (audit 2026-09-30, finding 13). Re-read when the key lands.
        onevent(e) {
          const d = (e.tags.find((t) => t[0] === "d") || [])[1] || "";
          if (!d.startsWith(RR)) return;
          const id = d.slice(RR.length);
          try {
            const cp = (e.tags.find((t) => t[0] === "p") || [])[1] || "";
            const o = _openChurchDoc(cp, e.content);
            if (o) {
              lockedRaw.delete(id);
              byReq[id] = o.v;
              if (o.v === "swap" && o.swapTo) swapTo[id] = o.swapTo;
              else delete swapTo[id];
            } else {
              lockedRaw.set(id, e);
              if (!byReq[id]) byReq[id] = "locked";
            }
            onReplies({ ...byReq }, { swapTo: { ...swapTo } });
          } catch {
          }
        },
        oneose() {
          onReplies({ ...byReq }, { swapTo: { ...swapTo } });
        }
      };
      const sub = pool.subscribeMany(_netRelays(window.Fellowship.relays), [{ kinds: [30078], authors: [me], "#t": [NET] }], handlers);
      const stopKey = _onNameKey(() => {
        for (const e of [...lockedRaw.values()]) handlers.onevent(e);
      });
      return () => {
        try {
          sub.close();
        } catch {
        }
        stopKey();
      };
    },
    // member RSVP to a calendar event — one addressable doc per (member,event), p-tagged to church
    //
    // ── THIS WRITER IS IDEMPOTENT. ITS CALLER'S TOGGLE IS NOT. 2026-09-15, chunk 2. ───────────────────────
    // The verdict arrives already decided and goes to a fixed d-tag (`rsvp:<eventId>`), so writing it twice is
    // a no-op. What was dishonest was the answer: `evt | null`, and `_publishAny` throws when nobody answered
    // inside WEDGE_ACK_MS as well as when a relay refused. So a member who tapped "Going" over a slow relay was
    // told the church had not been told, while it had. Then — the part that costs her her answer — the
    // subscription echoed the RSVP back, ctx.setRsvp's `myRsvps[eventId] === verdict` became true, and tapping
    // the same button to make sure computed a WITHDRAWAL. Two taps meaning "yes" leave her marked not going.
    // NOW: `{ ok, evt, reason }` from the shared `_pubReason`, so the caller can both say the true thing AND
    // remember what it last tried — see setRsvp in app/app.jsx, which is where the toggle actually lives.
    //
    // ⚠ NO RETRY HERE, AND NEVER. A retry of a TOGGLE is not the same action twice: `setRsvp` recomputes the
    // verdict from state a failure may have desynced, so an automatic second attempt can publish the opposite
    // of what the member asked for. The person taps again if they want to; the wording now tells them what that
    // tap will do. (An object, not a truthy string, for the reason in the moderation note above: the one caller
    // read `if (!sent)` and any truthy failure would have taken the success arm.)
    async setEventRsvp(churchNpub, eventId, verdict) {
      if (!sk) await window.Fellowship.ready;
      const cp = toPub(churchNpub);
      if (!cp || !sk) return { ok: false, reason: "not-sent" };
      const content = JSON.stringify({ event: eventId, v: verdict });
      const evt = finalizeEvent2(_monotonicF({ kind: 30078, created_at: Math.floor(Date.now() / 1e3), tags: [["d", "trinityone/rsvp:" + eventId], ["t", NET], ["p", cp]], content }), sk);
      try {
        await _publishAny(publishSetFor(cp), evt);
      } catch (e) {
        return { ok: false, reason: _pubReason(e) };
      }
      return { ok: true, evt };
    },
    subscribeMyRsvps(onRsvps) {
      const me = window.Fellowship.myPubkey;
      if (!me) {
        onRsvps({});
        return () => {
        };
      }
      const RSVP_D = "trinityone/rsvp:";
      const byEvent = {};
      const sub = pool.subscribeMany(_netRelays(window.Fellowship.relays), [{ kinds: [30078], authors: [me], "#t": [NET] }], {
        onevent(e) {
          const d = (e.tags.find((t) => t[0] === "d") || [])[1] || "";
          if (!d.startsWith(RSVP_D)) return;
          try {
            byEvent[d.slice(RSVP_D.length)] = JSON.parse(e.content).v;
            onRsvps({ ...byEvent });
          } catch {
          }
        },
        oneose() {
          onRsvps({ ...byEvent });
        }
      });
      return () => {
        try {
          sub.close();
        } catch {
        }
      };
    },
    // member sets the Sundays they're unavailable (own addressable doc, p-tagged to church)
    //
    // THIS THROWS ON FAILURE, DELIBERATELY. It used to end `catch {}`, so a refusal was indistinguishable from
    // a save: three members marked themselves away while still pending approval, the relay correctly refused
    // all three, and the app closed the sheet with a success toast. Two of them lost the dates entirely and
    // will be rota'd onto days they refused. The caller must now handle the outcome — see UnavailSheet.
    //
    // _publishBounded, not _publishAny: this is a UI path and a silent relay must not leave the member holding
    // an open sheet for ever.
    async setUnavailable(churchNpub, dates) {
      if (!sk) await window.Fellowship.ready;
      const cp = toPub(churchNpub);
      if (!cp || !sk) throw new Error("not ready");
      const me = window.Fellowship.myPubkey;
      const list = Array.isArray(dates) ? dates : [];
      const content = JSON.stringify({ dates: list });
      const evt = finalizeEvent2(_monotonicF({ kind: 30078, created_at: Math.floor(Date.now() / 1e3), tags: [["d", "trinityone/unavail:" + me], ["t", NET], ["p", cp]], content }), sk);
      try {
        await _publishBounded(publishSetFor(cp), evt);
      } catch (e) {
        try {
          e.reason = _pubReason(e);
        } catch (x) {
        }
        throw e;
      }
      try {
        localStorage.setItem(UNAVAIL_MIRROR + cp, JSON.stringify(list));
      } catch (e) {
      }
      return evt;
    },
    // What this member has already said — so the sheet can SHOW it and let them untick it. The document is
    // addressable and each save replaces the whole array, so without this a member adding one date silently
    // deleted every date they gave before, and could never cancel one.
    getUnavailable(churchNpub) {
      const cp = toPub(churchNpub);
      if (!cp) return [];
      try {
        const v = JSON.parse(localStorage.getItem(UNAVAIL_MIRROR + cp) || "[]");
        return Array.isArray(v) ? v : [];
      } catch (e) {
        return [];
      }
    },
    // ── ASK THE CHURCH WHAT IT ALREADY HOLDS ──────────────────────────────────────────────────────────────
    // The local mirror was the ONLY copy this screen ever read, and that made an ordinary wipe destroy the
    // church's record too: the mirror goes, the sheet opens blank, the member ticks one new Sunday, and each
    // save REPLACES the whole array — so the two Sundays they had already given are deleted from the rota,
    // by them, while adding a third. Nobody is told. Measured by audit 2026-09-14.
    //
    // The document is addressable at the MEMBER'S OWN key and signed by them, so their phone can simply fetch
    // it. The mirror is a cache from here on, not the truth.
    //
    // ⚠ IT ANSWERS `{ dates, complete }`, AND `complete` IS THE WHOLE POINT. A read that nobody answered must
    // never be reported as "you have told them nothing" — that is exactly the shape that armed the relay
    // doc-wipe (B0 in reference/PLAN-ENROLMENT-GAP-2026-09-02.md: "a failed read reports a COMPLETED read of
    // an EMPTY church"), and here it would arm the same replace-with-nothing. A caller that cannot see
    // `complete: true` must refuse to save a replacement.
    //
    // `maxWait` for the reason `_newestByD` carries it: nostr-tools arms its OWN eose timer and calls
    // `oneose` when it expires whether or not a relay answered, so without this a silent socket would report
    // a completed read of an empty document — the very thing this function exists to distinguish.
    readUnavailable(churchNpub, ms = 6e3) {
      const cp = toPub(churchNpub);
      const me = window.Fellowship.myPubkey;
      if (!cp || !me) return Promise.resolve({ dates: [], complete: false });
      return new Promise((resolve) => {
        let best = null, complete = false, done = false;
        const finish = () => {
          if (done) return;
          done = true;
          try {
            sub.close();
          } catch (e) {
          }
          let dates = [];
          if (best) {
            try {
              const o = JSON.parse(best.content || "{}");
              dates = Array.isArray(o.dates) ? o.dates.filter((d) => typeof d === "string") : [];
            } catch (e) {
              dates = [];
            }
          }
          if (complete) {
            try {
              localStorage.setItem(UNAVAIL_MIRROR + cp, JSON.stringify(dates));
            } catch (e) {
            }
          }
          resolve({ dates, complete });
        };
        const sub = pool.subscribeMany(relaysForChurch(cp), [{ kinds: [30078], authors: [me], "#d": ["trinityone/unavail:" + me] }], {
          onevent(e) {
            if (!best || (e.created_at || 0) > (best.created_at || 0)) best = e;
          },
          oneose() {
            complete = true;
            finish();
          },
          maxWait: ms + 5e3
        });
        setTimeout(finish, ms);
      });
    },
    // ── read a church's kind-0 profile (name etc.) -- used when following a church by npub ──
    // FEDERATION Phase 2 — read a church's signed NIP-65 relay-list (kind 10002) and ADOPT the relays it
    // declares, so a member follows relay moves/additions without ever needing a fresh invite link. Only the
    // church's OWN signed list is honoured (e.pubkey === cp), and a relay is adopted ONLY if its NIP-11
    // advertises trinityone.enforces (guardrail: never route gated content to a non-enforcing relay).
    // Additive + fail-closed: adoption only ever GROWS the read union with verified relays; a bad/unreachable
    // one is skipped. Content is signature-verified regardless of which relay served it, so this can't forge.
    subscribeChurchRelays(churchNpub) {
      const cp = toPub(churchNpub);
      if (!cp) return () => {
      };
      const sub = pool.subscribeMany(churchRelays(), [{ kinds: [10002], authors: [cp] }], {
        onevent(e) {
          if (e.pubkey !== cp) return;
          const at = e.created_at || 0;
          if (at > Math.floor(Date.now() / 1e3) + 600) return;
          const seen = _churchList.has(cp) ? _churchList.get(cp).at : _loadHW(cp);
          if (at < seen) return;
          const want = new Set((e.tags || []).filter((t) => t[0] === "r" && /^wss:\/\//i.test(t[1] || "") && !CANONICAL_RELAYS.includes(t[1])).map((t) => t[1]));
          _churchList.set(cp, { at, want });
          _applyChurchList(cp);
        },
        oneose() {
        }
      });
      const onchurn = () => {
        if (_churchList.has(cp)) _applyChurchList(cp);
        _reResolveRelayName(cp);
      };
      if (typeof window !== "undefined" && window.addEventListener) window.addEventListener("trinity-relays", onchurn);
      return () => {
        try {
          if (typeof window !== "undefined") window.removeEventListener("trinity-relays", onchurn);
        } catch {
        }
        try {
          sub.close();
        } catch {
        }
      };
    },
    // FEDERATION Phase 3b — discover relays that have OFFERED to host new churches. Probe a seed set (any
    // configured discovery relays + the canonical pool + relays we already use), read each one's NIP-11, and
    // return only those advertising trinityone.enforces && open && !full. Reachability + the enforces/open
    // flags are all verified here, so a caller only ever sees live, enforcing, accepting relays. Ranked:
    // region match first (nearest), then lightest load. A church with no discovery seed just gets [] (safe).
    // C5 NOTE, so the next reader does not think this path was missed. The console's discoverRelayOffers is
    // gated on membership because its offers feed Auto-find, which ADOPTS what it picks. This one is adopted by
    // nothing: re-grepped at this commit, no screen in app/ and no other engine function calls it or
    // pickRelays() below — they are API surface with no consumer, so an offer here reaches no relay list. If
    // anything ever adopts from it, it needs the same gate the console's has, and a test that counts events on
    // the box rather than picks in the client.
    async discoverRelayOffers(opts) {
      const region = opts && opts.region;
      const seed = [.../* @__PURE__ */ new Set([...window.Fellowship.discoverySeed || [], ...window.Fellowship.CANONICAL_RELAYS || [], ...window.Fellowship.relays || []])];
      const probed = await Promise.all(seed.map(async (url) => {
        const t = await _relayInfo(url);
        if (t && t.enforces === true && t.open === true && !t.full) {
          return { url, operator: t.operator || "", region: t.region || "", churches: t.churches || 0, name: t.name || "" };
        }
        return null;
      }));
      const offers = probed.filter(Boolean);
      offers.sort((a, b) => {
        if (region) {
          const ra = a.region === region ? 0 : 1, rb = b.region === region ? 0 : 1;
          if (ra !== rb) return ra - rb;
        }
        return (a.churches || 0) - (b.churches || 0);
      });
      return offers;
    },
    // Auto-pick N relays (default 2 = primary + backup) from ranked offers, preferring DIFFERENT operators so a
    // backup is real redundancy (one operator down ≠ church down). Backfills same-operator only if nothing else.
    pickRelays(offers, n) {
      n = n || 2;
      const picked = [], ops = /* @__PURE__ */ new Set();
      for (const o of offers || []) {
        if (picked.length >= n) break;
        if (o.operator && ops.has(o.operator)) continue;
        picked.push(o);
        if (o.operator) ops.add(o.operator);
      }
      if (picked.length < n) for (const o of offers || []) {
        if (picked.length >= n) break;
        if (!picked.includes(o)) picked.push(o);
      }
      return picked;
    },
    // M-9: is this code a CHURCH, before we announce membership to it? Returns 'church' | 'not-found' | 'unknown'.
    //
    // REWRITTEN 2026-09-30 (audit 2026-09-30, finding 4). The first version asked for ANY kind-0 or kind-30078
    // authored by the code — and every member has both (their profile, and their own member:<church> doc), so
    // it passed a steward's personal code or a friend's, the very case it was named after. And querySync never
    // throws: an unreachable relay resolves empty, so a dead link said "not found", against the owner's rule.
    //
    // THE SIGNAL: the church's join policy, `trinityone/joinpolicy:<cp>`. It is the one church document a
    // not-yet-member may read (canRead serves it to anyone), every church publishes one at setup and every
    // console boot repairs a missing one, and a TrinityOne relay ACCEPTS it only for a church it hosts
    // (gateway accept(): leaderOf/stewardCan on the d-tag's church). So a member's key can never have one.
    // That guarantee holds only on our relay software, which is why the question goes ONLY to relays that are
    // proved — never wider than the old ungated read (CLAUDE.md rule 10). PROVED WITHOUT RECORDING: a relay the
    // gate already admits for this church (_gate.admits, read-only), or one that passes isNetworkRelay now — the
    // same proof the gate and adoptInviteRelays use, which writes nothing. It used _gate.refresh(list, cp), and the
    // gate then kept ONE church label per address, so checking church X re-labelled a shared relay away from a church
    // the member already follows, dropping it there until the next re-proof (audit of 9862cdd, finding 4). The gate
    // keeps one label per church now (2026-10-24), and this stays read-only anyway: checking a church the member
    // may never join should leave nothing behind.
    //
    // THE ANSWER: 'church' if any proved relay returns that document; 'not-found' only if EVERY proved relay
    // really answered (a genuine end-of-results, not the library's timer) and the invite's own relay is not
    // still pending; otherwise 'unknown', which the app retries and never shows as "not found".
    // Owner decision 2026-09-03: never say "not found" just because a relay didn't answer.
    async checkChurch(npubOrHex) {
      const cp = toPub(npubOrHex);
      if (!cp) return "not-found";
      const candidates = [...new Set([...churchRelaysRaw(), ..._loadChurchBoxes(cp)].filter(Boolean))];
      const proved = await Promise.all(candidates.map(async (u) => {
        try {
          if (_gate.admits(u, cp)) return u;
        } catch (e) {
        }
        try {
          return await isNetworkRelay2(cp, u) ? u : null;
        } catch (e) {
          return null;
        }
      }));
      const relays = proved.filter(Boolean);
      if (!relays.length) return "unknown";
      const d = "trinityone/joinpolicy:" + cp;
      const answers = await Promise.all(relays.map((u) => _askOneRelay(u, { kinds: [30078], "#d": [d] }, 8e3)));
      const isPolicy = (e) => !!e && e.kind === 30078 && (e.tags || []).some((t) => t[0] === "d" && t[1] === d) && (e.pubkey === cp || (e.tags || []).some((t) => t[0] === "church" && t[1] === cp));
      if (answers.some((a) => a.events.some(isPolicy))) return "church";
      if (_getInvitePending().some((p) => p.cp === cp)) return "unknown";
      return answers.every((a) => a.answered) ? "not-found" : "unknown";
    },
    // A NETWORK'S PUBLIC PROFILE (kind-0) for the member app's Network tab title (Networks member step 1, 2026-11-19). Hands the RAW newest event
    // to cb -- the app decides what it may use (app/app.jsx netProfileOf: signed by the network key, short_name capped). Read over the same two
    // gated sets the member already reads a network from: the shared pool (as subscribeChurchProfile did for a network) and the member's relays
    // (as subscribeNetworkContent does). An event from any other author is dropped here as well.
    // Callers (rule 2): app/app.jsx's network-profile effect only.
    subscribeNetworkProfile(networkNpub, cb) {
      const np = toPub(networkNpub);
      if (!np) return () => {
      };
      let latest = -1;
      const relays = [.../* @__PURE__ */ new Set([...groupReadRelays(np), ..._netRelays(window.Fellowship.relays)])];
      const sub = pool.subscribeMany(relays, [{ kinds: [0], authors: [np] }], {
        onevent(e) {
          if (!e || e.pubkey !== np || (e.created_at || 0) <= latest) return;
          latest = e.created_at || 0;
          try {
            cb({ kind: e.kind, pubkey: e.pubkey, created_at: e.created_at, content: e.content });
          } catch {
          }
        },
        oneose() {
        }
      });
      return () => {
        try {
          sub.close();
        } catch {
        }
      };
    },
    subscribeChurchProfile(churchNpub, onProfile) {
      const pubk = toPub(churchNpub);
      if (!pubk) {
        onProfile(null);
        return () => {
        };
      }
      let latest = 0;
      const sub = pool.subscribeMany(groupReadRelays(pubk), [{ kinds: [0], authors: [pubk] }], {
        // This is the one place the church's OWN doc is read, so it is where its photo decision is learned.
        // Everything else asks _churchPhotosOff() rather than keeping a second copy of the answer.
        onevent(e) {
          if (e.created_at < latest) return;
          latest = e.created_at;
          try {
            const c = JSON.parse(e.content);
            _notePhotoPolicy(pubk, c);
            onProfile(c);
          } catch {
          }
        },
        oneose() {
        }
      });
      return () => {
        try {
          sub.close();
        } catch {
        }
      };
    },
    // ── self-encryption (NIP-44 to one's own key): for encrypting on-device secrets at rest, e.g. the
    // wallet's bearer ecash in localStorage. Synchronous; returns null if the key isn't loaded yet. ──
    encryptSelf(str) {
      try {
        return sk && pub ? encrypt(String(str), getConversationKey(sk, pub)) : null;
      } catch {
        return null;
      }
    },
    decryptSelf(ct) {
      try {
        return sk && pub ? decrypt(String(ct), getConversationKey(sk, pub)) : null;
      } catch {
        return null;
      }
    },
    // ── Wallet backup (NIP-60-aligned): one replaceable doc, encrypted to the member's OWN key ──
    // The in-app Cashu wallet (mint + proofs) is mirrored here so a reinstall restores the balance
    // from the same identity + relays — the wallet IS the Nostr identity. d = 'trinityone/wallet:<suffix>'.
    // Always written over churchRelays() so it lands on the canonical relays (master-01) for recovery.
    async publishWalletBackup(suffix, obj) {
      if (!sk || !pub) return null;
      let content;
      try {
        content = encrypt(JSON.stringify(obj), getConversationKey(sk, pub));
      } catch (e) {
        return null;
      }
      const evt = finalizeEvent2({ kind: 30078, created_at: Math.floor(Date.now() / 1e3), tags: [["d", "trinityone/wallet:" + suffix], ["t", NET]], content }, sk);
      try {
        await _publishAny(churchRelays(), evt);
      } catch (e) {
        console.warn("[fellowship] wallet backup failed", e);
      }
      return evt;
    },
    subscribeWalletBackup(suffix, onDoc) {
      if (!pub) {
        onDoc(null);
        return () => {
        };
      }
      let latest = 0;
      const sub = pool.subscribeMany(churchRelays(), [{ kinds: [30078], authors: [pub], "#d": ["trinityone/wallet:" + suffix] }], {
        onevent(e) {
          if (e.created_at < latest) return;
          latest = e.created_at;
          try {
            onDoc(JSON.parse(decrypt(e.content, getConversationKey(sk, pub))));
          } catch {
          }
        },
        oneose() {
        }
      });
      return () => {
        try {
          sub.close();
        } catch {
        }
      };
    }
  };
  window.Fellowship.ready = init().catch((e) => console.error("[fellowship] init failed", e));
  try {
    setTimeout(() => {
      try {
        _gate.refresh(churchRelaysRaw(), window.Fellowship.churchPub);
      } catch (e) {
      }
    }, 0);
  } catch (e) {
  }
})();
