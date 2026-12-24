import {
  publicKey,
  publicKeyBytes,
  unwrapOption,
  type PublicKey,
  type RpcAccount,
  type Umi,
} from '@metaplex-foundation/umi';
import { base64, u64 } from '@metaplex-foundation/umi/serializers';
import {
  deserializeMetadata,
  findMetadataPda,
  getMetadataGpaBuilder,
  type Metadata,
} from '@metaplex-foundation/mpl-token-metadata';
import { deserializeMint, type Mint } from '@metaplex-foundation/mpl-toolbox';

export type Asset = {
  id: PublicKey;
  name: string;
  uri: string;
  collection: PublicKey | null;
};

export type AuthorityAsset = Asset & { ownedByAuthority: boolean };

// The page size of the DAS calls that these lists replaced.
const LIST_LIMIT = 1000;
// Each candidate is two accounts, so a batch is 10 requests of 100 accounts.
const READ_BATCH = 500;

type Candidate = { mint: PublicKey; metadata?: PublicKey };

type TokenAccountsResponse = { value: { account: { data: [string, string] } }[] };

const isNonFungible = (mint: Mint) => mint.supply === BigInt(1) && mint.decimals === 0;

function toAsset(metadata: Metadata): Asset {
  const collection = unwrapOption(metadata.collection);
  return {
    id: metadata.mint,
    name: metadata.name,
    uri: metadata.uri,
    collection: collection?.verified ? collection.key : null,
  };
}

function parseMetadata(account: RpcAccount): Metadata | null {
  try {
    return deserializeMetadata(account);
  } catch {
    return null;
  }
}

function sortByMint(candidates: Candidate[]): Candidate[] {
  const keyed = candidates.map((candidate) => ({
    candidate,
    bytes: publicKeyBytes(candidate.mint),
  }));
  keyed.sort((a, b) => {
    const i = a.bytes.findIndex((byte, index) => byte !== b.bytes[index]);
    return i === -1 ? 0 : a.bytes[i] - b.bytes[i];
  });
  return keyed.map(({ candidate }) => candidate);
}

async function readFirstAssets<T extends Asset>(
  umi: Umi,
  candidates: Candidate[],
  qualify: (asset: Asset, mint: Mint) => T | null
): Promise<T[]> {
  const sorted = sortByMint(candidates);
  const assets: T[] = [];
  for (let i = 0; i < sorted.length && assets.length < LIST_LIMIT; i += READ_BATCH) {
    const batch = sorted.slice(i, i + READ_BATCH);
    // eslint-disable-next-line no-await-in-loop
    const accounts = await umi.rpc.getAccounts(
      batch.flatMap(({ mint, metadata }) => [mint, metadata ?? findMetadataPda(umi, { mint })[0]])
    );
    batch.forEach((_, j) => {
      const mintAccount = accounts[2 * j];
      const metadataAccount = accounts[2 * j + 1];
      if (!mintAccount.exists || !metadataAccount.exists) return;
      const metadata = parseMetadata(metadataAccount);
      const asset = metadata && qualify(toAsset(metadata), deserializeMint(mintAccount));
      if (asset) assets.push(asset);
    });
  }
  return assets.slice(0, LIST_LIMIT);
}

async function fetchMintsHeldWithAmountOne(umi: Umi, owner: PublicKey): Promise<PublicKey[]> {
  const programIds = [
    umi.programs.getPublicKey('splToken'),
    umi.programs.getPublicKey('splToken2022'),
  ];
  const responses = await Promise.all(
    programIds.map((programId) =>
      umi.rpc.call<TokenAccountsResponse | undefined>(
        'getTokenAccountsByOwner',
        [owner, { programId }],
        {
          commitment: 'confirmed',
          extra: { encoding: 'base64', dataSlice: { offset: 0, length: 72 } },
        }
      )
    )
  );
  const mints = new Set<PublicKey>();
  responses.forEach((response) => {
    if (!response) throw new Error(`Could not read the token accounts of ${owner}`);
    response.value.forEach(({ account }) => {
      const data = base64.serialize(account.data[0]);
      if (u64().deserialize(data, 64)[0] === BigInt(1)) mints.add(publicKey(data.slice(0, 32)));
    });
  });
  return Array.from(mints);
}

export async function fetchAsset(umi: Umi, mint: PublicKey): Promise<Asset> {
  const [mintAccount, metadataAccount] = await umi.rpc.getAccounts([
    mint,
    findMetadataPda(umi, { mint })[0],
  ]);
  if (
    !mintAccount.exists ||
    !metadataAccount.exists ||
    deserializeMint(mintAccount).supply === BigInt(0)
  ) {
    throw new Error(`Asset not found: ${mint}`);
  }
  return toAsset(deserializeMetadata(metadataAccount));
}

export async function fetchAssetsByOwner(umi: Umi, owner: PublicKey): Promise<Asset[]> {
  const mints = await fetchMintsHeldWithAmountOne(umi, owner);
  return readFirstAssets(
    umi,
    mints.map((mint) => ({ mint })),
    (asset, mint) => (isNonFungible(mint) ? asset : null)
  );
}

export async function fetchAssetsByAuthority(
  umi: Umi,
  authority: PublicKey
): Promise<AuthorityAsset[]> {
  const [metadataAccounts, heldMints] = await Promise.all([
    getMetadataGpaBuilder(umi).whereField('updateAuthority', authority).sliceField('mint').get(),
    fetchMintsHeldWithAmountOne(umi, authority),
  ]);
  const held = new Set(heldMints);
  return readFirstAssets(
    umi,
    metadataAccounts.map((account) => ({
      mint: publicKey(account.data),
      metadata: account.publicKey,
    })),
    (asset, mint) =>
      mint.supply > BigInt(0)
        ? { ...asset, ownedByAuthority: isNonFungible(mint) && held.has(asset.id) }
        : null
  );
}
