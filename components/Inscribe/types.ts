import { InscriptionMetadata } from '@metaplex-foundation/mpl-inscription';
import { Pda } from '@metaplex-foundation/umi';
import { Asset } from '@/lib/assets';

export interface InscriptionInfo {
  inscriptionPda: Pda
  inscriptionMetadataAccount: Pda
  imagePda: Pda
  pdaExists: boolean
  metadataPdaExists?: boolean
  imagePdaExists: boolean
  metadata?: InscriptionMetadata
  image?: Blob
  json?: any
  jsonValid?: boolean
}

export type AssetWithInscription = Asset & InscriptionInfo;
