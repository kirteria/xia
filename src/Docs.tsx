// Docs: plain human words, text only, lime headings, same text
// scale as the rest of the web. Technical shows the real puzzle
// code pieces and mod hashes so the proof can be checked, not
// just believed. API Reference base URL https://usexia.pages.dev/api. No image inscription section: that work is still
// in test only and is not part of the web yet. Never show
// You/Your — wallet, owner, buyer, seller instead.

type DocSub = {
  title: string;
  paras: string[];
  bullets?: string[];
  code?: string[];
};

type DocSection = {
  id: string;
  num: string;
  title: string;
  subs: DocSub[];
};

const DOC_SECTIONS: DocSection[] = [
  {
    id: "getting-started",
    num: "01",
    title: "Getting Started",
    subs: [
      {
        title: "What is XIA?",
        paras: [
          "XIA is an experimental on-chain asset protocol built on Chia Layer 1. XIA stands for Chia Inscription Asset.",
          "Think of one lot like one banknote. A lot is a single Chia coin worth exactly 1 mojo, and inside that coin sits a fixed ticker and a fixed amount — say 1,000 TEST. Holding the coin means holding the lot. There is no account balance to top up or draw down, and there is no half a lot. The whole coin moves, or nothing moves.",
          "Every lot of the same ticker carries the same amount, like notes of one denomination. Each lot is still its own coin, with its own coin ID and its own history.",
        ],
      },
      {
        title: "How XIA Works",
        paras: [
          "Deploy sets the rules for a ticker: max supply, lot size, mint price, and max lots per wallet. Mint makes new lot coins. Transfer hands a lot to a new owner. Sell and Buy trade a lot for XCH through a Chia Offer. Burn destroys a lot for good.",
          "The important part: the rules live in the coin puzzles on chain, not in this web page and not in the indexer. A lot coin simply will not split in two, change its amount, or move without the owner. The registry coin will not accept a duplicate ticker or mint past the supply. The indexer only reads the chain and shows what already happened. If the indexer vanished tomorrow, the lots and the rules would still be sitting on Chia.",
        ],
      },
      {
        title: "Connect Chia Wallet",
        paras: [
          "XIA signs through Chia Cloud Wallet, the Vault. Connect Wallet opens the Chia Cloud authorize page: log in there, pick the vault, approve the permissions, and the page comes back connected. No key is ever typed into XIA. Connecting a vault gives the web two things: the vault address, and a delegate puzzle hash made for that vault. New lots from Mint and Buy belong to that delegate hash, not to the vault hash itself. That small detail is what lets Cloud Wallet approve Transfer, Burn, Sell, and Buy later.",
          "Each action still needs an approval inside the vault, and each action needs a little XCH in the vault to pay the network fee. A lot is 1 mojo locked inside a custom puzzle, so it does not count as spendable XCH and may not show in a normal wallet balance. Lots show up here instead — in Wallet, Market, Trade, and Explorer.",
        ],
        bullets: [
          "Never enter seed words on XIA. Connect and approval happen in Chia Cloud Wallet through OAuth — XIA never asks for a key.",
          "Before approving, read the ticker, amount, price, and address on the approval screen.",
        ],
      },
    ],
  },
  {
    id: "standards",
    num: "02",
    title: "Standards",
    subs: [
      {
        title: "XIA Fungible Inscription Standard",
        paras: [
          "One token, one lot size, no exceptions. Supply is counted in lots: max supply divided by lot size. A token with max supply 100,000 and a lot of 1,000 has exactly 100 lots in total. No lot can be cut into smaller pieces, and no two lots can be melted into a bigger one.",
        ],
        bullets: [
          "Ticker: 1 to 10 characters, capital letters and digits, starting with a letter. First deploy wins. A second deploy of the same ticker fails.",
          "Lot size: at least 100. Max supply: at least 1,000, and an exact multiple of the lot size.",
          "One lot = one unspent 1-mojo coin. Ticker and amount are baked into the coin puzzle.",
          "Mint price and max per wallet are chosen at Deploy. After that, nobody can change them.",
          "The token name is just a label for the web and indexer. Ticker, lot, supply, mint price, and max per wallet are the real on-chain rules.",
        ],
      },
    ],
  },
  {
    id: "protocol",
    num: "03",
    title: "Protocol",
    subs: [
      {
        title: "Registry",
        paras: [
          "One registry coin runs the whole system. It is a Chia singleton — one unique coin that gets spent and recreated, over and over, each time a ticker is deployed or a lot is minted. Its state holds every ticker, how many lots are left, the mint price, the max per wallet, and who deployed it.",
          "The registry has no owner and no admin key. Nobody can edit a ticker, raise a supply, change a mint price, or mint outside the rules — not even the person who created the registry. Anyone could start a rival registry on chain, so the indexer only trusts the one canonical registry and the coin lineage that descends from it.",
        ],
      },
      {
        title: "Deploy",
        paras: [
          "Deploy spends the registry coin once and recreates it with the new ticker added. From that block on, ticker, max supply, lot size, mint price, and max per wallet are fixed forever.",
          "Mint price is what one lot costs, in XCH, paid to the deployer on every mint. Price 0 means free mint. Max per wallet is the most lots one wallet may mint; 0 means Unlimited. Both are enforced by the registry puzzle itself, so no web page can waive them.",
        ],
      },
      {
        title: "Mint",
        paras: [
          "Mint spends the registry coin, takes one lot off the remaining count, and creates the lot coin: 1 mojo, fixed ticker, fixed amount, owner set to the minter delegate hash. When the remaining count hits zero, minting stops and the token reads Minted Out.",
          "On a paid mint, the registry spend itself creates the payment coin to the deployer, for exactly the mint price. The payment cannot be dropped, shrunk, or sent somewhere else, because the puzzle builds it. On a free mint there is no payment coin, and Explorer and Activity show - for the mint value.",
          "Bulk mint takes a quantity and mints several lots in one bundle with one wallet approval. Each lot is still a separate coin with a separate coin ID — never one merged coin — and the total price is quantity times mint price. Supply and max per wallet are checked on every lot, so bulk mint cannot sneak past a limit that a single mint would hit.",
          "Max per wallet counts lots minted, per wallet. Burning a lot does not give supply back and does not give mint count back. A fresh wallet address looks like a fresh wallet to the registry, so max per wallet slows one wallet down; it does not prove one person.",
        ],
      },
      {
        title: "Transfer",
        paras: [
          "Transfer spends the lot coin and creates exactly one new coin: same ticker, same amount, same deploy, new owner. The puzzle accepts no other shape. No split into two coins, no amount change, no second coin on the side, no move without the owner.",
          "With Cloud Wallet, the vault approval is tied to that exact transfer through announcements and concurrent-spend checks, then the finished bundle goes to the network. After it confirms, the new coin is the lot and the old coin is spent history.",
        ],
      },
      {
        title: "Burn",
        paras: [
          "The owner can burn a lot. The coin is spent, no new coin takes its place, and the 1 mojo returns to normal spendable balance. The lot is gone forever. There is no undo.",
          "Burning does not reopen minting. Remaining supply and max-per-wallet count stay exactly where they were, and the ticker stays in registry history. Only the lot is destroyed.",
        ],
      },
      {
        title: "Buy & Sell",
        paras: [
          "Sell lists a lot as a Chia Offer: a half-signed bundle from the seller. The lot coin stays unspent with the seller while listed, and the descendant lot for the buyer only appears if a buyer adds the agreed XCH in the same bundle. Settlement is atomic — lot to buyer and XCH to seller in one bundle, or neither side happens.",
          "Buy takes a sell offer. Taking the offer inside the vault alone is not enough for XIA, because the buy bundle also has to build the lot descendant to the buyer delegate hash and the payment to the seller. So Buy runs through this web with the buyer vault selected, and the vault approves it. Buyer and seller must be different vaults; buying from the same vault cannot settle. The network fee is separate XCH, on top of the lot price.",
          "Cancelling a listing moves the listed lot, so the old offer can never settle afterwards. A filled, cancelled, or stale offer whose coin is already spent simply fails. It never half-fills.",
        ],
      },
    ],
  },
  {
    id: "technical",
    num: "04",
    title: "Technical",
    subs: [
      {
        title: "Coin & Puzzle Architecture",
        paras: [
          "Chia works on coins, not accounts. Every coin has a parent coin ID, a puzzle hash, and an amount. Spending a coin runs its puzzle, and the puzzle decides which new coins may be created. An XIA lot is a 1-mojo coin whose puzzle is curried — pre-loaded — with the ticker ID, lot amount, deploy ID, and owner. Change any of those values and the puzzle hash changes too, so a coin with a tweaked ticker or amount is just some other puzzle. It is not an XIA lot.",
          "Three puzzles run the protocol. The registry puzzle handles Deploy and Mint. The inscription puzzle is the lot itself and handles Transfer, Offer, and Burn. The delegate puzzle is the owner puzzle for Cloud Wallet vaults, and it only emits conditions that can be satisfied inside the exact bundle the vault approved. Below are the real mod hashes — the tree hash of each compiled puzzle — plus the code pieces that carry the rules.",
        ],
        code: [
          ";; Mod hashes (tree hash of the compiled puzzle)",
          "Registry Puzzle     ac68873f35a02935d82783706e7d42d948c225ac10813bd25edc25a8ac949737",
          "Inscription Puzzle  35195fe282f3a5f890da19f66917941de7617a118ebf37046560c9f1033c1686",
          "Delegate Puzzle     8d98e2e9e12c2a8e185a37492a5ce64ee3c9d631cc8c3f865f6f34ebfc2af66f",
          "",
          ";; A coin puzzle hash is the mod hash curried with its values.",
          ";; Registry coin curries:  MOD_HASH INSC_MOD_HASH LAUNCHER_ID STATE",
          ";; Lot coin curries:       MOD_HASH TICKER_ID LOT_AMOUNT DEPLOY_ID OWNER_PH",
          ";; Delegate owner curries: VAULT_PH SINGLETON_PH SETTLEMENT_PH",
        ],
      },
      {
        title: "Registry Puzzle — Deploy & Mint Code",
        paras: [
          "The registry puzzle computes the lot puzzle hash itself, so a mint can only ever create a real lot coin. It also builds the announcement messages that bind every deploy and mint field, which is what stops a bundle composer from quietly changing a price, a lot size, or an owner after approval.",
        ],
        code: [
          ";; Registry Puzzle — how a mint builds the lot coin hash",
          "(defun inscription-hash (INSC_MOD_HASH ticker_id lot_amount deploy_id owner_ph)",
          "  (puzzle-hash-of-curried-function INSC_MOD_HASH",
          "    (sha256tree owner_ph)",
          "    (sha256tree deploy_id)",
          "    (sha256tree lot_amount)",
          "    (sha256tree ticker_id)",
          "    (sha256tree INSC_MOD_HASH)))",
          "",
          ";; Announcement messages bind every field. Change one field,",
          ";; the message changes, and the wallet approval no longer matches.",
          "(defun deploy-msg (ticker_id deploy_id lot supply deployer price maxw)",
          "  (sha256tree (list \"XIA4DEPLOY\" ticker_id deploy_id lot supply deployer price maxw)))",
          "",
          "(defun mint-msg (ticker_id deploy_id lot owner price maxw deployer)",
          "  (sha256tree (list \"XIA4MINT\" ticker_id deploy_id lot owner price maxw deployer)))",
          "",
          ";; ticker_id = sha256(ticker bytes)",
          ";; deploy_id = sha256(ticker_id || deployer_ph || registry_coin_id)",
          ";; Paid mint: the registry spend itself emits",
          ";;   CREATE_COIN deployer_ph mint_price (hint deployer_ph)",
          ";; so payment cannot be dropped, reduced, or redirected.",
        ],
      },
      {
        title: "Inscription Puzzle — Transfer & Burn Code",
        paras: [
          "The lot puzzle is small on purpose. In transfer mode it counts the CREATE_COIN conditions coming from the owner puzzle: exactly one, amount exactly 1, and that coin gets rewritten into the descendant lot with the same ticker, lot, and deploy. In burn mode any CREATE_COIN at all makes the spend fail, and burn needs owner authorization — a signature, or the full delegate announcement set from Cloud Wallet.",
        ],
        code: [
          ";; Inscription Puzzle — descendant keeps ticker/lot/deploy",
          "(defun descendant-hash (MOD_HASH TICKER_ID LOT_AMOUNT DEPLOY_ID new_owner_ph)",
          "  (puzzle-hash-of-curried-function MOD_HASH",
          "    (sha256tree new_owner_ph)",
          "    (sha256tree DEPLOY_ID)",
          "    (sha256tree LOT_AMOUNT)",
          "    (sha256tree TICKER_ID)",
          "    (sha256tree MOD_HASH)))",
          "",
          ";; mode 0 transfer/offer: exactly one descendant, or the spend fails",
          "(defun finish-transfer (result)",
          "  (if (= (f result) 1)",
          "      (c (list ASSERT_MY_AMOUNT 1) (r result))",
          "      (x)))",
          "",
          ";; mode 1 burn: no descendant allowed, owner authorization required",
          ";; (signature, or delegate set 61 + 63 + 65)",
          "(defun finish-burn (result)",
          "  (if (any (f (f result)) (= (r (f result)) 7))",
          "      (c (list ASSERT_MY_AMOUNT 1) (r result))",
          "      (x)))",
        ],
      },
      {
        title: "Delegate Puzzle — Cloud Wallet Owner Code",
        paras: [
          "Cloud Wallet cannot sign a custom coin directly, so lots belong to a delegate puzzle hash instead of the vault hash. The delegate puzzle holds no key. It emits announcement and concurrent-spend conditions that only the real vault bundle can satisfy, and the action message binds the coin, ticker, lot, action, recipient, and price. Change the recipient or the price and the message changes, so the vault approval stops matching and the bundle fails.",
        ],
        code: [
          ";; Delegate Puzzle — one message binds the whole action",
          "(defun action-msg (VAULT_PH SINGLETON_PH inscription_coin_id ticker_id",
          "                   deploy_id lot action recipient_ph price seller_ph",
          "                   requested_ann_id)",
          "  (sha256tree (list \"XIA5ACTION\" VAULT_PH SINGLETON_PH inscription_coin_id",
          "                    ticker_id deploy_id lot action recipient_ph price",
          "                    seller_ph requested_ann_id)))",
          "",
          ";; Conditions the delegate emits (action 0 transfer, 1 burn, 2 sell):",
          ";;   (60 action_msg)                                create announcement",
          ";;   (61 sha256(maker_coin_id || action_msg))       assert maker announced it",
          ";;   (63 sha256(VAULT_PH || action_msg))            assert vault announced it",
          ";;   (65 SINGLETON_PH)  (65 VAULT_PH)               vault coins spent together",
          ";; Transfer adds (51 recipient_ph 1). Sell adds (51 SETTLEMENT_PH 1)",
          ";; plus the requested-payment assertion. Burn adds nothing.",
        ],
      },
      {
        title: "Puzzle Lineage — How to Check a Lot Is Real",
        paras: [
          "Lineage is the proof. Every real lot descends from a registry mint: the registry coin created the first lot coin, and each transfer spent that coin and created the next one. A random 1-mojo coin sent to a copied puzzle hash has no registry lineage, so it counts for nothing, no matter what label sits next to it.",
          "Spacescan and Coinset only show a plain 1-mojo coin and a puzzle hash — no ticker, no amount. The ticker comes from decoding the registry lineage and recomputing the hashes. Anyone can repeat the same check:",
        ],
        bullets: [
          "Start at the canonical registry launcher ID and follow the registry coin descendants, spend by spend. That chain is the only registry state that counts.",
          "Decode each deploy spend: ticker, lot, supply, mint price, max per wallet, deployer. Compute ticker_id = sha256(ticker) and the deploy_id from the registry coin that deployed it.",
          "Decode each mint spend and recompute the lot puzzle hash with inscription-hash above. The created 1-mojo coin must match that hash exactly, with the registry coin as its parent.",
          "Follow each lot forward: every transfer descendant must recompute to the same ticker, lot, and deploy with only the owner changed. A burn spend has no descendant.",
          "Coin ID check: coin_id = sha256(parent_coin_id || puzzle_hash || amount). For a lot the amount byte is 1, so the ID is fully determined by parent and puzzle hash.",
          "If any step does not recompute to the coin on chain, the coin is not an XIA lot and the indexer ignores it.",
        ],
      },
      {
        title: "Singleton Architecture",
        paras: [
          "The registry is a singleton because it needs one identity and one current state, with no admin key able to fork it or rewrite it. The launcher ID names the registry forever, and each spend must prove its parent was the previous registry coin before the descendant is accepted.",
          "The cost is a queue. Deploy and mint both spend the same single registry coin, so roughly one registry action lands per block, and a bundle that loses the race retries against the new registry coin. Registry state also grows a little with every ticker. That is the trade for a simple rule: one registry, one state, first deploy wins.",
        ],
      },
      {
        title: "Transaction Structure",
        paras: [
          "Each XIA action is one spend bundle, and a bundle confirms whole or not at all. A mint bundle holds the wallet funding spend, the registry spend, the new lot coin, the mint-price payment to the deployer when the price is above zero, change back to the vault, and the network fee. Transfer and burn bundles hold the wallet authorization spend plus the lot spend. A buy bundle holds the seller offer spends, the lot descendant to the buyer delegate, settlement XCH to the seller, and the fee.",
          "Announcements and concurrent-spend assertions stitch the spends together, so an approval signed for one exact action cannot be replayed as a different action. While a bundle waits in the mempool, status reads Pending. Once the block lands, it reads Success.",
        ],
      },
      {
        title: "Chia Technical References",
        paras: [
          "Two Chia ideas sit under XIA. The coinset model — coins, puzzles, and lineage — is the base every XIA coin follows. Singletons give the registry its unique identity and owner-free state. Reading Chia documentation on those two topics explains the chain mechanics.",
          "The XIA rules themselves are the parts above: fixed lots, registry mint price and max per wallet, delegate owner for Cloud Wallet, and puzzle-enforced transfer, offer, and burn. Chia docs explain the ground XIA stands on; the puzzles on this page are XIA.",
        ],
      },
    ],
  },
  {
    id: "resources",
    num: "05",
    title: "Resources",
    subs: [
      {
        title: "Explorer Guide",
        paras: [
          "Explorer reads the chain through Coinset and the XIA indexer. Latest Block lists real Chia blocks with the inscription count per block. Latest Transactions lists Deploy, Mint, Transfer, Buy, Sell, and Cancel rows, with Value showing XCH on Buy and Sell, total mint price on a paid Mint, and - on a free mint. Latest Tokens lists Ticker, Name, Supply, Mint Price (- when free), Minted, Deployer, Block Deployed, and Floor.",
          "Tapping a ticker in Latest Tokens opens the Inscription Inspector: Coin ID, Block Deployed, Ticker / Amount, Coin Value, Deployer, Last Owner, Last Puzzle, Parent Coin, Created Height, Spent Height, Lineage Depth, Mint Price, Max Per Wallet, and Minted / Supply. Coin ID, Last Owner, Last Puzzle, Parent Coin, and block heights open on Spacescan, with a copy icon beside the coin ID. Market, Trade, Mint, Wallet, and Activity all read the same indexed state; Activity shows only the connected wallet rows.",
        ],
      },
      {
        title: "API Reference",
        paras: [
          "Read data is plain GET requests that return JSON. Base URL: https://usexia.pages.dev/api — routes below are under that base. One token is named by ticker and coin ID together, like XIA-{coinId}, so two deploys can never be mixed up. Wallet and Activity take the wallet address. Reading is public, no login needed. Every list route pages the same way: ?page=1&limit=50, limit up to 200, and the answer carries page, limit, total, and total_pages beside the rows. XCH amounts come back in mojos and in XCH side by side, so no dividing is needed. A mint price of 0 means free mint, and max per wallet of 0 means Unlimited.",
        ],
        code: [
          "GET /health",
          "GET /tokens?page=1&limit=50",
          "GET /tokens/{ticker}-{coinId}",
          "GET /offers?page=1&limit=50",
          "GET /offers?ticker=XIA&status=open",
          "GET /bids?page=1&limit=50",
          "GET /bids?ticker=XIA&status=open",
          "GET /transactions?page=1&limit=50",
          "GET /transactions?ticker=XIA&type=buy&status=Success",
          "GET /blocks?page=1&limit=50",
          "GET /blocks/latest",
          "GET /blocks/{height}",
          "GET /wallets/{address}",
          "GET /wallets/{address}/lots",
          "GET /activity/{address}",
          "GET /stats",
          "GET /fee",],
        bullets: [
          "Health fields: status (ok or degraded), API, indexer and registry lineage, D1, Coinset, price, latest block, registry launcher configured, timestamp. No secrets and no offer strings.",
          "Token fields: ticker, name, coin ID, supply, lot, mint price in mojos and XCH, max per wallet, max lots, minted lots, minted units, remaining lots, status (minting or sold_out), holders, volume, last price, deployer address, block deployed, floor in mojos and XCH. Floor is null when no sell offer is open — never a made-up price.",
          "Offer fields: id, ticker, amount, price in mojos and XCH, maker and seller address, buyer address, status (open, closed, cancelled), coin ID, descendant coin ID, created, filled and cancelled block, date. Filter with ticker and status; status=all lists every offer.",
          "Bid fields: id, ticker, amount, price in mojos and XCH, maker and buyer address, seller address, status (open, closed, cancelled), coin ID, created, filled and cancelled block, date. Filter with ticker and status; status=all lists every bid. Bid offer strings are never served.",
          "Transaction fields: id, type (Deploy, Mint, Transfer, Burn, List, Sell, Cancel, Bid, Cancel Bid, Send), ticker, amount, value in mojos and XCH, from address, to address, coin ID, offer ID, bid ID, block, summary, detail, date, status (Pending, Success, Failed). Filter with ticker, type, status, and address; type=buy, type=sell, and type=trade all match a settlement row, because one settlement is a buy for the buyer and a sell for the seller.",
          "Block fields: height, header hash, timestamp, date, inscription count, and on one block its transaction rows. The block list shows blocks with XIA activity, newest first, starting at the current peak.",
          "Wallet fields: address, unspent lot count, deployed count and tickers, open offers, open bids. Wallet lots take status=unspent, spent, or all, plus ticker. Lot fields: coin ID, ticker, amount, owner, status (unspent or spent), puzzle hash, parent coin, created height, spent height (null while unspent), lineage depth.",
          "Activity fields: address, unspent lots, offers, bids, and paged transaction rows for that wallet. Stats fields: tokens, inscriptions, minted lots, holders, open offers, open bids, volume, latest block. Fee fields: feeMojos and fee_xch, the exact Coinset estimate the footer shows.",
          "Behind the API, the indexer polls Coinset for the registry lineage, decodes deploy and mint spends, and recomputes puzzle hashes before anything is served. The chain is the source; the API is only a window onto it.",
        ],
      },
      {
        title: "FAQ",
        paras: [],
        bullets: [
          "Can a lot be split or merged? No. The puzzle allows one whole descendant with the same amount, or burn with no descendant. Nothing else.",
          "Is a free mint worth nothing? Mint price 0 only means minting costs no XCH beyond the network fee. Market floor comes from sell offers, not from mint price.",
          "Where does mint price go? Straight to the deployer. The registry spend itself creates that payment on every paid mint, bulk mint included.",
          "Does burn reopen supply or max per wallet? No. Burned lots are gone and both counts stay spent.",
          "Why does Spacescan not show a ticker? Spacescan shows the 1-mojo coin and its puzzle hash. Ticker and amount come from decoding registry lineage, the same check listed under Technical.",
          "Why does a wallet balance not include lots? A lot is 1 mojo inside a custom puzzle, not spendable XCH. Lots list in XIA Wallet instead.",
          "Can max per wallet be bypassed? A new wallet address counts as a new wallet. Max per wallet limits one wallet, not one person.",
          "Why can Buy not finish inside the vault alone? The buy bundle has to build the lot descendant to the buyer delegate and the payment to the seller. This web builds that bundle; the vault only approves it.",
        ],
      },
      {
        title: "Security & Risks",
        paras: [
          "XIA is experimental and the puzzles are unaudited. The rules are enforced on chain, but a puzzle bug, indexer bug, or wallet bug can still lose funds or show wrong state. Start small, and check coin ID, ticker, amount, price, and address before every approval.",
          "Ticker names are first-come. A familiar ticker can be deployed by anyone, so check the deployer address and block deployed before minting or buying. The single registry coin means deploy and mint queue up, so congestion can delay a bundle until it retries. Indexer display can lag the chain; the coin and its lineage on chain are the final record.",
          "No Warranty: XIA is an experimental project and still evolving. Nothing here is warranted — the puzzle, indexer, Chia wallet support, and market display can change. Check every coin, ticker, amount, and Offer in the Chia wallet before signing.",
        ],
      },
    ],
  },
];

export function DocsSection() {
  const jumpTo = (id: string) => {
    document
      .getElementById(`xia-docs-${id}`)
      ?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  return (
    <section
      aria-label="XIA documentation"
      className="min-h-0 w-full min-w-0 max-w-none flex-1 border border-[#2b3d5a] bg-[#0a121f]"
    >
      {/* Title at the normal text scale — no big display font. */}
      <div className="border-b border-[#2b3d5a] px-4 py-5 lg:px-6">
        <h2 className="text-base font-bold leading-tight text-[#e8eef5]">
          XIA <span className="text-[#d9e96f]">Docs</span>
        </h2>
        <p className="mt-1 font-mono text-xs leading-relaxed text-[#93a5bd]">
          Chia Inscription Asset · Protocol documentation
        </p>
        <nav aria-label="Documentation contents" className="mt-3">
          <ul className="flex flex-col gap-1">
            {DOC_SECTIONS.map((section) => (
              <li key={section.id}>
                <button
                  type="button"
                  aria-label={`Open ${section.title}`}
                  onClick={() => jumpTo(section.id)}
                  className="min-h-0 py-0.5 text-left font-mono text-xs font-bold text-[#93a5bd]"
                >
                  <span className="text-[#d9e96f]">{section.num}</span>
                  {" — "}
                  {section.title}
                </button>
              </li>
            ))}
          </ul>
        </nav>
      </div>

      {DOC_SECTIONS.map((section, sectionIndex) => (
        <div
          key={section.id}
          id={`xia-docs-${section.id}`}
          className={
            sectionIndex < DOC_SECTIONS.length - 1
              ? "min-w-0 max-w-full scroll-mt-40 border-b border-[#2b3d5a] px-4 py-5 lg:px-6"
              : "min-w-0 max-w-full scroll-mt-40 px-4 py-5 lg:px-6"
          }
        >
          <h3 className="text-base font-bold leading-tight text-[#d9e96f]">
            {section.num} — {section.title}
          </h3>
          {section.subs.map((sub) => (
            <div key={sub.title} className="mt-4 w-full min-w-0 max-w-none">
              <h4 className="break-words font-mono text-sm font-bold text-[#e8eef5]">
                {sub.title}
              </h4>
              {sub.paras.map((para) => (
                <p
                  key={para.slice(0, 48)}
                  className="mt-2 break-words font-mono text-xs leading-relaxed text-[#93a5bd] [overflow-wrap:anywhere]"
                >
                  {para}
                </p>
              ))}
              {sub.code &&
                (section.id === "technical" ? (
                  // Technical code: one line stays one line. Long
                  // lines (mod hashes, curried values) scroll
                  // left-right inside the box on mobile instead of
                  // wrapping into a broken-looking new line; the
                  // box itself never widens the page.
                  <pre className="mt-3 w-full min-w-0 max-w-full overflow-x-auto whitespace-pre border border-[#2b3d5a] bg-black px-3 py-3 font-mono text-[11px] leading-relaxed text-[#c8d6e8] [-webkit-overflow-scrolling:touch]">
                    {sub.code.join("\n")}
                  </pre>
                ) : (
                  <pre className="mt-3 w-full max-w-full overflow-x-hidden whitespace-pre-wrap break-all border border-[#2b3d5a] bg-black px-3 py-3 font-mono text-[11px] leading-relaxed text-[#c8d6e8] [overflow-wrap:anywhere]">
                    {sub.code.join("\n")}
                  </pre>
                ))}
              {sub.bullets && (
                <ul className="mt-2 flex flex-col gap-1.5">
                  {sub.bullets.map((bullet) => (
                    <li
                      key={bullet.slice(0, 48)}
                      className="flex min-w-0 gap-2 font-mono text-xs leading-relaxed text-[#93a5bd]"
                    >
                      <span aria-hidden="true" className="font-bold text-[#d9e96f]">
                        •
                      </span>
                      <span className="min-w-0 break-words [overflow-wrap:anywhere]">{bullet}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ))}
        </div>
      ))}
    </section>
  );
}
