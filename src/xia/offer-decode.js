/* Chia offer string decoder (classic script, no modules).
   offer1... = bech32m( 2-byte big-endian version (1..6)
   || zlib stream compressed with the preset dictionary for that
   version ). Decompressed bytes are a serialized spend bundle:
   u32 coin-spend count, then per spend parent (32) + puzzle hash
   (32) + amount (u64) + puzzle reveal (one CLVM object) + solution
   (one CLVM object), then the 96-byte aggregated signature.
   Logic adapted from the proven Duelist worker decoder
   (apps/worker/src/offer.js): bech32m checksum, dictionary id
   (adler32 of dictionary) and zlib adler trailer are all verified,
   CLVM object lengths are walked exactly, trailing bytes rejected.
   Exposes window.XIAOfferDecode. Decoding is local only; nothing
   here sends or pushes anything. */
(function () {
  "use strict";
  var C = window.CLVM;
  var ZDICT = window.XIA_OFFER_ZDICT || [];

  function invalid(msg) { return new Error(msg); }

  function adler32(bytes) {
    var a = 1, b = 0, i;
    for (i = 0; i < bytes.length; i++) {
      a = (a + bytes[i]) % 65521;
      b = (b + a) % 65521;
    }
    return ((b << 16) | a) >>> 0;
  }
  var dictCache = {};
  function dictionaryFor(version) {
    if (!dictCache[version]) {
      var pieces = ZDICT.slice(0, Math.min(version, ZDICT.length));
      if (!pieces.length) throw invalid("offer dictionary not loaded");
      var total = 0, i;
      for (i = 0; i < pieces.length; i++) total += pieces[i].length / 2;
      var out = new Uint8Array(total), at = 0;
      for (i = 0; i < pieces.length; i++) {
        var piece = C.hexToBytes(pieces[i]);
        out.set(piece, at);
        at += piece.length;
      }
      dictCache[version] = out;
    }
    return dictCache[version];
  }

  var MAX_DECOMPRESSED = 6 * 1024 * 1024;
  function inflate(bytes, pos, dict) {
    var bitPos = 0;
    function bits(n) {
      var v = 0, i, byte;
      for (i = 0; i < n; i++) {
        byte = bytes[pos + (bitPos >> 3)];
        if (byte == null) throw invalid("offer inflate truncated");
        v |= ((byte >> (bitPos & 7)) & 1) << i;
        bitPos++;
      }
      return v;
    }
    function huffman(lengths) {
      var max = 0, i, len;
      for (i = 0; i < lengths.length; i++) if (lengths[i] > max) max = lengths[i];
      var blCount = new Array(max + 1).fill(0);
      var nextCode = new Array(max + 1).fill(0);
      for (i = 0; i < lengths.length; i++) if (lengths[i]) blCount[lengths[i]]++;
      var code = 0;
      for (i = 1; i <= max; i++) {
        code = (code + blCount[i - 1]) << 1;
        nextCode[i] = code;
      }
      var table = {};
      for (i = 0; i < lengths.length; i++) {
        len = lengths[i];
        if (len) table[len + ":" + (nextCode[len]++)] = i;
      }
      return { max: max, table: table };
    }
    function decodeSym(h) {
      var code = 0, len, sym;
      for (len = 1; len <= h.max; len++) {
        code = (code << 1) | bits(1);
        sym = h.table[len + ":" + code];
        if (sym != null) return sym;
      }
      throw invalid("offer inflate bad code");
    }
    var LEN_BASE = [3,4,5,6,7,8,9,10,11,13,15,17,19,23,27,31,
      35,43,51,59,67,83,99,115,131,163,195,227,258];
    var LEN_EXTRA = [0,0,0,0,0,0,0,0,1,1,1,1,2,2,2,2,
      3,3,3,3,4,4,4,4,5,5,5,5,0];
    var DIST_BASE = [1,2,3,4,5,7,9,13,17,25,33,49,65,97,129,
      193,257,385,513,769,1025,1537,2049,3073,4097,6145,8193,
      12289,16385,24577];
    var DIST_EXTRA = [0,0,0,0,1,1,2,2,3,3,4,4,5,5,6,6,
      7,7,8,8,9,9,10,10,11,11,12,12,13,13];
    var out = Array.prototype.slice.call(dict);
    var dictLen = out.length;
    for (;;) {
      var last = bits(1), type = bits(2), i;
      if (type === 0) {
        bitPos = Math.ceil(bitPos / 8) * 8;
        var at = pos + (bitPos >> 3);
        if (at + 4 > bytes.length) throw invalid("offer inflate stored truncated");
        var slen = bytes[at] | (bytes[at + 1] << 8);
        var nlen = bytes[at + 2] | (bytes[at + 3] << 8);
        if (slen !== (nlen ^ 0xffff)) throw invalid("offer inflate stored len");
        if (at + 4 + slen > bytes.length) throw invalid("offer inflate stored truncated");
        for (i = 0; i < slen; i++) out.push(bytes[at + 4 + i]);
        bitPos += (4 + slen) * 8;
      } else {
        var litH, distH, k;
        if (type === 1) {
          var litLen = [], distLen = [];
          for (k = 0; k < 288; k++)
            litLen.push(k < 144 ? 8 : k < 256 ? 9 : k < 280 ? 7 : 8);
          for (k = 0; k < 32; k++) distLen.push(5);
          litH = huffman(litLen); distH = huffman(distLen);
        } else if (type === 2) {
          var hlit = bits(5) + 257, hdist = bits(5) + 1, hclen = bits(4) + 4;
          var order = [16,17,18,0,8,7,9,6,10,5,11,4,12,3,13,2,14,1,15];
          var codeLen = new Array(19).fill(0);
          for (k = 0; k < hclen; k++) codeLen[order[k]] = bits(3);
          var codeH = huffman(codeLen);
          var lengths = [];
          while (lengths.length < hlit + hdist) {
            var sym = decodeSym(codeH), rep;
            if (sym < 16) lengths.push(sym);
            else if (sym === 16) {
              if (!lengths.length) throw invalid("offer inflate repeat with no previous length");
              var prev = lengths[lengths.length - 1];
              rep = 3 + bits(2);
              for (i = 0; i < rep; i++) lengths.push(prev);
            } else if (sym === 17) {
              rep = 3 + bits(3);
              for (i = 0; i < rep; i++) lengths.push(0);
            } else {
              rep = 11 + bits(7);
              for (i = 0; i < rep; i++) lengths.push(0);
            }
          }
          if (lengths.length !== hlit + hdist)
            throw invalid("offer inflate code lengths overrun");
          litH = huffman(lengths.slice(0, hlit));
          distH = huffman(lengths.slice(hlit));
        } else throw invalid("offer inflate block type");
        for (;;) {
          var s = decodeSym(litH);
          if (s < 256) out.push(s);
          else if (s === 256) break;
          else {
            var li = s - 257;
            if (li >= LEN_BASE.length) throw invalid("offer inflate length");
            var length = LEN_BASE[li] + bits(LEN_EXTRA[li]);
            var ds = decodeSym(distH);
            if (ds >= DIST_BASE.length) throw invalid("offer inflate distance");
            var dist = DIST_BASE[ds] + bits(DIST_EXTRA[ds]);
            if (dist > out.length) throw invalid("offer inflate distance far");
            var from = out.length - dist;
            for (i = 0; i < length; i++) out.push(out[from + i]);
          }
          if (out.length - dictLen > MAX_DECOMPRESSED)
            throw invalid("offer too large");
        }
      }
      if (out.length - dictLen > MAX_DECOMPRESSED)
        throw invalid("offer too large");
      if (last) break;
    }
    return {
      bytes: new Uint8Array(out.slice(dictLen)),
      consumed: Math.ceil(bitPos / 8)
    };
  }
  function zlibInflate(bytes, dict) {
    if (bytes.length < 6) throw invalid("offer zlib truncated");
    var cmf = bytes[0], flg = bytes[1];
    if ((cmf & 15) !== 8 || ((cmf << 8) | flg) % 31 !== 0)
      throw invalid("offer zlib header");
    var pos = 2;
    if (flg & 0x20) {
      var dictId = ((bytes[2] << 24) | (bytes[3] << 16)
        | (bytes[4] << 8) | bytes[5]) >>> 0;
      if (dictId !== adler32(dict)) throw invalid("offer dictionary mismatch");
      pos = 6;
    }
    var result = inflate(bytes, pos, dict);
    var adlerAt = pos + result.consumed;
    if (adlerAt + 4 > bytes.length) throw invalid("offer zlib adler truncated");
    if (adlerAt + 4 !== bytes.length) throw invalid("offer zlib trailing bytes");
    var want = ((bytes[adlerAt] << 24) | (bytes[adlerAt + 1] << 16)
      | (bytes[adlerAt + 2] << 8) | bytes[adlerAt + 3]) >>> 0;
    if (want !== adler32(result.bytes)) throw invalid("offer zlib adler mismatch");
    return result.bytes;
  }

  /* Byte length of the one CLVM object starting at offset. */
  function clvmLength(bytes, offset) {
    var b = bytes[offset];
    if (b == null) throw invalid("offer CLVM truncated");
    if (b === 0xff) {
      var first = clvmLength(bytes, offset + 1);
      return 1 + first + clvmLength(bytes, offset + 1 + first);
    }
    if (b === 0x80 || b < 0x80) return 1;
    var len, head;
    if (b < 0xc0) { len = b & 0x3f; head = 1; }
    else if (b < 0xe0) {
      if (offset + 1 >= bytes.length) throw invalid("offer CLVM truncated");
      len = ((b & 0x1f) << 8) | bytes[offset + 1]; head = 2;
    } else if (b < 0xf0) {
      if (offset + 2 >= bytes.length) throw invalid("offer CLVM truncated");
      len = ((b & 0x0f) << 16) | (bytes[offset + 1] << 8) | bytes[offset + 2];
      head = 3;
    } else if (b < 0xf8) {
      if (offset + 3 >= bytes.length) throw invalid("offer CLVM truncated");
      len = ((b & 0x07) << 24) | (bytes[offset + 1] << 16)
        | (bytes[offset + 2] << 8) | bytes[offset + 3];
      head = 4;
    } else if (b === 0xf8) {
      if (offset + 4 >= bytes.length) throw invalid("offer CLVM truncated");
      len = ((bytes[offset + 1] << 24) | (bytes[offset + 2] << 16)
        | (bytes[offset + 3] << 8) | bytes[offset + 4]) >>> 0;
      head = 5;
    } else throw invalid("offer CLVM atom prefix");
    if (offset + head + len > bytes.length)
      throw invalid("offer CLVM truncated");
    return head + len;
  }

  function parseSpendBundleBytes(raw) {
    if (raw.length < 4 + 96) throw invalid("offer bundle truncated");
    function u32(at) {
      return ((raw[at] << 24) | (raw[at + 1] << 16)
        | (raw[at + 2] << 8) | raw[at + 3]) >>> 0;
    }
    var pos = 0;
    var count = u32(pos); pos += 4;
    if (count < 1 || count > 1000) throw invalid("offer spend count " + count);
    var spends = [], i, k;
    for (i = 0; i < count; i++) {
      if (pos + 72 > raw.length) throw invalid("offer coin truncated");
      var parent = "0x" + C.bytesToHex(raw.slice(pos, pos + 32)); pos += 32;
      var puzzleHash = "0x" + C.bytesToHex(raw.slice(pos, pos + 32)); pos += 32;
      var amount = 0n;
      for (k = 0; k < 8; k++) amount = (amount << 8n) | BigInt(raw[pos + k]);
      pos += 8;
      if (amount > BigInt(Number.MAX_SAFE_INTEGER))
        throw invalid("offer coin amount too large: " + amount);
      var puzzleLen = clvmLength(raw, pos);
      var puzzleBytes = raw.slice(pos, pos + puzzleLen);
      pos += puzzleLen;
      var solutionLen = clvmLength(raw, pos);
      var solutionBytes = raw.slice(pos, pos + solutionLen);
      pos += solutionLen;
      try {
        C.parse(puzzleBytes);
        C.parse(solutionBytes);
      } catch (e) {
        throw invalid("offer spend CLVM invalid: " + (e && e.message ? e.message : e));
      }
      spends.push({
        coin: { parent_coin_info: parent, puzzle_hash: puzzleHash,
          amount: Number(amount) },
        puzzle_reveal: "0x" + C.bytesToHex(puzzleBytes),
        solution: "0x" + C.bytesToHex(solutionBytes)
      });
    }
    if (pos + 96 !== raw.length) throw invalid("offer signature length / trailing bytes");
    return {
      coin_spends: spends,
      aggregated_signature: "0x" + C.bytesToHex(raw.slice(pos, pos + 96))
    };
  }

  var CHARSET = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";
  function bech32mDecode(str) {
    str = String(str).trim().toLowerCase();
    var pos = str.lastIndexOf("1");
    if (pos < 1) throw invalid("bad offer string");
    var hrp = str.slice(0, pos), data = [], i, j;
    for (i = pos + 1; i < str.length; i++) {
      var v = CHARSET.indexOf(str[i]);
      if (v < 0) throw invalid("bad offer character");
      data.push(v);
    }
    if (data.length < 6) throw invalid("bad offer string");
    var GEN = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3], chk = 1;
    function step(v) {
      var top = chk >> 25;
      chk = ((chk & 0x1ffffff) << 5) ^ v;
      for (j = 0; j < 5; j++) if ((top >> j) & 1) chk ^= GEN[j];
    }
    for (i = 0; i < hrp.length; i++) step(hrp.charCodeAt(i) >> 5);
    step(0);
    for (i = 0; i < hrp.length; i++) step(hrp.charCodeAt(i) & 31);
    for (i = 0; i < data.length; i++) step(data[i]);
    if (chk !== 0x2bc830a3) throw invalid("offer checksum mismatch (not bech32m)");
    var payload = data.slice(0, -6), acc = 0, bits = 0, out = [];
    for (i = 0; i < payload.length; i++) {
      acc = (acc << 5) | payload[i]; bits += 5;
      while (bits >= 8) { bits -= 8; out.push((acc >> bits) & 0xff); }
    }
    return { hrp: hrp, bytes: new Uint8Array(out) };
  }

  /* Synchronous decode. Returns {version, coin_spends,
     aggregated_signature}. Throws Error with exact reason. */
  function decodeOffer(offer) {
    var text = String(offer || "").replace(/\s+/g, "").toLowerCase();
    if (text.indexOf("offer1") !== 0 || text.length > 200000)
      throw invalid("offer must be an offer1 string");
    var decoded = bech32mDecode(text);
    if (decoded.hrp !== "offer") throw invalid("hrp is " + decoded.hrp + ", not offer");
    var payload = decoded.bytes;
    if (payload.length < 3) throw invalid("offer payload truncated");
    var version = (payload[0] << 8) | payload[1];
    if (version < 1 || version > 6)
      throw invalid("offer version unsupported: " + version);
    var raw = zlibInflate(payload.slice(2), dictionaryFor(version));
    var bundle = parseSpendBundleBytes(raw);
    bundle.version = version;
    return bundle;
  }
  /* Promise form kept for existing callers. */
  function decodeOfferString(offer) {
    try {
      return Promise.resolve(decodeOffer(offer));
    } catch (e) {
      return Promise.reject(e);
    }
  }

  window.XIAOfferDecode = {
    decodeOffer: decodeOffer,
    decodeOfferString: decodeOfferString,
    parseSpendBundleBytes: parseSpendBundleBytes,
    clvmLength: clvmLength,
    zlibInflate: zlibInflate,
    dictionaryFor: dictionaryFor,
    adler32: adler32,
    bech32mDecode: bech32mDecode
  };
})();
