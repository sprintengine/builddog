import { useMemo, useState, useSyncExternalStore } from "react";
import { Image } from "react-native";
import { SvgXml } from "react-native-svg";

import { FolderGlyph } from "../../components/glyphs";
import { radius } from "../../theme/tokens";
import { projectIconOf, subscribeProjectIcons, svgOfDataUrl } from "./projectIcons";

/**
 * A project's mark: its own icon, as its desktop found it in the project's
 * folder, else the folder in the project's hue. A picture that cannot be
 * drawn here is the folder too.
 */
export function ProjectIcon({
  deviceId,
  folder,
  ink,
  size,
}: {
  deviceId: string;
  /** The project's folder on that desktop; null or absent draws the folder. */
  folder: string | null | undefined;
  ink: string;
  size: number;
}) {
  const source = useSyncExternalStore(
    subscribeProjectIcons,
    () => projectIconOf(deviceId, folder),
    () => null,
  );
  const [broken, setBroken] = useState<string | null>(null);
  const svg = useMemo(() => (source ? svgOfDataUrl(source) : null), [source]);
  if (!source || source === broken) return <FolderGlyph ink={ink} size={size} />;
  if (svg) return <SvgXml height={size} onError={() => setBroken(source)} width={size} xml={svg} />;
  return (
    <Image
      accessible={false}
      onError={() => setBroken(source)}
      resizeMode="contain"
      source={{ uri: source }}
      style={{ width: size, height: size, borderRadius: radius.control }}
    />
  );
}
