/* Minimal CLVM helpers: SExp, serialization, tree hash, curry, bech32.
   Classic script, no modules. Exposes window.CLVM. */
(function () {
  "use strict";

  /* ---------- bytes / hex ---------- */
  function hexToBytes(hex) {
    hex = String(hex).trim().replace(/^0x/i, "");
    if (hex.length % 2) hex = "0" + hex;
    var out = new Uint8Array(hex.length / 2);
    for (var i = 0; i < out.length; i++) out[i] = parseInt(hex.substr(i * 2, 2), 16);
    return out;
  }
  function bytesToHex(bytes) {
    var s = "";
    for (var i = 0; i < bytes.length; i++) s += ("0" + bytes[i].toString(16)).slice(-2);
    return s;
  }
  function concatBytes(parts) {
    var len = 0, i;
    for (i = 0; i < parts.length; i++) len += parts[i].length;
    var out = new Uint8Array(len), off = 0;
    for (i = 0; i < parts.length; i++) { out.set(parts[i], off); off += parts[i].length; }
    return out;
  }
  function utf8Bytes(str) { return new TextEncoder().encode(str); }

  /* ---------- SHA-256 (sync, from FIPS 180-4) ---------- */
  var K = [
    0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
    0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
    0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
    0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
    0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
    0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
    0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
    0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2
  ];
  function sha256(msg) {
    var H = [0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19];
    var bitLen = msg.length * 8;
    var paddedLen = (((msg.length + 9 + 63) >> 6) << 6);
    var buf = new Uint8Array(paddedLen);
    buf.set(msg);
    buf[msg.length] = 0x80;
    var dv = new DataView(buf.buffer);
    dv.setUint32(paddedLen - 4, bitLen >>> 0);
    dv.setUint32(paddedLen - 8, Math.floor(bitLen / 4294967296));
    var w = new Uint32Array(64);
    function rotr(x, n) { return (x >>> n) | (x << (32 - n)); }
    for (var block = 0; block < paddedLen; block += 64) {
      var t;
      for (t = 0; t < 16; t++) w[t] = dv.getUint32(block + t * 4);
      for (t = 16; t < 64; t++) {
        var s0 = rotr(w[t-15],7) ^ rotr(w[t-15],18) ^ (w[t-15] >>> 3);
        var s1 = rotr(w[t-2],17) ^ rotr(w[t-2],19) ^ (w[t-2] >>> 10);
        w[t] = (w[t-16] + s0 + w[t-7] + s1) >>> 0;
      }
      var a=H[0],b=H[1],c=H[2],d=H[3],e=H[4],f=H[5],g=H[6],h=H[7];
      for (t = 0; t < 64; t++) {
        var S1 = rotr(e,6) ^ rotr(e,11) ^ rotr(e,25);
        var ch = (e & f) ^ (~e & g);
        var t1 = (h + S1 + ch + K[t] + w[t]) >>> 0;
        var S0 = rotr(a,2) ^ rotr(a,13) ^ rotr(a,22);
        var maj = (a & b) ^ (a & c) ^ (b & c);
        var t2 = (S0 + maj) >>> 0;
        h=g; g=f; f=e; e=(d+t1)>>>0; d=c; c=b; b=a; a=(t1+t2)>>>0;
      }
      H[0]=(H[0]+a)>>>0; H[1]=(H[1]+b)>>>0; H[2]=(H[2]+c)>>>0; H[3]=(H[3]+d)>>>0;
      H[4]=(H[4]+e)>>>0; H[5]=(H[5]+f)>>>0; H[6]=(H[6]+g)>>>0; H[7]=(H[7]+h)>>>0;
    }
    var out = new Uint8Array(32), odv = new DataView(out.buffer);
    for (var i = 0; i < 8; i++) odv.setUint32(i * 4, H[i]);
    return out;
  }

  /* ---------- SExp ---------- */
  // atom: {atom:Uint8Array}   pair: {pair:[first,rest]}
  function atom(bytes) { return { atom: bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes) }; }
  function cons(a, b) { return { pair: [a, b] }; }
  var NIL = atom(new Uint8Array(0));
  function intAtom(n) {
    n = BigInt(n);
    if (n === 0n) return atom(new Uint8Array(0));
    var neg = n < 0n, v = neg ? -n : n, bytes = [];
    while (v > 0n) { bytes.unshift(Number(v & 0xffn)); v >>= 8n; }
    if (!neg && (bytes[0] & 0x80)) bytes.unshift(0);
    if (neg) { // two's complement minimal
      var i;
      for (i = 0; i < bytes.length; i++) bytes[i] = (~bytes[i]) & 0xff;
      for (i = bytes.length - 1; i >= 0; i--) { bytes[i] = (bytes[i] + 1) & 0xff; if (bytes[i]) break; }
      if (!(bytes[0] & 0x80)) bytes.unshift(0xff);
    }
    return atom(new Uint8Array(bytes));
  }
  // JS value -> SExp: null/undefined=nil, number/bigint=int atom,
  // Uint8Array=atom, Array=list, {atom}/{pair}=as-is
  function toSExp(v) {
    if (v === null || v === undefined) return NIL;
    if (v instanceof Uint8Array) return atom(v);
    if (typeof v === "number" || typeof v === "bigint") return intAtom(v);
    if (Array.isArray(v)) {
      var out = NIL;
      for (var i = v.length - 1; i >= 0; i--) out = cons(toSExp(v[i]), out);
      return out;
    }
    if (v.atom || v.pair) return v;
    throw new Error("cannot convert to SExp: " + v);
  }
  function serialize(sexp) {
    var parts = [];
    (function write(s) {
      if (s.pair) { parts.push(new Uint8Array([0xff])); write(s.pair[0]); write(s.pair[1]); return; }
      var a = s.atom, len = a.length;
      if (len === 0) { parts.push(new Uint8Array([0x80])); return; }
      if (len === 1 && a[0] < 0x80) { parts.push(a); return; }
      if (len < 0x40) parts.push(new Uint8Array([0x80 | len]));
      else if (len < 0x2000) parts.push(new Uint8Array([0xc0 | (len >> 8), len & 0xff]));
      else if (len < 0x100000) parts.push(new Uint8Array([0xe0 | (len >> 16), (len >> 8) & 0xff, len & 0xff]));
      else if (len < 0x8000000) parts.push(new Uint8Array([0xf0 | (len >> 24), (len >> 16) & 0xff, (len >> 8) & 0xff, len & 0xff]));
      else parts.push(new Uint8Array([0xf8, (len >>> 24) & 0xff, (len >> 16) & 0xff, (len >> 8) & 0xff, len & 0xff]));
      parts.push(a);
    })(sexp);
    return concatBytes(parts);
  }
  function parse(bytes) {
    var pos = 0;
    function read() {
      if (pos >= bytes.length) throw new Error("unexpected end of CLVM");
      var b = bytes[pos++];
      if (b === 0xff) { var f = read(); return cons(f, read()); }
      if (b === 0x80) return NIL;
      if (b < 0x80) return atom(new Uint8Array([b]));
      var len, mask;
      if ((b & 0xc0) === 0x80) { len = b & 0x3f; }
      else if ((b & 0xe0) === 0xc0) { len = ((b & 0x1f) << 8) | bytes[pos++]; }
      else if ((b & 0xf0) === 0xe0) { len = ((b & 0x0f) << 16) | (bytes[pos] << 8) | bytes[pos+1]; pos += 2; }
      else if ((b & 0xf8) === 0xf0) { len = ((b & 0x07) << 24) | (bytes[pos] << 16) | (bytes[pos+1] << 8) | bytes[pos+2]; pos += 3; }
      else if (b === 0xf8) { len = (bytes[pos] << 24) | (bytes[pos+1] << 16) | (bytes[pos+2] << 8) | bytes[pos+3]; pos += 4; }
      else throw new Error("bad CLVM length prefix");
      var a = bytes.slice(pos, pos + len); pos += len;
      if (a.length !== len) throw new Error("truncated CLVM atom");
      return atom(a);
    }
    var out = read();
    if (pos !== bytes.length) throw new Error("trailing bytes in CLVM");
    return out;
  }
  function treeHash(sexp) {
    if (sexp.pair) {
      return sha256(concatBytes([new Uint8Array([2]), treeHash(sexp.pair[0]), treeHash(sexp.pair[1])]));
    }
    return sha256(concatBytes([new Uint8Array([1]), sexp.atom]));
  }
  // curry prog with args (Uint8Array atom or SExp): (a (q . prog) (c (q . a1) ... 1))
  function curry(progSExp, args) {
    var env = intAtom(1);
    for (var i = args.length - 1; i >= 0; i--) {
      var a = args[i] instanceof Uint8Array ? atom(args[i]) : args[i];
      env = toSExp([4, cons(intAtom(1), a), env]);
    }
    return toSExp([2, cons(intAtom(1), progSExp), env]);
  }

  /* ---------- bech32 (xch address -> puzzle hash) ---------- */
  var CHARSET = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";
  function bech32Decode(addr) {
    addr = String(addr).trim().toLowerCase();
    var pos = addr.lastIndexOf("1");
    if (pos < 1) throw new Error("bad address");
    var hrp = addr.slice(0, pos), data = [];
    for (var i = pos + 1; i < addr.length; i++) {
      var v = CHARSET.indexOf(addr[i]);
      if (v < 0) throw new Error("bad address character");
      data.push(v);
    }
    // verify checksum
    var GEN = [0x3b6a57b2,0x26508e6d,0x1ea119fa,0x3d4233dd,0x2a1462b3], chk = 1, j;
    function polymodStep(v) {
      var top = chk >> 25;
      chk = ((chk & 0x1ffffff) << 5) ^ v;
      for (j = 0; j < 5; j++) if ((top >> j) & 1) chk ^= GEN[j];
    }
    for (i = 0; i < hrp.length; i++) polymodStep(hrp.charCodeAt(i) >> 5);
    polymodStep(0);
    for (i = 0; i < hrp.length; i++) polymodStep(hrp.charCodeAt(i) & 31);
    for (i = 0; i < data.length; i++) polymodStep(data[i]);
    if (chk !== 0x2bc830a3 && chk !== 1) throw new Error("address checksum mismatch"); // Chia = bech32m
    var payload = data.slice(0, -6), acc = 0, bits = 0, out = [];
    for (i = 0; i < payload.length; i++) {
      acc = (acc << 5) | payload[i]; bits += 5;
      while (bits >= 8) { bits -= 8; out.push((acc >> bits) & 0xff); }
    }
    return { hrp: hrp, bytes: new Uint8Array(out) };
  }
  function addressToPuzzleHash(addr) {
    var d = bech32Decode(addr);
    if (d.bytes.length !== 32) throw new Error("address does not hold a 32-byte puzzle hash");
    return d.bytes;
  }
  function puzzleHashToAddress(ph, hrp) {
    hrp = hrp || "xch";
    var acc = 0, bits = 0, data = [], i;
    for (i = 0; i < ph.length; i++) {
      acc = (acc << 8) | ph[i]; bits += 8;
      while (bits >= 5) { bits -= 5; data.push((acc >> bits) & 31); }
    }
    if (bits > 0) data.push((acc << (5 - bits)) & 31);
    var GEN = [0x3b6a57b2,0x26508e6d,0x1ea119fa,0x3d4233dd,0x2a1462b3], chk = 1, j;
    function step(v) {
      var top = chk >> 25;
      chk = ((chk & 0x1ffffff) << 5) ^ v;
      for (j = 0; j < 5; j++) if ((top >> j) & 1) chk ^= GEN[j];
    }
    for (i = 0; i < hrp.length; i++) step(hrp.charCodeAt(i) >> 5);
    step(0);
    for (i = 0; i < hrp.length; i++) step(hrp.charCodeAt(i) & 31);
    for (i = 0; i < data.length; i++) step(data[i]);
    for (i = 0; i < 6; i++) step(0);
    var pm = chk ^ 0x2bc830a3, out = hrp + "1"; // bech32m
    for (i = 0; i < data.length; i++) out += CHARSET[data[i]];
    for (i = 0; i < 6; i++) out += CHARSET[(pm >> (5 * (5 - i))) & 31];
    return out;
  }

  function coinId(parentHex, puzzleHashHex, amount) {
    var amt = intAtom(BigInt(amount)).atom;
    return "0x" + bytesToHex(sha256(concatBytes([
      hexToBytes(parentHex), hexToBytes(puzzleHashHex), amt
    ])));
  }

  window.CLVM = {
    hexToBytes: hexToBytes, bytesToHex: bytesToHex, concatBytes: concatBytes,
    utf8Bytes: utf8Bytes, sha256: sha256, atom: atom, cons: cons, NIL: NIL,
    intAtom: intAtom, toSExp: toSExp, serialize: serialize, parse: parse,
    treeHash: treeHash, curry: curry, addressToPuzzleHash: addressToPuzzleHash,
    puzzleHashToAddress: puzzleHashToAddress, coinId: coinId
  };
})();
