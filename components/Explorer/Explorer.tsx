import { Paper, SimpleGrid } from '@mantine/core';
import { Asset } from '@/lib/assets';

import { ExplorerNftDetails } from './ExplorerNftDetails';
import { ExplorerInscriptionDetails } from './ExplorerInscriptionDetails';

export function Explorer({ nft }: { nft: Asset }) {
  return (
    <SimpleGrid cols={2} mt="xl" spacing="lg" pb="xl">
      <Paper p="xl" radius="md">
        <ExplorerNftDetails nft={nft} />
      </Paper>
      <Paper p="xl" radius="md">
        <ExplorerInscriptionDetails nft={nft} />
      </Paper>
    </SimpleGrid>
  );
}
