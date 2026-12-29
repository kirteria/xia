/* XIA inscription parameters + unsigned bundle builders.
   Builders only construct coin spends for Sage to sign. Nothing here
   pushes a transaction. Exposes window.XIA. */
(function () {
  "use strict";
  var C = window.CLVM;

  var MOD_HEX = "ff02ffff01ff02ffff03ffff09ffff02ff7effff04ff02ffff04ff82017fff80808080ff5f80ffff01ff02ffff03ffff09ff81bfff8080ffff01ff02ff7affff04ff02ffff04ffff02ff36ffff04ff02ffff04ff05ffff04ff0bffff04ff17ffff04ff2fffff04ffff02ff82017fff8202ff80ff8080808080808080ff80808080ffff01ff02ffff03ffff09ff81bfffff010180ffff01ff02ff5affff04ff02ffff04ffff02ff22ffff04ff02ffff04ffff02ff82017fff8202ff80ff80808080ff80808080ffff01ff088080ff018080ff0180ffff01ff088080ff0180ffff04ffff01ffffffff4902ff3304ffff0101ff02ffff02ffff03ffff21ffff02ff26ffff04ff02ffff04ff05ff80808080ffff09ff05ffff013c80ffff09ff05ffff013d80ffff09ff05ffff013e80ffff09ff05ffff013f8080ffff01ff0101ffff01ff088080ff0180ff02ffff03ff05ffff01ff02ff7cffff04ff02ffff04ff0dffff04ffff0bff2cffff0bff24ff3880ffff0bff2cffff0bff2cffff0bff24ff3480ff0980ffff0bff2cff0bffff0bff24ff8080808080ff8080808080ffff010b80ff0180ffffffff02ffff03ff05ffff01ff02ff32ffff04ff02ffff04ff09ffff04ffff02ff22ffff04ff02ffff04ff0dff80808080ff8080808080ffff01ff01ff808080ff0180ff02ffff03ffff09ff09ff2880ffff01ff0880ffff01ff02ffff03ffff02ff5cffff04ff02ffff04ff09ff80808080ffff01ff04ffff10ffff02ffff03ffff02ff26ffff04ff02ffff04ff09ff80808080ffff01ff0101ff8080ff0180ff1380ffff04ff05ff1b8080ffff01ff088080ff018080ff0180ffff02ff5effff04ff02ffff04ff05ffff04ffff02ff7effff04ff02ffff04ff5fff80808080ffff04ffff02ff7effff04ff02ffff04ff2fff80808080ffff04ffff02ff7effff04ff02ffff04ff17ff80808080ffff04ffff02ff7effff04ff02ffff04ff0bff80808080ffff04ffff02ff7effff04ff02ffff04ff05ff80808080ff808080808080808080ffff02ffff03ff09ffff01ff04ffff04ff20ffff01ff018080ff0d80ffff01ff088080ff0180ff02ffff03ffff09ff09ffff010180ffff01ff04ffff04ff20ffff01ff018080ff0d80ffff01ff088080ff0180ffffff21ffff09ff05ffff012b80ffff09ff05ffff012c80ffff09ff05ffff012d80ffff09ff05ffff012e80ffff09ff05ffff012f80ffff09ff05ffff013080ffff09ff05ffff013180ffff09ff05ffff01328080ff02ffff03ff5fffff01ff02ff2effff04ff02ffff04ff05ffff04ff0bffff04ff17ffff04ff2fffff04ff819fffff04ffff02ff36ffff04ff02ffff04ff05ffff04ff0bffff04ff17ffff04ff2fffff04ff81dfff8080808080808080ff808080808080808080ffff01ff01ff808080ff0180ffff02ffff03ffff09ff819fff2880ffff01ff02ffff03ffff09ff8202dfffff010180ffff01ff04ffff10ffff0101ff82013f80ffff04ffff04ff28ffff04ffff02ff2affff04ff02ffff04ff05ffff04ff0bffff04ff17ffff04ff2fffff04ff82015fff8080808080808080ffff04ffff0101ffff04ffff04ff82015fff8080ff8080808080ff8201bf8080ffff01ff088080ff0180ffff01ff02ffff03ffff02ff5cffff04ff02ffff04ff819fff80808080ffff01ff04ff82013fffff04ff5fff8201bf8080ffff01ff088080ff018080ff0180ffff0bff2cffff0bff24ff3080ffff0bff2cffff0bff2cffff0bff24ff3480ff0580ffff0bff2cffff02ff7cffff04ff02ffff04ff07ffff04ffff0bff24ff2480ff8080808080ffff0bff24ff8080808080ff02ffff03ffff07ff0580ffff01ff0bffff0102ffff02ff7effff04ff02ffff04ff09ff80808080ffff02ff7effff04ff02ffff04ff0dff8080808080ffff01ff0bffff0101ff058080ff0180ff018080";
  var MOD_HASH = "0x86e6a34ca560d4be379060a361e2e27aae4007d58fcc176daf04ac43513c88c9";

  /* Prepared mainnet TEST mint (exact coinSpends from
     assets/data/test-mint-unsigned.json). */
  var TEST = {
    ticker: "TEST",
    lot: 1000,
    deployText: "XIA-TEST-1",
    deployId: "0x78f020736c07a039874dd062aaa5cfc30dfa84289d2e4d5482bd0392e8f01e44",
    tickerId: "0x94ee059335e587e501cc4bf90613e0814f00a7b08bc7c648fd865a2af6a22cc2",
    ownerAddress: "xch1dfa65j3m27d3dtwdsvhcljy3hgayfvavf8vlutmj2zyhtpfmyw2qz5lvc2",
    ownerPuzzleHash: "0x6a7baa4a3b579b16adcd832f8fc891ba3a44b3ac49d9fe2f72508975853b2394",
    inscriptionPuzzleHash: "0xe7e45b47b979245a7d8164fe9e3e8114a6fd0f5fa09274b5c0eaef94f7d879a0",
    inscriptionPuzzleReveal: "0xff02ffff01ff02ffff01ff02ffff03ffff09ffff02ff7effff04ff02ffff04ff82017fff80808080ff5f80ffff01ff02ffff03ffff09ff81bfff8080ffff01ff02ff7affff04ff02ffff04ffff02ff36ffff04ff02ffff04ff05ffff04ff0bffff04ff17ffff04ff2fffff04ffff02ff82017fff8202ff80ff8080808080808080ff80808080ffff01ff02ffff03ffff09ff81bfffff010180ffff01ff02ff5affff04ff02ffff04ffff02ff22ffff04ff02ffff04ffff02ff82017fff8202ff80ff80808080ff80808080ffff01ff088080ff018080ff0180ffff01ff088080ff0180ffff04ffff01ffffffff4902ff3304ffff0101ff02ffff02ffff03ffff21ffff02ff26ffff04ff02ffff04ff05ff80808080ffff09ff05ffff013c80ffff09ff05ffff013d80ffff09ff05ffff013e80ffff09ff05ffff013f8080ffff01ff0101ffff01ff088080ff0180ff02ffff03ff05ffff01ff02ff7cffff04ff02ffff04ff0dffff04ffff0bff2cffff0bff24ff3880ffff0bff2cffff0bff2cffff0bff24ff3480ff0980ffff0bff2cff0bffff0bff24ff8080808080ff8080808080ffff010b80ff0180ffffffff02ffff03ff05ffff01ff02ff32ffff04ff02ffff04ff09ffff04ffff02ff22ffff04ff02ffff04ff0dff80808080ff8080808080ffff01ff01ff808080ff0180ff02ffff03ffff09ff09ff2880ffff01ff0880ffff01ff02ffff03ffff02ff5cffff04ff02ffff04ff09ff80808080ffff01ff04ffff10ffff02ffff03ffff02ff26ffff04ff02ffff04ff09ff80808080ffff01ff0101ff8080ff0180ff1380ffff04ff05ff1b8080ffff01ff088080ff018080ff0180ffff02ff5effff04ff02ffff04ff05ffff04ffff02ff7effff04ff02ffff04ff5fff80808080ffff04ffff02ff7effff04ff02ffff04ff2fff80808080ffff04ffff02ff7effff04ff02ffff04ff17ff80808080ffff04ffff02ff7effff04ff02ffff04ff0bff80808080ffff04ffff02ff7effff04ff02ffff04ff05ff80808080ff808080808080808080ffff02ffff03ff09ffff01ff04ffff04ff20ffff01ff018080ff0d80ffff01ff088080ff0180ff02ffff03ffff09ff09ffff010180ffff01ff04ffff04ff20ffff01ff018080ff0d80ffff01ff088080ff0180ffffff21ffff09ff05ffff012b80ffff09ff05ffff012c80ffff09ff05ffff012d80ffff09ff05ffff012e80ffff09ff05ffff012f80ffff09ff05ffff013080ffff09ff05ffff013180ffff09ff05ffff01328080ff02ffff03ff5fffff01ff02ff2effff04ff02ffff04ff05ffff04ff0bffff04ff17ffff04ff2fffff04ff819fffff04ffff02ff36ffff04ff02ffff04ff05ffff04ff0bffff04ff17ffff04ff2fffff04ff81dfff8080808080808080ff808080808080808080ffff01ff01ff808080ff0180ffff02ffff03ffff09ff819fff2880ffff01ff02ffff03ffff09ff8202dfffff010180ffff01ff04ffff10ffff0101ff82013f80ffff04ffff04ff28ffff04ffff02ff2affff04ff02ffff04ff05ffff04ff0bffff04ff17ffff04ff2fffff04ff82015fff8080808080808080ffff04ffff0101ffff04ffff04ff82015fff8080ff8080808080ff8201bf8080ffff01ff088080ff0180ffff01ff02ffff03ffff02ff5cffff04ff02ffff04ff819fff80808080ffff01ff04ff82013fffff04ff5fff8201bf8080ffff01ff088080ff018080ff0180ffff0bff2cffff0bff24ff3080ffff0bff2cffff0bff2cffff0bff24ff3480ff0580ffff0bff2cffff02ff7cffff04ff02ffff04ff07ffff04ffff0bff24ff2480ff8080808080ffff0bff24ff8080808080ff02ffff03ffff07ff0580ffff01ff0bffff0102ffff02ff7effff04ff02ffff04ff09ff80808080ffff02ff7effff04ff02ffff04ff0dff8080808080ffff01ff0bffff0101ff058080ff0180ff018080ffff04ffff01a086e6a34ca560d4be379060a361e2e27aae4007d58fcc176daf04ac43513c88c9ffff04ffff01a094ee059335e587e501cc4bf90613e0814f00a7b08bc7c648fd865a2af6a22cc2ffff04ffff018203e8ffff04ffff01a078f020736c07a039874dd062aaa5cfc30dfa84289d2e4d5482bd0392e8f01e44ffff04ffff01a06a7baa4a3b579b16adcd832f8fc891ba3a44b3ac49d9fe2f72508975853b2394ff01808080808080",
    selectedCoinId: "0xc8d323cbaf2d5d4118c952c216f2d7d74c0426f24f22eb1d9b89923db6f80320",
    selectedCoinAmount: 683899998915,
    feeMojos: 100000000,
    changeMojos: 683799998914,
    expectedInscriptionCoinId: "0x918bd3c9e1725ab6336554bd31d5370e7038e825f3f5acbb20c491f0e281712c",
    /* Confirmed mint outputs (block 9771854, both unspent when checked
       on Coinset 2026-12-27). Transfer test spends both: the 1-mojo
       inscription coin plus the change coin as the fee coin. */
    confirmedBlock: 9771854,
    inscriptionCoin: {
      parent_coin_info: "0xc8d323cbaf2d5d4118c952c216f2d7d74c0426f24f22eb1d9b89923db6f80320",
      puzzle_hash: "0xe7e45b47b979245a7d8164fe9e3e8114a6fd0f5fa09274b5c0eaef94f7d879a0",
      amount: 1
    },
    changeCoinId: "0x33f84e75414c21d4cd1d9e5f44600e44711ac4045680023b7b05aebb7476b857",
    changeCoin: {
      parent_coin_info: "0xc8d323cbaf2d5d4118c952c216f2d7d74c0426f24f22eb1d9b89923db6f80320",
      puzzle_hash: "0x6a7baa4a3b579b16adcd832f8fc891ba3a44b3ac49d9fe2f72508975853b2394",
      amount: 683799998914
    },
    /* Confirmed transfer outputs (block 9771955, both unspent when
       checked on Coinset 2026-12-27). Burn test spends both: the
       descendant inscription coin (mode 1, no new coin) plus the
       transfer change coin as the fee coin. Burn change includes the
       returned 1 mojo: 683699998914 + 1 - 100000000 = 683599998915. */
    transferConfirmedBlock: 9771955,
    descendantCoinId: "0x4f46c66fc5fe36c7b694064e086630417b79da5f0b3bd4c7e6af41bbf9259a61",
    descendantCoin: {
      parent_coin_info: "0x918bd3c9e1725ab6336554bd31d5370e7038e825f3f5acbb20c491f0e281712c",
      puzzle_hash: "0xe7e45b47b979245a7d8164fe9e3e8114a6fd0f5fa09274b5c0eaef94f7d879a0",
      amount: 1
    },
    burnFeeCoinId: "0x4289a9d7144d8c5da24707e96cbcc3563b0e72fecb22a9dd5df4a1080c7e85a5",
    burnFeeCoin: {
      parent_coin_info: "0x33f84e75414c21d4cd1d9e5f44600e44711ac4045680023b7b05aebb7476b857",
      puzzle_hash: "0x6a7baa4a3b579b16adcd832f8fc891ba3a44b3ac49d9fe2f72508975853b2394",
      amount: 683699998914
    },
    ownerPuzzleReveal: "0xff02ffff01ff02ffff01ff02ffff03ff0bffff01ff02ffff03ffff09ff05ffff1dff0bffff1effff0bff0bffff02ff06ffff04ff02ffff04ff17ff8080808080808080ffff01ff02ff17ff2f80ffff01ff088080ff0180ffff01ff04ffff04ff04ffff04ff05ffff04ffff02ff06ffff04ff02ffff04ff17ff80808080ff80808080ffff02ff17ff2f808080ff0180ffff04ffff01ff32ff02ffff03ffff07ff0580ffff01ff0bffff0102ffff02ff06ffff04ff02ffff04ff09ff80808080ffff02ff06ffff04ff02ffff04ff0dff8080808080ffff01ff0bffff0101ff058080ff0180ff018080ffff04ffff01b0986fc7a106c8c7e472f0ac804a4367616b2906fa0b483d10d62d5f2f5e9ce6b504fa45aae56641ac988337f34d304775ff018080",
    mintCoinSpends: [
      {
            "coin": {
                  "parent_coin_info": "0xfcab8dd9cbd72c6cea3f0076ad8023bbd7d5c8e93e69c623d3ec66a8c207ff75",
                  "puzzle_hash": "0x6a7baa4a3b579b16adcd832f8fc891ba3a44b3ac49d9fe2f72508975853b2394",
                  "amount": 683899998915
            },
            "puzzle_reveal": "0xff02ffff01ff02ffff01ff02ffff03ff0bffff01ff02ffff03ffff09ff05ffff1dff0bffff1effff0bff0bffff02ff06ffff04ff02ffff04ff17ff8080808080808080ffff01ff02ff17ff2f80ffff01ff088080ff0180ffff01ff04ffff04ff04ffff04ff05ffff04ffff02ff06ffff04ff02ffff04ff17ff80808080ff80808080ffff02ff17ff2f808080ff0180ffff04ffff01ff32ff02ffff03ffff07ff0580ffff01ff0bffff0102ffff02ff06ffff04ff02ffff04ff09ff80808080ffff02ff06ffff04ff02ffff04ff0dff8080808080ffff01ff0bffff0101ff058080ff0180ff018080ffff04ffff01b0986fc7a106c8c7e472f0ac804a4367616b2906fa0b483d10d62d5f2f5e9ce6b504fa45aae56641ac988337f34d304775ff018080",
            "solution": "0xff80ffff01ffff33ffa0e7e45b47b979245a7d8164fe9e3e8114a6fd0f5fa09274b5c0eaef94f7d879a0ff01ffffa06a7baa4a3b579b16adcd832f8fc891ba3a44b3ac49d9fe2f72508975853b23948080ffff33ffa06a7baa4a3b579b16adcd832f8fc891ba3a44b3ac49d9fe2f72508975853b2394ff86009f35a7f1c280ffff34ff8405f5e1008080ff8080"
      }
]
  };

  function hx(bytes) { return "0x" + C.bytesToHex(bytes); }
  function num(big) {
    if (big > 9007199254740991n || big < 0n) throw new Error("amount out of safe range: " + big);
    return Number(big);
  }
  function big(v, label) {
    var s = String(v).trim();
    if (!/^\d+$/.test(s)) throw new Error(label + " must be a whole number of mojos");
    return BigInt(s);
  }
  function hash32(v, label) {
    var s = String(v).trim().toLowerCase();
    if (!/^(0x)?[0-9a-f]{64}$/.test(s)) throw new Error(label + " must be 32 bytes hex");
    return C.hexToBytes(s);
  }

  /* Curried inscription puzzle for (ticker, lot, deploy, owner). */
  function inscription(ticker, lot, deployIdBytes, ownerPhBytes) {
    var tickerId = C.sha256(C.utf8Bytes(String(ticker)));
    var mod = C.parse(C.hexToBytes(MOD_HEX));
    var lotAtom = C.intAtom(BigInt(lot)).atom;
    var curried = C.curry(mod, [
      C.hexToBytes(MOD_HASH), tickerId, lotAtom, deployIdBytes, ownerPhBytes
    ]);
    return {
      tickerId: hx(tickerId),
      puzzleHash: hx(C.treeHash(curried)),
      puzzleReveal: hx(C.serialize(curried)),
      sexp: curried
    };
  }
  function deployIdFromText(text) { return C.sha256(C.utf8Bytes(String(text))); }

  /* Standard p2 delegated solution: (() (q . conditions) ()) */
  function standardSolution(conditions) {
    var delegated = C.cons(C.intAtom(1), C.toSExp(conditions));
    return hx(C.serialize(C.toSExp([null, delegated, null])));
  }
  function coinSpend(coin, revealHex, solutionHex) {
    return {
      coin: {
        parent_coin_info: coin.parent_coin_info,
        puzzle_hash: coin.puzzle_hash,
        amount: num(BigInt(coin.amount))
      },
      puzzle_reveal: revealHex,
      solution: solutionHex
    };
  }
  /* Fee/change spend of a normal coin. extraIn = extra mojos entering the
     bundle from another spend (burn returns 1). Returns spend or null. */
  function feeSpend(feeCoin, feeReveal, fee, changePhBytes, extraIn) {
    if (!feeCoin) return null;
    var amount = BigInt(feeCoin.amount);
    var change = amount + BigInt(extraIn || 0) - BigInt(fee);
    if (change < 0n) throw new Error("fee coin amount too small for fee");
    var conds = [];
    if (change > 0n) conds.push([51, changePhBytes, change]);
    if (BigInt(fee) > 0n) conds.push([52, BigInt(fee)]);
    return coinSpend(feeCoin, feeReveal, standardSolution(conds));
  }

  /* Mint: funding coin -> 1 mojo inscription + change + fee. */
  function buildMint(p) {
    var insc = inscription(p.ticker, p.lot, p.deployIdBytes, p.ownerPhBytes);
    var amount = BigInt(p.fundingCoin.amount), fee = BigInt(p.fee);
    var change = amount - 1n - fee;
    if (change < 0n) throw new Error("funding coin too small for 1 mojo + fee");
    var conds = [[51, C.hexToBytes(insc.puzzleHash), 1, [p.ownerPhBytes]]];
    if (change > 0n) conds.push([51, p.changePhBytes, change]);
    if (fee > 0n) conds.push([52, fee]);
    return {
      inscription: insc,
      changeMojos: change.toString(),
      expectedInscriptionCoinId: C.coinId(p.fundingCoin.parent_coin_info, p.fundingCoin.puzzle_hash, amount) &&
        expectedChildId(p.fundingCoin, insc.puzzleHash, 1n),
      coinSpends: [coinSpend(p.fundingCoin, p.fundingReveal, standardSolution(conds))]
    };
  }
  function expectedChildId(parentCoin, childPuzzleHash, childAmount) {
    var parentId = C.coinId(parentCoin.parent_coin_info, parentCoin.puzzle_hash, parentCoin.amount);
    return C.coinId(parentId, childPuzzleHash, childAmount);
  }

  /* Inscription spend solution: (mode owner_puzzle owner_solution).
     Owner conditions run inside the inscription puzzle and get morphed.
     Accepts ticker text or raw tickerIdBytes (registry deploy). A raw
     ownerSolutionSExp overrides the standard delegated solution (used
     when the owner puzzle is the settlement-payments puzzle). */
  function tickerIdBytesOf(p) {
    return p.tickerIdBytes || C.sha256(C.utf8Bytes(String(p.ticker)));
  }
  function inscriptionSpend(p, mode, ownerConditions) {
    var insc = inscriptionById(tickerIdBytesOf(p), p.lot, p.deployIdBytes, p.ownerPhBytes);
    if (p.inscriptionCoin.puzzle_hash.toLowerCase() !== insc.puzzleHash.toLowerCase()) {
      throw new Error("inscription coin puzzle_hash does not match ticker/lot/deploy/owner (" +
        insc.puzzleHash + ")");
    }
    if (BigInt(p.inscriptionCoin.amount) !== 1n) throw new Error("inscription coin amount must be 1 mojo");
    var ownerPuzzle = C.parse(C.hexToBytes(p.ownerReveal));
    if (hx(C.treeHash(ownerPuzzle)) !== hx(p.ownerPhBytes)) {
      throw new Error("owner puzzle reveal hash does not match owner puzzle hash");
    }
    var ownerSolution = p.ownerSolutionSExp;
    if (!ownerSolution) {
      var delegated = C.cons(C.intAtom(1), C.toSExp(ownerConditions));
      ownerSolution = C.toSExp([null, delegated, null]);
    }
    var solution = C.toSExp([mode, ownerPuzzle, ownerSolution]);
    return {
      inscription: insc,
      spend: coinSpend(p.inscriptionCoin, insc.puzzleReveal, hx(C.serialize(solution)))
    };
  }

  /* Transfer (mode 0): descendant inscription to new owner.
     Optional fee coin pays the fee. */
  function buildTransfer(p) {
    var r = inscriptionSpend(p, 0, [[51, p.newOwnerPhBytes, 1]]);
    var spends = [r.spend];
    var fs = feeSpend(p.feeCoin, p.feeReveal, p.fee, p.changePhBytes, 0);
    if (fs) spends.push(fs);
    var descendant = inscriptionById(tickerIdBytesOf(p), p.lot, p.deployIdBytes, p.newOwnerPhBytes);
    return {
      inscription: r.inscription,
      descendantPuzzleHash: descendant.puzzleHash,
      expectedDescendantCoinId: expectedChildId(p.inscriptionCoin, descendant.puzzleHash, 1n),
      coinSpends: spends
    };
  }

  /* Burn (mode 1): no descendant. With a fee coin, change includes the
     returned 1 mojo; without one, the 1 mojo goes to fee. */
  function buildBurn(p) {
    var r = inscriptionSpend(p, 1, []);
    var spends = [r.spend];
    var fs = feeSpend(p.feeCoin, p.feeReveal, p.fee, p.changePhBytes, 1);
    if (fs) spends.push(fs);
    return { inscription: r.inscription, coinSpends: spends };
  }

  /* ---------- Offer settlement (Chia settlement-payments puzzle) ----------
     Reveal/hash are the canonical chia-wallet-sdk constants. Solution is a
     list of notarized payments: ((nonce (ph amount (memos))) ...). Each
     emits CREATE_PUZZLE_ANNOUNCEMENT sha256tree(notarized_payment) plus the
     CREATE_COIN payments. Announcement id = sha256(coin_puzzle_hash || msg).
     Maker asserts the requested-payment announcement id, so the maker spend
     is only valid in a bundle where a settlement coin pays the seller. */
  var SETTLEMENT_HEX = "ff02ffff01ff02ff0affff04ff02ffff04ff03ff80808080ffff04ffff01ffff333effff02ffff03ff05ffff01ff04ffff04ff0cffff04ffff02ff1effff04ff02ffff04ff09ff80808080ff808080ffff02ff16ffff04ff02ffff04ff19ffff04ffff02ff0affff04ff02ffff04ff0dff80808080ff808080808080ff8080ff0180ffff02ffff03ff05ffff01ff02ffff03ffff15ff29ff8080ffff01ff04ffff04ff08ff0980ffff02ff16ffff04ff02ffff04ff0dffff04ff0bff808080808080ffff01ff088080ff0180ffff010b80ff0180ff02ffff03ffff07ff0580ffff01ff0bffff0102ffff02ff1effff04ff02ffff04ff09ff80808080ffff02ff1effff04ff02ffff04ff0dff8080808080ffff01ff0bffff0101ff058080ff0180ff018080";
  var SETTLEMENT_HASH = "0xcfbfdeed5c4ca2de3d0bf520b9cb4bb7743a359bd2e6a188d19ce7dffc21d3e7";

  /* payments: [{phBytes, amount, memos:[bytes]}] */
  function notarizedPayment(nonceBytes, payments) {
    var sexp = C.toSExp([nonceBytes].concat(payments.map(function (pay) {
      return [pay.phBytes, BigInt(pay.amount), pay.memos || []];
    })));
    return { sexp: sexp, messageHash: hx(C.treeHash(sexp)) };
  }
  function announcementId(puzzleHashBytes, messageBytes) {
    return hx(C.sha256(C.concatBytes([puzzleHashBytes, messageBytes])));
  }
  /* Deterministic offer nonce: sha256tree of the maker coin id list. */
  function offerNonce(makerCoinIds) {
    var sorted = makerCoinIds.slice().sort();
    return C.treeHash(C.toSExp(sorted.map(function (id) { return C.hexToBytes(id); })));
  }

  /* Offer list (mode 0, maker partial spend): descendant owner becomes the
     settlement-payments puzzle; ASSERT_PUZZLE_ANNOUNCEMENT binds the
     notarized requested payment (seller price). Sign partialSign true.
     Nothing moves on chain until a taker completes the bundle.
     Cancel = transfer the inscription coin back to yourself. */
  function buildOfferList(p) {
    var settlementPhBytes = p.settlementPhBytes || C.hexToBytes(SETTLEMENT_HASH);
    var r = inscriptionSpend(p, 0, [
      [63, p.notarizedPaymentIdBytes],
      [51, settlementPhBytes, 1]
    ]);
    var descendant = inscriptionById(tickerIdBytesOf(p), p.lot, p.deployIdBytes, settlementPhBytes);
    var listedCoin = {
      parent_coin_info: coinIdOf(p.inscriptionCoin),
      puzzle_hash: descendant.puzzleHash, amount: 1
    };
    return {
      inscription: r.inscription,
      descendantPuzzleHash: descendant.puzzleHash,
      listedCoin: listedCoin,
      expectedListedCoinId: coinIdOf(listedCoin),
      coinSpends: [r.spend]
    };
  }

  /* Offer take (complete bundle): maker partial spend + listed descendant
     spend (owner = settlement puzzle, notarized payment of 1 mojo to buyer,
     morphed to buyer descendant) + buyer XCH coin (asserts the offered
     announcement, creates settlement payment coin + change + fee) +
     settlement payment coin spend (pays seller, creates the announcement
     the maker asserted). Atomic: all or nothing.
     Self-buy (buyer == seller) is puzzle-valid but a wash trade: price
     returns to the same wallet, net cost is only the fee. */
  function buildOfferTake(p) {
    var price = BigInt(p.price), fee = BigInt(p.fee);
    var settlementPhBytes = C.hexToBytes(SETTLEMENT_HASH);
    var offered = notarizedPayment(p.nonceBytes, [
      { phBytes: p.buyerPhBytes, amount: 1n, memos: [p.buyerPhBytes] }
    ]);
    var offeredAnnouncementId = announcementId(
      C.hexToBytes(p.listedCoin.puzzle_hash), C.hexToBytes(offered.messageHash));
    var listed = inscriptionSpend({
      tickerIdBytes: tickerIdBytesOf(p), lot: p.lot, deployIdBytes: p.deployIdBytes,
      ownerPhBytes: settlementPhBytes, ownerReveal: "0x" + SETTLEMENT_HEX,
      inscriptionCoin: p.listedCoin,
      ownerSolutionSExp: C.toSExp([offered.sexp])
    }, 0, []);
    var buyerAmount = BigInt(p.buyerCoin.amount);
    var change = buyerAmount - price - fee;
    if (change < 0n) throw new Error("buyer coin too small for price + fee");
    var buyerConds = [
      [63, C.hexToBytes(offeredAnnouncementId)],
      [51, settlementPhBytes, price]
    ];
    if (change > 0n) buyerConds.push([51, p.changePhBytes, change]);
    if (fee > 0n) buyerConds.push([52, fee]);
    var buyerSpend = coinSpend(p.buyerCoin, p.buyerReveal, standardSolution(buyerConds));
    var buyerCoinId = coinIdOf(p.buyerCoin);
    var settlementCoin = {
      parent_coin_info: buyerCoinId, puzzle_hash: SETTLEMENT_HASH, amount: num(price)
    };
    var settlementSpend = coinSpend(settlementCoin, "0x" + SETTLEMENT_HEX,
      hx(C.serialize(C.toSExp([p.requestedNotarizedSExp]))));
    var descendant = inscriptionById(tickerIdBytesOf(p), p.lot, p.deployIdBytes, p.buyerPhBytes);
    var descendantCoin = {
      parent_coin_info: coinIdOf(p.listedCoin),
      puzzle_hash: descendant.puzzleHash, amount: 1
    };
    var sellerCoin = {
      parent_coin_info: coinIdOf(settlementCoin),
      puzzle_hash: hx(p.sellerPhBytes), amount: num(price)
    };
    var changeCoin = {
      parent_coin_info: buyerCoinId,
      puzzle_hash: hx(p.changePhBytes), amount: num(change)
    };
    return {
      offeredMessageHash: offered.messageHash,
      offeredAnnouncementId: offeredAnnouncementId,
      listedCoinId: coinIdOf(p.listedCoin),
      settlementCoin: settlementCoin, settlementCoinId: coinIdOf(settlementCoin),
      descendantPuzzleHash: descendant.puzzleHash,
      descendantCoin: descendantCoin, descendantCoinId: coinIdOf(descendantCoin),
      sellerCoin: sellerCoin, sellerCoinId: coinIdOf(sellerCoin),
      changeCoin: changeCoin, changeCoinId: coinIdOf(changeCoin),
      changeMojos: change.toString(),
      coinSpends: [p.makerSpend, listed.spend, buyerSpend, settlementSpend]
    };
  }

  /* Offer cancel: transfer the original inscription coin back to the owner
     (new descendant, same owner) + fee coin. Once confirmed, the signed
     maker partial spend can never be taken (its coin is spent). */
  function buildOfferCancel(p) {
    return buildTransfer({
      tickerIdBytes: tickerIdBytesOf(p), lot: p.lot, deployIdBytes: p.deployIdBytes,
      ownerPhBytes: p.ownerPhBytes, ownerReveal: p.ownerReveal,
      inscriptionCoin: p.inscriptionCoin, newOwnerPhBytes: p.ownerPhBytes,
      feeCoin: p.feeCoin, feeReveal: p.ownerReveal,
      fee: p.fee, changePhBytes: p.ownerPhBytes
    });
  }


  /* ---------- deploy registry singleton (xia_registry.clsp) ---------- */
  var REG_MOD_HEX = "ff02ffff01ff02ffff03ffff09ff5fff8080ffff01ff02ff22ffff04ff02ffff04ff05ffff04ff0bffff04ff17ffff04ff2fffff04ff81bfffff04ff82017fff808080808080808080ffff01ff02ffff03ffff09ff5fffff010180ffff01ff02ff5affff04ff02ffff04ff05ffff04ff0bffff04ff17ffff04ff2fffff04ff81bfffff04ff82017fff808080808080808080ffff01ff088080ff018080ff0180ffff04ffff01ffffffff49ff4647ffff0233ff3c04ffff01ff0102ffffff02ffff03ff05ffff01ff04ff09ffff02ff4cffff04ff02ffff04ff0dffff04ff0bff808080808080ffff01ff04ff0bff808080ff0180ff04ffff04ff70ffff04ffff02ff56ffff04ff02ffff04ff05ffff04ff0bffff04ff17ffff04ff2fffff04ff5fff8080808080808080ff808080ffff04ffff04ff20ffff01ff018080ffff04ffff04ff50ffff04ffff02ff7cffff04ff02ffff04ffff02ff56ffff04ff02ffff04ff05ffff04ff0bffff04ff17ffff04ff2fffff04ff5fff8080808080808080ffff04ffff02ff4effff04ff02ffff04ff05ffff04ff0bffff04ff17ffff04ff2fff80808080808080ff8080808080ff808080ff80808080ffff02ffff03ff05ffff01ff02ff5cffff04ff02ffff04ff0dffff04ffff0bff74ffff0bff24ff7880ffff0bff74ffff0bff74ffff0bff24ff5480ff0980ffff0bff74ff0bffff0bff24ff8080808080ff8080808080ffff010b80ff0180ff0bff05ff0bffff010180ffffffff02ffff03ffff12ffff02ff7effff04ff02ffff04ff82013fffff04ff8202bfffff01ff80ff808080808080ffff02ffff03ffff15ffff0164ff8205bf80ff80ffff01ff010180ff0180ffff02ffff03ffff15ffff018203e8ff820bbf80ff80ffff01ff010180ff0180ffff09ffff3dff820bbfff8205bf80ff8080ffff02ff72ffff04ff02ffff04ff8217bfff80808080ffff02ffff03ffff02ff5effff04ff02ffff04ff2fffff04ffff0bff82013f80ff8080808080ff80ffff01ff010180ff018080ffff01ff04ffff04ff68ffff04ffff02ff4effff04ff02ffff04ff05ffff04ff0bffff04ff17ffff04ffff02ff4cffff04ff02ffff04ff2fffff04ffff04ffff0bff82013f80ffff04ff8205bfffff04ffff0bffff0bff82013f80ff8217bfffff02ff7cffff04ff02ffff04ffff02ff56ffff04ff02ffff04ff05ffff04ff0bffff04ff17ffff04ff2fffff04ff5fff8080808080808080ffff04ffff02ff4effff04ff02ffff04ff05ffff04ff0bffff04ff17ffff04ff2fff80808080808080ff808080808080ffff04ffff05ffff14ff820bbfff8205bf8080ffff04ffff05ffff14ff820bbfff8205bf8080ffff04ff8217bfff80808080808080ff8080808080ff80808080808080ffff04ffff0101ffff04ffff04ff17ff8080ff8080808080ffff04ffff04ff58ffff04ffff0bff80ffff0bff82013f80ffff0bffff0bff82013f80ff8217bfffff02ff7cffff04ff02ffff04ffff02ff56ffff04ff02ffff04ff05ffff04ff0bffff04ff17ffff04ff2fffff04ff5fff8080808080808080ffff04ffff02ff4effff04ff02ffff04ff05ffff04ff0bffff04ff17ffff04ff2fff80808080808080ff80808080808080ff808080ffff02ff6cffff04ff02ffff04ff05ffff04ff0bffff04ff17ffff04ff2fffff04ff5fff80808080808080808080ffff01ff088080ff0180ffff02ff76ffff04ff02ffff04ff05ffff04ffff02ff6effff04ff02ffff04ff5fff80808080ffff04ffff02ff6effff04ff02ffff04ff2fff80808080ffff04ffff02ff6effff04ff02ffff04ff17ff80808080ffff04ffff02ff6effff04ff02ffff04ff0bff80808080ffff04ffff02ff6effff04ff02ffff04ff05ff80808080ff808080808080808080ff09ffff0cff05ff80ffff012080ff0580ffffff12ffff02ffff03ffff15ffff0130ff0580ff80ffff01ff010180ff0180ffff02ffff03ffff15ff05ffff013980ff80ffff01ff010180ff018080ff12ffff02ffff03ffff15ffff0141ff0580ff80ffff01ff010180ff0180ffff02ffff03ffff15ff05ffff015a80ff80ffff01ff010180ff018080ffff02ffff03ffff12ffff02ff72ffff04ff02ffff04ff82013fff80808080ffff02ff72ffff04ff02ffff04ff8202bfff8080808080ffff01ff02ff7affff04ff02ffff04ff05ffff04ff0bffff04ff17ffff04ff2fffff04ff5fffff04ff81bfffff04ffff02ff46ffff04ff02ffff04ff2fffff04ff82013fff8080808080ff80808080808080808080ffff01ff088080ff0180ff04ffff04ff68ffff04ffff02ff4effff04ff02ffff04ff05ffff04ff0bffff04ff17ffff04ff82037fff80808080808080ffff04ffff0101ffff04ffff04ff17ff8080ff8080808080ffff04ffff04ff68ffff04ffff02ff52ffff04ff02ffff04ff0bffff04ff82013fffff04ff820a7fffff04ff82167fffff04ff8202bfff8080808080808080ffff04ffff0101ffff04ffff04ff8202bfff8080ff8080808080ffff04ffff04ff58ffff04ffff0bffff0101ff82013fff82167fff8202bf80ff808080ffff02ff6cffff04ff02ffff04ff05ffff04ff0bffff04ff17ffff04ff2fffff04ff5fff8080808080808080808080ffffffff02ffff03ff05ffff01ff02ffff03ffff09ff11ff0b80ffff01ff02ffff03ffff15ff81b9ff8080ffff01ff04ff09ffff04ffff04ff11ffff04ff29ffff04ff59ffff04ffff11ff81b9ffff010180ffff04ff820179ffff04ff8202f9ff80808080808080ff0d8080ffff01ff088080ff0180ffff01ff02ff66ffff04ff02ffff04ff09ffff04ffff02ff46ffff04ff02ffff04ff0dffff04ff0bff8080808080ff808080808080ff0180ffff01ff088080ff0180ff04ff13ffff04ff05ff1b8080ffff02ffff03ff819fffff01ff02ffff03ff2fffff01ff0880ffff011780ff0180ffff01ff02ff7cffff04ff02ffff04ff82015fffff04ffff02ff4effff04ff02ffff04ff05ffff04ff0bffff04ff17ffff04ff8202dfff80808080808080ff808080808080ff0180ff0bff74ffff0bff24ff4880ffff0bff74ffff0bff74ffff0bff24ff5480ff0580ffff0bff74ffff02ff5cffff04ff02ffff04ff07ffff04ffff0bff24ff2480ff8080808080ffff0bff24ff8080808080ffffff02ff76ffff04ff02ffff04ff05ffff04ffff02ff6effff04ff02ffff04ff2fff80808080ffff04ffff02ff6effff04ff02ffff04ff17ff80808080ffff04ffff02ff6effff04ff02ffff04ff0bff80808080ffff04ffff02ff6effff04ff02ffff04ff05ff80808080ff8080808080808080ff02ffff03ffff07ff0580ffff01ff0bffff0102ffff02ff6effff04ff02ffff04ff09ff80808080ffff02ff6effff04ff02ffff04ff0dff8080808080ffff01ff0bffff0101ff058080ff0180ffff02ffff03ff05ffff01ff02ffff03ffff09ff11ff0b80ffff01ff0101ffff01ff02ff5effff04ff02ffff04ff0dffff04ff0bff808080808080ff0180ff8080ff0180ff02ffff03ffff15ff0bff1780ffff01ff02ffff03ffff02ffff03ffff09ff17ff8080ffff01ff02ff6affff04ff02ffff04ffff10ffff0cff05ff17ffff10ff17ffff01018080ff8080ff80808080ffff01ff21ffff02ff6affff04ff02ffff04ffff10ffff0cff05ff17ffff10ff17ffff01018080ff8080ff80808080ffff02ff4affff04ff02ffff04ffff10ffff0cff05ff17ffff10ff17ffff01018080ff8080ff808080808080ff0180ffff01ff02ff7effff04ff02ffff04ff05ffff04ff0bffff04ffff10ff17ffff010180ffff04ffff0eff2fffff0cff05ff17ffff10ff17ffff0101808080ff80808080808080ffff01ff088080ff0180ffff01ff02ffff03ffff12ffff02ffff03ffff15ffff0101ff0b80ff80ffff01ff010180ff0180ffff02ffff03ffff15ff0bffff010a80ff80ffff01ff010180ff0180ffff09ff2fff058080ffff01ff0101ffff01ff088080ff018080ff0180ff018080";
  var REG_MOD_HASH = "0x399c25a0c14c7cd4609cfa330e804f8485293ac761bb0fb5b2601794c64e4109";

  /* state record: [tickerIdBytes, lot, deployIdBytes, remaining, total, deployerPhBytes] */
  function registryPuzzle(launcherIdBytes, stateRecords) {
    var mod = C.parse(C.hexToBytes(REG_MOD_HEX));
    var curried = C.curry(mod, [
      C.hexToBytes(REG_MOD_HASH), C.hexToBytes(MOD_HASH),
      launcherIdBytes, C.toSExp(stateRecords)
    ]);
    return { puzzleHash: hx(C.treeHash(curried)), puzzleReveal: hx(C.serialize(curried)) };
  }
  function coinIdOf(coin) { return C.coinId(coin.parent_coin_info, coin.puzzle_hash, coin.amount); }

  /* Step 1 genesis: spend launcher coin once -> genesis registry coin
     (STATE = (), 1 mojo, hint = launcher id) + change + fee.
     LAUNCHER_ID = launcher coin id, curried into every registry coin. */
  function buildGenesis(p) {
    var launcherId = coinIdOf(p.launcherCoin);
    var genesis = registryPuzzle(C.hexToBytes(launcherId), []);
    var amount = BigInt(p.launcherCoin.amount), fee = BigInt(p.fee);
    var change = amount - 1n - fee;
    if (change < 0n) throw new Error("launcher coin too small for 1 mojo + fee");
    var conds = [[51, C.hexToBytes(genesis.puzzleHash), 1, [C.hexToBytes(launcherId)]]];
    if (change > 0n) conds.push([51, p.changePhBytes, change]);
    if (fee > 0n) conds.push([52, fee]);
    var genesisCoin = { parent_coin_info: launcherId, puzzle_hash: genesis.puzzleHash, amount: 1 };
    var changeCoin = { parent_coin_info: launcherId, puzzle_hash: hx(p.changePhBytes), amount: num(change) };
    return {
      launcherId: launcherId, genesis: genesis,
      genesisCoin: genesisCoin, genesisCoinId: coinIdOf(genesisCoin),
      changeCoin: changeCoin, changeCoinId: coinIdOf(changeCoin),
      changeMojos: change.toString(),
      coinSpends: [coinSpend(p.launcherCoin, p.launcherReveal, standardSolution(conds))]
    };
  }

  /* Step 2 deploy: spend genesis registry coin (eve proof) + fee coin.
     Registry descendant carries the new record; deploy_id binds
     ticker_id + deployer_ph + genesis registry coin id. */
  function buildDeploy(p) {
    var ticker = String(p.ticker);
    if (!/^[A-Z][A-Z0-9]{0,9}$/.test(ticker)) throw new Error("ticker must be 1-10 chars, A-Z0-9, first A-Z");
    var lot = BigInt(p.lot), supply = BigInt(p.supply), fee = BigInt(p.fee);
    if (lot < 100n) throw new Error("lot must be >= 100");
    if (supply < 1000n) throw new Error("supply must be >= 1000");
    if (supply % lot !== 0n) throw new Error("supply must be a multiple of lot");
    var totalLots = supply / lot;
    var tickerId = C.sha256(C.utf8Bytes(ticker));
    var genesisCoinId = coinIdOf(p.genesisCoin);
    var deployId = C.sha256(C.concatBytes([tickerId, p.deployerPhBytes, C.hexToBytes(genesisCoinId)]));
    var record = [tickerId, lot, deployId, totalLots, totalLots, p.deployerPhBytes];
    var genesisPuzzle = registryPuzzle(p.launcherIdBytes, []);
    if (p.genesisCoin.puzzle_hash.toLowerCase() !== genesisPuzzle.puzzleHash.toLowerCase()) {
      throw new Error("genesis coin puzzle_hash does not match registry STATE=() for this launcher");
    }
    var descendant = registryPuzzle(p.launcherIdBytes, [record]);
    var solution = C.toSExp([0, [1, null, null],
      [C.utf8Bytes(ticker), ticker.length, lot, supply, p.deployerPhBytes]]);
    var spends = [coinSpend(p.genesisCoin, genesisPuzzle.puzzleReveal, hx(C.serialize(solution)))];
    var fs = feeSpend(p.feeCoin, p.feeReveal, fee, p.changePhBytes, 0);
    if (fs) spends.push(fs);
    var descendantCoin = { parent_coin_info: genesisCoinId, puzzle_hash: descendant.puzzleHash, amount: 1 };
    var changeAmt = BigInt(p.feeCoin.amount) - fee;
    var changeCoin = { parent_coin_info: coinIdOf(p.feeCoin), puzzle_hash: hx(p.changePhBytes), amount: num(changeAmt) };
    return {
      tickerId: hx(tickerId), deployId: hx(deployId), totalLots: totalLots.toString(),
      record: record, descendant: descendant,
      descendantCoin: descendantCoin, descendantCoinId: coinIdOf(descendantCoin),
      changeCoin: changeCoin, changeCoinId: coinIdOf(changeCoin),
      changeMojos: changeAmt.toString(), coinSpends: spends
    };
  }

  /* Step 3 authorized mint: spend post-deploy registry coin (lineage
     proof: grandparent = launcher, parent state = ()) + fee coin paying
     the inscription 1 mojo + fee. Creates descendant registry
     (remaining - 1) and exactly one authorized inscription coin. */
  function buildRegistryMint(p) {
    var fee = BigInt(p.fee);
    var record = p.record; /* [tickerId, lot, deployId, remaining, total, deployerPh] */
    var remaining = BigInt(record[3]);
    if (remaining <= 0n) throw new Error("no lots remaining");
    var stateBefore = [record];
    var newRecord = [record[0], record[1], record[2], remaining - 1n, record[4], record[5]];
    var regPuzzle = registryPuzzle(p.launcherIdBytes, stateBefore);
    if (p.registryCoin.puzzle_hash.toLowerCase() !== regPuzzle.puzzleHash.toLowerCase()) {
      throw new Error("registry coin puzzle_hash does not match deployed state for this launcher");
    }
    var descendant = registryPuzzle(p.launcherIdBytes, [newRecord]);
    var solution = C.toSExp([1, [0, p.launcherIdBytes, []], [record[0], p.minterPhBytes]]);
    var spends = [coinSpend(p.registryCoin, regPuzzle.puzzleReveal, hx(C.serialize(solution)))];
    /* fee coin pays inscription 1 mojo + fee: extraIn = -1 */
    var fs = feeSpend(p.feeCoin, p.feeReveal, fee, p.changePhBytes, -1);
    if (fs) spends.push(fs);
    var registryCoinId = coinIdOf(p.registryCoin);
    var descendantCoin = { parent_coin_info: registryCoinId, puzzle_hash: descendant.puzzleHash, amount: 1 };
    var insc = inscriptionById(record[0], record[1], record[2], p.minterPhBytes);
    var inscriptionCoin = { parent_coin_info: registryCoinId, puzzle_hash: insc.puzzleHash, amount: 1 };
    var changeAmt = BigInt(p.feeCoin.amount) - 1n - fee;
    var changeCoin = { parent_coin_info: coinIdOf(p.feeCoin), puzzle_hash: hx(p.changePhBytes), amount: num(changeAmt) };
    return {
      remainingAfter: (remaining - 1n).toString(),
      descendant: descendant, descendantCoin: descendantCoin,
      descendantCoinId: coinIdOf(descendantCoin),
      inscription: insc, inscriptionCoin: inscriptionCoin,
      inscriptionCoinId: coinIdOf(inscriptionCoin),
      changeCoin: changeCoin, changeCoinId: coinIdOf(changeCoin),
      changeMojos: changeAmt.toString(), coinSpends: spends
    };
  }

  /* Inscription puzzle from raw ticker_id (registry deploy_id is not text). */
  function inscriptionById(tickerIdBytes, lot, deployIdBytes, ownerPhBytes) {
    var mod = C.parse(C.hexToBytes(MOD_HEX));
    var curried = C.curry(mod, [
      C.hexToBytes(MOD_HASH), tickerIdBytes,
      C.intAtom(BigInt(lot)).atom, deployIdBytes, ownerPhBytes
    ]);
    return {
      tickerId: hx(tickerIdBytes),
      puzzleHash: hx(C.treeHash(curried)),
      puzzleReveal: hx(C.serialize(curried))
    };
  }

  window.XIA = {
    MOD_HEX: MOD_HEX, MOD_HASH: MOD_HASH, TEST: TEST,
    inscription: inscription, deployIdFromText: deployIdFromText,
    standardSolution: standardSolution, buildMint: buildMint,
    buildTransfer: buildTransfer, buildBurn: buildBurn,
    buildOfferList: buildOfferList, buildOfferTake: buildOfferTake,
    buildOfferCancel: buildOfferCancel,
    SETTLEMENT_HEX: SETTLEMENT_HEX, SETTLEMENT_HASH: SETTLEMENT_HASH,
    notarizedPayment: notarizedPayment, announcementId: announcementId,
    offerNonce: offerNonce, hash32: hash32, big: big, hx: hx,
    REG_MOD_HEX: REG_MOD_HEX, REG_MOD_HASH: REG_MOD_HASH,
    registryPuzzle: registryPuzzle, buildGenesis: buildGenesis,
    buildDeploy: buildDeploy, buildRegistryMint: buildRegistryMint,
    inscriptionById: inscriptionById, coinIdOf: coinIdOf
  };
})();
