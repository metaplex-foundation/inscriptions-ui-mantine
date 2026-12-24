import { publicKey } from '@metaplex-foundation/umi';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@/test-utils';
import { ExplorerNftDetails } from './ExplorerNftDetails';

const nft = {
  id: publicKey('11111111111111111111111111111111'),
  name: 'On-chain name',
  uri: 'https://example.invalid/metadata.json',
  collection: null,
};

function renderDetails() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <ExplorerNftDetails nft={nft} />
    </QueryClientProvider>
  );
}

describe('ExplorerNftDetails', () => {
  it('shows the on-chain name and a notice when the metadata link is dead', async () => {
    global.fetch = jest.fn().mockRejectedValue(new TypeError('Failed to fetch'));

    renderDetails();

    expect(await screen.findByText('On-chain name')).toBeInTheDocument();
    expect(screen.getByText('Could not load')).toBeInTheDocument();
    expect(screen.getByText(nft.id)).toBeInTheDocument();
  });

  it('shows the metadata when the link works', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      json: async () => ({
        name: 'Off-chain name',
        description: 'A description',
        image: 'https://example.invalid/image.png',
      }),
    });

    renderDetails();

    expect(await screen.findByText('Off-chain name')).toBeInTheDocument();
    expect(screen.getByText('A description')).toBeInTheDocument();
    expect(screen.queryByText('Could not load')).not.toBeInTheDocument();
  });
});
