import { useEffect, useState } from "react";
import { SvgXml } from "react-native-svg";

import type { SanitizedSvg } from "../../components/document/rich/svgSanitizer";
import { DoorGlyph } from "../../components/glyphs";
import type { PhoneDoor } from "./doorLogic";
import { useDoorSource } from "./DoorSourceContext";
import type { DoorOrigin } from "./machineDoors";

/**
 * A door's glyph: the SVG image that its extension ships for the app rail,
 * in its own colours, as the desktop's rail draws it, read from the server
 * that hosts the door. The image is rebuilt from the drawing allow-list
 * before it is drawn, so nothing in it links, loads or runs. Until it
 * arrives, or when there is none, the door glyph stands in, so the row is
 * never blank.
 */
export function DoorIcon({ origin, door, size }: { origin: DoorOrigin; door: PhoneDoor; size: number }) {
  const source = useDoorSource();
  const [icon, setIcon] = useState<SanitizedSvg | null>(null);
  useEffect(() => {
    if (!door.railIcon) return;
    let live = true;
    void source.railIcon(origin, door).then((read) => {
      if (live) setIcon(read);
    });
    return () => {
      live = false;
    };
  }, [source, origin, door]);
  if (!icon) return <DoorGlyph size={size} />;
  return <SvgXml height={size} width={size} xml={icon.svg} />;
}
