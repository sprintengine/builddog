import { useState } from "react";
import { Image, View, type StyleProp, type ViewStyle } from "react-native";

import { BrowserGlyph } from "../glyphs";

// The small icon of the site that a link goes to, drawn in front of a link in
// a chat and on the card of a page that an agent used, as the desktop draws
// it, so where a link leads reads at a glance. It is asked of the site itself,
// at the site's own `/favicon.ico`, and never of a service that collects
// icons: that service would learn every link that anyone read. A site with no
// icon there shows the globe instead.
//
// The icon is a plain image inside a view of its own, never an image nested
// straight in a line of text: Android draws an image nested in text as a span
// that reports no load and no failure, so a missing icon would leave a blank
// gap there rather than the globe.

// Sites whose icon failed once since the app started are not asked again.
const missing = new Set<string>();

/** The address of a link's site icon, or null for a link that is not on the web. */
export function siteIconUrl(href: string): string | null {
  try {
    const url = new URL(href);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    return `${url.origin}/favicon.ico`;
  } catch {
    return null;
  }
}

export function SiteIcon({ href, size, style }: { href: string; size: number; style?: StyleProp<ViewStyle> }) {
  const src = siteIconUrl(href);
  const [failed, setFailed] = useState(() => src === null || missing.has(src));
  return (
    <View accessible={false} importantForAccessibility="no-hide-descendants" style={[{ width: size, height: size }, style]}>
      {failed || !src ? (
        <BrowserGlyph size={size} tone="textSubtle" />
      ) : (
        <Image
          accessibilityIgnoresInvertColors
          source={{ uri: src }}
          resizeMode="contain"
          style={{ width: size, height: size, borderRadius: 2 }}
          onError={() => {
            missing.add(src);
            setFailed(true);
          }}
        />
      )}
    </View>
  );
}
