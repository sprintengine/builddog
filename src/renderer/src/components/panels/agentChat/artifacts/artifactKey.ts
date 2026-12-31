import type { StudioArtifactContent } from '../../../../../../../packages/studio-protocol/src/public'

/** What a comment on an artifact tells its version by (`visualKey`), in place of its source. */
export const artifactContentKey = (artifactId: string, version: number): string => `artifact:${artifactId}@${version}`

/** A picture's version as an address that an image loads. */
export const artifactPictureSrc = ({ mediaType, content }: StudioArtifactContent): string =>
  `data:${mediaType ?? 'image/png'};base64,${content}`
