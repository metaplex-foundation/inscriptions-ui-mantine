import { Badge, Center, Group, Image, Loader, Stack, Text, Title } from '@mantine/core';
import { CodeHighlightTabs } from '@mantine/code-highlight';
import { Asset } from '@/lib/assets';
import { useNftJson } from '../Inscribe/hooks';
import { ExplorerStat } from './ExplorerStat';

export function ExplorerNftDetails({ nft }: { nft: Asset }) {
  const { isPending, data: json } = useNftJson(nft);
  return (
    <Stack>
      <Text fz="md" tt="uppercase" fw={700} c="dimmed">NFT Details</Text>
      {isPending ? <Center h="20vh"><Loader /></Center> :
        <>
          <Title>{json?.name ?? nft.name}</Title>

          {json && <Image src={json.image} maw={320} />}
          {json?.description && <ExplorerStat
            label="Description"
            value={json.description}
          />}
          <ExplorerStat
            label="Mint"
            value={nft.id}
            copyable
          />

          <Group gap="xs">
            <Text fz="xs" tt="uppercase" fw={700} c="dimmed">JSON Metadata</Text>
            {!json && <Badge color="red" variant="light">Could not load</Badge>}
          </Group>
          {json && <CodeHighlightTabs
            withExpandButton
            expandCodeLabel="Show full JSON"
            collapseCodeLabel="Show less"
            defaultExpanded={false}
            mb="lg"
            code={[{
              fileName: 'metadata.json',
              language: 'json',
              code: JSON.stringify(json, null, 2),
            }]}
          />}
        </>}

    </Stack>
  );
}
