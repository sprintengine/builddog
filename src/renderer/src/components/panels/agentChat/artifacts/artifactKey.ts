/** What a comment on an artifact tells its version by (`visualKey`), in place of its source. */
export const artifactContentKey = (artifactId: string, version: number): string => `artifact:${artifactId}@${version}`
