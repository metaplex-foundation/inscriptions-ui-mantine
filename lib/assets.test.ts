/** @jest-environment node */
import {
  createNullRpc,
  lamports,
  publicKey,
  publicKeyBytes,
  type MaybeRpcAccount,
  type PublicKey,
  type RpcAccount,
  type RpcDataFilter,
  type RpcDataSlice,
  type RpcGetProgramAccountsOptions,
} from '@metaplex-foundation/umi';
import { base64 } from '@metaplex-foundation/umi/serializers';
import { createUmi } from '@metaplex-foundation/umi-bundle-defaults';
import {
  findMetadataPda,
  getMetadataAccountDataSerializer,
  mplTokenMetadata,
  type Collection,
} from '@metaplex-foundation/mpl-token-metadata';
import {
  getMintAccountDataSerializer,
  getTokenAccountDataSerializer,
  getTokenSize,
  TokenState,
} from '@metaplex-foundation/mpl-toolbox';
import { fetchAsset, fetchAssetsByAuthority, fetchAssetsByOwner, type Asset } from './assets';

const key = (n: number) => publicKey(new Uint8Array(32).fill(n));
const numberedKey = (prefix: number, n: number) => {
  const bytes = new Uint8Array(32).fill(prefix);
  new DataView(bytes.buffer).setUint16(30, n);
  return publicKey(bytes);
};
const wallet = key(100);
const someoneElse = key(101);
const collectionMint = key(50);
// The account type byte of a Token-2022 token account, then an ImmutableOwner extension with no data.
const immutableOwner = [2, 7, 0, 0, 0];

type Id = number | PublicKey;
const idOf = (n: Id) => (typeof n === 'number' ? key(n) : n);

const asset = (n: Id, collection: PublicKey | null = null): Asset => ({
  id: idOf(n),
  name: `Asset ${n}`,
  uri: `https://example.com/${n}.json`,
  collection,
});

const ids = (assets: Asset[]) => assets.map(({ id }) => id);

function createChain() {
  const umi = createUmi('http://127.0.0.1:1').use(mplTokenMetadata());
  const splToken = umi.programs.getPublicKey('splToken');
  const accounts = new Map<PublicKey, RpcAccount>();
  let tokenAccounts = 0;

  const put = (address: PublicKey, owner: PublicKey, data: Uint8Array) =>
    accounts.set(address, {
      publicKey: address,
      owner,
      data,
      executable: false,
      lamports: lamports(0),
    });
  const matches = (data: Uint8Array, filter: RpcDataFilter) =>
    'dataSize' in filter
      ? data.length === filter.dataSize
      : filter.memcmp.bytes.every((byte, i) => data[filter.memcmp.offset + i] === byte);
  const programAccounts = (programId: PublicKey, filters: RpcDataFilter[] = []) =>
    Array.from(accounts.values()).filter(
      (account) =>
        account.owner === programId && filters.every((filter) => matches(account.data, filter))
    );

  umi.rpc = {
    ...createNullRpc(),
    getCluster: () => 'localnet',
    getAccounts: async (addresses: PublicKey[]) =>
      addresses.map((address): MaybeRpcAccount => {
        const account = accounts.get(address);
        return account ? { ...account, exists: true } : { exists: false, publicKey: address };
      }),
    getProgramAccounts: async (programId: PublicKey, options?: RpcGetProgramAccountsOptions) => {
      const { offset, length } = options?.dataSlice ?? { offset: 0, length: Infinity };
      return programAccounts(programId, options?.filters).map((account) => ({
        ...account,
        data: account.data.slice(offset, offset + length),
      }));
    },
    // umi's call is generic over an untyped JSON-RPC exchange, so its fake takes and returns any.
    call: async (method: string, params: any, options: any): Promise<any> => {
      if (method !== 'getTokenAccountsByOwner') throw new Error(`Unexpected RPC method ${method}`);
      const [owner, { programId }]: [PublicKey, { programId: PublicKey }] = params;
      const { dataSlice }: { dataSlice: RpcDataSlice } = options.extra;
      // Token fixes a token account at 165 bytes. Token-2022 appends extensions to those bytes.
      const isTokenAccount = ({ data }: RpcAccount) =>
        programId === splToken ? data.length === getTokenSize() : data.length >= getTokenSize();
      const heldByOwner: RpcDataFilter = { memcmp: { offset: 32, bytes: publicKeyBytes(owner) } };
      return {
        value: programAccounts(programId, [heldByOwner])
          .filter(isTokenAccount)
          .map((account) => {
            const data = account.data.slice(dataSlice.offset, dataSlice.offset + dataSlice.length);
            return {
              pubkey: account.publicKey,
              account: { data: [base64.deserialize(data)[0], 'base64'] },
            };
          }),
      };
    },
  };

  return {
    umi,
    addMint(
      n: Id,
      {
        supply = 1,
        decimals = 0,
        program = splToken,
      }: { supply?: number; decimals?: number; program?: PublicKey } = {}
    ) {
      const data = getMintAccountDataSerializer().serialize({
        mintAuthority: null,
        supply,
        decimals,
        isInitialized: true,
        freezeAuthority: null,
      });
      put(idOf(n), program, data);
    },
    addMetadata(
      n: Id,
      {
        updateAuthority = wallet,
        collection = null,
        corrupt = false,
      }: { updateAuthority?: PublicKey; collection?: Collection | null; corrupt?: boolean } = {}
    ) {
      const { name, uri } = asset(n);
      const data = getMetadataAccountDataSerializer().serialize({
        updateAuthority,
        mint: idOf(n),
        name,
        symbol: '',
        uri,
        sellerFeeBasisPoints: 0,
        creators: null,
        primarySaleHappened: false,
        isMutable: true,
        editionNonce: null,
        tokenStandard: null,
        collection,
        uses: null,
        collectionDetails: null,
        programmableConfig: null,
      });
      // 70 bytes keep the key, update authority and mint that the GPA reads, and cut the name short.
      put(
        findMetadataPda(umi, { mint: idOf(n) })[0],
        umi.programs.getPublicKey('mplTokenMetadata'),
        corrupt ? data.slice(0, 70) : data
      );
    },
    hold(n: Id, owner: PublicKey, amount: number, extensions: number[] = []) {
      const mint = accounts.get(idOf(n));
      if (!mint) throw new Error(`Add mint ${n} before a token account for it`);
      tokenAccounts += 1;
      const data = getTokenAccountDataSerializer().serialize({
        mint: idOf(n),
        owner,
        amount,
        delegate: null,
        state: TokenState.Initialized,
        isNative: null,
        delegatedAmount: 0,
        closeAuthority: null,
      });
      const account = new Uint8Array(data.length + extensions.length);
      account.set(data);
      account.set(extensions, data.length);
      put(numberedKey(200, tokenAccounts), mint.owner, account);
    },
  };
}

describe('fetchAssetsByOwner', () => {
  it('lists NFTs held through Token and Token-2022', async () => {
    const chain = createChain();
    chain.addMint(1);
    chain.addMetadata(1);
    chain.hold(1, wallet, 1);
    chain.addMint(2, { program: chain.umi.programs.getPublicKey('splToken2022') });
    chain.addMetadata(2, { collection: { key: collectionMint, verified: true } });
    chain.hold(2, wallet, 1);

    expect(await fetchAssetsByOwner(chain.umi, wallet)).toEqual([
      asset(1),
      asset(2, collectionMint),
    ]);
  });

  it.each<[string, { supply?: number; decimals?: number; amount?: number; metadata?: boolean }]>([
    ['held with amount 0', { amount: 0 }],
    ['with supply 1000 held with amount 1', { supply: 1000 }],
    ['with decimals 6', { decimals: 6 }],
    ['without a metadata account', { metadata: false }],
  ])(
    'leaves out a mint %s',
    async (_, { supply = 1, decimals = 0, amount = 1, metadata = true }) => {
      const chain = createChain();
      chain.addMint(1);
      chain.addMetadata(1);
      chain.hold(1, wallet, 1);
      chain.addMint(2, { supply, decimals });
      if (metadata) chain.addMetadata(2);
      chain.hold(2, wallet, amount);

      expect(ids(await fetchAssetsByOwner(chain.umi, wallet))).toEqual([key(1)]);
    }
  );

  it('lists an NFT held in a Token-2022 account with extensions once', async () => {
    const chain = createChain();
    chain.addMint(1, { program: chain.umi.programs.getPublicKey('splToken2022') });
    chain.addMetadata(1);
    chain.hold(1, wallet, 1, immutableOwner);

    expect(await fetchAssetsByOwner(chain.umi, wallet)).toEqual([asset(1)]);
  });

  it('lists a mint held in two token accounts once', async () => {
    const chain = createChain();
    chain.addMint(1);
    chain.addMetadata(1);
    chain.hold(1, wallet, 1);
    chain.hold(1, wallet, 0);

    expect(ids(await fetchAssetsByOwner(chain.umi, wallet))).toEqual([key(1)]);
  });
});

describe('fetchAssetsByAuthority', () => {
  it('leaves out an NFT with another update authority', async () => {
    const chain = createChain();
    chain.addMint(1);
    chain.addMetadata(1);
    chain.addMint(2);
    chain.addMetadata(2, { updateAuthority: someoneElse });

    expect(ids(await fetchAssetsByAuthority(chain.umi, wallet))).toEqual([key(1)]);
  });

  it('asks getProgramAccounts for the mint field only', async () => {
    const chain = createChain();
    const getProgramAccounts = jest.spyOn(chain.umi.rpc, 'getProgramAccounts');

    await fetchAssetsByAuthority(chain.umi, wallet);
    expect(getProgramAccounts.mock.calls.map(([, options]) => options?.dataSlice)).toEqual([
      { offset: 33, length: 32 },
    ]);
  });

  it('leaves out a mint with supply 0', async () => {
    const chain = createChain();
    chain.addMint(1);
    chain.addMetadata(1);
    chain.addMint(2, { supply: 0 });
    chain.addMetadata(2);

    expect(ids(await fetchAssetsByAuthority(chain.umi, wallet))).toEqual([key(1)]);
  });

  it('leaves out a metadata account whose mint account is gone', async () => {
    const chain = createChain();
    chain.addMint(1);
    chain.addMetadata(1);
    chain.addMetadata(2);

    expect(ids(await fetchAssetsByAuthority(chain.umi, wallet))).toEqual([key(1)]);
  });

  it.each<
    [boolean, string, { supply?: number; decimals?: number; holder?: PublicKey; amount?: number }]
  >([
    [true, 'an NFT the authority holds', {}],
    [false, 'an NFT someone else holds', { holder: someoneElse }],
    [false, 'an NFT the authority holds with amount 0', { amount: 0 }],
    [false, 'a supply-1000 mint the authority holds', { supply: 1000 }],
    [false, 'a mint with decimals 6 the authority holds', { decimals: 6 }],
  ])(
    'sets ownedByAuthority to %s for %s',
    async (owned, _, { supply = 1, decimals = 0, holder = wallet, amount = 1 }) => {
      const chain = createChain();
      chain.addMint(1, { supply, decimals });
      chain.addMetadata(1);
      chain.hold(1, holder, amount);

      expect(await fetchAssetsByAuthority(chain.umi, wallet)).toEqual([
        { ...asset(1), ownedByAuthority: owned },
      ]);
    }
  );

  it('sets ownedByAuthority to true for an NFT held in a Token-2022 account with extensions', async () => {
    const chain = createChain();
    chain.addMint(1, { program: chain.umi.programs.getPublicKey('splToken2022') });
    chain.addMetadata(1);
    chain.hold(1, wallet, 1, immutableOwner);

    expect(await fetchAssetsByAuthority(chain.umi, wallet)).toEqual([
      { ...asset(1), ownedByAuthority: true },
    ]);
  });
});

describe.each([
  ['fetchAssetsByOwner', fetchAssetsByOwner],
  ['fetchAssetsByAuthority', fetchAssetsByAuthority],
])('%s', (_, fetchList) => {
  it('sorts by id bytes ascending', async () => {
    const chain = createChain();
    // Base58 sorts these ids as 16, 1, 14, so a string sort fails too.
    [14, 16, 1].forEach((n) => {
      chain.addMint(n);
      chain.addMetadata(n);
      chain.hold(n, wallet, 1);
    });

    expect(ids(await fetchList(chain.umi, wallet))).toEqual([key(1), key(14), key(16)]);
  });

  it('sorts on every byte of the id', async () => {
    const chain = createChain();
    const id = (first: number, last: number, middle = 0) => {
      const bytes = new Uint8Array(32).fill(middle);
      bytes[0] = first;
      bytes[31] = last;
      return publicKey(bytes);
    };
    // b and c share a first byte; a sorts first on its first byte but last on the bytes after it.
    const [a, b, c] = [id(0, 9, 9), id(1, 1), id(1, 2)];
    [c, b, a].forEach((mint) => {
      chain.addMint(mint);
      chain.addMetadata(mint);
      chain.hold(mint, wallet, 1);
    });

    expect(ids(await fetchList(chain.umi, wallet))).toEqual([a, b, c]);
  });

  it('lists the first 1,000 by address and reads no account past them', async () => {
    const chain = createChain();
    const mints = Array.from(Array(1002).keys(), (n) => numberedKey(2, n));
    [...mints].reverse().forEach((mint) => {
      chain.addMint(mint);
      chain.addMetadata(mint);
      chain.hold(mint, wallet, 1);
    });
    const getAccounts = jest.spyOn(chain.umi.rpc, 'getAccounts');

    expect(ids(await fetchList(chain.umi, wallet))).toEqual(mints.slice(0, 1000));
    const read = getAccounts.mock.calls.flatMap(([addresses]) => addresses);
    expect(read).toContain(mints[999]);
    expect(read).not.toContain(mints[1000]);
  });

  it('fills the list past mints that do not qualify and stops at the batch that fills it', async () => {
    const chain = createChain();
    const mints = Array.from(Array(1501).keys(), (n) => numberedKey(2, n));
    mints.forEach((mint, n) => {
      chain.addMint(mint, { supply: n < 3 ? 0 : 1 });
      chain.addMetadata(mint);
      chain.hold(mint, wallet, 1);
    });
    const getAccounts = jest.spyOn(chain.umi.rpc, 'getAccounts');

    expect(ids(await fetchList(chain.umi, wallet))).toEqual(mints.slice(3, 1003));
    const read = getAccounts.mock.calls.flatMap(([addresses]) => addresses);
    expect(read).not.toContain(mints[1500]);
  });

  it('skips a metadata account that fails to deserialize and lists the rest', async () => {
    const chain = createChain();
    chain.addMint(1);
    chain.addMetadata(1);
    chain.hold(1, wallet, 1);
    chain.addMint(2);
    chain.addMetadata(2, { corrupt: true });
    chain.hold(2, wallet, 1);

    expect(ids(await fetchList(chain.umi, wallet))).toEqual([key(1)]);
  });

  it('rejects when getTokenAccountsByOwner returns a JSON-RPC error', async () => {
    const chain = createChain();
    chain.addMint(1);
    chain.addMetadata(1);
    chain.hold(1, wallet, 1);
    // umi's call resolves the response's result field, which a JSON-RPC error leaves undefined.
    chain.umi.rpc.call = async (): Promise<any> => undefined;

    await expect(fetchList(chain.umi, wallet)).rejects.toThrow('Could not read the token accounts');
  });
});

describe('fetchAsset', () => {
  it.each<[string, Collection | null, PublicKey | null]>([
    ['a verified collection', { key: collectionMint, verified: true }, collectionMint],
    ['an unverified collection', { key: collectionMint, verified: false }, null],
    ['no collection', null, null],
  ])('returns id, name, uri and collection for %s', async (_, collection, expected) => {
    const chain = createChain();
    chain.addMint(1);
    chain.addMetadata(1, { collection });

    expect(await fetchAsset(chain.umi, key(1))).toEqual(asset(1, expected));
  });

  it('returns a fungible mint with supply above 1', async () => {
    const chain = createChain();
    chain.addMint(1, { supply: 1000, decimals: 6 });
    chain.addMetadata(1);

    expect(await fetchAsset(chain.umi, key(1))).toEqual(asset(1));
  });

  it.each<[string, { mint?: boolean; metadata?: boolean; supply?: number }]>([
    ['a missing mint account', { mint: false }],
    ['a missing metadata account', { metadata: false }],
    ['a mint with supply 0', { supply: 0 }],
  ])('rejects for %s', async (_, { mint = true, metadata = true, supply = 1 }) => {
    const chain = createChain();
    if (mint) chain.addMint(1, { supply });
    if (metadata) chain.addMetadata(1);

    await expect(fetchAsset(chain.umi, key(1))).rejects.toThrow('Asset not found');
  });
});
