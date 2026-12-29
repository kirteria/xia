/* CLVM condition helpers for Chia Cloud Wallet extraConditions
   composition: minimal CLVM evaluator, maker-spend condition
   extraction, and offer decoding. Used by cloud.ts, which
   authenticates to Cloud Wallet with OAuth. */
(function () {
  "use strict";
  var C = window.CLVM, X = window.XIA;

  /* ---------- minimal CLVM evaluator (no BLS ops) ----------
     Enough for registry + settlement puzzles. Maker (vault) spend
     conditions are read from its delegated solution instead of
     evaluating the vault puzzle, which needs singleton messages. */
  function atomToBigInt(atom) {
    if (!atom.length) return 0n;
    var v = 0n;
    for (var i = 0; i < atom.length; i++) v = (v << 8n) | BigInt(atom[i]);
    if (atom[0] & 0x80) v -= 1n << BigInt(atom.length * 8);
    return v;
  }
  function truthy(sexp) { return !!sexp.pair || sexp.atom.length > 0; }
  function listItems(sexp) {
    var out = [];
    while (sexp.pair) { out.push(sexp.pair[0]); sexp = sexp.pair[1]; }
    if (sexp.atom.length) throw new Error("improper list");
    return out;
  }
  function traverse(pathAtom, env) {
    var path = 0n; /* path atoms are unsigned */
    for (var k = 0; k < pathAtom.length; k++) path = (path << 8n) | BigInt(pathAtom[k]);
    if (path === 0n) return C.NIL; /* nil program evaluates to nil */
    var node = env;
    var bits = path.toString(2).slice(1); /* drop leading 1 */
    for (var i = bits.length - 1; i >= 0; i--) {
      if (!node.pair) throw new Error("CLVM path into atom");
      node = bits[i] === "0" ? node.pair[0] : node.pair[1];
    }
    return node;
  }
  function evalArgs(rest, env) { return listItems(rest).map(function (a) { return evalSExp(a, env); }); }
  function needAtom(sexp, what) {
    if (sexp.pair) throw new Error(what + " must be atom");
    return sexp.atom;
  }
  var EXT_OP_NAMES = {
    "13d61f00": "secp256k1_verify", "1c3a8f00": "secp256r1_verify"
  };
  function opName(opBytes) {
    var hex = C.bytesToHex(opBytes);
    if (EXT_OP_NAMES[hex]) return EXT_OP_NAMES[hex];
    var op = opBytes.length === 1 ? opBytes[0] : null;
    var names = { 29: "point_add", 30: "pubkey_for_exp", 48: "g1_add",
      49: "g1_subtract", 50: "g1_multiply", 51: "g1_negate",
      52: "g2_add", 53: "g2_subtract", 54: "g2_multiply",
      55: "g2_negate", 56: "g1_map", 57: "g2_map",
      58: "bls_pairing_identity", 59: "bls_verify" };
    return op != null && names[op] ? names[op] : null;
  }
  /* Dispatch one opcode on already-evaluated argument values.
     Used by the ((X) . args) pair-operator form, where CLVM
     passes args as literal values (clvm_rs eval_pair: X must be
     a lone atom, operand list is NOT evaluated in env), and by
     the normal (op . args) form after evaluating operands. */
  function dispatchOp(opBytes, args, env) {
    var i, v;
    var op = opBytes.length <= 6 ? atomToBigInt(opBytes) : null;
    function ints(what) {
      return args.map(function (a) { return atomToBigInt(needAtom(a, what)); });
    }
    switch (op) {
      case 2n: /* apply: args are literal [program, env] */
        if (args.length !== 2) throw new Error("apply requires exactly 2 parameters, got " + args.length);
        return evalSExp(args[0], args[1]);
      case 3n: /* if on evaluated/literal args: pick branch value */
        return truthy(args[0]) ? args[1] : args[2];
      case 4n: return C.cons(args[0], args[1]);
      case 5n: v = args[0]; if (!v.pair) throw new Error("first of atom"); return v.pair[0];
      case 6n: v = args[0]; if (!v.pair) throw new Error("rest of atom"); return v.pair[1];
      case 7n: return C.intAtom(args[0].pair ? 1 : 0);
      case 8n: throw new Error("CLVM raise (x)");
      case 9n:
        return C.intAtom(C.bytesToHex(needAtom(args[0], "=")) ===
          C.bytesToHex(needAtom(args[1], "=")) ? 1 : 0);
      case 10n:
        return C.intAtom(C.bytesToHex(needAtom(args[0], ">s")) >
          C.bytesToHex(needAtom(args[1], ">s")) ? 1 : 0);
      case 11n:
        return C.atom(C.sha256(C.concatBytes(args.map(function (a) {
          return needAtom(a, "sha256");
        }))));
      case 12n:
        var str = needAtom(args[0], "substr");
        var start = Number(atomToBigInt(needAtom(args[1], "substr start")));
        var end = args.length > 2 ? Number(atomToBigInt(needAtom(args[2], "substr end"))) : str.length;
        return C.atom(str.slice(start, end));
      case 13n: return C.intAtom(needAtom(args[0], "strlen").length);
      case 14n:
        return C.atom(C.concatBytes(args.map(function (a) {
          return needAtom(a, "concat");
        })));
      case 16n: case 17n: case 18n: /* + - * */
        args = ints("arith");
        v = op === 18n ? 1n : 0n;
        for (i = 0; i < args.length; i++) {
          if (op === 16n) v += args[i];
          else if (op === 18n) v *= args[i];
          else v = i === 0 ? args[i] : v - args[i];
        }
        if (op === 17n && args.length === 1) v = -args[0];
        return C.intAtom(v);
      case 19n: case 20n: /* / and divmod (floor division) */
        args = ints("divmod");
        var q = args[0] / args[1], r = args[0] % args[1];
        if (r !== 0n && ((r < 0n) !== (args[1] < 0n))) { q -= 1n; r += args[1]; }
        return op === 19n ? C.intAtom(q) : C.cons(C.intAtom(q), C.intAtom(r));
      case 21n:
        args = ints(">");
        return C.intAtom(args[0] > args[1] ? 1 : 0);
      case 22n: /* ash */
        args = ints("ash");
        return C.intAtom(args[1] >= 0n ? args[0] << args[1] : args[0] >> (-args[1]));
      case 23n: /* lsh */
        args = ints("lsh");
        var uv = args[0] < 0n ? 0n : args[0];
        return C.intAtom(args[1] >= 0n ? uv << args[1] : uv >> (-args[1]));
      case 24n: case 25n: case 26n: /* logand/logior/logxor */
        args = ints("logop");
        v = op === 24n ? -1n : 0n;
        for (i = 0; i < args.length; i++) {
          if (op === 24n) v &= args[i]; else if (op === 25n) v |= args[i]; else v ^= args[i];
        }
        return C.intAtom(v);
      case 27n: return C.intAtom(~atomToBigInt(needAtom(args[0], "lognot")));
      case 32n: return C.intAtom(truthy(args[0]) ? 0 : 1);
      case 33n: return C.intAtom(args.some(truthy) ? 1 : 0);
      case 34n: return C.intAtom(args.every(truthy) ? 1 : 0);
      case 36n: /* softfork guard: ((36) cost prog) / literal prog */
        return evalSExp(args[1], env);
      case 60n: /* modpow */
        args = ints("modpow");
        if (args[1] < 0n) throw new Error("modpow exponent must not be negative");
        if (args[2] === 0n) throw new Error("modpow modulus must not be 0");
        var mod = args[2] < 0n ? -args[2] : args[2];
        var base = ((args[0] % mod) + mod) % mod, exp = args[1], acc = 1n % mod;
        while (exp > 0n) {
          if (exp & 1n) acc = (acc * base) % mod;
          base = (base * base) % mod; exp >>= 1n;
        }
        return C.intAtom(args[2] < 0n && acc !== 0n ? acc - mod : acc);
      case 61n: /* % modulo (floor mod) */
        args = ints("%");
        var mr = args[0] % args[1];
        if (mr !== 0n && ((mr < 0n) !== (args[1] < 0n))) mr += args[1];
        return C.intAtom(mr);
      default:
        var name = opName(opBytes);
        throw new Error("unsupported CLVM opcode 0x" + C.bytesToHex(opBytes) +
          (name ? " (" + name + ")" : "") +
          " — page evaluator cannot run it (BLS/secp/keccak/coinid ops); " +
          "maker/singleton spends fall back to delegated conditions");
    }
  }
  function evalSExp(prog, env) {
    if (!prog.pair) return traverse(prog.atom, env);
    var opSexp = prog.pair[0], rest = prog.pair[1];
    if (opSexp.pair) {
      /* Pair-operator form ((X) . args): X is a lone opcode atom
         and args are literal values, not evaluated in env
         (clvm_rs eval_pair). Extension ops such as
         ((0x13d61f00) pubkey msg sig) secp256k1_verify in vault /
         singleton inner puzzles use this form. */
      var lone = opSexp.pair[0], loneRest = opSexp.pair[1];
      if (lone.pair || loneRest.pair || loneRest.atom.length) {
        throw new Error("in ((X)...) CLVM syntax X must be lone atom, got operator " +
          "0x" + C.bytesToHex(C.serialize(opSexp)).slice(0, 80));
      }
      if (atomToBigInt(lone.atom) === 1n) return rest; /* ((1) . args) */
      return dispatchOp(lone.atom, listItems(rest), env);
    }
    var op = atomToBigInt(opSexp.atom);
    if (op === 1n) return rest; /* quote */
    if (op === 2n) { /* apply: evaluate program + env operands */
      var aArgs = listItems(rest);
      return evalSExp(evalSExp(aArgs[0], env), evalSExp(aArgs[1], env));
    }
    if (op === 3n) { /* if: lazy branch (compiled form quotes branches) */
      var iArgs = listItems(rest);
      return evalSExp(truthy(evalSExp(iArgs[0], env)) ? iArgs[1] : iArgs[2], env);
    }
    if (op === 36n) return evalSExp(rest.pair[1], env); /* softfork */
    return dispatchOp(opSexp.atom, evalArgs(rest, env), env);
  }
  function conditionsOfSpend(spend) {
    try {
      var prog = C.parse(C.hexToBytes(spend.puzzle_reveal));
      var sol = C.parse(C.hexToBytes(spend.solution));
      var result = evalSExp(prog, sol);
      return listItems(result).map(function (cond) {
        var parts = listItems(cond);
        return { opcode: Number(atomToBigInt(needAtom(parts[0], "condition opcode"))),
          args: parts.slice(1) };
      });
    } catch (e) {
      var coin = spend && spend.coin ? spend.coin : {};
      throw new Error("CLVM eval failed for coin " +
        (coin.parent_coin_info ? X.coinIdOf(coin) : "?") +
        " ph " + (coin.puzzle_hash || "?") + " amount " +
        (coin.amount != null ? coin.amount : "?") + ": " +
        (e && e.message ? e.message : e));
    }
  }
  function condArgHex(cond, i) {
    var a = cond.args[i];
    return a && !a.pair ? "0x" + C.bytesToHex(a.atom) : null;
  }
  function condArgInt(cond, i) {
    var a = cond.args[i];
    return a && !a.pair ? atomToBigInt(a.atom) : null;
  }

  /* Maker conditions live in the delegated part of the vault owner
     solution: ((1 . conditions) () hint 1). Collect every
     condition-shaped list in the solution tree. */
  function extractSolutionConditions(solutionHex) {
    var root = C.parse(C.hexToBytes(solutionHex));
    var found = [];
    (function walk(node, depth) {
      if (!node.pair || depth > 8) return;
      try {
        var items = listItems(node);
        var isCondList = items.length > 0 && items.every(function (item) {
          if (!item.pair) return false;
          try {
            var parts = listItems(item);
            return parts.length >= 1 && !parts[0].pair &&
              atomToBigInt(parts[0].atom) >= 43n && atomToBigInt(parts[0].atom) <= 90n;
          } catch (e) { return false; }
        });
        if (isCondList) {
          items.forEach(function (item) {
            var parts = listItems(item);
            found.push({ opcode: Number(atomToBigInt(parts[0].atom)), args: parts.slice(1) });
          });
          return;
        }
      } catch (e) { /* improper list: keep walking children */ }
      walk(node.pair[0], depth + 1);
      walk(node.pair[1], depth + 1);
    })(root, 0);
    return found;
  }

  /* Compose + verify. makerSpends = signed offer coin spends
     (may include the vault singleton spend + the vault p2 maker
     spend), aggregatedSignature = offer signature hex (may be
     null when only GraphQL coinSpends are available).
     Maker conditions come from CLVM-evaluating each maker puzzle
     where the page evaluator can run it (vault p2 and singleton
     top layer both evaluate; that gives the true CREATE_COINs,
     including the singleton descendant). If a maker puzzle uses
     opcodes the page evaluator lacks, fall back to the delegated
     conditions in its solution for vault-ph spends; a 1-mojo
     singleton spend then counts its descendant as 1 mojo out
     (singleton rule), anything else unknown fails the balance
     check explicitly instead of false-passing.
     Returns checks with pass/fail; bundle shown, never pushed. */
  function makerSpendConditions(spend, index, vaultPhOverride) {
    try {
      var conds = conditionsOfSpend(spend);
      conds.forEach(function (c) { c.spendIndex = index; });
      return { conds: conds, source: "CLVM evaluated", unknownOutputs: null };
    } catch (e) {
      var extracted = extractSolutionConditions(spend.solution);
      extracted.forEach(function (c) { c.spendIndex = index; });
      var isVault = spend.coin.puzzle_hash.toLowerCase() ===
        vaultPhOverride;
      if (isVault && extracted.length) {
        return { conds: extracted,
          source: "delegated solution (puzzle not evaluable in page: " +
            (e && e.message ? e.message : e) + ")",
          unknownOutputs: null };
      }
      if (BigInt(spend.coin.amount) === 1n) {
        /* Singleton descendant: same 1 mojo out, by singleton rule.
           Inner extracted conditions are not top-level outputs, so
           they are not counted. */
        return { conds: [], source: "singleton descendant assumed 1 mojo " +
            "(puzzle not evaluable in page: " + (e && e.message ? e.message : e) + ")",
          unknownOutputs: 1n };
      }
      return { conds: [], source: "unknown (puzzle not evaluable in page: " +
          (e && e.message ? e.message : e) + ")",
        unknownOutputs: null, unknown: true };
    }
  }


  /* ---------- offer decode (offer-decode.js) ----------
     Real Chia offer format: bech32m(2-byte version || zlib stream
     with preset dictionary by version) over a serialized spend
     bundle. Decoder + dictionary live in offer-dict.js /
     offer-decode.js (adapted from the proven Duelist decoder). */
  function offerDecoder() {
    if (!window.XIAOfferDecode) {
      throw new Error("offer decoder not loaded (offer-dict.js / offer-decode.js)");
    }
    return window.XIAOfferDecode;
  }
  function decodeOfferString(offer) {
    try {
      return Promise.resolve(offerDecoder().decodeOffer(offer));
    } catch (e) {
      return Promise.reject(e);
    }
  }
  function parseSpendBundleBytes(bytes) {
    return offerDecoder().parseSpendBundleBytes(bytes);
  }

  window.__xiaExtraConditions = {
    evalSExp: evalSExp, conditionsOfSpend: conditionsOfSpend,
    makerSpendConditions: makerSpendConditions,
    condArgHex: condArgHex, condArgInt: condArgInt,
    extractSolutionConditions: extractSolutionConditions,
    decodeOfferString: decodeOfferString,
    parseSpendBundleBytes: parseSpendBundleBytes
  };

})();
