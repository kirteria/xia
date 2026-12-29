# XIA Puzzles

## Registry Puzzle
Mod hash `ac68873f35a02935d82783706e7d42d948c225ac10813bd25edc25a8ac949737`

Singleton state: tickers, lot, supply left, total, deployer, mint price, max per wallet, minter counts. Deploy rejects duplicate ticker. Mint decreases supply, enforces price payment to deployer and max per wallet, creates one inscription coin.

## Inscription Puzzle
Mod hash `35195fe282f3a5f890da19f66917941de7617a118ebf37046560c9f1033c1686`

Curried: ticker, lot, deploy ID, owner puzzle hash. Amount is 1 mojo. Transfer creates exactly one descendant same ticker/lot/deploy, new owner. Burn creates no descendant. No split, merge, or amount change.

## Delegate Puzzle
Mod hash `8d98e2e9e12c2a8e185a37492a5ce64ee3c9d631cc8c3f865f6f34ebfc2af66f`

Owner puzzle for Chia Cloud Wallet vaults. Cloud approves one exact action message binding coin, ticker, lot, recipient, price, and seller. Delegate spend only works inside that approved bundle.

## Verify

Indexer decodes registry lineage, recomputes curried puzzle hashes, and only counts inscription coins created by authorized registry mint lineage. Fake 1-mojo coins are ignored.

Unaudited.
