/* Cloud Wallet createOffer + extraConditions funding test for XIA.
   Method from Chia-Network/chia-gaming CloudBlockchainInterface:
   createOffer offered XCH, requested [], extraConditions = hex
   serialized CLVM conditions added to ONE maker spend. The maker
   spend creates a settlement-payments coin; composing that signed
   maker spend with the custom registry spend + a settlement spend
   (self-take) executes the custom spend atomically, bound by:
     (61 ASSERT_COIN_ANNOUNCEMENT <registry mint announcement id>)
     (64 ASSERT_CONCURRENT_SPEND <registry coin id>)
   Announcement message = sha256(1 || ticker_id || deploy_id ||
   owner_ph) exactly as xia_registry.clsp mint emits it, so the
   Cloud signature can only fund a TEST mint to the vault owner.
   Only the condition helpers below are used by cloud.ts, which
   authenticates to Cloud Wallet with OAuth bearer tokens. */
(function () {
  "use strict";
  var C = window.CLVM, X = window.XIA, T = X.TEST;
  function $(id) { return document.getElementById(id); }

  var VAULT_ADDRESS = "xch1l8jc54yf3wxxkp0v3w3kl4lgmq52ysyva86d0hzvky05yqv6g77qcy5zaf";
  var vaultPhBytes = C.addressToPuzzleHash(VAULT_ADDRESS);
  var vaultPh = X.hx(vaultPhBytes);
  var sagePhBytes = C.hexToBytes(T.ownerPuzzleHash);
  var LAUNCHER_ID = "0x5c35de3b3e2cb39bc649b8d174ffe3b38535d01fdf554d45abc04764f60ce0b4";
  var launcherIdBytes = C.hexToBytes(LAUNCHER_ID);
  var tickerIdBytes = C.sha256(C.utf8Bytes("TEST"));
  var deployIdBytes = C.hexToBytes("0x2860e42bd0a36e3ec61a73d62e2c9b21f7bec67bb07003a6d31972d959ec397e");

  /* Registry state: TEST 98/100 lots left after vault mint #2
     (block 9774480). This test mints lot #3 to the vault (98 -> 97)
     funded by the Cloud maker spend instead of a Sage fee coin. */
  function record(remaining) {
    return [tickerIdBytes, 1000n, deployIdBytes, BigInt(remaining), 100n, sagePhBytes];
  }
  var REG_COIN = {
    parent_coin_info: "0x13adf15e5176496fa088ece6b33836ae5a6dd860b65193e39441c55dccac4875",
    puzzle_hash: X.registryPuzzle(launcherIdBytes, [record(98)]).puzzleHash,
    amount: 1
  };
  var REG_COIN_ID = X.coinIdOf(REG_COIN);
  /* Lineage proof: grandparent = post-deploy coin (100 left),
     parent state = record with 99 left. */
  var LINEAGE_GRANDPARENT = "0x044bc7740fe52b1d55d63001b35f068431d0d056d94c4f93d8bb37611b5324ed";

  var OFFERED = 100000000n; /* 0.0001 XCH settlement coin */
  var FEE = 100000000n;     /* 0.0001 XCH reserve fee in maker spend */
  /* Settlement coin pays this back to the vault; the remaining
     1 mojo funds the new inscription coin. */
  var SETTLEMENT_CHANGE = OFFERED - 1n;

  var annMsgBytes = C.sha256(C.concatBytes([
    new Uint8Array([1]), tickerIdBytes, deployIdBytes, vaultPhBytes
  ]));
  var annIdBytes = C.sha256(C.concatBytes([C.hexToBytes(REG_COIN_ID), annMsgBytes]));
  var ANN_MSG = X.hx(annMsgBytes), ANN_ID = X.hx(annIdBytes);

  function conditionHex(opcode, argBytes) {
    return C.bytesToHex(C.serialize(C.toSExp([opcode, argBytes])));
  }
  var COND_ASSERT_ANN = conditionHex(61, annIdBytes);
  var COND_ASSERT_CONCURRENT = conditionHex(64, C.hexToBytes(REG_COIN_ID));

  function buildRegistrySpend() {
    var puzzle = X.registryPuzzle(launcherIdBytes, [record(98)]);
    if (puzzle.puzzleHash !== REG_COIN.puzzle_hash) {
      throw new Error("registry puzzle hash mismatch: " + puzzle.puzzleHash);
    }
    var solution = C.toSExp([1, [0, C.hexToBytes(LINEAGE_GRANDPARENT), [record(99)]],
      [tickerIdBytes, vaultPhBytes]]);
    var descendant = X.registryPuzzle(launcherIdBytes, [record(97)]);
    var insc = X.inscriptionById(tickerIdBytes, 1000n, deployIdBytes, vaultPhBytes);
    return {
      spend: { coin: REG_COIN, puzzle_reveal: puzzle.puzzleReveal,
        solution: X.hx(C.serialize(solution)) },
      descendantPuzzleHash: descendant.puzzleHash,
      descendantCoinId: X.coinIdOf({ parent_coin_info: REG_COIN_ID,
        puzzle_hash: descendant.puzzleHash, amount: 1 }),
      inscriptionPuzzleHash: insc.puzzleHash,
      inscriptionCoinId: X.coinIdOf({ parent_coin_info: REG_COIN_ID,
        puzzle_hash: insc.puzzleHash, amount: 1 })
    };
  }
  var registry = buildRegistrySpend();

  function buildSettlementSpend(makerCoinId) {
    var coin = { parent_coin_info: makerCoinId,
      puzzle_hash: X.SETTLEMENT_HASH, amount: Number(OFFERED) };
    var nonce = X.offerNonce([makerCoinId]);
    var payment = X.notarizedPayment(nonce, [
      { phBytes: vaultPhBytes, amount: SETTLEMENT_CHANGE, memos: [vaultPhBytes] }
    ]);
    return {
      coin: coin, coinId: X.coinIdOf(coin),
      spend: { coin: coin, puzzle_reveal: "0x" + X.SETTLEMENT_HEX,
        solution: X.hx(C.serialize(C.toSExp([payment.sexp]))) },
      paymentMessageHash: payment.messageHash
    };
  }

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
        (vaultPhOverride || vaultPh);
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

  function composeAndVerify(makerSpends, aggregatedSignature) {
    var checks = [];
    function check(name, ok, detail) {
      checks.push({ name: name, ok: !!ok, detail: detail || "" });
      return !!ok;
    }
    if (!makerSpends || !makerSpends.length) throw new Error("no maker coin spends in offer");

    var perSpend = makerSpends.map(function (spend, i) {
      return makerSpendConditions(spend, i);
    });
    var makerConds = [];
    perSpend.forEach(function (p) { makerConds = makerConds.concat(p.conds); });
    var makerSummary = makerSpends.map(function (spend, i) {
      return "#" + i + " coin " + X.coinIdOf(spend.coin) + " · " +
        spend.coin.amount + " mojos · ph " + spend.coin.puzzle_hash +
        (spend.coin.puzzle_hash.toLowerCase() === vaultPh ? " (vault)" : "") +
        " · conditions [" +
        perSpend[i].conds.map(function (c) { return c.opcode; }).join(",") +
        "] · " + perSpend[i].source;
    });

    var settlementCreate = makerConds.filter(function (c) {
      return c.opcode === 51 && condArgHex(c, 0) === X.SETTLEMENT_HASH &&
        condArgInt(c, 1) === OFFERED;
    })[0];
    check("Maker spend creates settlement coin " + OFFERED + " mojos",
      !!settlementCreate,
      settlementCreate ? "from maker spend #" + settlementCreate.spendIndex
        : "no CREATE_COIN settlement " + OFFERED + " in maker conditions " +
          JSON.stringify(makerConds.map(function (c) { return c.opcode; })));
    if (!settlementCreate) throw new Error("settlement coin creation not found in maker spend");
    var makerCoin = makerSpends[settlementCreate.spendIndex].coin;
    var makerCoinId = X.coinIdOf(makerCoin);
    check("Maker coin is vault coin", makerCoin.puzzle_hash.toLowerCase() === vaultPh,
      makerCoinId + " · " + makerCoin.amount + " mojos · ph " + makerCoin.puzzle_hash);

    /* extraConditions must sit on a vault maker spend (the p2 spend
       Cloud signed), not merely appear inside another spend. */
    function onVaultSpend(c) {
      return makerSpends[c.spendIndex].coin.puzzle_hash.toLowerCase() === vaultPh;
    }
    var annCond = makerConds.filter(function (c) {
      return c.opcode === 61 && condArgHex(c, 0) === ANN_ID && onVaultSpend(c);
    })[0];
    var concurrentCond = makerConds.filter(function (c) {
      return c.opcode === 64 && condArgHex(c, 0) === REG_COIN_ID && onVaultSpend(c);
    })[0];
    check("extraCondition ASSERT_COIN_ANNOUNCEMENT (61) registry mint on vault spend",
      !!annCond, ANN_ID + (annCond ? " · spend #" + annCond.spendIndex : " · not found"));
    check("extraCondition ASSERT_CONCURRENT_SPEND (64) registry coin on vault spend",
      !!concurrentCond,
      REG_COIN_ID + (concurrentCond ? " · spend #" + concurrentCond.spendIndex : " · not found"));
    var reserveFee = makerConds.filter(function (c) {
        return c.opcode === 52 && onVaultSpend(c);
      }).reduce(function (sum, c) { return sum + (condArgInt(c, 0) || 0n); }, 0n);
    check("Maker RESERVE_FEE = " + FEE + " mojos", reserveFee === FEE,
      "found " + reserveFee + " mojos on vault maker spends");

    /* Vault p2 RECEIVE_MESSAGE (67) needs a singleton SEND_MESSAGE
       (66) in the same bundle. Only checked when every maker spend
       evaluated, so a fallback spend cannot false-fail it. */
    var allEvaluated = perSpend.every(function (p) { return p.source === "CLVM evaluated"; });
    var receiveCount = makerConds.filter(function (c) { return c.opcode === 67; }).length;
    var sendCount = makerConds.filter(function (c) { return c.opcode === 66; }).length;
    if (allEvaluated && receiveCount > 0) {
      check("Vault RECEIVE_MESSAGE (67) matched by singleton SEND_MESSAGE (66)",
        sendCount >= receiveCount,
        receiveCount + " receive · " + sendCount + " send in maker spends");
    }

    var settlement = buildSettlementSpend(makerCoinId);
    var regConds = conditionsOfSpend(registry.spend);
    var setConds = conditionsOfSpend(settlement.spend);
    function hasCreate(conds, ph, amount) {
      return conds.some(function (c) {
        return c.opcode === 51 && condArgHex(c, 0) === ph && condArgInt(c, 1) === amount;
      });
    }
    check("CLVM registry spend creates descendant registry (97 left)",
      hasCreate(regConds, registry.descendantPuzzleHash, 1n), registry.descendantCoinId);
    check("CLVM registry spend creates TEST inscription owner vault",
      hasCreate(regConds, registry.inscriptionPuzzleHash, 1n), registry.inscriptionCoinId);
    var regAnn = regConds.filter(function (c) { return c.opcode === 60; })[0];
    check("CLVM registry CREATE_COIN_ANNOUNCEMENT (60) matches maker assert",
      !!regAnn && condArgHex(regAnn, 0) === ANN_MSG,
      "message " + (regAnn ? condArgHex(regAnn, 0) : "none") + " · id " + ANN_ID);
    check("CLVM settlement spend pays vault change " + SETTLEMENT_CHANGE + " mojos",
      hasCreate(setConds, vaultPh, SETTLEMENT_CHANGE), settlement.coinId);
    var sigConds = regConds.concat(setConds).filter(function (c) {
      return c.opcode >= 43 && c.opcode <= 50;
    });
    check("Registry + settlement spends need no signature", sigConds.length === 0,
      sigConds.length ? "AGG_SIG opcodes " + sigConds.map(function (c) { return c.opcode; })
        : "only maker (Cloud) signature required");
    var makerSigConds = makerConds.filter(function (c) {
      return c.opcode >= 43 && c.opcode <= 50;
    });
    check("Offer aggregated signature present (96 bytes, non-zero)",
      !!aggregatedSignature && /^0x[0-9a-f]{192}$/i.test(aggregatedSignature) &&
        !/^0x0+$/.test(aggregatedSignature),
      (aggregatedSignature ? aggregatedSignature.slice(0, 26) + "…" : "missing — bundle unsigned") +
        " · maker AGG_SIG conditions [" +
        makerSigConds.map(function (c) { return c.opcode; }).join(",") +
        "] (BLS itself not verified in page; push/mempool verifies)");

    var inputs = makerSpends.reduce(function (s, sp) { return s + BigInt(sp.coin.amount); }, 0n) +
      1n + OFFERED;
    var outputs = 0n, unknownSpends = [];
    makerConds.concat(regConds, setConds).forEach(function (c) {
      if (c.opcode === 51) outputs += condArgInt(c, 1) || 0n;
    });
    perSpend.forEach(function (p, i) {
      if (p.unknownOutputs != null) outputs += p.unknownOutputs;
      if (p.unknown) unknownSpends.push(i);
    });
    var fee = inputs - outputs;
    check("Bundle value balance: fee = " + FEE + " mojos",
      unknownSpends.length === 0 && fee === FEE,
      "inputs " + inputs + " · outputs " + outputs + " · fee " + fee +
      " (maker CREATE_COINs from CLVM-evaluated conditions incl. " +
      "singleton descendant; registry 1 + settlement " + OFFERED + " in, " +
      "descendant registry + inscription + vault change out)" +
      (unknownSpends.length
        ? " · UNKNOWN outputs from maker spend(s) " + unknownSpends.join(",") +
          " — balance cannot be proven in page"
        : ""));

    var bundle = {
      coin_spends: makerSpends.concat([settlement.spend, registry.spend]),
      aggregated_signature: aggregatedSignature || ("0x" + "00".repeat(96))
    };
    return { bundle: bundle, checks: checks, makerCoinId: makerCoinId,
      settlementCoinId: settlement.coinId, feeMojos: fee.toString(),
      makerSummary: makerSummary,
      allOk: checks.every(function (c) { return c.ok; }) };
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
    REG_COIN: REG_COIN, REG_COIN_ID: REG_COIN_ID, ANN_MSG: ANN_MSG, ANN_ID: ANN_ID,
    COND_ASSERT_ANN: COND_ASSERT_ANN, COND_ASSERT_CONCURRENT: COND_ASSERT_CONCURRENT,
    registry: registry, buildSettlementSpend: buildSettlementSpend,
    evalSExp: evalSExp, conditionsOfSpend: conditionsOfSpend,
    makerSpendConditions: makerSpendConditions,
    condArgHex: condArgHex, condArgInt: condArgInt, vaultPh: vaultPh,
    extractSolutionConditions: extractSolutionConditions,
    composeAndVerify: composeAndVerify, decodeOfferString: decodeOfferString,
    parseSpendBundleBytes: parseSpendBundleBytes
  };

})();
