import { Alert } from "react-native";
import { Path } from "react-native-svg";

import { copy } from "../../../../src/shared/copy";
import { siteHost, siteMark } from "../../../../src/shared/links/siteMark";
import { ToolKindGlyph } from "../../features/conversations/toolGlyphs";
import { GlyphFrame, iconSize } from "../glyphs/Glyph";

/** The mark of the site that a link goes to, and the space after it. Nothing for a link that is not on the web. */
export function SiteMark({ href, color }: { href: string; color: string }) {
  const mark = siteMark(href);
  if (!mark) return null;
  return (
    <>
      {mark === "web" ? (
        <ToolKindGlyph kind="web" color={color} size={iconSize.xs} />
      ) : (
        <GlyphFrame viewBox="0 0 24 24" color={color} size={iconSize.xs}>
          <Path d={mark.path} fill="currentColor" />
        </GlyphFrame>
      )}
      {"\u00a0"}
    </>
  );
}

/** What holding a link does: a phone has no pointer to rest on it, so this says where it goes. Undefined for one that is not on the web. */
export function sayWhereItGoes(href: string, open: () => void): (() => void) | undefined {
  const host = siteHost(href);
  if (!host) return undefined;
  const words = copy.phone.components.document.markdownDocument;
  return () =>
    Alert.alert(host, href, [
      { text: words.cancel, style: "cancel" },
      { text: words.open, onPress: open },
    ]);
}
