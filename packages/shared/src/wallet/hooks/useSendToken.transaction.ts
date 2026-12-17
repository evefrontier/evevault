import type { SuiGrpcClient } from '@mysten/sui/grpc'
import { Transaction } from '@mysten/sui/transactions'
import type { SuiChain } from '@mysten/wallet-standard'
import { isSuiCoinType, toSmallestUnit } from '#/utils'
import { signAndExecuteTransaction } from '#/wallet/signAndExecute'

type CoinWithBalance = { balance: string; objectId: string }

/** Most coin objects merged into one transfer. */
const MAX_COINS_PER_TRANSFER = 250

type ExecuteTransferParams = {
  amount: string
  chain: SuiChain
  coinType: string
  decimals: number
  recipientAddress: string
  suiClient: SuiGrpcClient
  getSenderAddress: () => Promise<string | null>
  sign: (
    scope: 'TransactionData',
    bytes: Uint8Array,
  ) => Promise<{ bytes: string; signature: string }>
}

/** SUI uses the gas coin directly (splitCoins from gas); other tokens require fetching coin objects and potentially merging them. */
export async function buildTransferTransactionBytes(
  senderAddress: string,
  recipientAddress: string,
  amountInSmallestUnit: bigint,
  coinType: string,
  suiClient: SuiGrpcClient,
): Promise<Uint8Array> {
  const tx = new Transaction()
  tx.setSender(senderAddress)

  if (isSuiCoinType(coinType)) {
    addSuiTransfer(tx, recipientAddress, amountInSmallestUnit)
  } else {
    await addTokenTransfer(tx, {
      senderAddress,
      recipientAddress,
      amountInSmallestUnit,
      coinType,
      suiClient,
    })
  }

  const txb = await tx.build({ client: suiClient })
  return new Uint8Array(txb)
}

export const executeTokenTransfer = async ({
  amount,
  chain,
  coinType,
  decimals,
  recipientAddress,
  suiClient,
  getSenderAddress,
  sign,
}: ExecuteTransferParams): Promise<string> => {
  const senderAddress = await requireSenderAddress(getSenderAddress)
  const txBytes = await buildTransferTransactionBytes(
    senderAddress,
    recipientAddress,
    toSmallestUnit(amount, decimals),
    coinType,
    suiClient,
  )

  return signAndExecuteTransaction({ chain, suiClient, txBytes, sign })
}

const requireSenderAddress = async (
  getSenderAddress: () => Promise<string | null>,
): Promise<string> => {
  const senderAddress = await getSenderAddress()
  if (!senderAddress) {
    throw new Error('Wallet not ready to sign')
  }
  return senderAddress
}

const addSuiTransfer = (
  tx: Transaction,
  recipientAddress: string,
  amountInSmallestUnit: bigint,
) => {
  const [coin] = tx.splitCoins(tx.gas, [amountInSmallestUnit])
  tx.transferObjects([coin], recipientAddress)
}

/** Merges all coin objects into the primary when no single coin has enough balance, then splits the exact amount. */
const addTokenTransfer = async (
  tx: Transaction,
  {
    senderAddress,
    recipientAddress,
    amountInSmallestUnit,
    coinType,
    suiClient,
  }: {
    senderAddress: string
    recipientAddress: string
    amountInSmallestUnit: bigint
    coinType: string
    suiClient: SuiGrpcClient
  },
) => {
  // Reads further pages only until the coins found cover the amount.
  const coinObjects: CoinWithBalance[] = []
  let total = 0n
  let cursor: string | null | undefined
  do {
    const page = await suiClient.listCoins({
      owner: senderAddress,
      coinType,
      cursor,
    })
    for (const coin of page.objects as CoinWithBalance[]) {
      coinObjects.push(coin)
      total += BigInt(coin.balance)
    }
    cursor = page.hasNextPage ? page.cursor : null
  } while (cursor && total < amountInSmallestUnit)

  const suitableCoin = coinObjects.find(
    (coin: CoinWithBalance) => BigInt(coin.balance) >= amountInSmallestUnit,
  )
  const coinsToMerge = suitableCoin
    ? coinObjects
    : fewestCoinsCovering(coinObjects, amountInSmallestUnit)
  const primaryCoin =
    suitableCoin ??
    getPrimaryCoinForTransfer(coinsToMerge, amountInSmallestUnit)

  mergeCoinsIfNeeded(tx, primaryCoin, suitableCoin, coinsToMerge)
  const coinObjectId = suitableCoin?.objectId ?? primaryCoin.objectId
  const [coin] = tx.splitCoins(tx.object(coinObjectId), [amountInSmallestUnit])
  tx.transferObjects([coin], recipientAddress)
}

/** Largest coins first, stopping once they cover the amount. */
const fewestCoinsCovering = (
  coinObjects: CoinWithBalance[],
  amountInSmallestUnit: bigint,
): CoinWithBalance[] => {
  const largestFirst = [...coinObjects].sort((a, b) => {
    const difference = BigInt(b.balance) - BigInt(a.balance)
    return difference > 0n ? 1 : difference < 0n ? -1 : 0
  })
  const picked: CoinWithBalance[] = []
  let total = 0n
  for (const coin of largestFirst) {
    if (total >= amountInSmallestUnit) break
    picked.push(coin)
    total += BigInt(coin.balance)
  }
  if (picked.length > MAX_COINS_PER_TRANSFER) {
    throw new Error(
      'This amount is spread over too many coin objects to send at once. Send a smaller amount first.',
    )
  }
  return picked
}

const getPrimaryCoinForTransfer = (
  coinObjects: CoinWithBalance[],
  amountInSmallestUnit: bigint,
): CoinWithBalance => {
  if (coinObjects.length === 0) {
    throw new Error('No coins found for this token')
  }

  const totalBalance = coinObjects.reduce(
    (sum: bigint, coin: CoinWithBalance) => sum + BigInt(coin.balance),
    0n,
  )
  if (totalBalance < amountInSmallestUnit) {
    throw new Error('Token balance changed during transaction preparation')
  }

  return coinObjects[0]
}

/** Only merges when no single coin covers the amount; avoids unnecessary merge operations that would touch extra objects. */
const mergeCoinsIfNeeded = (
  tx: Transaction,
  primaryCoin: CoinWithBalance,
  suitableCoin: CoinWithBalance | undefined,
  coinObjects: CoinWithBalance[],
) => {
  const otherCoins = suitableCoin ? [] : coinObjects.slice(1)
  if (otherCoins.length > 0) {
    tx.mergeCoins(
      tx.object(primaryCoin.objectId),
      otherCoins.map((coin: CoinWithBalance) => tx.object(coin.objectId)),
    )
  }
}
